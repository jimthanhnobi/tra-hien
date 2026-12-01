using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using TeaPremium.Application.Crm;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Orders.Contracts;
using TeaPremium.Application.Outbox;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Crm;
using TeaPremium.Domain.Orders;
using TeaPremium.Infrastructure.Persistence;
using PersistenceOrder = TeaPremium.Infrastructure.Persistence.Order;

namespace TeaPremium.Infrastructure.Orders;

public sealed record AuthoritativeCustomerSnapshot(
    DeliveredOrderStatsResult Stats,
    IReadOnlyList<ComputedOrderInterest> OrderInterests);

// BR-ORD-07.2, BR-ORD-09, BR-RET-04, BR-CRM-08, BR-CRM-11 (P2-11):
// Single authoritative recompute & diff engine shared by OrderDelivered outbox step,
// CustomerStatsRecompute outbox handler, and nightly RecomputeCustomerStats PeriodicJob.
public static class CustomerStatsSync
{
    private const int MaxMergeChainDepth = 64;

    public static async Task<IReadOnlyDictionary<Guid, AuthoritativeCustomerSnapshot>> ComputeBatchAuthoritativeAsync(
        AppDbContext db,
        IOrderCustomerPrivacyPort ordersPort,
        IReadOnlyCollection<Guid> customerIds,
        CancellationToken ct)
    {
        var distinctIds = customerIds.Distinct().ToArray();
        if (distinctIds.Length == 0)
        {
            return new Dictionary<Guid, AuthoritativeCustomerSnapshot>();
        }

        var ordersByCustomer = await ordersPort.ReadDeliveredOrderSnapshotsAsync(distinctIds, ct);
        var productIds = ordersByCustomer.Values.SelectMany(x => x.IncludedLines)
            .Select(x => x.ProductId).Distinct().ToArray();
        var products = await db.Set<Product>().AsNoTracking()
            .Where(x => productIds.Contains(x.Id))
            .Select(x => new { x.Id, x.ProductTypeId, x.MaterialId, x.ArtisanId, x.PrimaryCategoryId })
            .ToDictionaryAsync(x => x.Id, ct);

        var result = new Dictionary<Guid, AuthoritativeCustomerSnapshot>(distinctIds.Length);
        foreach (var customerId in distinctIds)
        {
            if (!ordersByCustomer.TryGetValue(customerId, out var orders))
            {
                result.Add(customerId, new AuthoritativeCustomerSnapshot(new DeliveredOrderStatsResult(0, 0L, null, null), []));
                continue;
            }

            var interestLines = new List<CustomerInterestOrderLineInput>(orders.IncludedLines.Count);
            foreach (var line in orders.IncludedLines)
            {
                if (products.TryGetValue(line.ProductId, out var product))
                {
                    interestLines.Add(new CustomerInterestOrderLineInput(
                        line.OrderId, product.ProductTypeId, product.MaterialId, product.ArtisanId,
                        product.PrimaryCategoryId, line.UnitPriceVnd));
                }
            }

            result.Add(customerId, new AuthoritativeCustomerSnapshot(
                orders.Stats, CustomerInterestScoreCalculator.Compute(interestLines)));
        }

        return result;
    }

    public static bool StatsDiffer(
        int deliveredOrdersCount,
        long lifetimeValueVnd,
        DateTime? firstDeliveredAt,
        DateTime? lastDeliveredAt,
        DeliveredOrderStatsResult expected)
        => deliveredOrdersCount != expected.DeliveredOrdersCount
           || lifetimeValueVnd != expected.LifetimeValueVnd
           || firstDeliveredAt != expected.FirstDeliveredAt
           || lastDeliveredAt != expected.LastDeliveredAt;

    public static bool StatsDiffer(Customer customer, DeliveredOrderStatsResult expected)
        => StatsDiffer(
            customer.DeliveredOrdersCount,
            customer.LifetimeValueVnd,
            customer.FirstDeliveredAt,
            customer.LastDeliveredAt,
            expected);

    public static bool OrderInterestsDiffer(
        IReadOnlyList<CustomerInterest> existingOrderInterests,
        IReadOnlyList<ComputedOrderInterest> expectedInterests)
    {
        if (existingOrderInterests.Count != expectedInterests.Count)
        {
            return true;
        }

        if (existingOrderInterests.Count == 0)
        {
            return false;
        }

        var expectedMap = new Dictionary<CustomerInterestKey, int>(expectedInterests.Count);
        foreach (var item in expectedInterests)
        {
            expectedMap[item.Key] = item.Score;
        }

        var seen = new HashSet<CustomerInterestKey>();
        foreach (var row in existingOrderInterests)
        {
            if (!string.Equals(row.Source, CustomerRules.InterestSourceOrder, StringComparison.Ordinal))
            {
                return true;
            }

            var key = new CustomerInterestKey(row.InterestType, row.RefId, row.PriceBand);
            if (!expectedMap.TryGetValue(key, out var expectedScore) || row.Score != expectedScore || !seen.Add(key))
            {
                return true;
            }
        }

        return seen.Count != expectedMap.Count;
    }

    public static bool ApplyOrderInterestDiff(
        AppDbContext db,
        Guid customerId,
        IReadOnlyList<CustomerInterest> existingOrderInterests,
        IReadOnlyList<ComputedOrderInterest> expectedInterests,
        DateTime nowUtc)
    {
        var expectedMap = new Dictionary<CustomerInterestKey, ComputedOrderInterest>(expectedInterests.Count);
        foreach (var item in expectedInterests)
        {
            expectedMap[item.Key] = item;
        }

        var matchedKeys = new HashSet<CustomerInterestKey>();
        var changed = false;

        foreach (var row in existingOrderInterests)
        {
            // Defensive safeguard: NEVER touch source='manual' rows under any circumstance.
            if (!string.Equals(row.Source, CustomerRules.InterestSourceOrder, StringComparison.Ordinal))
            {
                continue;
            }

            var key = new CustomerInterestKey(row.InterestType, row.RefId, row.PriceBand);
            if (expectedMap.TryGetValue(key, out var desired) && matchedKeys.Add(key))
            {
                if (row.Score != desired.Score)
                {
                    row.Score = desired.Score;
                    row.UpdatedAt = nowUtc;
                    changed = true;
                }
            }
            else
            {
                db.Remove(row);
                changed = true;
            }
        }

        foreach (var desired in expectedInterests)
        {
            if (matchedKeys.Contains(desired.Key))
            {
                continue;
            }

            db.Set<CustomerInterest>().Add(new CustomerInterest
            {
                Id = Guid.CreateVersion7(),
                CustomerId = customerId,
                InterestType = desired.InterestType,
                RefId = desired.RefId,
                PriceBand = desired.PriceBand,
                Source = CustomerRules.InterestSourceOrder,
                Score = desired.Score,
                UpdatedAt = nowUtc
            });
            changed = true;
        }

        return changed;
    }

    public static async Task<Guid?> ResolveCurrentCustomerIdUnlockedAsync(
        AppDbContext db,
        Guid initialCustomerId,
        CancellationToken ct)
    {
        var currentId = initialCustomerId;
        var visited = new HashSet<Guid>();

        for (var depth = 0; depth < MaxMergeChainDepth && visited.Add(currentId); depth++)
        {
            var row = await db.Set<Customer>().AsNoTracking()
                .Where(x => x.Id == currentId)
                .Select(x => new { x.Id, x.MergedIntoCustomerId })
                .SingleOrDefaultAsync(ct);

            if (row is null)
            {
                return null;
            }

            if (row.MergedIntoCustomerId is not { } nextId)
            {
                return row.Id;
            }

            currentId = nextId;
        }

        return null;
    }

    // Outbox recompute path: follows merge chain UNLOCKED first, then locks ONLY the resolved target customer
    // via FOR NO KEY UPDATE (respecting Global Lock Hierarchy DAG crm.customers -> sales.orders / crm.customer_interests).
    public static async Task<(bool Updated, Guid? ResolvedCustomerId)> RecomputeForCustomerWithLockAsync(
        AppDbContext db,
        IOrderCustomerPrivacyPort ordersPort,
        Guid initialCustomerId,
        DateTime rawNowUtc,
        CancellationToken ct)
    {
        var resolvedId = await ResolveCurrentCustomerIdUnlockedAsync(db, initialCustomerId, ct);
        if (resolvedId is not { } targetId)
        {
            return (false, null);
        }

        var target = (await db.Set<Customer>()
            .FromSqlInterpolated($"SELECT *, xmin FROM crm.customers WHERE id = {targetId} FOR NO KEY UPDATE")
            .ToArrayAsync(ct)).SingleOrDefault();

        if (target is null)
        {
            return (false, null);
        }

        // If a concurrent Merge committed between unlocked walk and FOR NO KEY UPDATE, retry cleanly via outbox
        // rather than acquiring a second customer lock out of UUID/Erase order (zero deadlock cycle).
        if (target.MergedIntoCustomerId is not null)
        {
            throw new InvalidOperationException("Customer merge target changed concurrently during stats recompute.");
        }

        // BR-CRM-11: NEVER recreate customer_interests or overwrite an erased customer profile.
        if (string.Equals(target.ContactStatus, "erased", StringComparison.Ordinal))
        {
            return (false, target.Id);
        }

        var snapshotMap = await ComputeBatchAuthoritativeAsync(db, ordersPort, [target.Id], ct);
        var expected = snapshotMap[target.Id];

        var existingOrderInterests = await db.Set<CustomerInterest>()
            .Where(x => x.CustomerId == target.Id && x.Source == CustomerRules.InterestSourceOrder)
            .OrderBy(x => x.Id)
            .ToArrayAsync(ct);

        var statsChanged = StatsDiffer(target, expected.Stats);
        var interestsChanged = OrderInterestsDiffer(existingOrderInterests, expected.OrderInterests);

        if (!statsChanged && !interestsChanged)
        {
            return (false, target.Id);
        }

        var nowUtc = InteractionTimestampParser.TruncateToMicroseconds(rawNowUtc);

        target.DeliveredOrdersCount = expected.Stats.DeliveredOrdersCount;
        target.LifetimeValueVnd = expected.Stats.LifetimeValueVnd;
        target.FirstDeliveredAt = expected.Stats.FirstDeliveredAt;
        target.LastDeliveredAt = expected.Stats.LastDeliveredAt;
        target.UpdatedAt = nowUtc;
        db.Entry(target).Property(x => x.UpdatedAt).IsModified = true;

        // Flush Customer before CustomerInterest so AuditSaveChangesInterceptor strictly preserves lock order.
        await db.SaveCustomerStatsAsync(target, ct);

        if (ApplyOrderInterestDiff(db, target.Id, existingOrderInterests, expected.OrderInterests, nowUtc))
        {
            await db.SaveChangesAsync(ct);
        }

        return (true, target.Id);
    }
}

public sealed class EfCustomerStatsRecomputeOutbox(IOutboxWriter outbox) : ICustomerStatsRecomputeOutbox
{
    public void EnqueueForOrder(Guid orderId, Guid customerId, string reasonCode)
    {
        var payload = CustomerStatsRecomputeMessage.Serialize(new CustomerStatsRecomputePayload(orderId, customerId, reasonCode));
        outbox.Enqueue(
            CustomerStatsRecomputeMessage.MessageType,
            payload,
            deduplicationKey: $"customer_stats_recompute:{orderId:N}");
    }
}

// G22: registered as an IOrderOutboxStep under CompositeOrderOutboxHandler for OrderDelivered
// (handles both normal shipment deliveries and ReasonCode="backfilled" from P2-06).
public sealed partial class CustomerStatsOrderDeliveredStep(
    AppDbContext db,
    IOrderCustomerPrivacyPort ordersPort,
    IClock clock,
    ILogger<CustomerStatsOrderDeliveredStep> logger) : IOrderOutboxStep
{
    public string MessageType => OrderEventTypes.OrderDelivered;
    public int Order => 50;

    public async Task HandleAsync(Guid messageId, OrderOutboxPayload payload, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(payload);

        var currentOrderCustomerId = await db.Set<PersistenceOrder>().AsNoTracking()
            .Where(x => x.Id == payload.OrderId)
            .Select(x => (Guid?)x.CustomerId)
            .SingleOrDefaultAsync(ct);

        if (currentOrderCustomerId is not { } customerId)
        {
            return;
        }

        var (updated, resolvedCustomerId) = await CustomerStatsSync.RecomputeForCustomerWithLockAsync(
            db,
            ordersPort,
            customerId,
            clock.UtcNow.UtcDateTime,
            ct);

        LogOrderDeliveredStatsSynced(logger, messageId, payload.OrderId, resolvedCustomerId, payload.ReasonCode ?? "delivered", updated);
    }

    [LoggerMessage(
        EventId = 1,
        EventName = "OrderDeliveredCustomerStatsSynced",
        Level = LogLevel.Information,
        Message = "Synced customer stats/interests for OrderDelivered: messageId={MessageId}, orderId={OrderId}, resolvedCustomerId={ResolvedCustomerId}, reasonCode={ReasonCode}, updated={Updated}")]
    private static partial void LogOrderDeliveredStatsSynced(
        ILogger logger,
        Guid messageId,
        Guid orderId,
        Guid? resolvedCustomerId,
        string reasonCode,
        bool updated);
}

public sealed partial class CustomerStatsRecomputeOutboxHandler(
    AppDbContext db,
    IOrderCustomerPrivacyPort ordersPort,
    IClock clock,
    ILogger<CustomerStatsRecomputeOutboxHandler> logger) : IOutboxHandler
{
    public string MessageType => CustomerStatsRecomputeMessage.MessageType;

    public async Task HandleAsync(Guid messageId, string payload, CancellationToken cancellationToken)
    {
        if (!CustomerStatsRecomputeMessage.TryParse(payload, out var parsed))
        {
            throw new InvalidOperationException("Invalid customer stats recompute outbox payload.");
        }

        // Resolve the order's CURRENT customer_id from DB so merges after the refund always update the surviving customer.
        var currentOrderCustomerId = await db.Set<PersistenceOrder>().AsNoTracking()
            .Where(x => x.Id == parsed.OrderId)
            .Select(x => (Guid?)x.CustomerId)
            .SingleOrDefaultAsync(cancellationToken);

        var initialCustomerId = currentOrderCustomerId ?? parsed.CustomerId;
        var (updated, resolvedCustomerId) = await CustomerStatsSync.RecomputeForCustomerWithLockAsync(
            db,
            ordersPort,
            initialCustomerId,
            clock.UtcNow.UtcDateTime,
            cancellationToken);

        LogRecomputeHandled(logger, messageId, parsed.OrderId, resolvedCustomerId, parsed.ReasonCode, updated);
    }

    [LoggerMessage(
        EventId = 1,
        EventName = "CustomerStatsRecomputeHandled",
        Level = LogLevel.Information,
        Message = "Processed CustomerStatsRecompute outbox message: messageId={MessageId}, orderId={OrderId}, resolvedCustomerId={ResolvedCustomerId}, reasonCode={ReasonCode}, updated={Updated}")]
    private static partial void LogRecomputeHandled(
        ILogger logger,
        Guid messageId,
        Guid orderId,
        Guid? resolvedCustomerId,
        string reasonCode,
        bool updated);
}
