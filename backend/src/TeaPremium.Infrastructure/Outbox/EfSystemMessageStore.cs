using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using TeaPremium.Application.Notifications;
using TeaPremium.Application.Outbox;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Outbox;

public sealed partial class EfSystemMessageStore(AppDbContext db, IClock clock, ILogger<EfSystemMessageStore> logger)
    : ISystemMessageStore
{
    public async Task<SystemOutboxPage> ListOutboxAsync(ListSystemOutbox query, CancellationToken ct)
    {
        var messages = db.OutboxMessages.AsNoTracking().Where(x => x.Status == query.Status);
        var total = await messages.LongCountAsync(ct);
        var rows = await messages
            .OrderByDescending(x => x.OccurredAt).ThenByDescending(x => x.Id)
            .Skip((query.Page - 1) * query.PageSize).Take(query.PageSize)
            .ToArrayAsync(ct);
        return new(rows.Select(View).ToArray(), query.Page, query.PageSize, total);
    }

    public async Task<SystemNotificationPage> ListNotificationsAsync(ListSystemNotifications query, CancellationToken ct)
    {
        var logs = db.NotificationLogs.AsNoTracking();
        if (query.Channel is not null) logs = logs.Where(x => x.Channel == query.Channel);
        if (query.Status is not null) logs = logs.Where(x => x.Status == query.Status);
        var total = await logs.LongCountAsync(ct);
        var rows = await logs
            .OrderByDescending(x => x.CreatedAt).ThenByDescending(x => x.Id)
            .Skip((query.Page - 1) * query.PageSize).Take(query.PageSize)
            .ToArrayAsync(ct);

        var refIds = rows.Where(x => x.Status != "sent" && x.RefId is not null)
            .Select(x => x.RefId!.Value.ToString("D")).Distinct().ToArray();
        var open = new Dictionary<(string, string, string?, Guid?, string), OutboxMessage>();
        if (refIds.Length > 0)
        {
            var candidates = await db.OutboxMessages.FromSqlInterpolated($"""
                SELECT * FROM platform.outbox_messages
                WHERE type = {NotificationContracts.DeliveryMessageType}
                  AND status IN ('pending', 'dead')
                  AND payload->>'refId' = ANY({refIds})
                """).AsNoTracking().ToArrayAsync(ct);
            foreach (var message in candidates)
            {
                if (NotificationDeliveryPayload.TryParse(message.Payload, out var delivery))
                    open[(delivery.Channel, delivery.Template, delivery.RefType, delivery.RefId, delivery.RecipientHash)] = message;
            }
        }

        var items = rows.Select(x =>
        {
            var message = x.Status == "sent"
                ? null
                : open.GetValueOrDefault((x.Channel, x.Template, x.RefType, x.RefId, x.RecipientHash));
            return new SystemNotificationView(
                x.Id,
                new(x.Channel, x.Template, x.RefType ?? "", x.RefId ?? Guid.Empty),
                x.Status,
                SafeCode(x.Error),
                Utc(x.CreatedAt),
                x.SentAt is { } sentAt ? Utc(sentAt) : null,
                message?.Id,
                message?.Status);
        }).ToArray();
        return new(items, query.Page, query.PageSize, total);
    }

    public async Task<Result<SystemOutboxMessageView>> RetryAsync(RetrySystemOutboxMessage command, CancellationToken ct)
    {
        // The row lock and the dead -> pending transition make a repeated request a conflict, never a second send.
        var message = (await db.OutboxMessages.FromSqlInterpolated(
            $"SELECT * FROM platform.outbox_messages WHERE id = {command.Id} FOR UPDATE").ToListAsync(ct)).SingleOrDefault();
        if (message is null)
        {
            return Result.Failure<SystemOutboxMessageView>(new Error("not_found", "Không tìm thấy bản ghi.", ErrorType.NotFound));
        }

        if (message.Status != OutboxStatuses.Dead)
        {
            return Result.Failure<SystemOutboxMessageView>(new Error(
                "invalid_status_transition",
                message.Status == OutboxStatuses.Pending
                    ? "Bản ghi này đã được xếp hàng chờ xử lý."
                    : "Bản ghi này đã được xử lý xong.",
                ErrorType.Conflict));
        }

        message.Status = OutboxStatuses.Pending;
        message.Attempts = 0;
        message.AvailableAt = clock.UtcNow.UtcDateTime;
        message.LastError = null;
        await db.SaveChangesAsync(ct);
        LogRetried(logger, message.Id, message.Type, command.StaffId);
        return Result.Success(View(message));
    }

    private static SystemOutboxMessageView View(OutboxMessage message)
    {
        SystemNotificationRef? notification = null;
        if (message.Type == NotificationContracts.DeliveryMessageType
            && NotificationDeliveryPayload.TryParse(message.Payload, out var delivery))
        {
            notification = new(delivery.Channel, delivery.Template, delivery.RefType, delivery.RefId);
        }

        return new(message.Id, message.Type, Utc(message.OccurredAt), Utc(message.AvailableAt),
            message.Attempts, message.Status, SafeCode(message.LastError), notification);
    }

    private static DateTimeOffset Utc(DateTime value) => new(DateTime.SpecifyKind(value, DateTimeKind.Utc));

    // The worker stores fixed codes only. Anything else could be raw provider text, so it is not passed on.
    private static string? SafeCode(string? error)
        => error is null ? null : ErrorCode().IsMatch(error) ? error : "unknown";

    [GeneratedRegex("^[a-z][a-z0-9_]{0,63}$", RegexOptions.CultureInvariant)]
    private static partial Regex ErrorCode();

    [LoggerMessage(EventId = 1, EventName = "OutboxMessageRetried", Level = LogLevel.Information,
        Message = "Outbox message queued again: messageId={MessageId}, type={MessageType}, staffId={StaffId}")]
    private static partial void LogRetried(ILogger logger, Guid messageId, string messageType, Guid staffId);
}
