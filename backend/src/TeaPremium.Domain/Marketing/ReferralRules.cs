using System.Security.Cryptography;
using System.Text.RegularExpressions;

namespace TeaPremium.Domain.Marketing;

public sealed record ReferralRewardVoucherConfig(
    string DiscountType,
    long DiscountValue,
    long? MaxDiscountVnd,
    long MinOrderVnd,
    int ValidDays);

public sealed record ReferralSettingsSnapshot(
    long WelcomeDiscountVnd,
    long WelcomeMinOrderVnd,
    int QualifyAfterDays,
    int MaxRewardsPerYear,
    ReferralRewardVoucherConfig RewardVoucher);

/// <summary>
/// BR-MKT-05..08 &amp; GAP-P5-09 (Owner-approved Option A):
/// Pure domain rules for referral codes, welcome discount, annual Vietnam calendar cap, and follow-up timing.
/// </summary>
public static partial class ReferralRules
{
    // BR-MKT-06: 6 unambiguous uppercase alphanumeric characters (excludes 0, 1, I, L, O).
    public const string CodeAlphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
    public const int GeneratedCodeLength = 6;
    public const int MinCodeLength = 6;
    public const int MaxCodeLength = 10;

    public const string StatusPending = "pending";
    public const string StatusQualified = "qualified";
    public const string StatusRewarded = "rewarded";
    public const string StatusRejected = "rejected";

    public const string RejectReasonOrderCancelled = "order_cancelled";
    public const string RejectReasonOrderDeliveryFailed = "order_delivery_failed";
    public const string RejectReasonCommercialRefund = "commercial_refund";
    public const string RejectReasonOrderBelowMinimum = "order_below_minimum";
    public const string RejectReasonReferrerErased = "referrer_erased";
    public const string RejectReasonSelfReferral = "referral_self_not_allowed";
    public const string CapReachedReason = "yearly_reward_cap_reached";

    public const string SystemActorDisplayName = "Hệ thống";
    public const string WelcomeDiscountSettingKey = "referral.welcome_discount_vnd";
    public const string WelcomeMinOrderSettingKey = "referral.welcome_min_order_vnd";
    public const string QualifyAfterDaysSettingKey = "referral.qualify_after_days";
    public const string MaxRewardsPerYearSettingKey = "referral.max_rewards_per_year";
    public const string RewardVoucherSettingKey = "referral.reward_voucher";

    public static readonly IReadOnlyList<string> Statuses =
    [
        StatusPending,
        StatusQualified,
        StatusRewarded,
        StatusRejected
    ];

    private static readonly HashSet<string> StatusSet = new(Statuses, StringComparer.Ordinal);

    public static bool IsValidStatus(string? value) =>
        value is not null && StatusSet.Contains(value);

    public static string? NormalizeCode(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return null;
        }

        return raw.Trim().ToUpperInvariant();
    }

    public static bool IsValidCodeFormat(string? code) =>
        !string.IsNullOrEmpty(code) && CodePattern().IsMatch(code);

    public static string GenerateRandomCode()
    {
        Span<char> chars = stackalloc char[GeneratedCodeLength];
        for (var i = 0; i < chars.Length; i++)
        {
            chars[i] = CodeAlphabet[RandomNumberGenerator.GetInt32(CodeAlphabet.Length)];
        }

        return new string(chars);
    }

    private static readonly TimeSpan VietnamOffset = TimeSpan.FromHours(7);

    /// <summary>
    /// GAP-P5-09: Vietnam calendar year [Jan 1 00:00 VN, next Jan 1 00:00 VN) expressed in UTC,
    /// deterministic on UTC CI runners when evaluated from injected IClock (Asia/Ho_Chi_Minh = UTC+7, no DST).
    /// </summary>
    public static (DateTimeOffset StartUtc, DateTimeOffset EndUtc) ComputeVietnamYearRangeUtc(DateTimeOffset nowUtc)
    {
        var vietnamNow = nowUtc.ToOffset(VietnamOffset);
        var startVn = new DateTimeOffset(vietnamNow.Year, 1, 1, 0, 0, 0, VietnamOffset);
        var endVn = new DateTimeOffset(vietnamNow.Year + 1, 1, 1, 0, 0, 0, VietnamOffset);
        return (startVn.ToUniversalTime(), endVn.ToUniversalTime());
    }

    /// <summary>
    /// GAP-P5-09: automatic care follow-up scheduled 1 calendar month after reward issuance via injected IClock.
    /// </summary>
    public static DateTimeOffset ComputeFollowUpAtUtc(DateTimeOffset rewardedAtUtc) =>
        rewardedAtUtc.ToUniversalTime().AddMonths(1);

    /// <summary>
    /// BR-MKT-05 &amp; GAP-P5-09: 3-point self-referral check on customerId, contact_phone, and receiver_phone.
    /// </summary>
    public static bool IsSelfReferral(
        Guid referrerCustomerId,
        string? referrerPhoneE164,
        Guid? buyerCustomerId,
        string? buyerProfilePhoneE164,
        string? contactPhoneE164,
        string? receiverPhoneE164)
    {
        if (buyerCustomerId is { } cid && cid == referrerCustomerId)
        {
            return true;
        }

        if (string.IsNullOrWhiteSpace(referrerPhoneE164))
        {
            return false;
        }

        return string.Equals(referrerPhoneE164, buyerProfilePhoneE164, StringComparison.Ordinal)
            || string.Equals(referrerPhoneE164, contactPhoneE164, StringComparison.Ordinal)
            || string.Equals(referrerPhoneE164, receiverPhoneE164, StringComparison.Ordinal);
    }

    /// <summary>
    /// BR-MKT-05: referee must have no delivered orders, had_legacy_purchase = false,
    /// origin != 'legacy_import', and no prior referral row.
    /// </summary>
    public static bool IsEligibleReferee(
        string? origin,
        bool hadLegacyPurchase,
        int deliveredOrdersCount,
        bool hasPriorReferral) =>
        !string.Equals(origin, "legacy_import", StringComparison.Ordinal)
        && !hadLegacyPurchase
        && deliveredOrdersCount == 0
        && !hasPriorReferral;

    /// <summary>
    /// Mask referee full name for customer-facing /api/v1/account/referral (zero PII leakage).
    /// Example: "Nguyễn Văn Minh" -> "Nguyễn V. M.".
    /// </summary>
    public static string AbbreviateCustomerName(string? fullName)
    {
        if (string.IsNullOrWhiteSpace(fullName))
        {
            return "Bạn bè";
        }

        var parts = fullName.Trim().Split(' ', StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length == 0)
        {
            return "Bạn bè";
        }

        if (parts.Length == 1)
        {
            var single = parts[0];
            return single.Length <= 1 ? single + "." : single[..1] + ".";
        }

        var abbreviated = new string[parts.Length];
        abbreviated[0] = parts[0];
        for (var i = 1; i < parts.Length; i++)
        {
            abbreviated[i] = parts[i][..1].ToUpperInvariant() + ".";
        }

        return string.Join(' ', abbreviated);
    }

    [GeneratedRegex("^[A-Z0-9]{6,10}$", RegexOptions.CultureInvariant)]
    private static partial Regex CodePattern();
}
