using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Payments;
using TeaPremium.Infrastructure.Persistence;
using PersistenceOrder = TeaPremium.Infrastructure.Persistence.Order;
using PersistenceShipment = TeaPremium.Infrastructure.Persistence.Shipment;

namespace TeaPremium.Infrastructure.Orders;

public sealed class EfPublicOrderLookupRead(
    AppDbContext db,
    IOrderPaymentLedgerReader paymentLedger) : IPublicOrderLookupRead
{
    public async Task<PublicOrderLookupSnapshot?> FindByCodeAsync(string normalizedOrderCode, CancellationToken ct)
    {
        var order = await db.Set<PersistenceOrder>().AsNoTracking()
            .Where(x => x.Code == normalizedOrderCode)
            .Select(x => new
            {
                x.Id,
                x.Code,
                x.Status,
                x.PaymentMethod,
                x.PaymentStatus,
                x.PaymentDueAt,
                x.ContactName,
                x.ContactPhone,
                x.ReceiverName,
                x.ReceiverPhone,
                x.WardName,
                x.ProvinceName,
                x.SubtotalVnd,
                x.DiscountVnd,
                x.ShippingFeeVnd,
                x.TotalVnd,
                x.PlacedAt,
                x.ConfirmedAt,
                x.ShippedAt,
                x.DeliveredAt,
                x.FailedAt,
                x.CancelledAt,
                x.IsBackfilled
            })
            .SingleOrDefaultAsync(ct);

        if (order is null)
        {
            return null;
        }

        var lines = await db.Set<OrderLine>().AsNoTracking()
            .Where(x => x.OrderId == order.Id)
            .OrderBy(x => x.Id)
            .Select(x => new PublicOrderLookupLineRecord(
                x.Sku,
                x.ProductName,
                x.VariantName,
                x.Quantity,
                x.UnitPriceVnd,
                x.LineTotalVnd))
            .ToArrayAsync(ct);

        var shipments = await ListShipmentsByOrderIdAsync(order.Id, ct);
        var ledger = await paymentLedger.GetOrderLedgerTotalsAsync(order.Id, ct);

        return new PublicOrderLookupSnapshot(
            order.Id,
            order.Code,
            order.Status,
            order.PaymentMethod,
            order.PaymentStatus,
            ToOffset(order.PaymentDueAt),
            order.ContactName,
            order.ContactPhone,
            order.ReceiverName,
            order.ReceiverPhone,
            order.WardName,
            order.ProvinceName,
            order.SubtotalVnd,
            order.DiscountVnd,
            order.ShippingFeeVnd,
            order.TotalVnd,
            ToOffset(order.PlacedAt),
            ToOffset(order.ConfirmedAt),
            ToOffset(order.ShippedAt),
            ToOffset(order.DeliveredAt),
            ToOffset(order.FailedAt),
            ToOffset(order.CancelledAt),
            order.IsBackfilled,
            ledger.ConfirmedPaidVnd,
            ledger.RefundedVnd,
            ledger.OverpaymentRefundedVnd,
            lines,
            shipments);
    }

    public async Task<IReadOnlyList<PublicOrderLookupShipmentRecord>> ListShipmentsByOrderIdAsync(Guid orderId, CancellationToken ct)
    {
        var rows = await db.Set<PersistenceShipment>().AsNoTracking()
            .Where(x => x.OrderId == orderId)
            .OrderBy(x => x.CreatedAt)
            .ThenBy(x => x.Id)
            .Select(x => new
            {
                x.Purpose,
                x.CarrierName,
                x.TrackingCode,
                x.Status,
                x.CreatedAt,
                x.PickedUpAt,
                x.DeliveredAt,
                x.FailedAt,
                x.ReturnedAt
            })
            .ToArrayAsync(ct);

        return rows.Select(s => new PublicOrderLookupShipmentRecord(
            s.Purpose,
            s.CarrierName,
            s.TrackingCode,
            s.Status,
            ToOffset(s.CreatedAt),
            ToOffset(s.PickedUpAt),
            ToOffset(s.DeliveredAt),
            ToOffset(s.FailedAt),
            ToOffset(s.ReturnedAt))).ToArray();
    }

    private static DateTimeOffset ToOffset(DateTime value) =>
        new(DateTime.SpecifyKind(value, DateTimeKind.Utc));

    private static DateTimeOffset? ToOffset(DateTime? value) =>
        value is { } dt ? new DateTimeOffset(DateTime.SpecifyKind(dt, DateTimeKind.Utc)) : null;
}
