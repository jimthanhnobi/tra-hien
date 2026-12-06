using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Finance;
using TeaPremium.Domain.Finance;
using TeaPremium.Infrastructure.Persistence;
using PersistenceOrder = TeaPremium.Infrastructure.Persistence.Order;

namespace TeaPremium.Infrastructure.Finance;

/// <summary>
/// Read-only RepeatableRead snapshot query for BR-FIN-05 channel/acquisition-source report (P4-03, GAP-P4-02/05/07/08).
/// Guarantees 100% NR/COGS/GP/M reconciliation with EfPnlReportQuery and never selects PII.
/// </summary>
public sealed class EfChannelReportQuery(
    AppDbContext db,
    IFinanceCompletenessQuery completenessQuery) : IChannelReportQuery
{
    public async Task<ChannelReportView> GetAsync(
        FinancePeriodRange period,
        string by,
        bool includeBackfilled,
        DateTimeOffset nowUtc,
        CancellationToken ct)
    {
        var bySalesChannel = string.Equals(by, ChannelReportDimension.SalesChannel, StringComparison.Ordinal);

        await using var tx = await FinanceQueryPredicates.BeginReadOnlySnapshotAsync(db, ct);

        var recognizedOrders = FinanceQueryPredicates.RecognizedOrders(db, period, includeBackfilled);

        // 1. Delivered orders (R1, S) grouped by active dimension.
        var orderRows = bySalesChannel
            ? await recognizedOrders
                .GroupBy(o => o.SalesChannel)
                .Select(g => new
                {
                    Key = (string?)g.Key,
                    DeliveredOrdersCount = g.LongCount(),
                    GrossMerchandiseVnd = g.Sum(o => (long?)(o.SubtotalVnd - o.DiscountVnd)) ?? 0L,
                    ShippingFeeRevenueVnd = g.Sum(o => (long?)o.ShippingFeeVnd) ?? 0L
                })
                .ToArrayAsync(ct)
            : await recognizedOrders
                .GroupBy(o => o.AcquisitionSource)
                .Select(g => new
                {
                    Key = (string?)g.Key,
                    DeliveredOrdersCount = g.LongCount(),
                    GrossMerchandiseVnd = g.Sum(o => (long?)(o.SubtotalVnd - o.DiscountVnd)) ?? 0L,
                    ShippingFeeRevenueVnd = g.Sum(o => (long?)o.ShippingFeeVnd) ?? 0L
                })
                .ToArrayAsync(ct);

        // 2. Commercial refunds (RF, O3b) grouped by the refunded order's active dimension.
        var commercialRefundsWithOrder =
            from refund in FinanceQueryPredicates.CommercialRefunds(db, period, includeBackfilled)
            join order in db.Set<PersistenceOrder>().AsNoTracking() on refund.OrderId equals order.Id
            select new
            {
                order.SalesChannel,
                order.AcquisitionSource,
                refund.AmountVnd
            };

        var refundRows = bySalesChannel
            ? await commercialRefundsWithOrder
                .GroupBy(x => x.SalesChannel)
                .Select(g => new
                {
                    Key = (string?)g.Key,
                    AmountVnd = g.Sum(x => (long?)x.AmountVnd) ?? 0L
                })
                .ToArrayAsync(ct)
            : await commercialRefundsWithOrder
                .GroupBy(x => x.AcquisitionSource)
                .Select(g => new
                {
                    Key = (string?)g.Key,
                    AmountVnd = g.Sum(x => (long?)x.AmountVnd) ?? 0L
                })
                .ToArrayAsync(ct);

        // 3. Sold COGS (C1) grouped by active dimension.
        var soldCogsLines =
            from line in db.Set<OrderLine>().AsNoTracking()
            join order in recognizedOrders on line.OrderId equals order.Id
            where line.UnitCostVnd != null
            select new
            {
                order.SalesChannel,
                order.AcquisitionSource,
                CostVnd = (long)line.Quantity * line.UnitCostVnd!.Value
            };

        var soldCogsRows = bySalesChannel
            ? await soldCogsLines
                .GroupBy(x => x.SalesChannel)
                .Select(g => new
                {
                    Key = (string?)g.Key,
                    AmountVnd = g.Sum(x => (long?)x.CostVnd) ?? 0L
                })
                .ToArrayAsync(ct)
            : await soldCogsLines
                .GroupBy(x => x.AcquisitionSource)
                .Select(g => new
                {
                    Key = (string?)g.Key,
                    AmountVnd = g.Sum(x => (long?)x.CostVnd) ?? 0L
                })
                .ToArrayAsync(ct);

        // 4. Return restock COGS (C2, GAP-P4-01) LEFT-JOINED to return_requests -> orders to preserve 100% parity with P&L.C2.
        var restockLines =
            from movement in FinanceQueryPredicates.ReturnReceiveGoodsRestocks(db, period)
            join ret in db.Set<ReturnRequest>().AsNoTracking() on movement.RefId equals (Guid?)ret.Id into retGroup
            from ret in retGroup.DefaultIfEmpty()
            join order in db.Set<PersistenceOrder>().AsNoTracking()
                on (ret == null ? (Guid?)null : ret.OrderId) equals (Guid?)order.Id into orderGroup
            from order in orderGroup.DefaultIfEmpty()
            select new
            {
                SalesChannel = order == null ? null : order.SalesChannel,
                AcquisitionSource = order == null ? null : order.AcquisitionSource,
                CostVnd = (long)movement.Quantity * movement.UnitCostVnd!.Value
            };

        var returnRestockRows = bySalesChannel
            ? await restockLines
                .GroupBy(x => x.SalesChannel)
                .Select(g => new
                {
                    Key = g.Key,
                    AmountVnd = g.Sum(x => (long?)x.CostVnd) ?? 0L
                })
                .ToArrayAsync(ct)
            : await restockLines
                .GroupBy(x => x.AcquisitionSource)
                .Select(g => new
                {
                    Key = g.Key,
                    AmountVnd = g.Sum(x => (long?)x.CostVnd) ?? 0L
                })
                .ToArrayAsync(ct);

        // 5. Marketing expenses (M: category='marketing') grouped by expenses.channel (GAP-P4-05).
        var marketingRows = await FinanceQueryPredicates.ExpensesInPeriod(db, period)
            .Where(e => e.Category == "marketing")
            .GroupBy(e => e.Channel)
            .Select(g => new
            {
                Key = g.Key,
                AmountVnd = g.Sum(e => (long?)e.AmountVnd) ?? 0L
            })
            .ToArrayAsync(ct);

        // 6. BR-FIN-03 + G16 completeness inside the SAME RepeatableRead read-only snapshot transaction.
        var completeness = await completenessQuery.GetCompletenessAsync(period, includeBackfilled, nowUtc, ct);

        await tx.CommitAsync(ct);

        var calculated = ChannelReportCalculator.Calculate(
            by,
            orderRows.Select(r => new ChannelOrderAggregate(
                r.Key, r.DeliveredOrdersCount, r.GrossMerchandiseVnd, r.ShippingFeeRevenueVnd)).ToArray(),
            refundRows.Select(r => new ChannelAmountAggregate(r.Key, r.AmountVnd)).ToArray(),
            soldCogsRows.Select(r => new ChannelAmountAggregate(r.Key, r.AmountVnd)).ToArray(),
            returnRestockRows.Select(r => new ChannelAmountAggregate(r.Key, r.AmountVnd)).ToArray(),
            marketingRows.Select(r => new ChannelAmountAggregate(r.Key, r.AmountVnd)).ToArray());

        return new ChannelReportView(
            FromDate: period.FromDate,
            ToDate: period.ToDate,
            By: calculated.By,
            IncludeBackfilled: includeBackfilled,
            GeneratedAtUtc: nowUtc,
            ProfitDefinitionNote: ChannelReportCalculator.ProfitDefinitionNote,
            Items: calculated.Items.Select(ChannelReportRowView.FromDomain).ToArray(),
            UnmappedMarketingVnd: calculated.UnmappedMarketingVnd,
            UnmappedMarketingBreakdown: calculated.UnmappedMarketingBreakdown
                .Select(UnmappedMarketingItemView.FromDomain).ToArray(),
            Totals: ChannelReportTotalsView.FromDomain(calculated.Totals),
            Completeness: completeness);
    }
}
