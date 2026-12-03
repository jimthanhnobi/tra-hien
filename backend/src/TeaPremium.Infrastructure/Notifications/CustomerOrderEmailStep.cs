using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Notifications;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Orders;
using TeaPremium.Infrastructure.Persistence;
using OrderRow = TeaPremium.Infrastructure.Persistence.Order;

namespace TeaPremium.Infrastructure.Notifications;

// G22 / BR-PLT-03: fan out through the composite's existing transaction and keep the first recipient binding.
internal sealed class CustomerOrderEmailStep(
    string eventType, AppDbContext db, NotificationOptions options, IClock clock) : IOrderOutboxStep
{
    public string MessageType => eventType;
    public int Order => 20;

    public async Task HandleAsync(Guid messageId, OrderOutboxPayload payload, CancellationToken ct)
    {
        var now = clock.UtcNow;
        if (!options.CanSendCustomerEmail(payload.OccurredAt, now)) return;

        var template = (eventType, payload.Status) switch
        {
            (OrderEventTypes.OrderPlaced, OrderStatus.Pending) => NotificationTemplateNames.OrderPlacedCustomer,
            (OrderEventTypes.OrderConfirmed, OrderStatus.Confirmed)
                when payload.ReasonCode == OrderConfirmReasonCodes.AutoConfirmedOnFullPayment =>
                NotificationTemplateNames.PaymentReceivedCustomer,
            (OrderEventTypes.OrderShipped, OrderStatus.Shipping) => NotificationTemplateNames.OrderShippedCustomer,
            (OrderEventTypes.OrderCancelled, OrderStatus.Cancelled) => NotificationTemplateNames.OrderCancelledCustomer,
            _ => null
        };
        if (template is null) return;

        var email = await EligibleOrders(db, payload.OrderId).Select(order => order.ContactEmail).SingleOrDefaultAsync(ct);
        if (!EmailSecurity.IsValidEmailAddress(email)) return;

        var metadata = new CustomerOrderDelivery(payload.OccurredAt,
            eventType == OrderEventTypes.OrderCancelled && payload.ReasonCode == ReservationCloseReason.PaymentExpired);
        var delivery = new NotificationDeliveryPayload(NotificationChannels.Email, template, NotificationRefTypes.Order,
            payload.OrderId, NotificationContracts.HashRecipient(NotificationContracts.NormalizeEmail(email!)),
            Subject: null, TextBody: "", HtmlBody: null, CustomerOrder: metadata);
        var id = NotificationContracts.CustomerOrderDeliveryId(payload.OrderId, template);
        var json = NotificationDeliveryPayload.Serialize(delivery);

        // The existing PK arbitrates across workers, duplicate source rows and failed/dead/processed deliveries.
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO platform.outbox_messages (id, type, payload, occurred_at, available_at, attempts, status)
            VALUES ({id}, {NotificationContracts.DeliveryMessageType}, CAST({json} AS jsonb), {now.UtcDateTime}, {now.UtcDateTime}, 0, 'pending')
            ON CONFLICT (id) DO NOTHING
            """, ct);
    }

    internal static IQueryable<OrderRow> EligibleOrders(AppDbContext db, Guid orderId) =>
        db.Set<OrderRow>().AsNoTracking()
            .Where(order => order.Id == orderId && order.Origin == OrderOrigin.Web && !order.IsBackfilled);
}
