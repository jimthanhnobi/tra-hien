using System.Globalization;
using System.Text;

namespace TeaPremium.Domain.Orders;

/// <summary>
/// 02-architecture.md §5.7 / BR-PAY-04 / GAP-P302-01:
/// Server-side EMVCo NAPAS 247 VietQR (QRIBFTTA) payload generator with CRC16-CCITT (0x1021, init 0xFFFF).
/// Zero external network calls.
/// </summary>
public static class VietQrPayloadBuilder
{
    public const string NapasAid = "A000000727";
    public const string ServiceCodeAccount = "QRIBFTTA";
    public const string CurrencyVnd = "704";
    public const string CountryCodeVietnam = "VN";
    public const int BankBinLength = 6;
    public const int MaxAccountNumberLength = 19;
    public const int MaxTransferContentLength = 25;
    public const long MaxAmountVnd = 9_999_999_999_999L;

    public static bool IsValidBankBin(string? bin)
        => bin is { Length: BankBinLength } && AllAsciiDigits(bin);

    public static bool IsValidAccountNumber(string? accountNumber)
        => accountNumber is { Length: >= 1 and <= MaxAccountNumberLength } && AllAsciiDigits(accountNumber);

    public static bool IsValidTransferContent(string? content)
    {
        if (string.IsNullOrEmpty(content) || content.Length > MaxTransferContentLength)
        {
            return false;
        }

        foreach (var ch in content)
        {
            if (!char.IsAsciiLetterOrDigit(ch))
            {
                return false;
            }
        }

        return true;
    }

    public static string Build(
        string bankBin,
        string accountNumber,
        long amountVnd,
        string transferContent)
    {
        if (!IsValidBankBin(bankBin))
        {
            throw new DomainException("payment_method_unavailable", "Mã BIN ngân hàng không hợp lệ (phải gồm đúng 6 chữ số).");
        }

        if (!IsValidAccountNumber(accountNumber))
        {
            throw new DomainException("payment_method_unavailable", "Số tài khoản ngân hàng không hợp lệ (1–19 chữ số).");
        }

        if (amountVnd is <= 0 or > MaxAmountVnd)
        {
            throw new DomainException("validation_failed", "Số tiền VietQR phải lớn hơn 0 và không vượt giới hạn EMVCo.");
        }

        var normalizedContent = transferContent?.Trim().ToUpperInvariant() ?? string.Empty;
        if (!IsValidTransferContent(normalizedContent))
        {
            throw new DomainException("validation_failed", "Nội dung chuyển khoản VietQR phải là chuỗi ASCII không dấu, không khoảng trắng (tối đa 25 ký tự).");
        }

        var beneficiaryInfo = Tlv("00", bankBin) + Tlv("01", accountNumber);
        var merchantAccountInfo = Tlv("00", NapasAid)
            + Tlv("01", beneficiaryInfo)
            + Tlv("02", ServiceCodeAccount);
        var additionalData = Tlv("08", normalizedContent);

        var body = string.Concat(
            Tlv("00", "01"),
            Tlv("01", "12"),
            Tlv("38", merchantAccountInfo),
            Tlv("53", CurrencyVnd),
            Tlv("54", amountVnd.ToString(CultureInfo.InvariantCulture)),
            Tlv("58", CountryCodeVietnam),
            Tlv("62", additionalData),
            "6304");

        var crc = ComputeCrc16Ccitt(Encoding.ASCII.GetBytes(body));
        return body + crc.ToString("X4", CultureInfo.InvariantCulture);
    }

    /// <summary>
    /// Standard CRC-16/CCITT-FALSE (polynomial 0x1021, initial value 0xFFFF, no reflection, final XOR 0x0000).
    /// Check value: ComputeCrc16Ccitt("123456789" ASCII) == 0x29B1.
    /// </summary>
    public static ushort ComputeCrc16Ccitt(ReadOnlySpan<byte> data)
    {
        ushort crc = 0xFFFF;
        foreach (var b in data)
        {
            crc ^= (ushort)(b << 8);
            for (var bit = 0; bit < 8; bit++)
            {
                crc = (crc & 0x8000) != 0
                    ? (ushort)((crc << 1) ^ 0x1021)
                    : (ushort)(crc << 1);
            }
        }

        return crc;
    }

    public static bool VerifyCrc(string? payload)
    {
        if (string.IsNullOrEmpty(payload) || payload.Length < 12)
        {
            return false;
        }

        var prefix = payload[..^4];
        if (!prefix.EndsWith("6304", StringComparison.Ordinal))
        {
            return false;
        }

        var crcHex = payload[^4..];
        if (!ushort.TryParse(crcHex, NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture, out var embedded))
        {
            return false;
        }

        var computed = ComputeCrc16Ccitt(Encoding.UTF8.GetBytes(prefix));
        return computed == embedded && string.Equals(crcHex, computed.ToString("X4", CultureInfo.InvariantCulture), StringComparison.Ordinal);
    }

    private static string Tlv(string tag, string value)
    {
        var byteLen = Encoding.ASCII.GetByteCount(value);
        if (byteLen is < 1 or > 99)
        {
            throw new DomainException("validation_failed", $"Độ dài trường EMVCo tag {tag} không hợp lệ.");
        }

        return string.Concat(tag, byteLen.ToString("00", CultureInfo.InvariantCulture), value);
    }

    private static bool AllAsciiDigits(ReadOnlySpan<char> value)
    {
        foreach (var ch in value)
        {
            if (ch is < '0' or > '9')
            {
                return false;
            }
        }

        return true;
    }
}
