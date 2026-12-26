using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using TeaPremium.Application.Notifications;
using TeaPremium.Application.Retention;
using TeaPremium.Application.Time;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Jobs;

/// <summary>
/// BR-CRM-12 / 02-architecture.md §5.5 / GAP-P301-01:
/// Runs daily at/after 03:00 Asia/Ho_Chi_Minh under PeriodicJob advisory lock and JobExecutionGuard.
/// Defaults to fail-closed dry-run (DataRetention:DeletionEnabled = false) with 0 DELETE and zero-PII JSON logging.
/// When enabled, deletes in bounded tracked batches (&lt;= 500) using RemoveRange:
/// expired sales.carts, aged platform.notification_logs with the finished platform.outbox_messages of the same age,
/// and aged media.upload_sessions in status='expired'.
/// </summary>
public sealed partial class DataRetentionJob(
    IServiceScopeFactory scopeFactory,
    IConfiguration configuration,
    TimeProvider timeProvider,
    IClock clock,
    IOptionsMonitor<DataRetentionOptions> optionsMonitor,
    ILogger<DataRetentionJob> logger)
    : PeriodicJob(JobName, PollInterval, scopeFactory, configuration, timeProvider, logger)
{
    public const string JobName = "DataRetention";
    public const string DryRunCompletionMessageType = "DataRetentionDryRunCompleted";
    public const string DeletionCompletionMessageType = "DataRetentionDeletionCompleted";
    public const int BatchSize = 500;
    public static readonly TimeSpan PollInterval = TimeSpan.FromMinutes(5);

    private DataRetentionRunSummary? _pendingSummary;
    public DataRetentionRunSummary? LastCommittedSummary { get; private set; }

    protected override async Task ExecuteJobAsync(AppDbContext db, CancellationToken cancellationToken)
    {
        _pendingSummary = null;

        var now = clock.UtcNow;
        if (!DataRetentionSchedule.IsDueForVietnamDate(now, out var vietnamDate))
        {
            return;
        }

        var deletionEnabled = optionsMonitor.CurrentValue.DeletionEnabled;
        var dayStartUtc = BusinessCalendar.ToUtc(vietnamDate, TimeOnly.MinValue).UtcDateTime;
        var dayEndUtc = BusinessCalendar.ToUtc(vietnamDate.AddDays(1), TimeOnly.MinValue).UtcDateTime;

        var alreadyCompleted = deletionEnabled
            ? await db.OutboxMessages.AnyAsync(x => x.Type == DeletionCompletionMessageType
                    && x.Status == "processed"
                    && x.OccurredAt >= dayStartUtc
                    && x.OccurredAt < dayEndUtc, cancellationToken)
            : await db.OutboxMessages.AnyAsync(x => (x.Type == DryRunCompletionMessageType || x.Type == DeletionCompletionMessageType)
                    && x.Status == "processed"
                    && x.OccurredAt >= dayStartUtc
                    && x.OccurredAt < dayEndUtc, cancellationToken);

        if (alreadyCompleted)
        {
            return;
        }

        var rawSettings = await db.Settings.AsNoTracking()
            .Where(x => x.Key == "retention.carts_days"
                || x.Key == "retention.notification_logs_days"
                || x.Key == "retention.abandoned_upload_hours"
                || x.Key == "retention.web_vitals_days"
                || x.Key == "retention.link_clicks_days")
            .ToDictionaryAsync(x => x.Key, x => x.Value, StringComparer.Ordinal, cancellationToken);

        var retention = DataRetentionSettings.FromRaw(rawSettings);
        var nowUtc = now.UtcDateTime;
        var cartsCutoffUtc = nowUtc - TimeSpan.FromDays(retention.CartsDays);
        var notificationLogsCutoffUtc = nowUtc - TimeSpan.FromDays(retention.NotificationLogsDays);
        var expiredUploadsCutoffUtc = nowUtc - TimeSpan.FromHours(retention.AbandonedUploadHours);
        var webVitalsCutoffUtc = nowUtc - TimeSpan.FromDays(retention.WebVitalsDays);
        var linkClicksCutoffUtc = nowUtc - TimeSpan.FromDays(retention.LinkClicksDays);

        var eligibleCarts = await db.Set<Persistence.Cart>().AsNoTracking()
            .CountAsync(c => c.ExpiresAt < nowUtc || c.UpdatedAt < cartsCutoffUtc, cancellationToken);

        var eligibleNotificationLogs = await db.NotificationLogs.AsNoTracking()
            .CountAsync(n => n.CreatedAt < notificationLogsCutoffUtc, cancellationToken);

        var eligibleExpiredUploads = await db.Set<UploadSession>().AsNoTracking()
            .CountAsync(u => u.Status == "expired" && u.CreatedAt < expiredUploadsCutoffUtc, cancellationToken);

        var eligibleWebVitals = await db.WebVitalsSamples.AsNoTracking()
            .CountAsync(v => v.RecordedAt < webVitalsCutoffUtc, cancellationToken);

        var eligibleOutboxMessages = await ExpiredOutboxMessages(db, notificationLogsCutoffUtc).AsNoTracking()
            .CountAsync(cancellationToken);

        var eligibleLinkClicks = await db.Set<LinkClick>().AsNoTracking()
            .CountAsync(c => c.ClickedAt < linkClicksCutoffUtc, cancellationToken);

        var deletedCarts = 0;
        var deletedNotificationLogs = 0;
        var deletedExpiredUploads = 0;
        var deletedWebVitals = 0;
        var deletedLinkClicks = 0;
        var deletedOutboxMessages = 0;

        if (deletionEnabled)
        {
            deletedCarts = await DeleteExpiredCartsAsync(db, nowUtc, cartsCutoffUtc, cancellationToken);
            deletedNotificationLogs = await DeleteExpiredNotificationLogsAsync(db, notificationLogsCutoffUtc, cancellationToken);
            deletedExpiredUploads = await DeleteExpiredUploadSessionsAsync(db, expiredUploadsCutoffUtc, cancellationToken);
            deletedWebVitals = await DeleteExpiredWebVitalsSamplesAsync(db, webVitalsCutoffUtc, cancellationToken);
            deletedLinkClicks = await DeleteExpiredLinkClicksAsync(db, linkClicksCutoffUtc, cancellationToken);
            deletedOutboxMessages = await DeleteExpiredOutboxMessagesAsync(db, notificationLogsCutoffUtc, cancellationToken);
        }

        db.OutboxMessages.Add(new OutboxMessage
        {
            Id = Guid.CreateVersion7(),
            Type = deletionEnabled ? DeletionCompletionMessageType : DryRunCompletionMessageType,
            OccurredAt = nowUtc,
            AvailableAt = nowUtc,
            ProcessedAt = nowUtc,
            Status = "processed"
        });

        _pendingSummary = new DataRetentionRunSummary(
            vietnamDate,
            deletionEnabled,
            retention.CartsDays,
            retention.NotificationLogsDays,
            retention.AbandonedUploadHours,
            retention.WebVitalsDays,
            eligibleCarts,
            eligibleNotificationLogs,
            eligibleExpiredUploads,
            eligibleWebVitals,
            deletedCarts,
            deletedNotificationLogs,
            deletedExpiredUploads,
            deletedWebVitals,
            retention.LinkClicksDays,
            eligibleLinkClicks,
            deletedLinkClicks,
            eligibleOutboxMessages,
            deletedOutboxMessages);
    }

    protected override void OnJobCommitted()
    {
        if (_pendingSummary is { } summary)
        {
            _pendingSummary = null;
            LastCommittedSummary = summary;
            LogCompleted(
                logger,
                summary.VietnamDate,
                summary.DeletionEnabled ? "delete" : "dry_run",
                summary.CartsDays,
                summary.NotificationLogsDays,
                summary.AbandonedUploadHours,
                summary.WebVitalsDays,
                summary.LinkClicksDays,
                summary.EligibleCarts,
                summary.EligibleNotificationLogs,
                summary.EligibleExpiredUploadSessions,
                summary.EligibleWebVitalsSamples,
                summary.EligibleLinkClicks,
                summary.DeletedCarts,
                summary.DeletedNotificationLogs,
                summary.DeletedExpiredUploadSessions,
                summary.DeletedWebVitalsSamples,
                summary.DeletedLinkClicks,
                summary.EligibleOutboxMessages,
                summary.DeletedOutboxMessages);
        }
    }

    private static async Task<int> DeleteExpiredCartsAsync(
        AppDbContext db,
        DateTime nowUtc,
        DateTime cartsCutoffUtc,
        CancellationToken cancellationToken)
    {
        var total = 0;
        while (true)
        {
            var batch = await db.Set<Persistence.Cart>()
                .Where(c => c.ExpiresAt < nowUtc || c.UpdatedAt < cartsCutoffUtc)
                .OrderBy(c => c.ExpiresAt)
                .ThenBy(c => c.Id)
                .Take(BatchSize)
                .ToListAsync(cancellationToken);

            if (batch.Count == 0)
            {
                break;
            }

            db.Set<Persistence.Cart>().RemoveRange(batch);
            await db.SaveChangesAsync(cancellationToken);
            db.ChangeTracker.Clear();
            total += batch.Count;
        }

        return total;
    }

    private static async Task<int> DeleteExpiredNotificationLogsAsync(
        AppDbContext db,
        DateTime cutoffUtc,
        CancellationToken cancellationToken)
    {
        var total = 0;
        while (true)
        {
            var batch = await db.NotificationLogs
                .Where(n => n.CreatedAt < cutoffUtc)
                .OrderBy(n => n.CreatedAt)
                .ThenBy(n => n.Id)
                .Take(BatchSize)
                .ToListAsync(cancellationToken);

            if (batch.Count == 0)
            {
                break;
            }

            db.NotificationLogs.RemoveRange(batch);
            await db.SaveChangesAsync(cancellationToken);
            db.ChangeTracker.Clear();
            total += batch.Count;
        }

        return total;
    }

    private static async Task<int> DeleteExpiredUploadSessionsAsync(
        AppDbContext db,
        DateTime cutoffUtc,
        CancellationToken cancellationToken)
    {
        var total = 0;
        while (true)
        {
            var batch = await db.Set<UploadSession>()
                .Where(u => u.Status == "expired" && u.CreatedAt < cutoffUtc)
                .OrderBy(u => u.CreatedAt)
                .ThenBy(u => u.Id)
                .Take(BatchSize)
                .ToListAsync(cancellationToken);

            if (batch.Count == 0)
            {
                break;
            }

            db.Set<UploadSession>().RemoveRange(batch);
            await db.SaveChangesAsync(cancellationToken);
            db.ChangeTracker.Clear();
            total += batch.Count;
        }

        return total;
    }

    private static async Task<int> DeleteExpiredWebVitalsSamplesAsync(
        AppDbContext db,
        DateTime cutoffUtc,
        CancellationToken cancellationToken)
    {
        var total = 0;
        while (true)
        {
            var batch = await db.WebVitalsSamples
                .Where(v => v.RecordedAt < cutoffUtc)
                .OrderBy(v => v.RecordedAt)
                .ThenBy(v => v.Id)
                .Take(BatchSize)
                .ToListAsync(cancellationToken);

            if (batch.Count == 0)
            {
                break;
            }

            db.WebVitalsSamples.RemoveRange(batch);
            await db.SaveChangesAsync(cancellationToken);
            db.ChangeTracker.Clear();
            total += batch.Count;
        }

        return total;
    }

    private static async Task<int> DeleteExpiredLinkClicksAsync(
        AppDbContext db,
        DateTime cutoffUtc,
        CancellationToken cancellationToken)
    {
        var total = 0;
        while (true)
        {
            var batch = await db.Set<LinkClick>()
                .Where(c => c.ClickedAt < cutoffUtc)
                .OrderBy(c => c.ClickedAt)
                .ThenBy(c => c.Id)
                .Take(BatchSize)
                .ToListAsync(cancellationToken);

            if (batch.Count == 0)
            {
                break;
            }

            db.Set<LinkClick>().RemoveRange(batch);
            await db.SaveChangesAsync(cancellationToken);
            db.ChangeTracker.Clear();
            total += batch.Count;
        }

        return total;
    }

    // Finished messages share the notification log window: a delivery keeps the recipient hash just as its log row does.
    // Other dead messages stay until somebody handles them, and one checkpoint row is a job's memory, not history.
    private static IQueryable<OutboxMessage> ExpiredOutboxMessages(AppDbContext db, DateTime cutoffUtc) =>
        db.OutboxMessages.Where(m => m.OccurredAt < cutoffUtc
            && m.Type != ActivateScheduledPricesJob.CheckpointMessageType
            && ((m.Status == "processed" && m.ProcessedAt < cutoffUtc)
                || (m.Status == "dead" && m.Type == NotificationContracts.DeliveryMessageType)));

    private static async Task<int> DeleteExpiredOutboxMessagesAsync(
        AppDbContext db,
        DateTime cutoffUtc,
        CancellationToken cancellationToken)
    {
        var total = 0;
        while (true)
        {
            var batch = await ExpiredOutboxMessages(db, cutoffUtc)
                .OrderBy(m => m.OccurredAt)
                .ThenBy(m => m.Id)
                .Take(BatchSize)
                .ToListAsync(cancellationToken);

            if (batch.Count == 0)
            {
                break;
            }

            db.OutboxMessages.RemoveRange(batch);
            await db.SaveChangesAsync(cancellationToken);
            db.ChangeTracker.Clear();
            total += batch.Count;
        }

        return total;
    }

    [LoggerMessage(
        EventId = 1,
        EventName = "DataRetentionCompleted",
        Level = LogLevel.Information,
        Message = "DataRetention completed for vietnamDate={VietnamDate} mode={Mode}: windows(cartsDays={CartsDays}, notificationLogsDays={NotificationLogsDays}, abandonedUploadHours={AbandonedUploadHours}, webVitalsDays={WebVitalsDays}, linkClicksDays={LinkClicksDays}) eligible(carts={EligibleCarts}, notificationLogs={EligibleNotificationLogs}, expiredUploadSessions={EligibleExpiredUploadSessions}, webVitalsSamples={EligibleWebVitalsSamples}, linkClicks={EligibleLinkClicks}, outboxMessages={EligibleOutboxMessages}) deleted(carts={DeletedCarts}, notificationLogs={DeletedNotificationLogs}, expiredUploadSessions={DeletedExpiredUploadSessions}, webVitalsSamples={DeletedWebVitalsSamples}, linkClicks={DeletedLinkClicks}, outboxMessages={DeletedOutboxMessages})")]
    private static partial void LogCompleted(
        ILogger logger,
        DateOnly vietnamDate,
        string mode,
        int cartsDays,
        int notificationLogsDays,
        int abandonedUploadHours,
        int webVitalsDays,
        int linkClicksDays,
        int eligibleCarts,
        int eligibleNotificationLogs,
        int eligibleExpiredUploadSessions,
        int eligibleWebVitalsSamples,
        int eligibleLinkClicks,
        int deletedCarts,
        int deletedNotificationLogs,
        int deletedExpiredUploadSessions,
        int deletedWebVitalsSamples,
        int deletedLinkClicks,
        int eligibleOutboxMessages,
        int deletedOutboxMessages);
}
