using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Payments;
using TeaPremium.Domain.Orders;
using TeaPremium.Infrastructure.Persistence;
using PersistenceOrder = TeaPremium.Infrastructure.Persistence.Order;
using PersistencePayment = TeaPremium.Infrastructure.Persistence.Payment;
using PersistenceRefund = TeaPremium.Infrastructure.Persistence.Refund;
using PersistenceShipment = TeaPremium.Infrastructure.Persistence.Shipment;

namespace TeaPremium.Infrastructure.Orders;

public sealed class EfAccountOrderQueries(
    AppDbContext db,
    IOrderPaymentLedgerReader paymentLedger) : IAccountOrderQueries
{
    public async Task<CatalogPage<AccountOrderSummaryRecord>> ListAccountOrdersAsync(
        Guid customerId,
        Guid accountId,
        bool historyUnlocked,
        int page,
        int pageSize,
        CancellationToken ct)
    {
        var baseQuery = db.Set<PersistenceOrder>().AsNoTracking()
            .Where(o => historyUnlocked
                ? o.CustomerId == customerId
                : o.CustomerAccountId == accountId);

        var total = await baseQuery.LongCountAsync(ct);

        var rows = await baseQuery
            .OrderByDescending(o => o.PlacedAt)
            .ThenByDescending(o => o.Id)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .Select(o => new
            {
                o.Id,
                o.Code,
                o.Status,
                o.PaymentMethod,
                o.PaymentStatus,
                o.PlacedAt,
                o.PaymentDueAt,
                o.TotalVnd,
                o.IsBackfilled
            })
            .ToArrayAsync(ct);

        if (rows.Length == 0)
        {
            return new CatalogPage<AccountOrderSummaryRecord>([], page, pageSize, total);
        }

        var orderIds = rows.Select(x => x.Id).ToArray();

        var itemCounts = await db.Set<OrderLine>().AsNoTracking()
            .Where(l => orderIds.Contains(l.OrderId))
            .GroupBy(l => l.OrderId)
            .Select(g => new { OrderId = g.Key, Count = g.Sum(x => x.Quantity) })
            .ToDictionaryAsync(x => x.OrderId, x => x.Count, ct);

        var confirmedPaidByOrder = await db.Set<PersistencePayment>().AsNoTracking()
            .Where(p => orderIds.Contains(p.OrderId) && p.Status == PaymentRecordStatus.Confirmed)
            .GroupBy(p => p.OrderId)
            .Select(g => new { OrderId = g.Key, Sum = g.Sum(x => x.AmountVnd) })
            .ToDictionaryAsync(x => x.OrderId, x => x.Sum, ct);

        var refundsByOrder = await db.Set<PersistenceRefund>().AsNoTracking()
            .Where(r => orderIds.Contains(r.OrderId))
            .GroupBy(r => r.OrderId)
            .Select(g => new
            {
                OrderId = g.Key,
                Total = g.Sum(x => x.AmountVnd),
                Overpayment = g.Where(x => x.Kind == RefundKind.Overpayment).Sum(x => x.AmountVnd)
            })
            .ToDictionaryAsync(x => x.OrderId, x => (x.Total, x.Overpayment), ct);

        var items = rows.Select(o =>
        {
            var paid = confirmedPaidByOrder.GetValueOrDefault(o.Id);
            var (refunded, overpayRefunded) = refundsByOrder.GetValueOrDefault(o.Id);
            return new AccountOrderSummaryRecord(
                o.Id,
                o.Code,
                o.Status,
                o.PaymentMethod,
                o.PaymentStatus,
                ToOffset(o.PlacedAt),
                ToOffset(o.PaymentDueAt),
                o.TotalVnd,
                o.IsBackfilled,
                itemCounts.GetValueOrDefault(o.Id),
                paid,
                refunded,
                overpayRefunded);
        }).ToArray();

        return new CatalogPage<AccountOrderSummaryRecord>(items, page, pageSize, total);
    }

    public async Task<AccountOrderDetailSnapshot?> FindAccountOrderByCodeAsync(
        Guid customerId,
        Guid accountId,
        bool historyUnlocked,
        string normalizedCode,
        CancellationToken ct)
    {
        var order = await db.Set<PersistenceOrder>().AsNoTracking()
            .Where(o => o.Code == normalizedCode
                && (historyUnlocked ? o.CustomerId == customerId : o.CustomerAccountId == accountId))
            .Select(o => new
            {
                o.Id,
                o.Code,
                o.Status,
                o.PaymentMethod,
                o.PaymentStatus,
                o.PaymentDueAt,
                o.ContactName,
                o.ContactPhone,
                o.ContactEmail,
                o.CustomerNote,
                o.ReceiverName,
                o.ReceiverPhone,
                o.ProvinceName,
                o.WardName,
                o.AddressLine,
                o.SubtotalVnd,
                o.DiscountVnd,
                o.ShippingFeeVnd,
                o.TotalVnd,
                o.PlacedAt,
                o.ConfirmedAt,
                o.ShippedAt,
                o.DeliveredAt,
                o.FailedAt,
                o.CancelledAt,
                o.IsBackfilled
            })
            .SingleOrDefaultAsync(ct);

        if (order is null)
        {
            return null;
        }

        var lines = await db.Set<OrderLine>().AsNoTracking()
            .Where(l => l.OrderId == order.Id)
            .OrderBy(l => l.Id)
            .Select(l => new PublicOrderLookupLineRecord(
                l.Sku,
                l.ProductName,
                l.VariantName,
                l.Quantity,
                l.UnitPriceVnd,
                l.LineTotalVnd))
            .ToArrayAsync(ct);

        var shipments = await ListShipmentsByOrderIdAsync(order.Id, ct);
        var ledger = await paymentLedger.GetOrderLedgerTotalsAsync(order.Id, ct);

        return new AccountOrderDetailSnapshot(
            order.Id,
            order.Code,
            order.Status,
            order.PaymentMethod,
            order.PaymentStatus,
            ToOffset(order.PaymentDueAt),
            order.ContactName,
            order.ContactPhone,
            order.ContactEmail,
            order.CustomerNote,
            order.ReceiverName,
            order.ReceiverPhone,
            order.ProvinceName,
            order.WardName,
            order.AddressLine,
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

    public async Task<IReadOnlyList<PublicOrderLookupShipmentRecord>> ListShipmentsByOrderIdAsync(
        Guid orderId,
        CancellationToken ct)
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
