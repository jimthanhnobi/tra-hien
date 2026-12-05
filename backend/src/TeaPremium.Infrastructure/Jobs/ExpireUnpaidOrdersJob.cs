using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Orders;
using TeaPremium.Infrastructure.Persistence;
using PersistenceOrder = TeaPremium.Infrastructure.Persistence.Order;

namespace TeaPremium.Infrastructure.Jobs;

/// <summary>
/// BR-ORD-05 / 02-architecture.md §5.5 / GAP-P303-01:
/// Runs every 5 minutes under PeriodicJob session advisory lock. Uses the guarded AppDbContext strictly
/// for a read-only LINQ query selecting at most 100 overdue unpaid web bank_transfer order IDs
/// (100% JobExecutionGuard-compliant), then delegates each order to ExpireUnpaidOrder inside an
/// independent DI scope / IUnitOfWork transaction so one skipped or failing order never halts the batch.
/// </summary>
public sealed partial class ExpireUnpaidOrdersJob(
    IServiceScopeFactory scopeFactory,
    IConfiguration configuration,
    TimeProvider timeProvider,
    IClock clock,
    ILogger<ExpireUnpaidOrdersJob> logger)
    : PeriodicJob(JobName, PollInterval, scopeFactory, configuration, timeProvider, logger)
{
    public const string JobName = "ExpireUnpaidOrders";
    public const int BatchSize = 100;
    public static readonly TimeSpan PollInterval = TimeSpan.FromMinutes(5);

    private readonly IServiceScopeFactory _scopeFactory = scopeFactory;
    private ExpireUnpaidOrdersRunSummary? _pendingSummary;

    public ExpireUnpaidOrdersRunSummary? LastCommittedSummary { get; private set; }

    protected override async Task ExecuteJobAsync(AppDbContext db, CancellationToken cancellationToken)
    {
        _pendingSummary = null;

        var nowUtc = clock.UtcNow.UtcDateTime;
        var candidateIds = await db.Set<PersistenceOrder>().AsNoTracking()
            .Where(o => o.Origin == OrderOrigin.Web
                && o.SalesChannel == SalesChannel.Web
                && !o.IsBackfilled
                && o.Status == OrderStatus.Pending
                && o.PaymentMethod == OrderPaymentMethod.BankTransfer
                && o.PaymentStatus == OrderPaymentStatus.Unpaid
                && o.TotalVnd > 0L
                && o.PaymentDueAt != null
                && o.PaymentDueAt <= nowUtc)
            .OrderBy(o => o.PaymentDueAt)
            .ThenBy(o => o.Id)
            .Take(BatchSize)
            .Select(o => o.Id)
            .ToArrayAsync(cancellationToken);

        var expired = 0;
        var skipped = 0;
        var failed = 0;

        foreach (var orderId in candidateIds)
        {
            cancellationToken.ThrowIfCancellationRequested();
            try
            {
                await using var scope = _scopeFactory.CreateAsyncScope();
                var handler = scope.ServiceProvider.GetRequiredService<ICommandHandler<ExpireUnpaidOrder, ExpireUnpaidOrderOutcome>>();
                var result = await handler.Handle(new ExpireUnpaidOrder(orderId), cancellationToken);
                if (result.IsSuccess && result.Value.Status == ExpireUnpaidOrderStatus.Expired)
                    expired++;
                else if (result.IsSuccess)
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
                LogOrderExpiryFailed(logger, orderId);
            }
        }

        _pendingSummary = new ExpireUnpaidOrdersRunSummary(candidateIds.Length, expired, skipped, failed);
    }

    protected override void OnJobCommitted()
    {
        if (_pendingSummary is { } summary)
        {
            _pendingSummary = null;
            LastCommittedSummary = summary;
            if (summary.CandidateCount > 0)
            {
                LogBatchCompleted(logger, summary.CandidateCount, summary.ExpiredCount, summary.SkippedCount, summary.FailedCount);
            }
        }
    }

    [LoggerMessage(
        EventId = 1,
        EventName = "ExpireUnpaidOrdersCompleted",
        Level = LogLevel.Information,
        Message = "ExpireUnpaidOrders batch completed: candidates={CandidateCount} expired={ExpiredCount} skipped={SkippedCount} failed={FailedCount}")]
    private static partial void LogBatchCompleted(
        ILogger logger,
        int candidateCount,
        int expiredCount,
        int skippedCount,
        int failedCount);

    [LoggerMessage(
        EventId = 2,
        EventName = "ExpireUnpaidOrderFailed",
        Level = LogLevel.Warning,
        Message = "ExpireUnpaidOrders failed to cancel orderId={OrderId}; continuing batch.")]
    private static partial void LogOrderExpiryFailed(ILogger logger, Guid orderId);
}
