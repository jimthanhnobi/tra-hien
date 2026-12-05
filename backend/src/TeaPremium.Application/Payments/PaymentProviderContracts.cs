using TeaPremium.Domain.Orders;

namespace TeaPremium.Application.Payments;

// 02-architecture.md §5.6 & §5.7 / BR-PAY-04 / GAP-P302-01:
// Extensible payment provider abstraction reused by P3-02 (checkout) and P3-04 (public order lookup).
public static class PaymentProviderCodes
{
    public const string ManualBankTransfer = "manual_bank_transfer";
    public const string Cod = "cod";
}

public sealed record PaymentBankConfig(
    string Bin,
    string BankName,
    string AccountNumber,
    string AccountName)
{
    public const int MaxLabelLength = 200;

    public bool IsValid() =>
        VietQrPayloadBuilder.IsValidBankBin(Bin)
        && VietQrPayloadBuilder.IsValidAccountNumber(AccountNumber)
        && IsSafeLabel(BankName)
        && IsSafeLabel(AccountName);

    private static bool IsSafeLabel(string? value)
        => !string.IsNullOrWhiteSpace(value)
            && value.Trim().Length <= MaxLabelLength
            && !value.Any(char.IsControl);
}

public sealed record OrderPaymentContext(
    string OrderCode,
    long RemainingToPayVnd,
    DateTimeOffset? PaymentDueAt,
    PaymentBankConfig? Bank);

public sealed record PaymentInstructions(
    string BankName,
    string AccountNumber,
    string AccountName,
    long AmountVnd,
    string TransferContent,
    string VietQrPayload,
    DateTimeOffset DueAt);

public sealed record PaymentWebhookPayload(
    string ProviderCode,
    string RawBody,
    IReadOnlyDictionary<string, string> Headers);

public sealed record PaymentWebhookResult(
    bool Accepted,
    string? ExternalEventId,
    string? Message);

public interface IPaymentProvider
{
    string Code { get; }
    PaymentInstructions? BuildInstructions(OrderPaymentContext context);
    Task<PaymentWebhookResult> HandleWebhookAsync(PaymentWebhookPayload payload, CancellationToken ct);
}

public interface IPaymentProviderResolver
{
    IPaymentProvider ResolveForOrderPaymentMethod(string orderPaymentMethod);
}

public sealed record StorePaymentSettingsSnapshot(
    IReadOnlySet<string> MethodsEnabled,
    PaymentBankConfig? BankConfig);

public interface IStorePaymentSettingsRead
{
    Task<StorePaymentSettingsSnapshot> GetPaymentSettingsAsync(CancellationToken ct);
}
