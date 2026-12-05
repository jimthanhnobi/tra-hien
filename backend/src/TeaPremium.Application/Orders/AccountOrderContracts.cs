using TeaPremium.Application.Catalog;
using TeaPremium.Application.UseCases;

namespace TeaPremium.Application.Orders;

public sealed record AccountOrderSummaryView(
    string OrderCode,
    string Status,
    string StatusLabel,
    string PaymentMethod,
    string PaymentStatus,
    bool CanCancel,
    DateTimeOffset PlacedAt,
    DateTimeOffset? PaymentDueAt,
    long TotalVnd,
    int ItemCount);

public sealed record AccountOrderShippingView(
    string ReceiverName,
    string ReceiverPhone,
    string ProvinceName,
    string WardName,
    string AddressLine);

public sealed record AccountOrderLineView(
    string Sku,
    string ProductName,
    string? VariantName,
    int Quantity,
    long UnitPriceVnd,
    long LineTotalVnd);

public sealed record AccountOrderShipmentView(
    string Purpose,
    string CarrierName,
    string? TrackingCode,
    string Status,
    DateTimeOffset CreatedAt,
    DateTimeOffset? PickedUpAt,
    DateTimeOffset? DeliveredAt,
    DateTimeOffset? FailedAt,
    DateTimeOffset? ReturnedAt);

public sealed record AccountOrderDetailView(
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
    string ContactName,
    string ContactPhone,
    string? ContactEmail,
    string? CustomerNote,
    AccountOrderShippingView Shipping,
    IReadOnlyList<AccountOrderLineView> Lines,
    IReadOnlyList<AccountOrderShipmentView> Shipments,
    StorePaymentInstructionsView? PaymentInstructions);

// Internal read snapshots for EfAccountOrderQueries.
public sealed record AccountOrderSummaryRecord(
    Guid Id,
    string Code,
    string Status,
    string PaymentMethod,
    string PaymentStatus,
    DateTimeOffset PlacedAt,
    DateTimeOffset? PaymentDueAt,
    long TotalVnd,
    bool IsBackfilled,
    int ItemCount,
    long ConfirmedPaidVnd,
    long RefundedVnd,
    long OverpaymentRefundedVnd);

public sealed record AccountOrderDetailSnapshot(
    Guid Id,
    string Code,
    string Status,
    string PaymentMethod,
    string PaymentStatus,
    DateTimeOffset? PaymentDueAt,
    string ContactName,
    string ContactPhone,
    string? ContactEmail,
    string? CustomerNote,
    string ReceiverName,
    string ReceiverPhone,
    string ProvinceName,
    string WardName,
    string AddressLine,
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

// Queries & Commands
public sealed record ListAccountOrders(Guid AccountId, int Page, int PageSize) : IQuery<CatalogPage<AccountOrderSummaryView>>;

public sealed record GetAccountOrder(Guid AccountId, string OrderCode) : IQuery<AccountOrderDetailView>;

public sealed record CancelAccountOrder(Guid AccountId, string OrderCode, string? Reason) : ICommand<AccountOrderDetailView>;

public interface IAccountOrderQueries
{
    Task<CatalogPage<AccountOrderSummaryRecord>> ListAccountOrdersAsync(
        Guid customerId,
        Guid accountId,
        bool historyUnlocked,
        int page,
        int pageSize,
        CancellationToken ct);

    Task<AccountOrderDetailSnapshot?> FindAccountOrderByCodeAsync(
        Guid customerId,
        Guid accountId,
        bool historyUnlocked,
        string normalizedCode,
        CancellationToken ct);

    Task<IReadOnlyList<PublicOrderLookupShipmentRecord>> ListShipmentsByOrderIdAsync(
        Guid orderId,
        CancellationToken ct);
}
