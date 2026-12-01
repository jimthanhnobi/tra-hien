using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Orders.Contracts;
using TeaPremium.Domain.Orders;
using TeaPremium.Infrastructure.Persistence;
using PersistenceOrder = TeaPremium.Infrastructure.Persistence.Order;

namespace TeaPremium.Infrastructure.Orders;

// Implements the privacy port's delivered-order read on the caller's context.
internal static class DeliveredCustomerOrderQuery
{
    private sealed record Line(Guid Id, Guid OrderId, int Quantity, Guid ProductId, long UnitPriceVnd);

    internal static async Task<IReadOnlyDictionary<Guid, CustomerDeliveredOrderSnapshot>> ReadAsync(
        AppDbContext db, Guid[] customerIds, CancellationToken ct)
    {
        var orders = await db.Set<PersistenceOrder>().AsNoTracking()
            .Where(x => customerIds.Contains(x.CustomerId) && x.Status == OrderStatus.Delivered)
            .Select(x => new
            {
                x.CustomerId,
                Order = new DeliveredOrderStatsOrderInput(x.Id, x.SubtotalVnd, x.DiscountVnd, x.TotalVnd, x.DeliveredAt)
            })
            .ToArrayAsync(ct);
        var result = new Dictionary<Guid, CustomerDeliveredOrderSnapshot>();
        if (orders.Length == 0)
        {
            return result;
        }

        var orderIds = orders.Select(x => x.Order.OrderId).ToArray();
        var lines = await db.Set<OrderLine>().AsNoTracking()
            .Where(x => orderIds.Contains(x.OrderId))
            .Select(x => new Line(x.Id, x.OrderId, x.Quantity, x.ProductId, x.UnitPriceVnd))
            .ToArrayAsync(ct);

        // O3b / BR-ORD-07.2: only refunds that reduce commercial revenue.
        var refunds = await db.Set<Refund>().AsNoTracking()
            .Where(x => orderIds.Contains(x.OrderId)
                && (x.Kind == RefundKind.Return || x.Kind == RefundKind.Adjustment))
            .Select(x => new DeliveredOrderStatsRefundInput(x.OrderId, x.Kind, x.AmountVnd, x.ShippingAmountVnd))
            .ToArrayAsync(ct);

        // BR-RET-04 also covers zero-value resolved refunds that have no ledger row.
        var returnLines = await (
            from rr in db.Set<ReturnRequest>().AsNoTracking()
            join rl in db.Set<ReturnLine>().AsNoTracking() on rr.Id equals rl.ReturnRequestId
            where orderIds.Contains(rr.OrderId)
                && rr.Status == ReturnRequestStatus.Resolved
                && rr.Resolution == ReturnResolution.Refund
            select new DeliveredOrderStatsReturnLineInput(rr.OrderId, rl.OrderLineId, rl.Quantity, rr.Status, rr.Resolution))
            .ToArrayAsync(ct);

        var linesByOrder = lines.ToLookup(x => x.OrderId);
        var refundsByOrder = refunds.ToLookup(x => x.OrderId);
        var returnLinesByOrder = returnLines.ToLookup(x => x.OrderId);
        foreach (var customer in orders.GroupBy(x => x.CustomerId))
        {
            var customerOrders = customer.Select(x => x.Order).ToArray();
            var customerLines = customerOrders.SelectMany(x => linesByOrder[x.OrderId]).ToArray();
            var evaluation = CustomerOrderStatsCalculator.Evaluate(
                customerOrders,
                customerLines.Select(x => new DeliveredOrderStatsLineInput(x.Id, x.OrderId, x.Quantity)).ToArray(),
                customerOrders.SelectMany(x => refundsByOrder[x.OrderId]).ToArray(),
                customerOrders.SelectMany(x => returnLinesByOrder[x.OrderId]).ToArray());
            result.Add(customer.Key, new CustomerDeliveredOrderSnapshot(evaluation.Stats,
                customerLines.Where(x => evaluation.IncludedOrderIds.Contains(x.OrderId))
                    .Select(x => new CustomerDeliveredOrderLine(x.OrderId, x.ProductId, x.UnitPriceVnd)).ToArray()));
        }

        return result;
    }
}
