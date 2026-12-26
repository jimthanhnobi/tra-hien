using System.Text.Json;
using TeaPremium.Application.Time;

namespace TeaPremium.Application.Retention;

public sealed class DataRetentionOptions
{
    public const string SectionName = "DataRetention";

    /// <summary>
    /// Fail-closed deployment gate (BR-CRM-12 / GAP-P301-01).
    /// Defaults to false (dry-run mode, 0 deletes) until operational and legal retention sign-off is granted.
    /// </summary>
    public bool DeletionEnabled { get; set; }
}

public sealed record DataRetentionSettings(
    int CartsDays,
    int NotificationLogsDays,
    int AbandonedUploadHours,
    int WebVitalsDays = DataRetentionSettings.DefaultWebVitalsDays,
    int LinkClicksDays = DataRetentionSettings.DefaultLinkClicksDays)
{
    public const int DefaultCartsDays = 30;
    public const int DefaultNotificationLogsDays = 180;
    public const int DefaultAbandonedUploadHours = 24;
    public const int DefaultWebVitalsDays = 30;
    public const int DefaultLinkClicksDays = 400;

    public static DataRetentionSettings FromRaw(IReadOnlyDictionary<string, string> values)
        => new(
            ParsePositiveInt(values, "retention.carts_days", DefaultCartsDays),
            ParsePositiveInt(values, "retention.notification_logs_days", DefaultNotificationLogsDays),
            ParsePositiveInt(values, "retention.abandoned_upload_hours", DefaultAbandonedUploadHours),
            ParsePositiveInt(values, "retention.web_vitals_days", DefaultWebVitalsDays),
            ParsePositiveInt(values, "retention.link_clicks_days", DefaultLinkClicksDays));

    private static int ParsePositiveInt(IReadOnlyDictionary<string, string> values, string key, int fallback)
    {
        if (!values.TryGetValue(key, out var raw) || string.IsNullOrWhiteSpace(raw))
        {
            return fallback;
        }

        try
        {
            using var doc = JsonDocument.Parse(raw);
            if (doc.RootElement.ValueKind == JsonValueKind.Number
                && doc.RootElement.TryGetInt32(out var parsed)
                && parsed >= 1)
            {
                return parsed;
            }
        }
        catch (JsonException)
        {
            // Fall back safely to default retention window if an unexpected value is encountered.
        }

        return fallback;
    }
}

public static class DataRetentionSchedule
{
    public static readonly TimeOnly ScheduledVietnamTime = new(3, 0);

    public static bool IsDueForVietnamDate(DateTimeOffset utcNow, out DateOnly vietnamDate)
    {
        vietnamDate = BusinessCalendar.ToVietnamDate(utcNow);
        return utcNow >= BusinessCalendar.ToUtc(vietnamDate, ScheduledVietnamTime);
    }
}

public sealed record DataRetentionRunSummary(
    DateOnly VietnamDate,
    bool DeletionEnabled,
    int CartsDays,
    int NotificationLogsDays,
    int AbandonedUploadHours,
    int WebVitalsDays,
    int EligibleCarts,
    int EligibleNotificationLogs,
    int EligibleExpiredUploadSessions,
    int EligibleWebVitalsSamples,
    int DeletedCarts,
    int DeletedNotificationLogs,
    int DeletedExpiredUploadSessions,
    int DeletedWebVitalsSamples,
    int LinkClicksDays = DataRetentionSettings.DefaultLinkClicksDays,
    int EligibleLinkClicks = 0,
    int DeletedLinkClicks = 0,
    int EligibleOutboxMessages = 0,
    int DeletedOutboxMessages = 0);
