using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using TeaPremium.Application.Crm;
using TeaPremium.Application.Orders.Contracts;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Crm;
using TeaPremium.Infrastructure.Crm;
using TeaPremium.Infrastructure.Orders;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Jobs;

// 02-architecture.md §5.5 (P2-11): nightly customer stats and source='order' interest reconciliation
// at/after 02:00 Asia/Ho_Chi_Minh, at most once per Vietnam calendar date under PeriodicJob advisory lock
// and the shared CRM privacy lock. JobExecutionGuard protects the reconciliation work on that transaction.
public sealed partial class RecomputeCustomerStats(
    IServiceScopeFactory scopeFactory,
    IConfiguration configuration,
    TimeProvider timeProvider,
    ILogger<RecomputeCustomerStats> logger)
    : PeriodicJob(JobName, PollInterval, scopeFactory, configuration, timeProvider, logger)
{
    public const string JobName = "RecomputeCustomerStats";
    private const string CompletionMessageType = "CustomerStatsReconciliationCompleted";
    public const int BatchSize = 200;
    public static readonly TimeSpan PollInterval = TimeSpan.FromMinutes(5);

    private (DateOnly Date, int Scanned, int Reconciled)? _pendingCompletion;
    private readonly Func<DateTimeOffset, DateTimeOffset>? _transformDatabaseTime;

    internal RecomputeCustomerStats(
        IServiceScopeFactory scopeFactory,
        IConfiguration configuration,
        TimeProvider timeProvider,
        ILogger<RecomputeCustomerStats> logger,
        Func<DateTimeOffset, DateTimeOffset> transformDatabaseTime)
        : this(scopeFactory, configuration, timeProvider, logger)
    {
        _transformDatabaseTime = transformDatabaseTime;
    }

    protected override async Task ExecuteJobAsync(AppDbContext db, CancellationToken cancellationToken)
    {
        _pendingCompletion = null;
        var databaseTime = await AcquireTransactionLockAndReadUtcAsync(
            db, EfCustomerPrivacyStore.PrivacyAdvisoryLockKey, cancellationToken);
        var now = _transformDatabaseTime?.Invoke(databaseTime) ?? databaseTime;
        if (!CustomerStatsSchedule.IsDueForVietnamDate(now, out var vietnamDate))
        {
            return;
        }

        var dayStartUtc = BusinessCalendar.ToUtc(vietnamDate, TimeOnly.MinValue).UtcDateTime;
        var dayEndUtc = BusinessCalendar.ToUtc(vietnamDate.AddDays(1), TimeOnly.MinValue).UtcDateTime;
        // Under the shared advisory lock, a committed marker covers every instance and survives restart.
        if (await db.OutboxMessages.AnyAsync(x => x.Type == CompletionMessageType && x.Status == "processed"
                && x.OccurredAt >= dayStartUtc && x.OccurredAt < dayEndUtc, cancellationToken))
        {
            return;
        }

        // Scan only active (non-erased, non-merged) customers in ascending PostgreSQL UUID order.
        var candidateIds = await db.Set<Customer>().AsNoTracking()
            .Where(c => c.ContactStatus != "erased" && c.MergedIntoCustomerId == null)
            .OrderBy(c => c.Id)
            .Select(c => c.Id)
            .ToListAsync(cancellationToken);

        var nowUtc = InteractionTimestampParser.TruncateToMicroseconds(now.UtcDateTime);
        var reconciledCount = 0;
        // Bind the port to PeriodicJob's guarded session and transaction.
        IOrderCustomerPrivacyPort ordersPort = new EfOrderCustomerPrivacyPort(db);

        foreach (var batchIds in candidateIds.Chunk(BatchSize))
        {
            var driftedIds = await FindDriftedCustomerIdsAsync(db, ordersPort, batchIds, cancellationToken);
            if (driftedIds.Count == 0)
            {
                continue;
            }

            foreach (var customerId in driftedIds)
            {
                if (await ReconcileSingleCustomerAsync(db, ordersPort, customerId, nowUtc, cancellationToken))
                {
                    reconciledCount++;
                }

                db.ChangeTracker.Clear();
            }
        }

        // The marker is attributed to the date sampled after coordination, even if commit crosses midnight.
        // Rollback leaves that date eligible for another attempt in its scheduling window.
        db.OutboxMessages.Add(new OutboxMessage
        {
            Id = Guid.CreateVersion7(),
            Type = CompletionMessageType,
            OccurredAt = nowUtc,
            AvailableAt = nowUtc,
            ProcessedAt = nowUtc,
            Status = "processed"
        });
        _pendingCompletion = (vietnamDate, candidateIds.Count, reconciledCount);
    }

    protected override void OnJobCommitted()
    {
        if (_pendingCompletion is { } completed)
        {
            _pendingCompletion = null;
            LogCompleted(logger, completed.Date, completed.Scanned, completed.Reconciled);
        }
    }

    private static async Task<List<Guid>> FindDriftedCustomerIdsAsync(
        AppDbContext db,
        IOrderCustomerPrivacyPort ordersPort,
        Guid[] batchIds,
        CancellationToken ct)
    {
        var snapshots = await db.Set<Customer>().AsNoTracking()
            .Where(c => batchIds.Contains(c.Id) && c.ContactStatus != "erased" && c.MergedIntoCustomerId == null)
            .Select(c => new
            {
                c.Id,
                c.DeliveredOrdersCount,
                c.LifetimeValueVnd,
                c.FirstDeliveredAt,
                c.LastDeliveredAt
            })
            .ToArrayAsync(ct);

        if (snapshots.Length == 0)
        {
            return [];
        }

        var snapshotIds = snapshots.Select(x => x.Id).ToArray();
        var snapshotById = snapshots.ToDictionary(x => x.Id);
        var authoritativeById = await CustomerStatsSync.ComputeBatchAuthoritativeAsync(db, ordersPort, snapshotIds, ct);

        var existingOrderInterests = await db.Set<CustomerInterest>().AsNoTracking()
            .Where(x => snapshotIds.Contains(x.CustomerId) && x.Source == CustomerRules.InterestSourceOrder)
            .ToArrayAsync(ct);

        var interestsByCustomer = existingOrderInterests
            .GroupBy(x => x.CustomerId)
            .ToDictionary(g => g.Key, g => (IReadOnlyList<CustomerInterest>)g.ToArray());

        var drifted = new List<Guid>();
        foreach (var customerId in batchIds)
        {
            if (!snapshotById.TryGetValue(customerId, out var stored))
            {
                continue;
            }

            var expected = authoritativeById[customerId];
            var storedInterests = interestsByCustomer.TryGetValue(customerId, out var list) ? list : [];

            if (CustomerStatsSync.StatsDiffer(
                    stored.DeliveredOrdersCount,
                    stored.LifetimeValueVnd,
                    stored.FirstDeliveredAt,
                    stored.LastDeliveredAt,
                    expected.Stats)
                || CustomerStatsSync.OrderInterestsDiffer(storedInterests, expected.OrderInterests))
            {
                drifted.Add(customerId);
            }
        }

        return drifted;
    }

    // Two-phase strictly ordered tracked update under JobExecutionGuard (pure LINQ + SaveChangesAsync only):
    // Phase A acquires crm.customers row lock first (via AuditSaveChangesInterceptor) and verifies xmin
    // so concurrent Erase/Merge cannot race and recreate customer_interests.
    // Phase B re-computes authoritative orders/refunds/returns/interests under the held customer lock
    // and syncs source='order' interests without ever touching source='manual' rows.
    private static async Task<bool> ReconcileSingleCustomerAsync(
        AppDbContext db,
        IOrderCustomerPrivacyPort ordersPort,
        Guid customerId,
        DateTime nowUtc,
        CancellationToken ct)
    {
        var customer = await db.Set<Customer>()
            .SingleOrDefaultAsync(x => x.Id == customerId, ct);

        if (customer is null
            || string.Equals(customer.ContactStatus, "erased", StringComparison.Ordinal)
            || customer.MergedIntoCustomerId is not null)
        {
            return false;
        }

        var preLock = (await CustomerStatsSync.ComputeBatchAuthoritativeAsync(db, ordersPort, [customerId], ct))[customerId];
        var preLockInterests = await db.Set<CustomerInterest>().AsNoTracking()
            .Where(x => x.CustomerId == customerId && x.Source == CustomerRules.InterestSourceOrder)
            .ToArrayAsync(ct);

        if (!CustomerStatsSync.StatsDiffer(customer, preLock.Stats)
            && !CustomerStatsSync.OrderInterestsDiffer(preLockInterests, preLock.OrderInterests))
        {
            return false;
        }

        // Phase A: audit locks the customer FOR NO KEY UPDATE and EF enforces xmin before touching interests.
        customer.DeliveredOrdersCount = preLock.Stats.DeliveredOrdersCount;
        customer.LifetimeValueVnd = preLock.Stats.LifetimeValueVnd;
        customer.FirstDeliveredAt = preLock.Stats.FirstDeliveredAt;
        customer.LastDeliveredAt = preLock.Stats.LastDeliveredAt;
        customer.UpdatedAt = nowUtc;
        db.Entry(customer).Property(x => x.UpdatedAt).IsModified = true;
        await db.SaveCustomerStatsAsync(customer, ct);

        // Phase B: re-read authoritative state under held customer row lock, apply any stat delta, then sync source='order' interests.
        var postLock = (await CustomerStatsSync.ComputeBatchAuthoritativeAsync(db, ordersPort, [customerId], ct))[customerId];
        if (CustomerStatsSync.StatsDiffer(customer, postLock.Stats))
        {
            customer.DeliveredOrdersCount = postLock.Stats.DeliveredOrdersCount;
            customer.LifetimeValueVnd = postLock.Stats.LifetimeValueVnd;
            customer.FirstDeliveredAt = postLock.Stats.FirstDeliveredAt;
            customer.LastDeliveredAt = postLock.Stats.LastDeliveredAt;
            customer.UpdatedAt = nowUtc;
            await db.SaveCustomerStatsAsync(customer, ct);
        }

        var trackedOrderInterests = await db.Set<CustomerInterest>()
            .Where(x => x.CustomerId == customerId && x.Source == CustomerRules.InterestSourceOrder)
            .OrderBy(x => x.Id)
            .ToArrayAsync(ct);

        if (CustomerStatsSync.ApplyOrderInterestDiff(db, customerId, trackedOrderInterests, postLock.OrderInterests, nowUtc))
        {
            await db.SaveChangesAsync(ct);
        }

        return true;
    }

    [LoggerMessage(
        EventId = 1,
        EventName = "RecomputeCustomerStatsCompleted",
        Level = LogLevel.Information,
        Message = "RecomputeCustomerStats completed for vietnamDate={VietnamDate}: scannedCustomers={ScannedCustomers}, reconciledCustomers={ReconciledCustomers}")]
    private static partial void LogCompleted(
        ILogger logger,
        DateOnly vietnamDate,
        int scannedCustomers,
        int reconciledCustomers);
}
