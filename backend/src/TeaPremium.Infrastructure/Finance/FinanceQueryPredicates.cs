using System.Data;
using System.Linq.Expressions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using TeaPremium.Application.Finance;
using TeaPremium.Application.Orders;
using TeaPremium.Domain.Orders;
using TeaPremium.Infrastructure.Persistence;
using PersistenceOrder = TeaPremium.Infrastructure.Persistence.Order;
using PersistenceShipment = TeaPremium.Infrastructure.Persistence.Shipment;

namespace TeaPremium.Infrastructure.Finance;

/// <summary>
/// Shared read-only EF query predicates for Phase 4 financial reports (P4-02..P4-05).
/// Maintains 100% parity with EfDashboardQueries (P2-16, BR-FIN-01, O3b) and GAP-P4-08 half-open bounds.
/// </summary>
public static class FinanceQueryPredicates
{
    /// <summary>
    /// A read-only snapshot. Inside another repeatable-read transaction it joins that one, so a file made of several
    /// reports reads them all at one instant; only the outer caller ends it.
    /// </summary>
    public static async Task<IDbContextTransaction> BeginReadOnlySnapshotAsync(AppDbContext db, CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is { } outer && outer.GetDbTransaction().IsolationLevel == IsolationLevel.RepeatableRead)
        {
            await db.Database.ExecuteSqlRawAsync("SET TRANSACTION READ ONLY", ct);
            return new JoinedSnapshot(outer.TransactionId);
        }
        var tx = await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead, ct);
        try
        {
            await db.Database.ExecuteSqlRawAsync("SET TRANSACTION READ ONLY", ct);
            return tx;
        }
        catch
        {
            await tx.DisposeAsync();
            throw;
        }
    }

    private sealed class JoinedSnapshot(Guid id) : IDbContextTransaction
    {
        public Guid TransactionId => id;
        public void Commit() { }
        public Task CommitAsync(CancellationToken cancellationToken = default) => Task.CompletedTask;
        public void Rollback() => throw new NotSupportedException("Only the caller that opened the snapshot may roll it back.");
        public Task RollbackAsync(CancellationToken cancellationToken = default) => throw new NotSupportedException("Only the caller that opened the snapshot may roll it back.");
        public void Dispose() { }
        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }

    /// <summary>
    /// BR-FIN-01 recognized orders in [FromUtc, ToUtc): delivered_at IS NOT NULL and within period,
    /// excluding backfilled orders unless includeBackfilled is true.
    /// </summary>
    public static IQueryable<PersistenceOrder> RecognizedOrders(
        AppDbContext db,
        FinancePeriodRange period,
        bool includeBackfilled) =>
        db.Set<PersistenceOrder>().AsNoTracking()
            .Where(o => o.DeliveredAt != null
                && o.DeliveredAt >= period.FromUtc
                && o.DeliveredAt < period.ToUtc
                && (includeBackfilled || !o.IsBackfilled));

    /// <summary>
    /// BR-FIN-02 / O3b commercial refunds (kind IN {'return', 'adjustment'}) refunded in [FromUtc, ToUtc)
    /// for orders that have ever been delivered (delivered_at IS NOT NULL), honoring includeBackfilled.
    /// refunds.amount_vnd already includes shipping_amount_vnd (zero double-count).
    /// </summary>
    public static IQueryable<Refund> CommercialRefunds(
        AppDbContext db,
        FinancePeriodRange period,
        bool includeBackfilled) =>
        from refund in db.Set<Refund>().AsNoTracking()
        join order in db.Set<PersistenceOrder>().AsNoTracking() on refund.OrderId equals order.Id
        where refund.RefundedAt >= period.FromUtc
              && refund.RefundedAt < period.ToUtc
              && (refund.Kind == RefundKind.Return || refund.Kind == RefundKind.Adjustment)
              && order.DeliveredAt != null
              && (includeBackfilled || !order.IsBackfilled)
        select refund;

    /// <summary>
    /// Non-cancelled shipments created in [FromUtc, ToUtc) for orders matching includeBackfilled (BR-FIN-02, GAP-P4-08).
    /// Includes order and replacement shipments regardless of whether the order was delivered (e.g. failed/shipping).
    /// </summary>
    public static IQueryable<PersistenceShipment> NonCancelledShipmentsInPeriod(
        AppDbContext db,
        FinancePeriodRange period,
        bool includeBackfilled) =>
        from shipment in db.Set<PersistenceShipment>().AsNoTracking()
        join order in db.Set<PersistenceOrder>().AsNoTracking() on shipment.OrderId equals order.Id
        where shipment.CreatedAt >= period.FromUtc
              && shipment.CreatedAt < period.ToUtc
              && shipment.Status != ShipmentStatus.Cancelled
              && (includeBackfilled || !order.IsBackfilled)
        select shipment;

    /// <summary>
    /// BR-SHP-06: order lines of parcels reported lost in [FromUtc, ToUtc). Replacement parcels are left out
    /// because their cost already entered F with the replacement_out movement.
    /// </summary>
    public static IQueryable<OrderLine> LostShipmentLines(AppDbContext db, FinancePeriodRange period, bool includeBackfilled) =>
        OrderShipmentLines(db, includeBackfilled, s => s.LostAt >= period.FromUtc && s.LostAt < period.ToUtc);

    /// <summary>
    /// BR-SHP-06: order lines of parcels that were reported lost and came back in [FromUtc, ToUtc).
    /// </summary>
    public static IQueryable<OrderLine> FoundShipmentLines(AppDbContext db, FinancePeriodRange period, bool includeBackfilled) =>
        OrderShipmentLines(db, includeBackfilled,
            s => s.LostAt != null && s.ReturnedAt >= period.FromUtc && s.ReturnedAt < period.ToUtc);

    private static IQueryable<OrderLine> OrderShipmentLines(
        AppDbContext db, bool includeBackfilled, Expression<Func<PersistenceShipment, bool>> filter) =>
        from shipment in db.Set<PersistenceShipment>().AsNoTracking().Where(filter)
        join order in db.Set<PersistenceOrder>().AsNoTracking() on shipment.OrderId equals order.Id
        join line in db.Set<OrderLine>().AsNoTracking() on order.Id equals line.OrderId
        where shipment.Purpose == ShipmentPurpose.Order && (includeBackfilled || !order.IsBackfilled)
        select line;

    /// <summary>
    /// Expenses incurred in half-open Vietnam calendar range [FromDate, ToDate) (GAP-P4-08).
    /// </summary>
    public static IQueryable<Expense> ExpensesInPeriod(AppDbContext db, FinancePeriodRange period) =>
        db.Set<Expense>().AsNoTracking()
            .Where(e => e.IncurredOn >= period.FromDate && e.IncurredOn < period.ToDate);

    /// <summary>
    /// GAP-P4-01 C2 return restock movements in [FromUtc, ToUtc):
    /// strictly movement_type='return_restock', ref_type='return', reason starting with 'return_receive_goods:'
    /// and non-null unit_cost_vnd. Excludes replacement_returned:* (reverses F) and ref_type='order' (G16).
    /// </summary>
    public static IQueryable<StockMovement> ReturnReceiveGoodsRestocks(AppDbContext db, FinancePeriodRange period)
    {
        var receiveGoodsPrefix = ReturnInventoryMarkers.ReceiveGoodsPrefix;
        return db.Set<StockMovement>().AsNoTracking()
            .Where(m => m.OccurredAt >= period.FromUtc
                && m.OccurredAt < period.ToUtc
                && m.UnitCostVnd != null
                && m.MovementType == "return_restock"
                && m.RefType == "return"
                && m.Reason != null
                && m.Reason.StartsWith(receiveGoodsPrefix));
    }
}
