using System.Globalization;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Catalog;
using TeaPremium.Domain.Orders;
using TeaPremium.Infrastructure.Persistence;
using PersistenceOrder = TeaPremium.Infrastructure.Persistence.Order;

namespace TeaPremium.Infrastructure.Jobs;

public sealed record SendReviewRequestsRunSummary(
    int CandidateCount,
    int SentCount,
    int SkippedCount,
    int FailedCount);

/// <summary>
/// BR-SEO-90 / GAP-P5-11:
/// Runs every 1 hour in Production (3600s enforced regardless of configuration) under PeriodicJob
/// session advisory lock. Uses an actionable SQL candidate filter (delivered web order,
/// is_backfilled = false, returned_quantity < quantity, non-empty contact_email, contactable customer,
/// delivered_at <= now - 7 days, review_requested_at IS NULL, no existing product_reviews row)
/// to avoid starvation, then delegates each order to SendReviewRequestEmailCommand inside an
/// independent DI scope / IUnitOfWork transaction.
/// </summary>
public sealed partial class SendReviewRequestsJob(
    IServiceScopeFactory scopeFactory,
    IConfiguration configuration,
    IHostEnvironment hostEnvironment,
    TimeProvider timeProvider,
    IClock clock,
    ILogger<SendReviewRequestsJob> logger)
    : PeriodicJob(JobName, ResolvePollInterval(configuration, hostEnvironment), scopeFactory, configuration, timeProvider, logger)
{
    public const string JobName = "SendReviewRequests";
    public const string PollIntervalConfigKey = "Jobs:SendReviewRequests:PollIntervalSeconds";
    public const int MinNonProductionPollIntervalSeconds = 1;
    public const int MaxNonProductionPollIntervalSeconds = 3600;
    public const int BatchSize = 100;
    public static readonly TimeSpan PollInterval = TimeSpan.FromHours(1);

    private readonly IServiceScopeFactory _scopeFactory = scopeFactory;
    private SendReviewRequestsRunSummary? _pendingSummary;

    public TimeSpan EffectivePollInterval { get; } = ResolvePollInterval(configuration, hostEnvironment);

    public SendReviewRequestsRunSummary? LastCommittedSummary { get; private set; }

    public static TimeSpan ResolvePollInterval(IConfiguration configuration, IHostEnvironment? hostEnvironment)
    {
        ArgumentNullException.ThrowIfNull(configuration);
        if (hostEnvironment is null || hostEnvironment.IsProduction())
        {
            return PollInterval;
        }

        var raw = configuration[PollIntervalConfigKey];
        if (string.IsNullOrWhiteSpace(raw)
            || !int.TryParse(raw.Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var seconds))
        {
            return PollInterval;
        }

        var clamped = Math.Clamp(seconds, MinNonProductionPollIntervalSeconds, MaxNonProductionPollIntervalSeconds);
        return TimeSpan.FromSeconds(clamped);
    }

    protected override async Task ExecuteJobAsync(AppDbContext db, CancellationToken cancellationToken)
    {
        _pendingSummary = null;

        var nowUtc = clock.UtcNow;
        var deliveredCutoffUtc = nowUtc.Subtract(ProductReviewRules.RequestEmailDelay).UtcDateTime;

        var candidateOrderIds = (await (
            from ol in db.Set<OrderLine>().AsNoTracking()
            join o in db.Set<PersistenceOrder>().AsNoTracking() on ol.OrderId equals o.Id
            join c in db.Set<Customer>().AsNoTracking() on o.CustomerId equals c.Id
            where o.Origin == OrderOrigin.Web
                && !o.IsBackfilled
                && o.Status == OrderStatus.Delivered
                && o.DeliveredAt != null
                && o.DeliveredAt <= deliveredCutoffUtc
                && o.ContactEmail != null
                && o.ContactEmail != ""
                && c.ContactStatus == "active"
                && c.MergedIntoCustomerId == null
                && ol.ReturnedQuantity < ol.Quantity
                && ol.ReviewRequestedAt == null
                && !db.Set<ProductReview>().AsNoTracking().Any(r => r.OrderLineId == ol.Id)
            select new { o.Id, o.DeliveredAt })
            .Distinct()
            .OrderBy(x => x.DeliveredAt).ThenBy(x => x.Id)
            .Take(BatchSize)
            .ToArrayAsync(cancellationToken))
            .Select(x => x.Id)
            .ToArray();

        var sent = 0;
        var skipped = 0;
        var failed = 0;

        foreach (var orderId in candidateOrderIds)
        {
            cancellationToken.ThrowIfCancellationRequested();
            try
            {
                await using var scope = _scopeFactory.CreateAsyncScope();
                var handler = scope.ServiceProvider.GetRequiredService<ICommandHandler<SendReviewRequestEmailCommand, SendReviewRequestOutcome>>();
                var result = await handler.Handle(new SendReviewRequestEmailCommand(orderId), cancellationToken);
                if (!result.IsSuccess)
                {
                    failed++;
                    continue;
                }

                if (result.Value.Status == SendReviewRequestStatus.Sent)
                {
                    sent++;
                }
                else
                {
                    skipped++;
                }
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception)
            {
                failed++;
                LogReviewRequestFailed(logger, orderId);
            }
        }

        _pendingSummary = new SendReviewRequestsRunSummary(
            candidateOrderIds.Length,
            sent,
            skipped,
            failed);
    }

    protected override void OnJobCommitted()
    {
        if (_pendingSummary is { } summary)
        {
            _pendingSummary = null;
            LastCommittedSummary = summary;
            if (summary.CandidateCount > 0)
            {
                LogBatchCompleted(logger, summary.CandidateCount, summary.SentCount, summary.SkippedCount, summary.FailedCount);
            }
        }
    }

    [LoggerMessage(
        EventId = 1,
        EventName = "SendReviewRequestsCompleted",
        Level = LogLevel.Information,
        Message = "SendReviewRequests batch completed: candidates={CandidateCount} sent={SentCount} skipped={SkippedCount} failed={FailedCount}")]
    private static partial void LogBatchCompleted(
        ILogger logger,
        int candidateCount,
        int sentCount,
        int skippedCount,
        int failedCount);

    [LoggerMessage(
        EventId = 2,
        EventName = "SendReviewRequestFailed",
        Level = LogLevel.Warning,
        Message = "SendReviewRequests failed for orderId={OrderId}; continuing batch.")]
    private static partial void LogReviewRequestFailed(ILogger logger, Guid orderId);
}
