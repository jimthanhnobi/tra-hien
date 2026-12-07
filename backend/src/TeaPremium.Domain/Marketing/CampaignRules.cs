using System.Text;
using System.Text.RegularExpressions;
using TeaPremium.Domain.Crm;

namespace TeaPremium.Domain.Marketing;

/// <summary>
/// P5-02 / P5-03 (FR-MKT-01/02/03, BR-MKT-01/02/03, BR-CRM-07/09/10, AC-P5-01, DEC-17, GAP-P5-01/07/12):
/// Pure domain validation, state machine, Consent Gate eligibility evaluation, G17 merge priority,
/// 1-pass non-recursive message rendering, and safe Zalo URL normalization rules.
/// </summary>
public static partial class CampaignRules
{
    public const int MaxNameLength = 200;
    public const int MaxMessageTemplateLength = 4000;
    public const int MaxSkipReasonLength = 500;
    public const int CareCooldownDays = 180;
    public const int DefaultMinDaysBetweenMessages = 14;
    public const int MaxPreviewSampleSize = 20;
    public const int MaxFilterItems = 100;
    public const int MaxProductsPerCampaign = 200;
    public const string MinDaysBetweenMessagesSettingKey = "marketing.min_days_between_messages";
    public const string DefaultStoreBaseUrl = "https://shop.trahien.vn";

    public static readonly IReadOnlyList<string> Kinds =
    [
        "new_arrival",
        "promotion",
        "care",
        "reactivation",
        "content",
        "other"
    ];

    public static readonly IReadOnlyList<string> Channels =
    [
        "zalo_personal",
        "zalo_oa",
        "facebook",
        "google_ads",
        "sms",
        "email",
        "offline",
        "other"
    ];

    public static readonly IReadOnlyList<string> Statuses =
    [
        "draft",
        "active",
        "completed",
        "cancelled"
    ];

    public static readonly IReadOnlyList<string> RecipientStatuses =
    [
        "selected",
        "sent",
        "skipped"
    ];

    public static readonly IReadOnlyList<string> ExclusionReasons =
    [
        "merged",
        "erased",
        "do_not_contact",
        "already_in_campaign",
        "missing_contact_channel",
        "no_consent",
        "care_cooldown_180d",
        "recent_campaign_message"
    ];

    private static readonly HashSet<string> KindSet = new(Kinds, StringComparer.Ordinal);
    private static readonly HashSet<string> ChannelSet = new(Channels, StringComparer.Ordinal);
    private static readonly HashSet<string> StatusSet = new(Statuses, StringComparer.Ordinal);
    private static readonly HashSet<string> RecipientStatusSet = new(RecipientStatuses, StringComparer.Ordinal);

    public static bool IsValidCode(string? code)
        => !string.IsNullOrEmpty(code) && CodePattern().IsMatch(code);

    public static bool IsValidKind(string? kind)
        => kind is not null && KindSet.Contains(kind);

    public static bool IsValidChannel(string? channel)
        => channel is not null && ChannelSet.Contains(channel);

    public static bool IsValidStatus(string? status)
        => status is not null && StatusSet.Contains(status);

    public static bool IsValidRecipientStatus(string? status)
        => status is not null && RecipientStatusSet.Contains(status);

    public static bool IsTerminalStatus(string? status)
        => status is "completed" or "cancelled";

    public static bool CanAddRecipientsOrModifyProducts(string? status)
        => status is "draft" or "active";

    /// <summary>
    /// GAP-P5-12 (OWNER_APPROVED Option A):
    /// draft -> active | cancelled; active -> completed | cancelled; completed & cancelled are terminal.
    /// Same-status no-op is allowed for draft/active; terminal statuses cannot transition to any other status.
    /// </summary>
    public static bool CanTransitionStatus(string currentStatus, string nextStatus)
    {
        if (!IsValidStatus(currentStatus) || !IsValidStatus(nextStatus))
        {
            return false;
        }

        if (string.Equals(currentStatus, nextStatus, StringComparison.Ordinal))
        {
            return true;
        }

        return (currentStatus, nextStatus) switch
        {
            ("draft", "active") => true,
            ("draft", "cancelled") => true,
            ("active", "completed") => true,
            ("active", "cancelled") => true,
            _ => false
        };
    }

    public static bool AreDatesValid(DateTimeOffset? startsAt, DateTimeOffset? endsAt)
        => startsAt is null || endsAt is null || endsAt.Value >= startsAt.Value;

    public static bool TryNormalizeName(string? raw, out string normalized)
    {
        normalized = string.Empty;
        if (raw is null || raw.Contains('\0', StringComparison.Ordinal))
        {
            return false;
        }

        var trimmed = raw.Trim();
        if (trimmed.Length == 0 || trimmed.EnumerateRunes().Count() > MaxNameLength)
        {
            return false;
        }

        normalized = trimmed;
        return true;
    }

    public static bool TryNormalizeMessageTemplate(string? raw, out string? normalized)
    {
        normalized = null;
        if (raw is null)
        {
            return true;
        }

        if (raw.Contains('\0', StringComparison.Ordinal))
        {
            return false;
        }

        var trimmed = raw.Trim();
        if (trimmed.Length == 0)
        {
            return true;
        }

        if (trimmed.EnumerateRunes().Count() > MaxMessageTemplateLength)
        {
            return false;
        }

        normalized = trimmed;
        return true;
    }

    public static bool TryNormalizeLandingPath(string? raw, out string? normalized)
    {
        normalized = null;
        if (raw is null)
        {
            return true;
        }

        var trimmed = raw.Trim();
        if (trimmed.Length == 0)
        {
            return true;
        }

        if (!TrackingLinkRules.IsSafeInternalRedirectPath(trimmed))
        {
            return false;
        }

        normalized = trimmed;
        return true;
    }

    /// <summary>
    /// BR-MKT-01: verifies customer has a usable contact identifier for the campaign's channel.
    /// </summary>
    public static bool HasRequiredContactForChannel(
        string campaignChannel,
        string? phoneE164,
        string? zaloName,
        string? email) => campaignChannel switch
        {
            "zalo_personal" or "zalo_oa" => !string.IsNullOrWhiteSpace(phoneE164) || !string.IsNullOrWhiteSpace(zaloName),
            "sms" => !string.IsNullOrWhiteSpace(phoneE164),
            "email" => !string.IsNullOrWhiteSpace(email),
            _ => !string.IsNullOrWhiteSpace(phoneE164)
                 || !string.IsNullOrWhiteSpace(zaloName)
                 || !string.IsNullOrWhiteSpace(email)
        };

    /// <summary>
    /// BR-CRM-09 / BR-MKT-01 / AC-P5-01:
    /// Evaluates whether a single customer is eligible for the campaign or returns the highest-priority exclusion reason.
    /// </summary>
    public static string? EvaluateRecipientExclusionReason(
        string campaignKind,
        string campaignChannel,
        string contactStatus,
        bool isMerged,
        bool alreadyInCampaign,
        string? phoneE164,
        string? zaloName,
        string? email,
        IReadOnlyDictionary<(string Channel, string Purpose), string> consentsByChannelPurpose,
        bool receivedCareWithin180Days,
        bool receivedOtherCampaignWithinMinDays)
    {
        if (isMerged)
        {
            return "merged";
        }

        if (string.Equals(contactStatus, "erased", StringComparison.Ordinal))
        {
            return "erased";
        }

        if (!string.Equals(contactStatus, "active", StringComparison.Ordinal))
        {
            return "do_not_contact";
        }

        if (alreadyInCampaign)
        {
            return "already_in_campaign";
        }

        if (!HasRequiredContactForChannel(campaignChannel, phoneE164, zaloName, email))
        {
            return "missing_contact_channel";
        }

        if (!SatisfiesConsentGate(campaignKind, campaignChannel, consentsByChannelPurpose))
        {
            return "no_consent";
        }

        if (string.Equals(campaignKind, "care", StringComparison.Ordinal) && receivedCareWithin180Days)
        {
            return "care_cooldown_180d";
        }

        if (receivedOtherCampaignWithinMinDays)
        {
            return "recent_campaign_message";
        }

        return null;
    }

    /// <summary>
    /// BR-CRM-09 / AC-P5-01 Consent Gate:
    /// - new_arrival: requires granted (channel, marketing_new_products).
    /// - promotion: requires granted (channel, marketing_promotions).
    /// - reactivation / content / other (fail-closed): requires granted (channel, marketing_new_products OR marketing_promotions).
    /// - care: allowed for active customers without consent, UNLESS they explicitly revoked customer_care
    ///   or marketing_new_products on this channel (180-day cooldown checked separately).
    /// </summary>
    public static bool SatisfiesConsentGate(
        string campaignKind,
        string campaignChannel,
        IReadOnlyDictionary<(string Channel, string Purpose), string> consents)
    {
        bool IsGranted(string purpose)
            => consents.TryGetValue((campaignChannel, purpose), out var status)
               && string.Equals(status, "granted", StringComparison.Ordinal);

        bool IsRevoked(string purpose)
            => consents.TryGetValue((campaignChannel, purpose), out var status)
               && string.Equals(status, "revoked", StringComparison.Ordinal);

        return campaignKind switch
        {
            "new_arrival" => IsGranted("marketing_new_products"),
            "promotion" => IsGranted("marketing_promotions"),
            "care" => !IsRevoked("customer_care") && !IsRevoked("marketing_new_products"),
            _ => IsGranted("marketing_new_products") || IsGranted("marketing_promotions")
        };
    }

    /// <summary>
    /// GAP-P5-07 (G17 merge): sent (3) > selected (2) > skipped (1). Equal rank keeps surviving target A.
    /// </summary>
    public static int RecipientStatusPriority(string? status) => status switch
    {
        "sent" => 3,
        "selected" => 2,
        "skipped" => 1,
        _ => 0
    };

    public static bool TargetRecipientWinsOnMerge(string targetStatus, string sourceStatus)
        => RecipientStatusPriority(targetStatus) >= RecipientStatusPriority(sourceStatus);

    /// <summary>
    /// GAP-P5-01 / GAP-P5-12: manual send (mark-sent) and skip are allowed ONLY while campaign is active.
    /// </summary>
    public static bool CanSendOrSkipInCampaignStatus(string? status)
        => string.Equals(status, "active", StringComparison.Ordinal);

    /// <summary>
    /// BR-MKT-03 / GAP-P5-01: skip reason is required, trimmed, 1..500 valid Unicode scalar values.
    /// </summary>
    public static bool TryNormalizeSkipReason(string? raw, out string normalized)
    {
        normalized = string.Empty;
        if (string.IsNullOrWhiteSpace(raw) || !CustomerRules.IsValidPostgresText(raw))
        {
            return false;
        }

        var trimmed = raw.Trim();
        var runeCount = 0;
        foreach (var _ in trimmed.EnumerateRunes())
        {
            runeCount++;
            if (runeCount > MaxSkipReasonLength)
            {
                return false;
            }
        }

        if (runeCount == 0)
        {
            return false;
        }

        normalized = trimmed;
        return true;
    }

    /// <summary>
    /// BR-MKT-02: builds canonical full tracking URL https://shop.&lt;domain&gt;/r/{code}.
    /// </summary>
    public static string BuildTrackingUrl(string? storeBaseUrl, string trackingCode)
    {
        var baseUrl = string.IsNullOrWhiteSpace(storeBaseUrl)
            ? DefaultStoreBaseUrl
            : storeBaseUrl.Trim().TrimEnd('/');
        return $"{baseUrl}/r/{trackingCode}";
    }

    /// <summary>
    /// GAP-P5-01 / DEC-17: builds https://zalo.me/0xxxxxxxxx ONLY when phone normalizes to a valid
    /// 10-digit Vietnamese mobile number (0[35789]xxxxxxxx); returns null otherwise (never emits broken links).
    /// </summary>
    public static string? BuildZaloUrl(string? rawPhone)
    {
        if (string.IsNullOrWhiteSpace(rawPhone)
            || !CustomerRules.TryNormalizePhone(rawPhone, out var e164)
            || string.IsNullOrEmpty(e164)
            || e164.Length != 12
            || !e164.StartsWith("+84", StringComparison.Ordinal))
        {
            return null;
        }

        return string.Concat("https://zalo.me/0", e164.AsSpan(3));
    }

    /// <summary>
    /// BR-MKT-02 / GAP-P5-01: strictly single-pass non-recursive template rendering for {ten}, {link}, {san_pham}.
    /// Prevents template injection (e.g. customer name containing "{link}" is never substituted a second time).
    /// </summary>
    public static string RenderMessageTemplate(
        string? messageTemplate,
        string? customerName,
        string? trackingUrl,
        IReadOnlyList<string>? productNames)
    {
        if (string.IsNullOrWhiteSpace(messageTemplate))
        {
            return string.Empty;
        }

        var safeName = customerName?.Trim() ?? string.Empty;
        var safeLink = trackingUrl?.Trim() ?? string.Empty;
        var safeProducts = productNames is { Count: > 0 }
            ? string.Join(", ", productNames.Where(n => !string.IsNullOrWhiteSpace(n)).Select(n => n.Trim()))
            : string.Empty;

        return TemplatePlaceholderPattern().Replace(messageTemplate, match => match.Value switch
        {
            "{ten}" => safeName,
            "{link}" => safeLink,
            "{san_pham}" => safeProducts,
            _ => match.Value
        });
    }

    /// <summary>
    /// Guarantees crm.interactions.content satisfies CHECK (length(content) BETWEEN 1 AND 4000) and valid Postgres UTF-8.
    /// </summary>
    public static string BuildInteractionContent(string? renderedMessage, string campaignCode, string trackingUrl)
    {
        var source = !string.IsNullOrWhiteSpace(renderedMessage)
            ? renderedMessage.Trim()
            : $"Gửi tin chiến dịch {campaignCode}: {trackingUrl}";

        var sb = new StringBuilder(Math.Min(source.Length, InteractionRules.MaxTextLength));
        var runeCount = 0;
        foreach (var rune in source.EnumerateRunes())
        {
            if (rune.Value == 0)
            {
                continue;
            }

            if (runeCount >= InteractionRules.MaxTextLength)
            {
                break;
            }

            sb.Append(rune.ToString());
            runeCount++;
        }

        var cleaned = sb.ToString().Trim();
        return cleaned.Length > 0 ? cleaned : $"Gửi tin chiến dịch {campaignCode}";
    }

    /// <summary>
    /// Maps marketing.campaigns.channel onto crm.interactions.channel CHECK values.
    /// </summary>
    public static string MapCampaignChannelToInteractionChannel(string campaignChannel) => campaignChannel switch
    {
        "zalo_personal" => "zalo_personal",
        "zalo_oa" => "zalo_oa",
        "facebook" => "facebook",
        "email" => "email",
        "offline" => "in_person",
        _ => "other"
    };

    [GeneratedRegex("^[a-z0-9-]{3,40}$", RegexOptions.CultureInvariant)]
    private static partial Regex CodePattern();

    [GeneratedRegex(@"\{(?:ten|link|san_pham)\}", RegexOptions.CultureInvariant)]
    private static partial Regex TemplatePlaceholderPattern();
}
