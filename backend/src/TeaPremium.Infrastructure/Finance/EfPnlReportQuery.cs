using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Finance;
using TeaPremium.Application.Orders;
using TeaPremium.Domain.Finance;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Finance;

/// <summary>
/// Read-only RepeatableRead snapshot query for BR-FIN-01..03 Profit &amp; Loss report (P4-02, GAP-P4-01/07/08).
/// Uses signed checked long arithmetic and never selects PII.
/// </summary>
public sealed class EfPnlReportQuery(
    AppDbContext db,
    IFinanceCompletenessQuery completenessQuery) : IPnlReportQuery
{
    public async Task<PnlReportView> GetAsync(
        FinancePeriodRange period,
        bool includeBackfilled,
        DateTimeOffset nowUtc,
        CancellationToken ct)
    {
        await using var tx = await FinanceQueryPredicates.BeginReadOnlySnapshotAsync(db, ct);

        var recognizedOrders = FinanceQueryPredicates.RecognizedOrders(db, period, includeBackfilled);

        var orderAggregate = await recognizedOrders
            .GroupBy(_ => 1)
            .Select(g => new
            {
                DeliveredOrdersCount = g.LongCount(),
                GrossMerchandiseVnd = g.Sum(o => (long?)(o.SubtotalVnd - o.DiscountVnd)) ?? 0L,
                ShippingFeeRevenueVnd = g.Sum(o => (long?)o.ShippingFeeVnd) ?? 0L
            })
            .FirstOrDefaultAsync(ct);

        var deliveredOrdersCount = orderAggregate?.DeliveredOrdersCount ?? 0L;
        var grossMerchandiseVnd = orderAggregate?.GrossMerchandiseVnd ?? 0L;
        var shippingFeeRevenueVnd = orderAggregate?.ShippingFeeRevenueVnd ?? 0L;

        // RF: commercial refunds (return, adjustment) refunded in period for delivered orders;
        // refunds.amount_vnd already includes shipping_amount_vnd (O3b, zero double-count).
        var refundsVnd = await FinanceQueryPredicates.CommercialRefunds(db, period, includeBackfilled)
            .SumAsync(r => (long?)r.AmountVnd, ct) ?? 0L;

        // C1: sold COGS for recognized orders (lines missing unit_cost_vnd are flagged in completeness).
        var soldCogsVnd = await (
            from line in db.Set<OrderLine>().AsNoTracking()
            join order in recognizedOrders on line.OrderId equals order.Id
            where line.UnitCostVnd != null
            select (long?)((long)line.Quantity * line.UnitCostVnd!.Value)).SumAsync(ct) ?? 0L;

        // GAP-P4-01: split return_restock (ref_type='return') strictly via ReturnInventoryMarkers.
        // Only return_receive_goods:* enters C2; replacement_returned:* reverses replacement_out inside F.
        // G16: failed order shipment restocks use ref_type='order' and are excluded from both C2 and F.
        var replacementReturnedPrefix = ReturnInventoryMarkers.ReplacementReturnedPrefix;

        var returnRestockCogsVnd = await FinanceQueryPredicates.ReturnReceiveGoodsRestocks(db, period)
            .SumAsync(m => (long?)((long)m.Quantity * m.UnitCostVnd!.Value), ct) ?? 0L;

        var replacementReturnedCostVnd = await db.Set<StockMovement>().AsNoTracking()
            .Where(m => m.OccurredAt >= period.FromUtc
                && m.OccurredAt < period.ToUtc
                && m.UnitCostVnd != null
                && m.MovementType == "return_restock"
                && m.RefType == "return"
                && m.Reason != null
                && m.Reason.StartsWith(replacementReturnedPrefix))
            .SumAsync(m => (long?)((long)m.Quantity * m.UnitCostVnd!.Value), ct) ?? 0L;

        // Operational inventory movements in F: replacement_out, damage, adjustment, stocktake (signed: -(qty) * unit_cost).
        var movementAggregates = await db.Set<StockMovement>().AsNoTracking()
            .Where(m => m.OccurredAt >= period.FromUtc
                && m.OccurredAt < period.ToUtc
                && m.UnitCostVnd != null
                && (m.MovementType == "replacement_out"
                    || m.MovementType == "damage"
                    || m.MovementType == "adjustment"
                    || m.MovementType == "stocktake"))
            .GroupBy(m => m.MovementType)
            .Select(g => new
            {
                MovementType = g.Key,
                NetCostVnd = g.Sum(m => (long?)(-(long)m.Quantity * m.UnitCostVnd!.Value)) ?? 0L
            })
            .ToArrayAsync(ct);

        long replacementOutCostVnd = 0L;
        long damageMovementCostVnd = 0L;
        long adjustmentStocktakeNetCostVnd = 0L;

        checked
        {
            foreach (var row in movementAggregates)
            {
                switch (row.MovementType)
                {
                    case "replacement_out":
                        replacementOutCostVnd += row.NetCostVnd;
                        break;
                    case "damage":
                        damageMovementCostVnd += row.NetCostVnd;
                        break;
                    case "adjustment":
                    case "stocktake":
                        adjustmentStocktakeNetCostVnd += row.NetCostVnd;
                        break;
                }
            }
        }

        // Shipments costs in F: non-cancelled shipments created in period.
        var shipmentAggregate = await FinanceQueryPredicates
            .NonCancelledShipmentsInPeriod(db, period, includeBackfilled)
            .GroupBy(_ => 1)
            .Select(g => new
            {
                ShippingCostVnd = g.Sum(s => (long?)(s.ShippingCostVnd ?? 0L)) ?? 0L,
                ReturnCostVnd = g.Sum(s => (long?)(s.ReturnCostVnd ?? 0L)) ?? 0L
            })
            .FirstOrDefaultAsync(ct);

        var shipmentShippingCostVnd = shipmentAggregate?.ShippingCostVnd ?? 0L;
        var shipmentReturnCostVnd = shipmentAggregate?.ReturnCostVnd ?? 0L;

        // BR-SHP-06: goods lost in delivery enter F in the period of the loss and leave it in the period they turn up.
        var lostCostVnd = await FinanceQueryPredicates.LostShipmentLines(db, period, includeBackfilled)
            .Where(x => x.UnitCostVnd != null)
            .SumAsync(x => (long?)((long)x.Quantity * x.UnitCostVnd!.Value), ct) ?? 0L;
        var foundCostVnd = await FinanceQueryPredicates.FoundShipmentLines(db, period, includeBackfilled)
            .Where(x => x.UnitCostVnd != null)
            .SumAsync(x => (long?)((long)x.Quantity * x.UnitCostVnd!.Value), ct) ?? 0L;
        var lostShipmentNetCostVnd = checked(lostCostVnd - foundCostVnd);

        // BR-INV-14: the difference of goods that had already left is expensed when the cost is corrected.
        var costCorrectionNetVnd = await db.Set<CostCorrection>().AsNoTracking()
            .Where(x => x.OccurredAt >= period.FromUtc && x.OccurredAt < period.ToUtc)
            .SumAsync(x => (long?)x.ExpensedVnd, ct) ?? 0L;

        // COD settlement fees in F: settled_at in period.
        var codSettlementFeesVnd = await db.Set<CodSettlement>().AsNoTracking()
            .Where(cs => cs.SettledAt >= period.FromUtc && cs.SettledAt < period.ToUtc)
            .SumAsync(cs => (long?)cs.FeeVnd, ct) ?? 0L;

        // Expenses in [FromDate, ToDate) partitioned strictly into F / M / X.
        var expenseAggregates = await FinanceQueryPredicates.ExpensesInPeriod(db, period)
            .GroupBy(e => e.Category)
            .Select(g => new
            {
                Category = g.Key,
                AmountVnd = g.Sum(e => (long?)e.AmountVnd) ?? 0L
            })
            .ToArrayAsync(ct);

        long operatingExpensesVnd = 0L;
        long marketingExpenseVnd = 0L;
        long fixedAndOtherExpenseVnd = 0L;

        checked
        {
            foreach (var row in expenseAggregates)
            {
                switch (row.Category)
                {
                    case "packaging":
                    case "shipping_other":
                    case "payment_fee":
                    case "damage_other":
                        operatingExpensesVnd += row.AmountVnd;
                        break;
                    case "marketing":
                        marketingExpenseVnd += row.AmountVnd;
                        break;
                    case "fixed":
                    case "other":
                        fixedAndOtherExpenseVnd += row.AmountVnd;
                        break;
                }
            }
        }

        // Runs inside the SAME RepeatableRead read-only snapshot transaction.
        var completeness = await completenessQuery.GetCompletenessAsync(period, includeBackfilled, nowUtc, ct);

        await tx.CommitAsync(ct);

        var metrics = PnlCalculator.Calculate(new PnlInputs(
            GrossMerchandiseVnd: grossMerchandiseVnd,
            ShippingFeeRevenueVnd: shippingFeeRevenueVnd,
            RefundsVnd: refundsVnd,
            SoldCogsVnd: soldCogsVnd,
            ReturnRestockCogsVnd: returnRestockCogsVnd,
            ShipmentShippingCostVnd: shipmentShippingCostVnd,
            ShipmentReturnCostVnd: shipmentReturnCostVnd,
            CodSettlementFeesVnd: codSettlementFeesVnd,
            ReplacementOutCostVnd: replacementOutCostVnd,
            ReplacementReturnedCostVnd: replacementReturnedCostVnd,
            DamageMovementCostVnd: damageMovementCostVnd,
            AdjustmentStocktakeNetCostVnd: adjustmentStocktakeNetCostVnd,
            LostShipmentNetCostVnd: lostShipmentNetCostVnd,
            CostCorrectionNetVnd: costCorrectionNetVnd,
            OperatingExpensesVnd: operatingExpensesVnd,
            MarketingExpenseVnd: marketingExpenseVnd,
            FixedAndOtherExpenseVnd: fixedAndOtherExpenseVnd));

        return new PnlReportView(
            FromDate: period.FromDate,
            ToDate: period.ToDate,
            IncludeBackfilled: includeBackfilled,
            GeneratedAtUtc: nowUtc,
            DeliveredOrdersCount: deliveredOrdersCount,
            GrossMerchandiseVnd: metrics.GrossMerchandiseVnd,
            ShippingFeeRevenueVnd: metrics.ShippingFeeRevenueVnd,
            RefundsVnd: metrics.RefundsVnd,
            NetRevenueVnd: metrics.NetRevenueVnd,
            SoldCogsVnd: metrics.SoldCogsVnd,
            ReturnRestockCogsVnd: metrics.ReturnRestockCogsVnd,
            CogsVnd: metrics.CogsVnd,
            GrossProfitVnd: metrics.GrossProfitVnd,
            OperatingCostVnd: metrics.OperatingCostVnd,
            ContributionMargin1Vnd: metrics.ContributionMargin1Vnd,
            MarketingExpenseVnd: metrics.MarketingExpenseVnd,
            ContributionMargin2Vnd: metrics.ContributionMargin2Vnd,
            FixedAndOtherExpenseVnd: metrics.FixedAndOtherExpenseVnd,
            NetProfitVnd: metrics.NetProfitVnd,
            OperatingCostBreakdown: new PnlOperatingCostBreakdownView(
                ShipmentShippingCostVnd: shipmentShippingCostVnd,
                ShipmentReturnCostVnd: shipmentReturnCostVnd,
                CodSettlementFeesVnd: codSettlementFeesVnd,
                ReplacementOutCostVnd: replacementOutCostVnd,
                ReplacementReturnedCostVnd: replacementReturnedCostVnd,
                DamageMovementCostVnd: damageMovementCostVnd,
                AdjustmentStocktakeNetCostVnd: adjustmentStocktakeNetCostVnd,
                LostShipmentNetCostVnd: lostShipmentNetCostVnd,
                CostCorrectionNetVnd: costCorrectionNetVnd,
                OperatingExpensesVnd: operatingExpensesVnd),
            Completeness: completeness);
    }
}
