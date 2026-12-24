using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using TeaPremium.Application.Notifications;
using TeaPremium.Application.Outbox;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Orders;
using TeaPremium.Infrastructure.Marketing;
using TeaPremium.Infrastructure.Persistence;
using OrderRow = TeaPremium.Infrastructure.Persistence.Order;
using ShipmentRow = TeaPremium.Infrastructure.Persistence.Shipment;

namespace TeaPremium.Infrastructure.Notifications;

// Single-channel, single-recipient delivery consumer.
// Persists platform.notification_logs via an independent short scope + pg_advisory_xact_lock
// so failed attempts survive OutboxBatchProcessor savepoint rollbacks. SMTP acceptance can precede the sent log.
public sealed partial class NotificationDeliveryHandler(
    AppDbContext db,
    IServiceScopeFactory scopeFactory,
    IEnumerable<INotificationChannel> channels,
    NotificationOptions options,
    IClock clock,
    ILogger<NotificationDeliveryHandler> logger) : IOutboxHandler
{
    public string MessageType => NotificationContracts.DeliveryMessageType;

    public async Task HandleAsync(Guid messageId, string payload, CancellationToken cancellationToken)
    {
        if (!NotificationDeliveryPayload.TryParse(payload, out var delivery))
            throw new NotificationDeliveryException("invalid_notification_payload");

        var customer = delivery.CustomerOrder;
        var accountDelivery = delivery.CustomerAccount;
        var referralReward = delivery.ReferralReward;
        var reviewRequest = delivery.ReviewRequest;
        if (customer is not null
            && (messageId != NotificationContracts.CustomerOrderDeliveryId(delivery.RefId, delivery.Template)
                || !options.CanSendCustomerEmail(customer.OccurredAt, clock.UtcNow)))
        {
            LogSkippedRecipientDisabled(logger, messageId, delivery.Channel, delivery.Template, delivery.RefType, delivery.RefId);
            return;
        }

        if (!IsChannelConfigured(delivery.Channel))
        {
            LogSkippedUnconfigured(logger, messageId, delivery.Channel, delivery.Template, delivery.RefType, delivery.RefId);
            return;
        }

        var recipient = customer is not null
            ? await ResolveCustomerEmailAsync(delivery, cancellationToken)
            : accountDelivery is not null
                ? await ResolveCustomerAccountEmailAsync(delivery, accountDelivery, cancellationToken)
                : referralReward is not null
                    ? await ResolveReferralRewardEmailAsync(delivery, referralReward, cancellationToken)
                    : reviewRequest is not null
                        ? await ResolveReviewRequestEmailAsync(delivery, reviewRequest, cancellationToken)
                        : await ResolveRecipientAsync(delivery.Channel, delivery.RecipientHash, cancellationToken);
        if (recipient is null)
        {
            LogSkippedRecipientDisabled(logger, messageId, delivery.Channel, delivery.Template, delivery.RefType, delivery.RefId);
            return;
        }

        var channel = channels.SingleOrDefault(x => string.Equals(x.Code, delivery.Channel, StringComparison.Ordinal))
            ?? throw new NotificationDeliveryException("notification_channel_unavailable");

        var rendered = customer is not null
            ? await RenderCustomerEmailAsync(delivery, customer, cancellationToken)
            : accountDelivery is not null
                ? NotificationTemplates.RenderCustomerAccountEmail(delivery.Template, accountDelivery.ProtectedToken, options.StoreBaseUrl)
                : referralReward is not null
                    ? await RenderReferralRewardEmailAsync(referralReward, cancellationToken)
                    : reviewRequest is not null
                        ? await RenderReviewRequestEmailAsync(reviewRequest, cancellationToken)
                        : null;
        var (alreadySent, logId) = await BeginDeliveryLogAsync(delivery, cancellationToken);
        if (alreadySent)
        {
            LogSkippedAlreadySent(logger, messageId, delivery.Channel, delivery.Template, delivery.RefType, delivery.RefId, logId);
            return;
        }

        try
        {
            if (customer is not null || accountDelivery is not null || referralReward is not null || reviewRequest is not null)
            {
                // Perform the final read after the independent log transaction, immediately before SMTP.
                recipient = customer is not null
                    ? await ResolveCustomerEmailAsync(delivery, cancellationToken)
                    : accountDelivery is not null
                        ? await ResolveCustomerAccountEmailAsync(delivery, accountDelivery, cancellationToken)
                        : referralReward is not null
                            ? await ResolveReferralRewardEmailAsync(delivery, referralReward, cancellationToken)
                            : await ResolveReviewRequestEmailAsync(delivery, reviewRequest!, cancellationToken);
                if (recipient is null)
                {
                    await MarkFailedAsync(logId, "customer_delivery_suppressed");
                    LogSkippedRecipientDisabled(logger, messageId, delivery.Channel, delivery.Template, delivery.RefType, delivery.RefId);
                    return;
                }
            }

            var message = new NotificationMessage(
                delivery.Channel, delivery.Template, recipient,
                rendered?.Subject ?? delivery.Subject, rendered?.PlainText ?? delivery.TextBody,
                rendered?.Html ?? delivery.HtmlBody, delivery.RefType, delivery.RefId);
            await channel.SendAsync(message, cancellationToken);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            await MarkFailedAsync(logId, "delivery_cancelled");
            throw;
        }
        catch (NotificationDeliveryException ex)
        {
            await MarkFailedAsync(logId, ex.ErrorCode);
            LogDeliveryFailed(logger, messageId, delivery.Channel, delivery.Template, delivery.RefType, delivery.RefId, logId, ex.ErrorCode);
            throw;
        }
        catch (Exception)
        {
            const string safeCode = "notification_delivery_failed";
            await MarkFailedAsync(logId, safeCode);
            LogDeliveryFailed(logger, messageId, delivery.Channel, delivery.Template, delivery.RefType, delivery.RefId, logId, safeCode);
            throw new NotificationDeliveryException(safeCode);
        }

        await MarkSentAsync(logId);
        LogDeliverySent(logger, messageId, delivery.Channel, delivery.Template, delivery.RefType, delivery.RefId, logId);
    }

    private bool IsChannelConfigured(string channel) => channel switch
    {
        NotificationChannels.Telegram => options.IsTelegramConfigured,
        NotificationChannels.Email => options.IsSmtpConfigured,
        _ => false
    };

    private async Task<string?> ResolveCustomerEmailAsync(NotificationDeliveryPayload delivery, CancellationToken ct)
    {
        var orders = CustomerOrderEmailStep.EligibleOrders(db, delivery.RefId);
        if (delivery.Template == NotificationTemplateNames.PaymentReceivedCustomer)
            orders = orders.Where(order => order.PaymentStatus == OrderPaymentStatus.Paid);

        var email = await orders.Select(order => order.ContactEmail).SingleOrDefaultAsync(ct);
        return EmailSecurity.IsValidEmailAddress(email)
            && NotificationContracts.HashRecipient(NotificationContracts.NormalizeEmail(email!)) == delivery.RecipientHash
            ? email
            : null;
    }

    // GAP-P305-01: resolve live account email from crm.customer_accounts + crm.customers without CustomerEmailEnabledFromUtc gate.
    private async Task<string?> ResolveCustomerAccountEmailAsync(
        NotificationDeliveryPayload delivery,
        CustomerAccountDelivery accountDelivery,
        CancellationToken ct)
    {
        var email = await (
            from account in db.Set<CustomerAccount>().AsNoTracking()
            join customer in db.Set<Customer>().AsNoTracking() on account.CustomerId equals customer.Id
            where account.Id == accountDelivery.AccountId
                && account.Status == "active"
                && customer.ContactStatus != "erased"
                && customer.MergedIntoCustomerId == null
            select account.Email)
            .SingleOrDefaultAsync(ct);

        return EmailSecurity.IsValidEmailAddress(email)
            && NotificationContracts.HashRecipient(NotificationContracts.NormalizeEmail(email!)) == delivery.RecipientHash
            ? email
            : null;
    }

    // P5-05 / BR-MKT-07 / BR-PLT-03: resolve live referrer email from crm.customers (skip erased/merged/changed).
    private async Task<string?> ResolveReferralRewardEmailAsync(
        NotificationDeliveryPayload delivery,
        ReferralRewardDelivery reward,
        CancellationToken ct)
    {
        var email = await ReferralRewardRecipient.ReadEmailAsync(db, reward.ReferrerCustomerId, ct);
        return EmailSecurity.IsValidEmailAddress(email)
            && NotificationContracts.HashRecipient(NotificationContracts.NormalizeEmail(email!)) == delivery.RecipientHash
            ? email
            : null;
    }

    private async Task<RenderedCustomerEmail> RenderReferralRewardEmailAsync(
        ReferralRewardDelivery reward,
        CancellationToken ct)
    {
        var voucher = await db.Set<Voucher>().AsNoTracking()
            .Where(v => v.Id == reward.VoucherId)
            .Select(v => new
            {
                v.Code,
                v.DiscountType,
                v.DiscountValue,
                v.MaxDiscountVnd,
                v.MinOrderVnd,
                v.EndsAt
            })
            .SingleOrDefaultAsync(ct)
            ?? throw new NotificationDeliveryException("referral_reward_voucher_unavailable");

        return NotificationTemplates.RenderReferralRewardCustomer(
            voucher.Code,
            voucher.DiscountType,
            voucher.DiscountValue,
            voucher.MaxDiscountVnd,
            voucher.MinOrderVnd,
            new DateTimeOffset(DateTime.SpecifyKind(voucher.EndsAt, DateTimeKind.Utc)),
            options.StoreBaseUrl);
    }

    // P5-07 / BR-SEO-90 / GAP-P5-11: resolve live contact_email for eligible delivered web order line (skip returned/reviewed lines and customers who are not contactable).
    private async Task<string?> ResolveReviewRequestEmailAsync(
        NotificationDeliveryPayload delivery,
        ReviewRequestDelivery request,
        CancellationToken ct)
    {
        var email = await EligibleReviewLines(request).Select(x => x.ContactEmail).FirstOrDefaultAsync(ct);

        return EmailSecurity.IsValidEmailAddress(email)
            && NotificationContracts.HashRecipient(NotificationContracts.NormalizeEmail(email!)) == delivery.RecipientHash
            ? email
            : null;
    }

    private sealed class EligibleReviewLine
    {
        public Guid Id { get; init; }
        public string OrderCode { get; init; } = "";
        public string ProductName { get; init; } = "";
        public string? ContactEmail { get; init; }
    }

    private IQueryable<EligibleReviewLine> EligibleReviewLines(ReviewRequestDelivery request)
    {
        var lineIds = request.Items.Select(x => x.OrderLineId).ToArray();
        return from ol in db.Set<OrderLine>().AsNoTracking()
               join o in db.Set<OrderRow>().AsNoTracking() on ol.OrderId equals o.Id
               join c in db.Set<Customer>().AsNoTracking() on o.CustomerId equals c.Id
               where lineIds.Contains(ol.Id)
                   && o.Id == request.OrderId
                   && o.Origin == OrderOrigin.Web
                   && !o.IsBackfilled
                   && o.Status == OrderStatus.Delivered
                   && ol.ReturnedQuantity < ol.Quantity
                   && c.ContactStatus == "active"
                   && c.MergedIntoCustomerId == null
                   && !db.Set<ProductReview>().AsNoTracking().Any(r => r.OrderLineId == ol.Id)
               select new EligibleReviewLine
               {
                   Id = ol.Id,
                   OrderCode = o.Code,
                   ProductName = ol.ProductName,
                   ContactEmail = o.ContactEmail
               };
    }

    private async Task<RenderedCustomerEmail> RenderReviewRequestEmailAsync(
        ReviewRequestDelivery request,
        CancellationToken ct)
    {
        var rows = await EligibleReviewLines(request).ToDictionaryAsync(x => x.Id, ct);
        if (rows.Count == 0)
        {
            throw new NotificationDeliveryException("review_request_order_line_unavailable");
        }

        return NotificationTemplates.RenderReviewRequestCustomer(
            rows.Values.First().OrderCode,
            request.Items
                .Where(x => rows.ContainsKey(x.OrderLineId))
                .Select(x => new ReviewInvitationProduct(rows[x.OrderLineId].ProductName, x.ProtectedToken))
                .ToArray(),
            options.StoreBaseUrl);
    }

    private async Task<RenderedCustomerEmail> RenderCustomerEmailAsync(
        NotificationDeliveryPayload delivery, CustomerOrderDelivery customer, CancellationToken ct)
    {
        var order = await CustomerOrderEmailStep.EligibleOrders(db, delivery.RefId)
            .Select(row => new { row.Code, row.ShippedAt }).SingleAsync(ct);
        if (delivery.Template != NotificationTemplateNames.OrderShippedCustomer)
            return NotificationTemplates.RenderCustomerOrder(delivery.Template, order.Code, customer.PaymentExpired);

        // The original shipment and shipping transition persist the same timestamp in the same transaction.
        var shipment = await db.Set<ShipmentRow>().AsNoTracking()
            .Where(row => row.OrderId == delivery.RefId && row.Purpose == ShipmentPurpose.Order && row.CreatedAt == order.ShippedAt)
            .Select(row => new { row.CarrierName, row.TrackingCode }).SingleOrDefaultAsync(ct)
            ?? throw new NotificationDeliveryException("customer_order_shipment_unavailable");
        return NotificationTemplates.RenderCustomerOrder(delivery.Template, order.Code, customer.PaymentExpired,
            shipment.CarrierName, shipment.TrackingCode);
    }

    private async Task<string?> ResolveRecipientAsync(string channel, string recipientHash, CancellationToken ct)
    {
        if (channel == NotificationChannels.Telegram)
        {
            var telegram = await NotificationSettingsReader.ReadTelegramAsync(db, ct);
            if (!telegram.IsEnabled) return null;
            return string.Equals(NotificationContracts.HashRecipient(telegram.ChatId!), recipientHash, StringComparison.Ordinal)
                ? telegram.ChatId
                : null;
        }

        if (channel == NotificationChannels.Email)
        {
            var emails = await NotificationSettingsReader.ReadShopEmailsAsync(db, ct);
            foreach (var email in emails.Emails)
            {
                if (string.Equals(NotificationContracts.HashRecipient(NotificationContracts.NormalizeEmail(email)), recipientHash, StringComparison.Ordinal))
                    return email;
            }
        }

        return null;
    }

    private async Task<(bool AlreadySent, Guid LogId)> BeginDeliveryLogAsync(NotificationDeliveryPayload delivery, CancellationToken ct)
    {
        await using var scope = scopeFactory.CreateAsyncScope();
        var logDb = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        await using var tx = await logDb.Database.BeginTransactionAsync(ct);

        var lockKey = ComputeAdvisoryLockKey(delivery);
        await logDb.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock({lockKey})", ct);

        var existing = await logDb.NotificationLogs
            .Where(x => x.RefType == delivery.RefType
                     && x.RefId == delivery.RefId
                     && x.Channel == delivery.Channel
                     && x.Template == delivery.Template
                     && x.RecipientHash == delivery.RecipientHash)
            .OrderByDescending(x => x.CreatedAt)
            .FirstOrDefaultAsync(ct);

        if (existing is { Status: "sent" })
        {
            await tx.CommitAsync(ct);
            return (true, existing.Id);
        }

        if (existing is null)
        {
            existing = new NotificationLog
            {
                Id = Guid.CreateVersion7(),
                Channel = delivery.Channel,
                Template = delivery.Template,
                RecipientHash = delivery.RecipientHash,
                RefType = delivery.RefType,
                RefId = delivery.RefId,
                Status = "queued",
                Error = null,
                CreatedAt = clock.UtcNow.UtcDateTime,
                SentAt = null
            };
            logDb.NotificationLogs.Add(existing);
        }
        else
        {
            existing.Status = "queued";
            existing.Error = null;
        }

        await logDb.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return (false, existing.Id);
    }

    private async Task MarkSentAsync(Guid logId)
    {
        await using var scope = scopeFactory.CreateAsyncScope();
        var logDb = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var row = await logDb.NotificationLogs.SingleOrDefaultAsync(x => x.Id == logId, CancellationToken.None);
        if (row is null) return;
        row.Status = "sent";
        row.SentAt = clock.UtcNow.UtcDateTime;
        row.Error = null;
        await logDb.SaveChangesAsync(CancellationToken.None);
    }

    private async Task MarkFailedAsync(Guid logId, string safeErrorCode)
    {
        await using var scope = scopeFactory.CreateAsyncScope();
        var logDb = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var row = await logDb.NotificationLogs.SingleOrDefaultAsync(x => x.Id == logId, CancellationToken.None);
        if (row is null) return;
        row.Status = "failed";
        row.Error = safeErrorCode;
        await logDb.SaveChangesAsync(CancellationToken.None);
    }

    internal static long ComputeAdvisoryLockKey(NotificationDeliveryPayload delivery)
    {
        var input = $"TeaPremium.Notification:{delivery.Channel}:{delivery.Template}:{delivery.RefType}:{delivery.RefId:D}:{delivery.RecipientHash}";
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes(input));
        return BinaryPrimitives.ReadInt64BigEndian(bytes);
    }

    [LoggerMessage(EventId = 1, EventName = "NotificationDeliverySent", Level = LogLevel.Information,
        Message = "Notification sent: messageId={MessageId}, channel={Channel}, template={Template}, refType={RefType}, refId={RefId}, logId={LogId}")]
    private static partial void LogDeliverySent(ILogger logger, Guid messageId, string channel, string template, string refType, Guid refId, Guid logId);

    [LoggerMessage(EventId = 2, EventName = "NotificationDeliveryFailed", Level = LogLevel.Warning,
        Message = "Notification failed: messageId={MessageId}, channel={Channel}, template={Template}, refType={RefType}, refId={RefId}, logId={LogId}, errorCode={ErrorCode}")]
    private static partial void LogDeliveryFailed(ILogger logger, Guid messageId, string channel, string template, string refType, Guid refId, Guid logId, string errorCode);

    [LoggerMessage(EventId = 3, EventName = "NotificationDeliverySkippedAlreadySent", Level = LogLevel.Information,
        Message = "Notification already sent; skipping duplicate delivery: messageId={MessageId}, channel={Channel}, template={Template}, refType={RefType}, refId={RefId}, logId={LogId}")]
    private static partial void LogSkippedAlreadySent(ILogger logger, Guid messageId, string channel, string template, string refType, Guid refId, Guid logId);

    [LoggerMessage(EventId = 4, EventName = "NotificationDeliverySkippedUnconfigured", Level = LogLevel.Information,
        Message = "Notification channel not configured; completing as no-op: messageId={MessageId}, channel={Channel}, template={Template}, refType={RefType}, refId={RefId}")]
    private static partial void LogSkippedUnconfigured(ILogger logger, Guid messageId, string channel, string template, string refType, Guid refId);

    [LoggerMessage(EventId = 5, EventName = "NotificationDeliverySkippedRecipientDisabled", Level = LogLevel.Information,
        Message = "Notification recipient disabled or changed; completing as no-op: messageId={MessageId}, channel={Channel}, template={Template}, refType={RefType}, refId={RefId}")]
    private static partial void LogSkippedRecipientDisabled(ILogger logger, Guid messageId, string channel, string template, string refType, Guid refId);
}

// GAP-03 3A hooks for immediate Telegram alerts on active reconciliation mismatch and non-NotificationDelivery dead outbox.
public interface IOutboxDeadNotifier
{
    Task TryEnqueueAsync(AppDbContext db, OutboxMessage deadMessage, DateTime nowUtc, CancellationToken cancellationToken);
}

public interface IInventoryMismatchNotifier
{
    Task TryEnqueueAsync(AppDbContext db, Guid sourceMessageId, InventoryReconciliationAlertModel alert, CancellationToken cancellationToken);
}

/// <summary>Alerts the shop about a background job that keeps failing, at most once a Vietnam day for each job.</summary>
public interface IJobFailureNotifier
{
    /// <returns>False when no channel can carry the alert: Telegram is not configured or not enabled.</returns>
    Task<bool> TryEnqueueAsync(AppDbContext db, string jobName, int failures, string failureKind, CancellationToken cancellationToken);
}

public sealed class TechnicalAlertNotifier(NotificationOptions options, IClock clock)
    : IOutboxDeadNotifier, IInventoryMismatchNotifier, IJobFailureNotifier
{
    public async Task<bool> TryEnqueueAsync(AppDbContext db, string jobName, int failures, string failureKind, CancellationToken cancellationToken)
    {
        if (!options.IsTelegramConfigured) return false;
        var telegram = await NotificationSettingsReader.ReadTelegramAsync(db, cancellationToken);
        if (!telegram.IsEnabled) return false;

        var now = clock.UtcNow;
        var refId = NotificationContracts.JobFailureRefId(jobName, BusinessCalendar.ToVietnamDate(now));
        var recipientHash = NotificationContracts.HashRecipient(telegram.ChatId!);
        // The message id is fixed too, so a restart or a second instance finds the alert of the day already there.
        if (await db.OutboxMessages.AsNoTracking().AnyAsync(x => x.Id == refId, cancellationToken)
            || await db.NotificationLogs.AsNoTracking().AnyAsync(x => x.RefType == NotificationRefTypes.JobFailure
                && x.RefId == refId && x.Status == "sent", cancellationToken))
            return true;

        var html = NotificationTemplates.RenderJobFailureShop(new JobFailureAlertModel(jobName, failures, failureKind));
        db.OutboxMessages.Add(new OutboxMessage
        {
            Id = refId,
            Type = NotificationContracts.DeliveryMessageType,
            Payload = NotificationDeliveryPayload.Serialize(new NotificationDeliveryPayload(
                NotificationChannels.Telegram,
                NotificationTemplateNames.JobFailureShop,
                NotificationRefTypes.JobFailure,
                refId,
                recipientHash,
                Subject: null,
                TextBody: html,
                HtmlBody: html)),
            OccurredAt = now.UtcDateTime,
            AvailableAt = now.UtcDateTime,
            Attempts = 0,
            Status = "pending"
        });
        return true;
    }

    public async Task TryEnqueueAsync(AppDbContext db, OutboxMessage deadMessage, DateTime nowUtc, CancellationToken cancellationToken)
    {
        // Never enqueue a Telegram alert when NotificationDelivery itself turns dead (prevents infinite loop).
        if (string.Equals(deadMessage.Type, NotificationContracts.DeliveryMessageType, StringComparison.Ordinal))
            return;
        if (!options.IsTelegramConfigured)
            return;

        var telegram = await NotificationSettingsReader.ReadTelegramAsync(db, cancellationToken);
        if (!telegram.IsEnabled || !NotificationContracts.ShouldDeliverForWatermark(deadMessage.OccurredAt, telegram.UpdatedAtUtc))
            return;

        var recipientHash = NotificationContracts.HashRecipient(telegram.ChatId!);
        var alreadySent = await db.NotificationLogs.AsNoTracking()
            .AnyAsync(x => x.RefType == NotificationRefTypes.OutboxDead
                        && x.RefId == deadMessage.Id
                        && x.Channel == NotificationChannels.Telegram
                        && x.Template == NotificationTemplateNames.OutboxDeadShop
                        && x.RecipientHash == recipientHash
                        && x.Status == "sent", cancellationToken);
        if (alreadySent) return;

        var html = NotificationTemplates.RenderOutboxDeadShop(
            new OutboxDeadAlertModel(deadMessage.Id, deadMessage.Type, deadMessage.Attempts, deadMessage.LastError ?? "handler_failed"),
            options.AdminBaseUrl);

        var delivery = new NotificationDeliveryPayload(
            NotificationChannels.Telegram,
            NotificationTemplateNames.OutboxDeadShop,
            NotificationRefTypes.OutboxDead,
            deadMessage.Id,
            recipientHash,
            Subject: null,
            TextBody: html,
            HtmlBody: html);

        db.OutboxMessages.Add(new OutboxMessage
        {
            Id = Guid.CreateVersion7(),
            Type = NotificationContracts.DeliveryMessageType,
            Payload = NotificationDeliveryPayload.Serialize(delivery),
            OccurredAt = nowUtc,
            AvailableAt = nowUtc,
            Attempts = 0,
            Status = "pending"
        });
    }

    public async Task TryEnqueueAsync(AppDbContext db, Guid sourceMessageId, InventoryReconciliationAlertModel alert, CancellationToken cancellationToken)
    {
        if (!options.IsTelegramConfigured)
            return;

        var now = clock.UtcNow;
        var todayVn = BusinessCalendar.ToVietnamDate(now);
        if (alert.VietnamDate != todayVn)
            return;

        var sourceOccurredAt = await db.OutboxMessages.AsNoTracking()
            .Where(x => x.Id == sourceMessageId)
            .Select(x => (DateTime?)x.OccurredAt)
            .SingleOrDefaultAsync(cancellationToken);
        if (sourceOccurredAt is null)
            return;

        var telegram = await NotificationSettingsReader.ReadTelegramAsync(db, cancellationToken);
        if (!telegram.IsEnabled || !NotificationContracts.ShouldDeliverForWatermark(sourceOccurredAt.Value, telegram.UpdatedAtUtc))
            return;

        var refId = NotificationContracts.InventoryReconciliationRefId(alert.VariantId, alert.VietnamDate);
        var recipientHash = NotificationContracts.HashRecipient(telegram.ChatId!);

        var alreadySent = await db.NotificationLogs.AsNoTracking()
            .AnyAsync(x => x.RefType == NotificationRefTypes.InventoryReconciliation
                        && x.RefId == refId
                        && x.Channel == NotificationChannels.Telegram
                        && x.Template == NotificationTemplateNames.InventoryReconciliationShop
                        && x.RecipientHash == recipientHash
                        && x.Status == "sent", cancellationToken);
        if (alreadySent) return;

        var dayStartUtc = BusinessCalendar.ToUtc(todayVn, TimeOnly.MinValue).UtcDateTime;
        var nextDayStartUtc = BusinessCalendar.ToUtc(todayVn.AddDays(1), TimeOnly.MinValue).UtcDateTime;
        var todaysPending = await db.OutboxMessages.AsNoTracking()
            .Where(x => x.Type == NotificationContracts.DeliveryMessageType
                     && x.Status == "pending"
                     && x.OccurredAt >= dayStartUtc
                     && x.OccurredAt < nextDayStartUtc)
            .Select(x => x.Payload)
            .ToListAsync(cancellationToken);

        if (todaysPending.Any(p => NotificationDeliveryPayload.TryParse(p, out var existing)
                && existing.Channel == NotificationChannels.Telegram
                && existing.Template == NotificationTemplateNames.InventoryReconciliationShop
                && existing.RefType == NotificationRefTypes.InventoryReconciliation
                && existing.RefId == refId
                && existing.RecipientHash == recipientHash))
            return;

        var html = NotificationTemplates.RenderInventoryReconciliationShop(alert, options.AdminBaseUrl);
        var delivery = new NotificationDeliveryPayload(
            NotificationChannels.Telegram,
            NotificationTemplateNames.InventoryReconciliationShop,
            NotificationRefTypes.InventoryReconciliation,
            refId,
            recipientHash,
            Subject: null,
            TextBody: html,
            HtmlBody: html);

        var nowUtc = now.UtcDateTime;
        db.OutboxMessages.Add(new OutboxMessage
        {
            Id = Guid.CreateVersion7(),
            Type = NotificationContracts.DeliveryMessageType,
            Payload = NotificationDeliveryPayload.Serialize(delivery),
            OccurredAt = nowUtc,
            AvailableAt = nowUtc,
            Attempts = 0,
            Status = "pending"
        });
    }
}
