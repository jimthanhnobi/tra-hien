using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using TeaPremium.Application.Notifications;
using TeaPremium.Application.Seo;
using TeaPremium.Application.Time;
using TeaPremium.Infrastructure.Content;
using TeaPremium.Infrastructure.Media;
using TeaPremium.Infrastructure.Notifications;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Jobs;

/// <summary>
/// BR-SEO-60:
/// - Nightly SEO Audit at/after 02:30 Asia/Ho_Chi_Minh (at most once per Vietnam calendar date),
///   refreshing SeoAuditSnapshotCache without creating extra DB tables.
/// - Weekly Monday 08:00 Asia/Ho_Chi_Minh Telegram summary (0 PII: counts + grouped rule codes only),
///   deduplicated via notification_logs + outbox_messages against Monday deterministic RefId.
/// </summary>
public sealed class SeoAuditJob(
    IServiceScopeFactory scopeFactory,
    IConfiguration configuration,
    TimeProvider timeProvider,
    IClock clock,
    MediaStorageOptions media,
    SeoAuditSnapshotCache cache,
    NotificationOptions notificationOptions,
    ILogger<SeoAuditJob> logger)
    : PeriodicJob(JobName, PollInterval, scopeFactory, configuration, timeProvider, logger)
{
    public const string JobName = "SeoAudit";
    public static readonly TimeSpan PollInterval = TimeSpan.FromMinutes(15);
    public static readonly TimeOnly NightlyAuditVietnamTime = new(2, 30);
    public static readonly TimeOnly WeeklyTelegramVietnamTime = new(8, 0);

    private readonly IConfiguration _configuration = configuration;
    private readonly Lock _gate = new();
    private DateOnly? _lastAuditVietnamDate;
    private DateOnly? _lastWeeklyTelegramDate;

    private SeoAuditReport? _pendingReport;
    private DateOnly? _pendingAuditDate;
    private DateOnly? _pendingWeeklyDate;

    protected override async Task ExecuteJobAsync(AppDbContext db, CancellationToken cancellationToken)
    {
        _pendingReport = null;
        _pendingAuditDate = null;
        _pendingWeeklyDate = null;

        var now = clock.UtcNow;
        var vietnamDate = BusinessCalendar.ToVietnamDate(now);

        DateOnly? lastAuditDate;
        DateOnly? lastWeeklyDate;
        lock (_gate)
        {
            lastAuditDate = _lastAuditVietnamDate;
            lastWeeklyDate = _lastWeeklyTelegramDate;
        }

        var auditDue = now >= BusinessCalendar.ToUtc(vietnamDate, NightlyAuditVietnamTime)
            && lastAuditDate != vietnamDate;

        var weeklyDue = vietnamDate.DayOfWeek == DayOfWeek.Monday
            && now >= BusinessCalendar.ToUtc(vietnamDate, WeeklyTelegramVietnamTime)
            && lastWeeklyDate != vietnamDate;

        if (!auditDue && !weeklyDue)
        {
            return;
        }

        SeoAuditReport? report = cache.Current;
        var needFreshAudit = auditDue || report is null || BusinessCalendar.ToVietnamDate(report.RanAt) != vietnamDate;
        if (needFreshAudit)
        {
            report = await cache.RunExclusiveAsync(
                ct => SeoAuditService.RunAuditFromContextAsync(db, clock, _configuration, media, ct), cancellationToken);
            _pendingReport = report;
            _pendingAuditDate = vietnamDate;
        }

        if (!weeklyDue || report is null)
        {
            return;
        }

        if (!notificationOptions.IsTelegramConfigured)
        {
            return;
        }

        var telegram = await NotificationSettingsReader.ReadTelegramAsync(db, cancellationToken);
        if (!telegram.IsEnabled)
        {
            return;
        }

        var weeklyRefId = NotificationContracts.SeoAuditWeeklyRefId(vietnamDate);
        var alreadySent = await db.NotificationLogs.AsNoTracking()
            .AnyAsync(x => x.RefType == NotificationRefTypes.SeoAuditWeekly
                        && x.RefId == weeklyRefId
                        && x.Channel == NotificationChannels.Telegram
                        && x.Template == NotificationTemplateNames.SeoAuditWeeklyShop
                        && x.Status == "sent", cancellationToken);
        if (alreadySent)
        {
            _pendingWeeklyDate = vietnamDate;
            return;
        }

        var dayStartUtc = BusinessCalendar.ToUtc(vietnamDate, TimeOnly.MinValue).UtcDateTime;
        var nextDayStartUtc = BusinessCalendar.ToUtc(vietnamDate.AddDays(1), TimeOnly.MinValue).UtcDateTime;
        var todaysPayloads = await db.OutboxMessages.AsNoTracking()
            .Where(x => x.Type == NotificationContracts.DeliveryMessageType
                     && x.OccurredAt >= dayStartUtc
                     && x.OccurredAt < nextDayStartUtc)
            .Select(x => x.Payload)
            .ToListAsync(cancellationToken);

        if (todaysPayloads.Any(p => NotificationDeliveryPayload.TryParse(p, out var existing)
                && existing.Channel == NotificationChannels.Telegram
                && existing.Template == NotificationTemplateNames.SeoAuditWeeklyShop
                && existing.RefType == NotificationRefTypes.SeoAuditWeekly
                && existing.RefId == weeklyRefId))
        {
            _pendingWeeklyDate = vietnamDate;
            return;
        }

        var model = new SeoAuditWeeklySummaryModel(
            vietnamDate,
            report.Summary.AuditedPages,
            report.Summary.TotalErrors,
            report.Summary.TotalWarnings,
            report.Summary.ErrorsByCode,
            report.Summary.WarningsByCode);

        var html = NotificationTemplates.RenderSeoAuditWeeklyShop(model, notificationOptions.AdminBaseUrl);
        var recipientHash = NotificationContracts.HashRecipient(telegram.ChatId!);

        var delivery = new NotificationDeliveryPayload(
            NotificationChannels.Telegram,
            NotificationTemplateNames.SeoAuditWeeklyShop,
            NotificationRefTypes.SeoAuditWeekly,
            weeklyRefId,
            recipientHash,
            Subject: null,
            TextBody: html,
            HtmlBody: html);

        var occurredAt = now.UtcDateTime;
        db.OutboxMessages.Add(new OutboxMessage
        {
            Id = Guid.CreateVersion7(),
            Type = NotificationContracts.DeliveryMessageType,
            Payload = NotificationDeliveryPayload.Serialize(delivery),
            OccurredAt = occurredAt,
            AvailableAt = occurredAt,
            Attempts = 0,
            Status = "pending"
        });

        _pendingWeeklyDate = vietnamDate;
    }

    protected override void OnJobCommitted()
    {
        if (_pendingReport is { } report)
        {
            cache.Update(report);
            _pendingReport = null;
        }

        lock (_gate)
        {
            if (_pendingAuditDate is { } auditDate)
            {
                _lastAuditVietnamDate = auditDate;
                _pendingAuditDate = null;
            }

            if (_pendingWeeklyDate is { } weeklyDate)
            {
                _lastWeeklyTelegramDate = weeklyDate;
                _pendingWeeklyDate = null;
            }
        }
    }
}
