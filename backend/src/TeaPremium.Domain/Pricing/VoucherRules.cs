using System.Security.Cryptography;
using System.Text.RegularExpressions;
using TeaPremium.Domain.Marketing;

namespace TeaPremium.Domain.Pricing;

/// <summary>
/// FR-PRC-03 / BR-PRC-04 / schema.sql:531-551 / GAP-P5-09:
/// Pure domain validation and helpers for pricing.vouchers.
/// </summary>
public static partial class VoucherRules
{
    public const string KindManual = "manual";
    public const string KindReferralReward = "referral_reward";

    public const string DiscountTypeFixed = "fixed";
    public const string DiscountTypePercent = "percent";

    public const string StatusActive = "active";
    public const string StatusDisabled = "disabled";

    public const int MinCodeLength = 4;
    public const int MaxCodeLength = 20;
    public const int MinPercentValue = 1;
    public const int MaxPercentValue = 50; // ck_vouchers_percent_bounds
    public const long MaxFixedDiscountVnd = 10_000_000_000L;
    public const long MaxMinOrderVnd = 10_000_000_000L;
    public const int MaxUsageLimit = 1_000_000;
    public const int MaxPerCustomerLimit = 100;

    public static readonly IReadOnlyList<string> Kinds = [KindManual, KindReferralReward];
    public static readonly IReadOnlyList<string> DiscountTypes = [DiscountTypeFixed, DiscountTypePercent];
    public static readonly IReadOnlyList<string> Statuses = [StatusActive, StatusDisabled];

    private static readonly HashSet<string> KindSet = new(Kinds, StringComparer.Ordinal);
    private static readonly HashSet<string> DiscountTypeSet = new(DiscountTypes, StringComparer.Ordinal);
    private static readonly HashSet<string> StatusSet = new(Statuses, StringComparer.Ordinal);

    public static bool IsValidKind(string? value) =>
        value is not null && KindSet.Contains(value);

    public static bool IsValidDiscountType(string? value) =>
        value is not null && DiscountTypeSet.Contains(value);

    public static bool IsValidStatus(string? value) =>
        value is not null && StatusSet.Contains(value);

    public static string? NormalizeCode(string? raw) =>
        string.IsNullOrWhiteSpace(raw) ? null : raw.Trim().ToUpperInvariant();

    public static bool IsValidCode(string? code) =>
        !string.IsNullOrEmpty(code) && CodePattern().IsMatch(code);

    public static string GenerateReferralRewardCode()
    {
        Span<char> chars = stackalloc char[10];
        chars[0] = 'G';
        chars[1] = 'T';
        for (var i = 2; i < chars.Length; i++)
        {
            chars[i] = ReferralRules.CodeAlphabet[RandomNumberGenerator.GetInt32(ReferralRules.CodeAlphabet.Length)];
        }

        return new string(chars);
    }

    public static bool IsValidDiscountValue(string discountType, long discountValue) =>
        discountType switch
        {
            DiscountTypeFixed => discountValue is >= 1L and <= MaxFixedDiscountVnd,
            DiscountTypePercent => discountValue is >= MinPercentValue and <= MaxPercentValue,
            _ => false
        };

    [GeneratedRegex("^[A-Z0-9]{4,20}$", RegexOptions.CultureInvariant)]
    private static partial Regex CodePattern();
}
