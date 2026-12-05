using TeaPremium.Application.Cart;
using TeaPremium.Application.Catalog;
using TeaPremium.Domain.Pricing;

namespace TeaPremium.Application.Orders;

public sealed record StoreCheckoutCartLineSnapshot(
    Guid VariantId,
    Guid ProductId,
    string ProductSlug,
    string ProductName,
    string Sku,
    string? VariantName,
    StoreImage? Image,
    bool ProductActive,
    bool VariantActive,
    long? BasePriceVnd,
    IReadOnlyList<ScheduledPrice> Promotions,
    bool IsUniquePiece,
    int AvailableStock,
    int RequestedQuantity);

public sealed record LockedStoreCartForCheckout(
    Guid CartId,
    IReadOnlyList<StoreCheckoutCartLineSnapshot> Lines);

public sealed record StoreCheckoutQuoteLineView(
    Guid VariantId,
    string ProductSlug,
    string ProductName,
    string Sku,
    string? VariantName,
    StoreImage? Image,
    bool IsUniquePiece,
    int Quantity,
    long ListPriceVnd,
    long UnitPriceVnd,
    string PriceSource,
    long LineTotalVnd,
    bool IsAvailable,
    string? UnavailableReason);

public sealed record StoreCheckoutWarningView(
    string Code,
    Guid? VariantId,
    string Message);

public sealed record StoreCheckoutQuoteView(
    IReadOnlyList<StoreCheckoutQuoteLineView> Lines,
    long MerchandiseVnd,
    long DiscountVnd,
    string? DiscountLabel,
    long ShippingFeeVnd,
    long TotalVnd,
    bool HasUnavailableItems,
    IReadOnlyList<StoreCheckoutWarningView> Warnings)
{
    public static StoreCheckoutQuoteView Empty { get; } = new([], 0, 0, null, 0, 0, false, []);
}

public sealed record StorePaymentInstructionsView(
    string BankName,
    string AccountNumber,
    string AccountName,
    long AmountVnd,
    string TransferContent,
    string VietQrPayload,
    DateTimeOffset DueAt);

public sealed record StoreOrderCreatedView(
    string OrderCode,
    string Status,
    long TotalVnd,
    string PaymentMethod,
    StorePaymentInstructionsView? PaymentInstructions);

public sealed record StoreCheckoutPhoneUsage(
    int PendingUnpaidBankTransferCount,
    int TodayWebOrderCount);

public interface IStoreCheckoutCartPort
{
    Task<IReadOnlyList<StoreCheckoutCartLineSnapshot>> ReadCartLinesForQuoteAsync(
        StoreCartActor actor,
        DateTimeOffset evaluatedAt,
        CancellationToken ct);

    Task<LockedStoreCartForCheckout?> LockCartForCheckoutAsync(
        StoreCartActor actor,
        DateTimeOffset evaluatedAt,
        CancellationToken ct);

    Task<IReadOnlyDictionary<Guid, StoreImage?>> LoadVariantImagesAsync(
        IReadOnlyCollection<Guid> variantIds,
        CancellationToken ct);

    Task DeleteLockedCartAsync(Guid cartId, CancellationToken ct);
}

public interface IStoreCheckoutAntiAbusePort
{
    Task AcquirePhoneLockAsync(string normalizedPhoneE164, CancellationToken ct);

    Task<StoreCheckoutPhoneUsage> GetPhoneUsageAsync(
        string normalizedPhoneE164,
        DateTimeOffset dayStartUtc,
        DateTimeOffset dayEndUtc,
        CancellationToken ct);
}
