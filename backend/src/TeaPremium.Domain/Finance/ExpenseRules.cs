using System.Globalization;

namespace TeaPremium.Domain.Finance;

/// <summary>
/// Pure domain rules for finance.expenses (P4-01, GAP-P4-05/06/08, G03).
/// </summary>
public static class ExpenseRules
{
    public const int MutationWindowDays = 30;
    public const int MaxDescriptionRunes = 2000;
    public const int MaxSubcategoryRunes = 100;
    public const int MinYear = 2000;
    public const int MaxYear = 2100;

    public static readonly IReadOnlyList<string> Categories =
    [
        "marketing",
        "fixed",
        "packaging",
        "shipping_other",
        "payment_fee",
        "damage_other",
        "other"
    ];

    // GAP-P4-05 (OWNER_APPROVED Option A): exact 9-value application enum for finance.expenses.channel.
    public static readonly IReadOnlyList<string> Channels =
    [
        "web",
        "zalo_personal",
        "zalo_oa",
        "facebook",
        "google_ads",
        "sms",
        "email",
        "offline",
        "other"
    ];

    private static readonly HashSet<string> CategorySet = new(Categories, StringComparer.Ordinal);
    private static readonly HashSet<string> ChannelSet = new(Channels, StringComparer.Ordinal);

    public static bool IsValidCategory(string? value) =>
        value is not null && CategorySet.Contains(value);

    public static bool IsValidChannel(string? value) =>
        value is not null && ChannelSet.Contains(value);

    public static bool IsValidFixedDate(DateOnly incurredOn) => incurredOn.Day == 1;

    /// <summary>
    /// Mutation (PATCH/DELETE) is allowed only within <= 30 days from created_at (UTC).
    /// </summary>
    public static bool IsWithinMutationWindow(DateTimeOffset createdAtUtc, DateTimeOffset nowUtc) =>
        nowUtc - createdAtUtc <= TimeSpan.FromDays(MutationWindowDays);

    public static bool TryNormalizeDescription(string? raw, out string normalized)
    {
        normalized = string.Empty;
        if (raw is null || raw.Contains('\0', StringComparison.Ordinal))
            return false;

        var trimmed = raw.Trim();
        if (trimmed.Length == 0)
            return false;

        var runes = trimmed.EnumerateRunes().Count();
        if (runes is < 1 or > MaxDescriptionRunes)
            return false;

        normalized = trimmed;
        return true;
    }

    public static bool TryNormalizeSubcategory(string? raw, out string? normalized)
    {
        normalized = null;
        if (raw is null)
            return true;

        if (raw.Contains('\0', StringComparison.Ordinal))
            return false;

        var trimmed = raw.Trim();
        if (trimmed.Length == 0)
            return false;

        var runes = trimmed.EnumerateRunes().Count();
        if (runes is < 1 or > MaxSubcategoryRunes)
            return false;

        normalized = trimmed;
        return true;
    }

    public static bool TryParseMonth(string? raw, out DateOnly firstDayOfMonth, out string canonical)
    {
        firstDayOfMonth = default;
        canonical = string.Empty;
        if (string.IsNullOrEmpty(raw) || raw.Length != 7 || raw[4] != '-')
            return false;

        if (!int.TryParse(raw.AsSpan(0, 4), NumberStyles.None, CultureInfo.InvariantCulture, out var year)
            || !int.TryParse(raw.AsSpan(5, 2), NumberStyles.None, CultureInfo.InvariantCulture, out var month))
            return false;

        if (year is < MinYear or > MaxYear || month is < 1 or > 12)
            return false;

        firstDayOfMonth = new DateOnly(year, month, 1);
        canonical = $"{year:D4}-{month:D2}";
        return true;
    }
}
