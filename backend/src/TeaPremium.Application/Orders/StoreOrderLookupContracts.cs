using System.Collections.Concurrent;
using TeaPremium.Application.Time;

namespace TeaPremium.Application.Orders;

public sealed record StoreOrderLookupLineView(
    string Sku,
    string ProductName,
    string? VariantName,
    int Quantity,
    long UnitPriceVnd,
    long LineTotalVnd);

public sealed record StoreOrderLookupShippingView(
    string ReceiverNameMasked,
    string ReceiverPhoneMasked,
    string WardName,
    string ProvinceName);

public sealed record StoreOrderLookupShipmentView(
    string Purpose,
    string CarrierName,
    string? TrackingCode,
    string Status,
    DateTimeOffset CreatedAt,
    DateTimeOffset? PickedUpAt,
    DateTimeOffset? DeliveredAt,
    DateTimeOffset? FailedAt,
    DateTimeOffset? ReturnedAt);

public sealed record StoreOrderLookupView(
    string OrderCode,
    string Status,
    string StatusLabel,
    string PaymentMethod,
    string PaymentStatus,
    bool CanCancel,
    DateTimeOffset PlacedAt,
    DateTimeOffset? ConfirmedAt,
    DateTimeOffset? ShippedAt,
    DateTimeOffset? DeliveredAt,
    DateTimeOffset? FailedAt,
    DateTimeOffset? CancelledAt,
    DateTimeOffset? PaymentDueAt,
    long SubtotalVnd,
    long DiscountVnd,
    long ShippingFeeVnd,
    long TotalVnd,
    long PaidVnd,
    long RemainingVnd,
    string ContactNameMasked,
    string ContactPhoneMasked,
    StoreOrderLookupShippingView Shipping,
    IReadOnlyList<StoreOrderLookupLineView> Lines,
    IReadOnlyList<StoreOrderLookupShipmentView> Shipments,
    StorePaymentInstructionsView? PaymentInstructions);

public sealed record PublicOrderLookupLineRecord(
    string Sku,
    string ProductName,
    string? VariantName,
    int Quantity,
    long UnitPriceVnd,
    long LineTotalVnd);

public sealed record PublicOrderLookupShipmentRecord(
    string Purpose,
    string CarrierName,
    string? TrackingCode,
    string Status,
    DateTimeOffset CreatedAt,
    DateTimeOffset? PickedUpAt,
    DateTimeOffset? DeliveredAt,
    DateTimeOffset? FailedAt,
    DateTimeOffset? ReturnedAt);

public sealed record PublicOrderLookupSnapshot(
    Guid Id,
    string Code,
    string Status,
    string PaymentMethod,
    string PaymentStatus,
    DateTimeOffset? PaymentDueAt,
    string ContactName,
    string ContactPhone,
    string ReceiverName,
    string ReceiverPhone,
    string WardName,
    string ProvinceName,
    long SubtotalVnd,
    long DiscountVnd,
    long ShippingFeeVnd,
    long TotalVnd,
    DateTimeOffset PlacedAt,
    DateTimeOffset? ConfirmedAt,
    DateTimeOffset? ShippedAt,
    DateTimeOffset? DeliveredAt,
    DateTimeOffset? FailedAt,
    DateTimeOffset? CancelledAt,
    bool IsBackfilled,
    long ConfirmedPaidVnd,
    long RefundedVnd,
    long OverpaymentRefundedVnd,
    IReadOnlyList<PublicOrderLookupLineRecord> Lines,
    IReadOnlyList<PublicOrderLookupShipmentRecord> Shipments);

public interface IPublicOrderLookupRead
{
    Task<PublicOrderLookupSnapshot?> FindByCodeAsync(string normalizedOrderCode, CancellationToken ct);
    Task<IReadOnlyList<PublicOrderLookupShipmentRecord>> ListShipmentsByOrderIdAsync(Guid orderId, CancellationToken ct);
}

public sealed record PublicOrderLookupThrottleDecision(bool IsAllowed, int RetryAfterSeconds)
{
    public static PublicOrderLookupThrottleDecision Allow { get; } = new(true, 0);
    public static PublicOrderLookupThrottleDecision Reject(int retryAfterSeconds) =>
        new(false, Math.Max(1, retryAfterSeconds));
}

/// <summary>
/// BR-IAM-05 / GAP-P304-01: Shared two-tier anti-brute-force and rate limiter for public order lookup
/// and public order cancellation, keyed by real client IP and driven solely by IClock.
/// Tier 1: max 20 requests / minute / IP -> 429 rate_limited + Retry-After.
/// Tier 2: 10 lookup/phone mismatches within 1 hour / IP -> 1-hour IP block -> 429 rate_limited + Retry-After.
/// </summary>
public interface IPublicOrderLookupThrottle
{
    PublicOrderLookupThrottleDecision CheckAccess(string clientIp);
    void RecordFailure(string clientIp);
}

public sealed class InMemoryPublicOrderLookupThrottle(IClock clock) : IPublicOrderLookupThrottle
{
    public const int MaxRequestsPerMinute = 20;
    public const int MaxFailuresPerHour = 10;
    public static readonly TimeSpan RequestWindow = TimeSpan.FromMinutes(1);
    public static readonly TimeSpan FailureWindow = TimeSpan.FromHours(1);
    public static readonly TimeSpan LockoutDuration = TimeSpan.FromHours(1);
    private const int EvictionThreshold = 4096;

    private readonly ConcurrentDictionary<string, IpThrottleState> _states = new(StringComparer.Ordinal);

    public PublicOrderLookupThrottleDecision CheckAccess(string clientIp)
    {
        var key = NormalizeKey(clientIp);
        var now = clock.UtcNow;
        var state = _states.GetOrAdd(key, _ => new IpThrottleState(now));

        PublicOrderLookupThrottleDecision decision;
        lock (state.Sync)
        {
            // Tier 2 lockout takes precedence so blocked IPs cannot probe or burn resources.
            if (state.BlockedUntil is { } blockedUntil)
            {
                if (now < blockedUntil)
                {
                    var lockRemaining = Math.Max(1, (int)Math.Ceiling((blockedUntil - now).TotalSeconds));
                    return PublicOrderLookupThrottleDecision.Reject(lockRemaining);
                }

                state.BlockedUntil = null;
            }

            // Tier 1: sliding 1-minute window of at most 20 requests/IP.
            PruneOlderThan(state.RequestTimestamps, now - RequestWindow);
            if (state.RequestTimestamps.Count >= MaxRequestsPerMinute)
            {
                var oldest = state.RequestTimestamps.Peek();
                var wait = oldest + RequestWindow - now;
                var retryAfter = Math.Max(1, (int)Math.Ceiling(wait.TotalSeconds));
                return PublicOrderLookupThrottleDecision.Reject(retryAfter);
            }

            state.RequestTimestamps.Enqueue(now);
            state.LastActivityAt = now;
            decision = PublicOrderLookupThrottleDecision.Allow;
        }

        if (_states.Count > EvictionThreshold)
        {
            EvictStaleEntries(now);
        }

        return decision;
    }

    public void RecordFailure(string clientIp)
    {
        var key = NormalizeKey(clientIp);
        var now = clock.UtcNow;
        var state = _states.GetOrAdd(key, _ => new IpThrottleState(now));

        lock (state.Sync)
        {
            if (state.BlockedUntil is { } blockedUntil && now >= blockedUntil)
            {
                state.BlockedUntil = null;
            }

            PruneOlderThan(state.FailureTimestamps, now - FailureWindow);
            state.FailureTimestamps.Enqueue(now);
            state.LastActivityAt = now;

            if (state.FailureTimestamps.Count >= MaxFailuresPerHour)
            {
                state.BlockedUntil = now + LockoutDuration;
                state.FailureTimestamps.Clear();
            }
        }
    }

    private void EvictStaleEntries(DateTimeOffset now)
    {
        var staleCutoff = now - FailureWindow;
        foreach (var pair in _states)
        {
            var canRemove = false;
            lock (pair.Value.Sync)
            {
                if (pair.Value.LastActivityAt <= staleCutoff
                    && (pair.Value.BlockedUntil is null || pair.Value.BlockedUntil <= now))
                {
                    canRemove = true;
                }
            }

            if (canRemove)
            {
                _states.TryRemove(new KeyValuePair<string, IpThrottleState>(pair.Key, pair.Value));
            }
        }
    }

    private static void PruneOlderThan(Queue<DateTimeOffset> timestamps, DateTimeOffset cutoff)
    {
        while (timestamps.Count > 0 && timestamps.Peek() <= cutoff)
        {
            timestamps.Dequeue();
        }
    }

    private static string NormalizeKey(string? clientIp) =>
        string.IsNullOrWhiteSpace(clientIp) ? "unknown" : clientIp.Trim();

    private sealed class IpThrottleState(DateTimeOffset createdAt)
    {
        public object Sync { get; } = new();
        public Queue<DateTimeOffset> RequestTimestamps { get; } = new();
        public Queue<DateTimeOffset> FailureTimestamps { get; } = new();
        public DateTimeOffset? BlockedUntil { get; set; }
        public DateTimeOffset LastActivityAt { get; set; } = createdAt;
    }
}
