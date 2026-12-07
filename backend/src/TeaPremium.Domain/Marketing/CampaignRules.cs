using System.Text.RegularExpressions;

namespace TeaPremium.Domain.Marketing;

/// <summary>
/// P5-02 (FR-MKT-01/02, BR-MKT-01/02, BR-CRM-09/10, AC-P5-01, GAP-P5-07, GAP-P5-12):
/// Pure domain validation, state machine, Consent Gate eligibility evaluation, and G17 merge priority rules.
/// </summary>
public static partial class CampaignRules
{
    public const int MaxNameLength = 200;
    public const int MaxMessageTemplateLength = 4000;
    public const int CareCooldownDays = 180;
    public const int DefaultMinDaysBetweenMessages = 14;
    public const int MaxPreviewSampleSize = 20;
    public const int MaxFilterItems = 100;
    public const int MaxProductsPerCampaign = 200;
    public const string MinDaysBetweenMessagesSettingKey = "marketing.min_days_between_messages";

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

    [GeneratedRegex("^[a-z0-9-]{3,40}$", RegexOptions.CultureInvariant)]
    private static partial Regex CodePattern();
}
