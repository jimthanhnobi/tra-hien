using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Jobs;

/// <summary>
/// P3-13 / BR-SEO-21 / BR-SEO-22 / AC-P3-12:
/// Runs periodically under PeriodicJob session advisory lock and JobExecutionGuard.
/// Uses the guarded AppDbContext strictly for read-only LINQ queries (reading seo.sold_unique_keep_days
/// and selecting at most 100 eligible active sold-out unique products with seo_keep_after_sold = false),
/// then delegates each product to ArchiveSoldUniqueProduct inside an independent DI scope / IUnitOfWork
/// transaction so one skipped or failing product never rolls back or halts the batch.
/// </summary>
public sealed partial class ArchiveSoldUniqueProductsJob(
    IServiceScopeFactory scopeFactory,
    IConfiguration configuration,
    TimeProvider timeProvider,
    IClock clock,
    ILogger<ArchiveSoldUniqueProductsJob> logger)
    : PeriodicJob(JobName, PollInterval, scopeFactory, configuration, timeProvider, logger)
{
    public const string JobName = "ArchiveSoldUniqueProducts";
    public const int BatchSize = 100;
    public static readonly TimeSpan PollInterval = TimeSpan.FromHours(1);

    private readonly IServiceScopeFactory _scopeFactory = scopeFactory;
    private ArchiveSoldUniqueProductsRunSummary? _pendingSummary;

    public ArchiveSoldUniqueProductsRunSummary? LastCommittedSummary { get; private set; }

    protected override async Task ExecuteJobAsync(AppDbContext db, CancellationToken cancellationToken)
    {
        _pendingSummary = null;

        var rawKeepDays = await db.Settings.AsNoTracking()
            .Where(s => s.Key == SoldUniqueLifecycleRules.KeepDaysSettingKey)
            .Select(s => s.Value)
            .SingleOrDefaultAsync(cancellationToken);

        var keepDays = SoldUniqueLifecycleRules.ParseKeepDays(rawKeepDays);
        var nowUtc = clock.UtcNow.UtcDateTime;
        var cutoffUtc = nowUtc - TimeSpan.FromDays(keepDays);

        var candidateIds = await db.Set<Product>().AsNoTracking()
            .Where(p => p.Status == "active"
                && p.SoldOutAt != null
                && p.SoldOutAt <= cutoffUtc
                && !p.SeoKeepAfterSold)
            .OrderBy(p => p.SoldOutAt)
            .ThenBy(p => p.Id)
            .Take(BatchSize)
            .Select(p => p.Id)
            .ToArrayAsync(cancellationToken);

        var archived = 0;
        var skipped = 0;
        var failed = 0;

        foreach (var productId in candidateIds)
        {
            cancellationToken.ThrowIfCancellationRequested();
            try
            {
                await using var scope = _scopeFactory.CreateAsyncScope();
                var handler = scope.ServiceProvider
                    .GetRequiredService<ICommandHandler<ArchiveSoldUniqueProduct, ArchiveSoldUniqueProductOutcome>>();
                var result = await handler.Handle(new ArchiveSoldUniqueProduct(productId, keepDays), cancellationToken);
                if (result.IsSuccess && result.Value.Status == ArchiveSoldUniqueProductStatus.Archived)
                    archived++;
                else if (result.IsSuccess && result.Value.Status == ArchiveSoldUniqueProductStatus.Skipped)
                    skipped++;
                else
                    failed++;
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception)
            {
                failed++;
                LogProductArchiveFailed(logger, productId);
            }
        }

        _pendingSummary = new ArchiveSoldUniqueProductsRunSummary(
            keepDays,
            candidateIds.Length,
            archived,
            skipped,
            failed,
            cutoffUtc);
    }

    protected override void OnJobCommitted()
    {
        if (_pendingSummary is { } summary)
        {
            _pendingSummary = null;
            LastCommittedSummary = summary;
            if (summary.CandidateCount > 0)
            {
                LogBatchCompleted(
                    logger,
                    summary.KeepDays,
                    summary.CandidateCount,
                    summary.ArchivedCount,
                    summary.SkippedCount,
                    summary.FailedCount);
            }
        }
    }

    [LoggerMessage(
        EventId = 1,
        EventName = "ArchiveSoldUniqueProductsCompleted",
        Level = LogLevel.Information,
        Message = "ArchiveSoldUniqueProducts batch completed: keepDays={KeepDays} candidates={CandidateCount} archived={ArchivedCount} skipped={SkippedCount} failed={FailedCount}")]
    private static partial void LogBatchCompleted(
        ILogger logger,
        int keepDays,
        int candidateCount,
        int archivedCount,
        int skippedCount,
        int failedCount);

    [LoggerMessage(
        EventId = 2,
        EventName = "ArchiveSoldUniqueProductFailed",
        Level = LogLevel.Warning,
        Message = "ArchiveSoldUniqueProducts failed to archive productId={ProductId}; continuing batch.")]
    private static partial void LogProductArchiveFailed(ILogger logger, Guid productId);
}
