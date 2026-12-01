using System.Text.Json;
using System.Text.Json.Serialization;
using TeaPremium.Application.Payments;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Orders;

namespace TeaPremium.Application.Orders.Contracts;

public static class CustomerStatsRecomputeReasonCodes
{
    public const string RefundReturn = "refund_return";
    public const string RefundAdjustment = "refund_adjustment";
    public const string ReturnResolved = "return_resolved";

    public static readonly IReadOnlySet<string> All = new HashSet<string>(StringComparer.Ordinal)
    {
        RefundReturn,
        RefundAdjustment,
        ReturnResolved
    };

    public static bool IsValid(string? value) => value is not null && All.Contains(value);
}

// NFR-04 / P2-11: zero PII, zero free-text notes, zero cost fields.
public sealed record CustomerStatsRecomputePayload(
    Guid OrderId,
    Guid CustomerId,
    string ReasonCode);

public static class CustomerStatsRecomputeMessage
{
    public const string MessageType = "CustomerStatsRecompute";

    private static readonly JsonSerializerOptions WriteOptions = new(JsonSerializerDefaults.Web);
    private static readonly JsonSerializerOptions ReadOptions = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = false,
        AllowDuplicateProperties = false,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        NumberHandling = JsonNumberHandling.Strict
    };

    public static string Serialize(CustomerStatsRecomputePayload payload)
    {
        ArgumentNullException.ThrowIfNull(payload);
        if (payload.OrderId == Guid.Empty)
        {
            throw new ArgumentException("OrderId must not be empty.", nameof(payload));
        }

        if (payload.CustomerId == Guid.Empty)
        {
            throw new ArgumentException("CustomerId must not be empty.", nameof(payload));
        }

        if (!CustomerStatsRecomputeReasonCodes.IsValid(payload.ReasonCode))
        {
            throw new ArgumentException("Unsupported recompute reason code.", nameof(payload));
        }

        return JsonSerializer.Serialize(payload, WriteOptions);
    }

    public static bool TryParse(string? payload, out CustomerStatsRecomputePayload parsed)
    {
        parsed = null!;
        if (string.IsNullOrWhiteSpace(payload))
        {
            return false;
        }

        try
        {
            using var document = JsonDocument.Parse(payload, new JsonDocumentOptions
            {
                AllowDuplicateProperties = false
            });
            if (document.RootElement.ValueKind != JsonValueKind.Object)
            {
                return false;
            }

            var value = document.RootElement.Deserialize<CustomerStatsRecomputePayload>(ReadOptions);
            if (value is null
                || value.OrderId == Guid.Empty
                || value.CustomerId == Guid.Empty
                || !CustomerStatsRecomputeReasonCodes.IsValid(value.ReasonCode))
            {
                return false;
            }

            parsed = value;
            return true;
        }
        catch (JsonException)
        {
            return false;
        }
    }
}

// Reusable across P2-07/P2-11 commercial refund hooks and P2-10 zero-VND return resolution
// without violating the Global PostgreSQL 17 Lock Hierarchy DAG (crm.customers -> sales.orders).
public interface ICustomerStatsRecomputeOutbox
{
    void EnqueueForOrder(Guid orderId, Guid customerId, string reasonCode);
}

// CRITICAL LOCK DAG RULE: CreateOrderRefund holds sales.orders FOR UPDATE.
// NEVER lock or touch crm.customers here; enqueue CustomerStatsRecompute in the SAME transaction instead.
public sealed class CustomerStatsRefundRecordedHook(ICustomerStatsRecomputeOutbox recomputeOutbox) : IRefundRecordedHook
{
    public Task OnRefundRecordedAsync(
        Order order,
        Guid refundId,
        Guid? returnRequestId,
        string kind,
        long amountVnd,
        long shippingAmountVnd,
        OrderPaymentCalculation calculation,
        CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(order);

        if (order.Status == OrderStatus.Delivered && kind is RefundKind.Return or RefundKind.Adjustment)
        {
            var reasonCode = kind == RefundKind.Return
                ? CustomerStatsRecomputeReasonCodes.RefundReturn
                : CustomerStatsRecomputeReasonCodes.RefundAdjustment;
            recomputeOutbox.EnqueueForOrder(order.Id, order.CustomerId, reasonCode);
        }

        return Task.CompletedTask;
    }
}

// 02-architecture.md §5.5: pure Asia/Ho_Chi_Minh 02:00 daily schedule predicate for RecomputeCustomerStats.
public static class CustomerStatsSchedule
{
    public static readonly TimeOnly ScheduledVietnamTime = new(2, 0);

    public static bool IsDueForVietnamDate(
        DateTimeOffset utcNow,
        out DateOnly vietnamDate)
    {
        vietnamDate = BusinessCalendar.ToVietnamDate(utcNow);
        return utcNow >= BusinessCalendar.ToUtc(vietnamDate, ScheduledVietnamTime);
    }
}
