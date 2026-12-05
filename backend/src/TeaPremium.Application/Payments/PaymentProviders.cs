using TeaPremium.Domain.Orders;

namespace TeaPremium.Application.Payments;

public sealed class ManualBankTransferPaymentProvider : IPaymentProvider
{
    public string Code => PaymentProviderCodes.ManualBankTransfer;

    public PaymentInstructions? BuildInstructions(OrderPaymentContext context)
    {
        ArgumentNullException.ThrowIfNull(context);
        if (context.RemainingToPayVnd <= 0)
        {
            return null;
        }

        if (context.Bank is null || !context.Bank.IsValid())
        {
            throw new InvalidOperationException("Valid payment.bank configuration is required to build VietQR instructions.");
        }

        if (context.PaymentDueAt is not { } dueAt)
        {
            throw new InvalidOperationException("PaymentDueAt is required to build bank transfer instructions.");
        }

        var transferContent = context.OrderCode.Trim().ToUpperInvariant();
        var vietQrPayload = VietQrPayloadBuilder.Build(
            context.Bank.Bin,
            context.Bank.AccountNumber,
            context.RemainingToPayVnd,
            transferContent);

        return new PaymentInstructions(
            context.Bank.BankName.Trim(),
            context.Bank.AccountNumber.Trim(),
            context.Bank.AccountName.Trim(),
            context.RemainingToPayVnd,
            transferContent,
            vietQrPayload,
            dueAt);
    }

    public Task<PaymentWebhookResult> HandleWebhookAsync(PaymentWebhookPayload payload, CancellationToken ct)
        => throw new NotSupportedException("Manual bank transfer payment provider does not support webhooks.");
}

public sealed class CodPaymentProvider : IPaymentProvider
{
    public string Code => PaymentProviderCodes.Cod;

    public PaymentInstructions? BuildInstructions(OrderPaymentContext context) => null;

    public Task<PaymentWebhookResult> HandleWebhookAsync(PaymentWebhookPayload payload, CancellationToken ct)
        => throw new NotSupportedException("COD payment provider does not support webhooks.");
}

public sealed class PaymentProviderResolver(IEnumerable<IPaymentProvider> providers) : IPaymentProviderResolver
{
    private readonly Dictionary<string, IPaymentProvider> _byCode =
        providers.ToDictionary(p => p.Code, StringComparer.Ordinal);

    public IPaymentProvider ResolveForOrderPaymentMethod(string orderPaymentMethod)
    {
        var code = orderPaymentMethod switch
        {
            OrderPaymentMethod.BankTransfer => PaymentProviderCodes.ManualBankTransfer,
            OrderPaymentMethod.Cod => PaymentProviderCodes.Cod,
            _ => throw new ArgumentOutOfRangeException(nameof(orderPaymentMethod), orderPaymentMethod, "Unsupported order payment method.")
        };

        if (!_byCode.TryGetValue(code, out var provider))
        {
            throw new InvalidOperationException($"Payment provider '{code}' is not registered.");
        }

        return provider;
    }
}
