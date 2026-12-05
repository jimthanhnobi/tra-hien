using System.Globalization;
using System.Text;

namespace TeaPremium.Domain.Orders;

// BR-IAM-05 / GAP-P304-01: PII masking helpers for public order lookup responses.
public static class PublicOrderMasking
{
    public const string MaskToken = "***";
    private const int VisiblePhoneTailDigits = 3;

    /// <summary>
    /// Masks each whitespace-separated word by keeping its first grapheme cluster (NFC-normalized)
    /// and replacing the remainder with "***" (e.g. "Nguyễn Văn An" -> "N*** V*** A***").
    /// </summary>
    public static string MaskPersonName(string? name)
    {
        if (string.IsNullOrWhiteSpace(name))
        {
            return MaskToken;
        }

        var words = name.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        if (words.Length == 0)
        {
            return MaskToken;
        }

        var builder = new StringBuilder(words.Length * 6);
        for (var i = 0; i < words.Length; i++)
        {
            if (i > 0)
            {
                builder.Append(' ');
            }

            var normalized = words[i].Normalize(NormalizationForm.FormC);
            var firstElement = StringInfo.GetNextTextElement(normalized);
            builder.Append(firstElement);
            builder.Append(MaskToken);
        }

        return builder.ToString();
    }

    /// <summary>
    /// Masks a phone number, keeping only the last 3 digits and replacing all preceding digits with '*'
    /// (e.g. "+84901234567" / "0901234567" -> "*******567").
    /// </summary>
    public static string MaskPhone(string? phone)
    {
        if (string.IsNullOrWhiteSpace(phone))
        {
            return MaskToken;
        }

        var trimmed = phone.Trim();
        var digits = new StringBuilder(16);
        var hasLeadingPlus = trimmed.StartsWith('+');
        foreach (var ch in trimmed)
        {
            if (ch is >= '0' and <= '9')
            {
                digits.Append(ch);
            }
        }

        var rawDigits = digits.ToString();
        if ((hasLeadingPlus || rawDigits.Length == 11)
            && rawDigits.Length == 11
            && rawDigits.StartsWith("84", StringComparison.Ordinal))
        {
            rawDigits = string.Concat("0", rawDigits.AsSpan(2));
        }

        if (rawDigits.Length <= VisiblePhoneTailDigits)
        {
            return MaskToken;
        }

        var maskedLength = rawDigits.Length - VisiblePhoneTailDigits;
        return string.Concat(new string('*', maskedLength), rawDigits.AsSpan(maskedLength));
    }
}

// BR-ORD-11: Friendly Vietnamese order status labels shown to customers.
public static class PublicOrderStatusLabel
{
    public const string PendingConfirmation = "Chờ xác nhận";
    public const string PendingPayment = "Chờ thanh toán";
    public const string Confirmed = "Đã xác nhận";
    public const string Shipping = "Đang giao";
    public const string Delivered = "Đã giao";
    public const string DeliveryFailed = "Giao không thành công";
    public const string Cancelled = "Đã hủy";

    public static string Resolve(string status, string paymentMethod, long remainingToPayVnd) =>
        status switch
        {
            OrderStatus.Pending when paymentMethod == OrderPaymentMethod.BankTransfer && remainingToPayVnd > 0L => PendingPayment,
            OrderStatus.Pending => PendingConfirmation,
            OrderStatus.Confirmed => Confirmed,
            OrderStatus.Shipping => Shipping,
            OrderStatus.Delivered => Delivered,
            OrderStatus.DeliveryFailed => DeliveryFailed,
            OrderStatus.Cancelled => Cancelled,
            _ => throw new ArgumentOutOfRangeException(nameof(status), status, "Unsupported order status.")
        };
}
