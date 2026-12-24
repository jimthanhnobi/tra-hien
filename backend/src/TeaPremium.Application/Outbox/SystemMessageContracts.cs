using System.Text.Json.Serialization;
using FluentValidation;
using TeaPremium.Application.Notifications;
using TeaPremium.Application.Results;
using TeaPremium.Application.UseCases;

namespace TeaPremium.Application.Outbox;

public static class OutboxStatuses
{
    public const string Pending = "pending";
    public const string Dead = "dead";
}

/// <summary>What a notification is about: identifiers only, never the recipient or the text.</summary>
public sealed record SystemNotificationRef(string Channel, string Template, string RefType, Guid RefId);

[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record SystemOutboxMessageView(
    Guid Id,
    string Type,
    DateTimeOffset OccurredAt,
    DateTimeOffset AvailableAt,
    int Attempts,
    string Status,
    string? LastError,
    SystemNotificationRef? Notification);

[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record SystemOutboxPage(IReadOnlyList<SystemOutboxMessageView> Items, int Page, int PageSize, long TotalItems);

/// <summary>
/// <see cref="OutboxMessageId"/> and <see cref="OutboxStatus"/> are present only while the message behind this
/// row is still waiting (<c>pending</c>) or has stopped being retried (<c>dead</c>, can be resent).
/// </summary>
public sealed record SystemNotificationView(
    Guid Id,
    SystemNotificationRef Notification,
    string Status,
    string? Error,
    DateTimeOffset CreatedAt,
    DateTimeOffset? SentAt,
    Guid? OutboxMessageId,
    string? OutboxStatus);

[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record SystemNotificationPage(IReadOnlyList<SystemNotificationView> Items, int Page, int PageSize, long TotalItems);

public sealed record ListSystemOutbox(string Status, int Page, int PageSize) : IQuery<SystemOutboxPage>;

public sealed record ListSystemNotifications(string? Channel, string? Status, int Page, int PageSize) : IQuery<SystemNotificationPage>;

public sealed record RetrySystemOutboxMessage(Guid Id, Guid StaffId) : ICommand<SystemOutboxMessageView>;

public interface ISystemMessageStore
{
    Task<SystemOutboxPage> ListOutboxAsync(ListSystemOutbox query, CancellationToken ct);
    Task<SystemNotificationPage> ListNotificationsAsync(ListSystemNotifications query, CancellationToken ct);
    Task<Result<SystemOutboxMessageView>> RetryAsync(RetrySystemOutboxMessage command, CancellationToken ct);
}

public sealed class ListSystemOutboxValidator : AbstractValidator<ListSystemOutbox>
{
    public ListSystemOutboxValidator()
    {
        RuleFor(x => x.Status).Must(x => x is OutboxStatuses.Pending or OutboxStatuses.Dead);
        RuleFor(x => x.Page).InclusiveBetween(1, int.MaxValue / 100);
        RuleFor(x => x.PageSize).InclusiveBetween(1, 100);
    }
}

public sealed class ListSystemNotificationsValidator : AbstractValidator<ListSystemNotifications>
{
    public ListSystemNotificationsValidator()
    {
        RuleFor(x => x.Channel).Must(x => x is null or NotificationChannels.Email or NotificationChannels.Telegram);
        RuleFor(x => x.Status).Must(x => x is null or "queued" or "sent" or "failed");
        RuleFor(x => x.Page).InclusiveBetween(1, int.MaxValue / 100);
        RuleFor(x => x.PageSize).InclusiveBetween(1, 100);
    }
}

public sealed class RetrySystemOutboxMessageValidator : AbstractValidator<RetrySystemOutboxMessage>
{
    public RetrySystemOutboxMessageValidator()
    {
        RuleFor(x => x.Id).NotEmpty();
        RuleFor(x => x.StaffId).NotEmpty();
    }
}

public sealed class ListSystemOutboxHandler(ISystemMessageStore store) : IQueryHandler<ListSystemOutbox, SystemOutboxPage>
{
    public async Task<Result<SystemOutboxPage>> Handle(ListSystemOutbox query, CancellationToken cancellationToken)
        => Result.Success(await store.ListOutboxAsync(query, cancellationToken));
}

public sealed class ListSystemNotificationsHandler(ISystemMessageStore store)
    : IQueryHandler<ListSystemNotifications, SystemNotificationPage>
{
    public async Task<Result<SystemNotificationPage>> Handle(ListSystemNotifications query, CancellationToken cancellationToken)
        => Result.Success(await store.ListNotificationsAsync(query, cancellationToken));
}

public sealed class RetrySystemOutboxMessageHandler(ISystemMessageStore store)
    : ICommandHandler<RetrySystemOutboxMessage, SystemOutboxMessageView>
{
    public Task<Result<SystemOutboxMessageView>> Handle(RetrySystemOutboxMessage command, CancellationToken cancellationToken)
        => store.RetryAsync(command, cancellationToken);
}
