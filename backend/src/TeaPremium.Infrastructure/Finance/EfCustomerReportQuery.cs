using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Finance;
using TeaPremium.Domain.Finance;
using TeaPremium.Domain.Orders;
using TeaPremium.Infrastructure.Persistence;
using PersistenceOrder = TeaPremium.Infrastructure.Persistence.Order;

namespace TeaPremium.Infrastructure.Finance;

/// <summary>
/// Read-only RepeatableRead snapshot query for BR-FIN-06 customer analytics report (P4-04, GAP-P4-03/07/08/09).
/// Never selects PII or COGS/profit columns; reuses CustomerOrderStatsCalculator for exact BR-RET-04 parity.
/// </summary>
public sealed class EfCustomerReportQuery(AppDbContext db) : ICustomerReportQuery
{
    public async Task<CustomerReportView> GetAsync(
        FinancePeriodRange period,
        bool includeBackfilled,
        DateTimeOffset nowUtc,
        CancellationToken ct)
    {
        await using var tx = await FinanceQueryPredicates.BeginReadOnlySnapshotAsync(db, ct);

        // Strictly zero PII: only Id, HadLegacyPurchase, and whether the row has been merged.
        var customers = await db.Set<Customer>().AsNoTracking()
            .Select(c => new CustomerReportCustomerInput(
                c.Id,
                c.HadLegacyPurchase,
                c.MergedIntoCustomerId != null))
            .ToArrayAsync(ct);

        // All delivered orders strictly before period.ToUtc (includes backfilled orders for prior/lifetime history;
        // period recognition itself enforces includeBackfilled inside CustomerReportCalculator).
        var deliveredOrders = await db.Set<PersistenceOrder>().AsNoTracking()
            .Where(o => o.DeliveredAt != null && o.DeliveredAt < period.ToUtc)
            .Select(o => new CustomerReportOrderInput(
                o.Id,
                o.CustomerId,
                o.SubtotalVnd,
                o.DiscountVnd,
                o.TotalVnd,
                o.DeliveredAt!.Value,
                o.IsBackfilled))
            .ToArrayAsync(ct);

        HashSet<Guid> brRet04ExcludedOrderIds = [];

        if (deliveredOrders.Length > 0)
        {
            // Only delivered orders that have at least one resolved refund return request can ever be excluded by BR-RET-04.
            var resolvedRefundReturnLines = await (
                from rr in db.Set<ReturnRequest>().AsNoTracking()
                join rl in db.Set<ReturnLine>().AsNoTracking() on rr.Id equals rl.ReturnRequestId
                join o in db.Set<PersistenceOrder>().AsNoTracking() on rr.OrderId equals o.Id
                where o.DeliveredAt != null
                      && o.DeliveredAt < period.ToUtc
                      && rr.Status == ReturnRequestStatus.Resolved
                      && rr.Resolution == ReturnResolution.Refund
                select new DeliveredOrderStatsReturnLineInput(
                    rr.OrderId,
                    rl.OrderLineId,
                    rl.Quantity,
                    rr.Status,
                    rr.Resolution))
                .ToArrayAsync(ct);

            if (resolvedRefundReturnLines.Length > 0)
            {
                var candidateOrderIds = resolvedRefundReturnLines
                    .Select(x => x.OrderId)
                    .Distinct()
                    .ToArray();

                var candidateOrderIdSet = candidateOrderIds.ToHashSet();
                var candidateOrders = deliveredOrders
                    .Where(o => candidateOrderIdSet.Contains(o.OrderId))
                    .Select(o => new DeliveredOrderStatsOrderInput(
                        o.OrderId,
                        o.SubtotalVnd,
                        o.DiscountVnd,
                        o.TotalVnd,
                        o.DeliveredAtUtc))
                    .ToArray();

                var candidateLines = await db.Set<OrderLine>().AsNoTracking()
                    .Where(l => candidateOrderIds.Contains(l.OrderId))
                    .Select(l => new DeliveredOrderStatsLineInput(l.Id, l.OrderId, l.Quantity))
                    .ToArrayAsync(ct);

                var candidateRefunds = await db.Set<Refund>().AsNoTracking()
                    .Where(r => candidateOrderIds.Contains(r.OrderId)
                        && (r.Kind == RefundKind.Return || r.Kind == RefundKind.Adjustment))
                    .Select(r => new DeliveredOrderStatsRefundInput(
                        r.OrderId,
                        r.Kind,
                        r.AmountVnd,
                        r.ShippingAmountVnd))
                    .ToArrayAsync(ct);

                var evaluation = CustomerOrderStatsCalculator.Evaluate(
                    candidateOrders,
                    candidateLines,
                    candidateRefunds,
                    resolvedRefundReturnLines);

                brRet04ExcludedOrderIds = evaluation.ExcludedOrderIds.ToHashSet();
            }
        }

        await tx.CommitAsync(ct);

        var metrics = CustomerReportCalculator.Calculate(
            period.FromUtc,
            period.ToUtc,
            includeBackfilled,
            customers,
            deliveredOrders,
            brRet04ExcludedOrderIds);

        return new CustomerReportView(
            FromDate: period.FromDate,
            ToDate: period.ToDate,
            IncludeBackfilled: includeBackfilled,
            GeneratedAtUtc: nowUtc,
            DeliveredOrdersCount: metrics.DeliveredOrdersCount,
            GrossMerchandiseVnd: metrics.GrossMerchandiseVnd,
            AverageOrderValueVnd: metrics.AverageOrderValueVnd,
            ActiveCustomersCount: metrics.ActiveCustomersCount,
            NewCustomersCount: metrics.NewCustomersCount,
            ReturningCustomersCount: metrics.ReturningCustomersCount,
            NewCustomerOrdersCount: metrics.NewCustomerOrdersCount,
            ReturningCustomerOrdersCount: metrics.ReturningCustomerOrdersCount,
            NewCustomerGrossMerchandiseVnd: metrics.NewCustomerGrossMerchandiseVnd,
            ReturningCustomerGrossMerchandiseVnd: metrics.ReturningCustomerGrossMerchandiseVnd,
            CustomersWithPurchasesCount: metrics.CustomersWithPurchasesCount,
            RepeatCustomersCount: metrics.RepeatCustomersCount,
            RepeatPurchaseRatePercent: metrics.RepeatPurchaseRatePercent);
    }
}
