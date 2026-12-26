using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Inventory;
using TeaPremium.Application.Orders;
using TeaPremium.Domain.Inventory;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Inventory;

public sealed class EfCostCorrectionStore(AppDbContext db) : ICostCorrectionStore
{
    private const int MaxListed = 200;

    public Task<Guid?> FindVariantAsync(Guid movementId, CancellationToken ct) =>
        db.Set<StockMovement>().AsNoTracking().Where(x => x.Id == movementId).Select(x => (Guid?)x.VariantId).SingleOrDefaultAsync(ct);

    public async Task<CostLedger> ReadLedgerAsync(Guid variantId, CancellationToken ct)
    {
        var rows = await db.Set<StockMovement>().AsNoTracking().Where(x => x.VariantId == variantId)
            .OrderBy(x => x.OccurredAt).ThenBy(x => x.Id)
            .Select(x => new { x.Id, x.MovementType, x.Quantity, x.UnitCostVnd, x.OnHandAfter, x.OccurredAt, x.RefType, x.RefId, x.Reason })
            .ToArrayAsync(ct);
        var returnIds = rows.Where(x => x is { MovementType: "return_restock", RefType: "return", RefId: not null })
            .Select(x => x.RefId!.Value).Distinct().ToArray();
        var orders = returnIds.Length == 0
            ? []
            : await db.Set<ReturnRequest>().AsNoTracking().Where(x => returnIds.Contains(x.Id))
                .ToDictionaryAsync(x => x.Id, x => x.OrderId, ct);
        var corrections = await db.Set<CostCorrection>().AsNoTracking().Where(x => x.VariantId == variantId)
            .OrderBy(x => x.OccurredAt).ThenBy(x => x.Id)
            .Select(x => new RecordedCostCorrection(x.MovementId, x.NewUnitCostVnd, x.OccurredAt)).ToArrayAsync(ct);

        return new(rows.Select(x => new CostLedgerEntry(x.Id, x.MovementType, x.Quantity, x.UnitCostVnd, x.OnHandAfter,
            x.OccurredAt, IssueKey(x.MovementType, x.RefType, x.RefId, x.Reason, orders))).ToArray(), corrections);
    }

    public async Task SaveAsync(NewCostCorrection correction, CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is null) throw new InvalidOperationException("Inventory writes require the command transaction.");
        var level = db.Set<StockLevel>().Local.Single(x => x.VariantId == correction.VariantId);
        level.AvgCostVnd = correction.Plan.AvgCostAfterVnd;
        level.UpdatedAt = correction.OccurredAt;
        db.Add(new CostCorrection
        {
            Id = correction.Id,
            VariantId = correction.VariantId,
            MovementId = correction.MovementId,
            OldUnitCostVnd = correction.Plan.OldUnitCostVnd,
            NewUnitCostVnd = correction.NewUnitCostVnd,
            NewUnitCostCny = correction.Cny?.UnitCostCny,
            NewExchangeRate = correction.Cny?.ExchangeRate,
            AvgCostBeforeVnd = correction.Plan.AvgCostBeforeVnd,
            AvgCostAfterVnd = correction.Plan.AvgCostAfterVnd,
            OnHand = correction.Plan.OnHand,
            ExpensedVnd = correction.Plan.ExpensedVnd,
            Reason = correction.Reason,
            ActorId = correction.ActorId,
            OccurredAt = correction.OccurredAt
        });
        await db.SaveChangesAsync(ct);
    }

    public async Task<IReadOnlyList<CostCorrectionView>?> ListAsync(Guid variantId, CancellationToken ct)
    {
        if (!await db.Set<Variant>().AnyAsync(x => x.Id == variantId, ct)) return null;
        return await (from correction in db.Set<CostCorrection>().AsNoTracking()
                      join movement in db.Set<StockMovement>() on correction.MovementId equals movement.Id
                      where correction.VariantId == variantId
                      orderby correction.OccurredAt descending, correction.Id descending
                      select new CostCorrectionView(correction.Id, correction.MovementId, movement.MovementType,
                          movement.RefType == "receipt" ? movement.RefId : null, correction.OldUnitCostVnd, correction.NewUnitCostVnd,
                          correction.AvgCostBeforeVnd, correction.AvgCostAfterVnd, correction.OnHand, correction.ExpensedVnd,
                          correction.Reason, correction.ActorId, correction.OccurredAt,
                          correction.NewUnitCostCny, correction.NewExchangeRate))
            .Take(MaxListed).ToArrayAsync(ct);
    }

    // Links goods that came back to the row that sent them out: the order's sale, or the replacement parcel.
    internal static string? IssueKey(string type, string? refType, Guid? refId, string? reason, Dictionary<Guid, Guid> orders)
    {
        if (refId is not { } id) return null;
        switch (type)
        {
            case "sale" when refType == "order":
            case "return_restock" when refType == "order":
                return "order:" + id.ToString("D");
            case "replacement_out" when refType == "return":
                return ReplacementKey(reason, ReturnInventoryMarkers.ReplacementOutPrefix);
            case "return_restock" when refType == "return":
                return ReplacementKey(reason, ReturnInventoryMarkers.ReplacementReturnedPrefix)
                    ?? (orders.TryGetValue(id, out var order) ? "order:" + order.ToString("D") : null);
            default:
                return null;
        }
    }

    private static string? ReplacementKey(string? reason, string prefix) =>
        reason?.StartsWith(prefix, StringComparison.Ordinal) == true ? "replacement:" + reason[prefix.Length..] : null;
}
