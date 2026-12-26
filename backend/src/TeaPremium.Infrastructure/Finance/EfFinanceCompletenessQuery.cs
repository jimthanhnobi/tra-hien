using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Finance;
using TeaPremium.Application.Orders;
using TeaPremium.Domain.Finance;
using TeaPremium.Domain.Orders;
using TeaPremium.Infrastructure.Persistence;
using PersistenceOrder = TeaPremium.Infrastructure.Persistence.Order;

namespace TeaPremium.Infrastructure.Finance;

/// <summary>
/// Period-scoped BR-FIN-03 + G16 data completeness query shared across P4-02..P4-05.
/// Joins the caller's active RepeatableRead snapshot transaction when present, or opens a read-only RepeatableRead snapshot.
/// </summary>
public sealed class EfFinanceCompletenessQuery(AppDbContext db) : IFinanceCompletenessQuery
{
    public async Task<FinanceCompletenessView> GetCompletenessAsync(
        FinancePeriodRange period,
        bool includeBackfilled,
        DateTimeOffset nowUtc,
        CancellationToken ct)
    {
        var ownsTransaction = db.Database.CurrentTransaction is null;
        await using var ownedTx = ownsTransaction
            ? await FinanceQueryPredicates.BeginReadOnlySnapshotAsync(db, ct)
            : null;

        var missingOrderLineCostCount = await (
            from line in db.Set<OrderLine>().AsNoTracking()
            join order in FinanceQueryPredicates.RecognizedOrders(db, period, includeBackfilled) on line.OrderId equals order.Id
            where line.UnitCostVnd == null
            select line.Id).LongCountAsync(ct);
        // BR-SHP-06: a lost parcel without a cost understates the loss in F the same way.
        missingOrderLineCostCount += await FinanceQueryPredicates.LostShipmentLines(db, period, includeBackfilled)
            .Where(line => line.UnitCostVnd == null)
            .LongCountAsync(ct);

        var receiveGoodsPrefix = ReturnInventoryMarkers.ReceiveGoodsPrefix;
        var replacementReturnedPrefix = ReturnInventoryMarkers.ReplacementReturnedPrefix;

        var missingMovementCostCount = await db.Set<StockMovement>().AsNoTracking()
            .Where(m => m.OccurredAt >= period.FromUtc
                && m.OccurredAt < period.ToUtc
                && m.UnitCostVnd == null
                && (m.MovementType == "replacement_out"
                    || m.MovementType == "damage"
                    || m.MovementType == "adjustment"
                    || m.MovementType == "stocktake"
                    || (m.MovementType == "return_restock"
                        && m.RefType == "return"
                        && m.Reason != null
                        && (m.Reason.StartsWith(receiveGoodsPrefix)
                            || m.Reason.StartsWith(replacementReturnedPrefix)))))
            .LongCountAsync(ct);

        var missingShippingCostCount = await FinanceQueryPredicates
            .NonCancelledShipmentsInPeriod(db, period, includeBackfilled)
            .Where(s => s.ShippingCostVnd == null)
            .LongCountAsync(ct);

        var unsettledCodOrdersCount = await (
            from payment in db.Set<Payment>().AsNoTracking()
            join order in FinanceQueryPredicates.RecognizedOrders(db, period, includeBackfilled) on payment.OrderId equals order.Id
            where payment.Method == PaymentMethod.Cod
                  && payment.Status == PaymentRecordStatus.AwaitingSettlement
            select payment.OrderId)
            .Distinct()
            .LongCountAsync(ct);

        // GAP-P4-08: stale shipping orders > 10 days since shipped_at AND placed_at < toUtc.
        var staleCutoffUtc = nowUtc.UtcDateTime.AddDays(-PnlCalculator.StaleShippingDaysThreshold);
        var staleShippingOrdersCount = await db.Set<PersistenceOrder>().AsNoTracking()
            .Where(o => o.Status == OrderStatus.Shipping
                && o.ShippedAt != null
                && o.ShippedAt < staleCutoffUtc
                && o.PlacedAt < period.ToUtc
                && (includeBackfilled || !o.IsBackfilled))
            .LongCountAsync(ct);

        // G16 supplementary indicator: failed shipments in period not yet confirmed returned to warehouse.
        var unreturnedFailedShipmentsCount = await FinanceQueryPredicates
            .NonCancelledShipmentsInPeriod(db, period, includeBackfilled)
            .Where(s => s.Status == ShipmentStatus.Failed)
            .LongCountAsync(ct);

        if (ownedTx is not null)
            await ownedTx.CommitAsync(ct);

        var state = PnlCalculator.EvaluateCompleteness(
            missingOrderLineCostCount,
            missingMovementCostCount,
            missingShippingCostCount,
            unsettledCodOrdersCount,
            staleShippingOrdersCount,
            unreturnedFailedShipmentsCount);

        return FinanceCompletenessView.FromState(state);
    }
}
