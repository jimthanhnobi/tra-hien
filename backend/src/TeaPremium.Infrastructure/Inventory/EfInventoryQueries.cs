using System.Data;
using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Inventory;
using TeaPremium.Application.Time;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Inventory;

public sealed class EfInventoryQueries(AppDbContext db, IClock clock) : IInventoryQueries
{
    private sealed class StockRow
    {
        public required Variant Variant { get; init; }
        public required Product Product { get; init; }
        public StockLevel? Level { get; init; }
        public int Available { get; init; }
        public bool Low { get; init; }
    }

    // One filter for the list and its totals, so the two can never disagree.
    private async Task<IQueryable<StockRow>> FilterAsync(string? q, string? status, Guid? typeId, CancellationToken ct)
    {
        var rows = from variant in db.Set<Variant>()
                   join product in db.Set<Product>() on variant.ProductId equals product.Id
                   join level in db.Set<StockLevel>() on variant.Id equals level.VariantId into levels
                   from level in levels.DefaultIfEmpty()
                   let available = level == null ? 0 : level.OnHand - level.Reserved
                   let low = variant.LowStockThreshold > 0 && available <= variant.LowStockThreshold
                   select new StockRow { Variant = variant, Product = product, Level = level, Available = available, Low = low };
        if (typeId is { } type) rows = rows.Where(x => x.Product.ProductTypeId == type);
        if (!string.IsNullOrWhiteSpace(q))
        {
            var normalized = await db.Database.SqlQuery<string>($"SELECT public.f_unaccent({q}) AS \"Value\"").SingleAsync(ct);
            foreach (var token in normalized.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries))
            {
                var skuToken = token.ToUpperInvariant();
                rows = rows.Where(x => x.Product.SearchText.Contains(token) || x.Variant.Sku.Contains(skuToken));
            }
        }
        return status switch
        {
            "in" => rows.Where(x => x.Available > 0),
            "out" => rows.Where(x => x.Available == 0),
            "low" => rows.Where(x => x.Low),
            _ => rows
        };
    }

    public async Task<InventorySummaryView> SummaryAsync(GetInventorySummary query, CancellationToken ct)
    {
        var rows = await FilterAsync(query.Q, query.Status, query.Type, ct);
        var totals = await rows.Where(x => x.Level != null && x.Level.OnHand > 0).GroupBy(_ => 1).Select(g => new
        {
            Stocked = g.LongCount(),
            OnHand = g.Sum(x => (long)x.Level!.OnHand),
            Reserved = g.Sum(x => (long)x.Level!.Reserved),
            Cost = g.Sum(x => x.Level!.OnHand * (x.Level.AvgCostVnd ?? 0L)),
            MissingCost = g.LongCount(x => x.Level!.AvgCostVnd == null),
            List = g.Sum(x => x.Level!.OnHand * (x.Variant.PriceVnd ?? 0L)),
            MissingPrice = g.LongCount(x => x.Variant.PriceVnd == null)
        }).SingleOrDefaultAsync(ct);
        var onHand = totals?.OnHand ?? 0;
        var reserved = totals?.Reserved ?? 0;
        return query.Costs
            ? new(totals?.Stocked ?? 0, onHand, reserved, onHand - reserved,
                totals?.Cost ?? 0, totals?.MissingCost ?? 0, totals?.List ?? 0, totals?.MissingPrice ?? 0)
            : new(totals?.Stocked ?? 0, onHand, reserved, onHand - reserved);
    }

    public async Task<CatalogPage<InventoryStockView>> ListAsync(ListInventory query, CancellationToken ct)
    {
        var rows = await FilterAsync(query.Q, query.Status, query.Type, ct);
        if (query.VariantId is { } variantId) rows = rows.Where(x => x.Variant.Id == variantId);
        if (query.ProductId is { } productId) rows = rows.Where(x => x.Variant.ProductId == productId);
        var total = await rows.LongCountAsync(ct);
        var detailed = query.Detailed;
        var costs = detailed && query.Costs;
        var items = await rows.OrderBy(x => x.Variant.Sku).ThenBy(x => x.Variant.Id)
            .Skip((query.Page - 1) * query.PageSize).Take(query.PageSize)
            .Select(x => new InventoryStockView(x.Variant.Id, x.Variant.ProductId, x.Product.ProductTypeId, x.Product.Name,
                x.Variant.Name, x.Variant.Sku, x.Available > 0 ? "in_stock" : "out_of_stock",
                detailed ? x.Level == null ? 0 : x.Level.OnHand : null,
                detailed ? x.Level == null ? 0 : x.Level.Reserved : null,
                detailed ? x.Available : null, detailed ? x.Low : null,
                costs && x.Level != null ? x.Level.AvgCostVnd : null)).ToArrayAsync(ct);
        if (costs && items.Length != 0)
        {
            var last = await LastPurchasesAsync(items.Select(x => x.VariantId).ToArray(), ct);
            items = items.Select(x => x with { LastPurchase = last.GetValueOrDefault(x.VariantId) }).ToArray();
        }
        return new(items, query.Page, query.PageSize, total);
    }

    public async Task<CatalogPage<InventoryMovementView>?> MovementsAsync(ListMovements query, CancellationToken ct)
    {
        var label = await (from variant in db.Set<Variant>()
                           join product in db.Set<Product>() on variant.ProductId equals product.Id
                           where variant.Id == query.VariantId
                           select new { variant.Sku, ProductName = product.Name, VariantName = variant.Name }).SingleOrDefaultAsync(ct);
        if (label is null) return null;
        var rows = db.Set<StockMovement>().Where(x => x.VariantId == query.VariantId);
        if (query.Type is { } type) rows = rows.Where(x => x.MovementType == type);
        if (query.From is { } from) rows = rows.Where(x => x.OccurredAt >= from);
        if (query.To is { } to) rows = rows.Where(x => x.OccurredAt < to);
        var total = await rows.LongCountAsync(ct);
        var costs = query.Costs;
        var items = await rows.OrderByDescending(x => x.OccurredAt).ThenByDescending(x => x.Id)
            .Skip((query.Page - 1) * query.PageSize).Take(query.PageSize)
            .Select(x => new InventoryMovementView(x.Id, x.MovementType, x.Quantity, x.OnHandAfter, x.RefType, x.RefId,
                x.Reason, x.ActorType, x.ActorId, x.OccurredAt, x.CreatedAt, costs ? x.UnitCostVnd : null,
                costs
                    ? db.Set<CostCorrection>().Where(c => c.MovementId == x.Id).OrderByDescending(c => c.OccurredAt).ThenByDescending(c => c.Id)
                        .Select(c => (long?)c.NewUnitCostVnd).FirstOrDefault()
                    : null, label.Sku, label.ProductName, label.VariantName)).ToArrayAsync(ct);
        return new(items, query.Page, query.PageSize, total);
    }

    // One read for the whole page of the stock list.
    private async Task<Dictionary<Guid, PurchasePrice>> LastPurchasesAsync(Guid[] variants, CancellationToken ct)
    {
        var rows = await db.Set<Variant>().AsNoTracking().Where(x => variants.Contains(x.Id))
            .Select(x => new
            {
                x.Id,
                Last = db.Set<StockMovement>()
                    .Where(m => m.VariantId == x.Id && (m.MovementType == "receipt" || m.MovementType == "opening") && m.UnitCostVnd != null)
                    .OrderByDescending(m => m.OccurredAt).ThenByDescending(m => m.Id)
                    .Select(m => new
                    {
                        m.OccurredAt,
                        m.UnitCostVnd,
                        m.UnitCostCny,
                        m.ExchangeRate,
                        Corrected = db.Set<CostCorrection>().Where(c => c.MovementId == m.Id).OrderByDescending(c => c.OccurredAt).ThenByDescending(c => c.Id)
                            .Select(c => new { c.NewUnitCostVnd, c.NewUnitCostCny, c.NewExchangeRate }).FirstOrDefault()
                    }).FirstOrDefault()
            }).ToArrayAsync(ct);
        return rows.Where(x => x.Last != null).ToDictionary(x => x.Id, x => x.Last!.Corrected is { } fix
            ? new PurchasePrice(x.Last.OccurredAt, fix.NewUnitCostVnd, fix.NewUnitCostCny, fix.NewExchangeRate)
            : new PurchasePrice(x.Last.OccurredAt, x.Last.UnitCostVnd!.Value, x.Last.UnitCostCny, x.Last.ExchangeRate));
    }

    public async Task<CatalogPage<PurchaseHistoryItem>?> PurchasesAsync(Guid variantId, int page, int pageSize, CancellationToken ct)
    {
        if (!await db.Set<Variant>().AnyAsync(x => x.Id == variantId, ct)) return null;
        var rows = db.Set<StockMovement>().AsNoTracking()
            .Where(x => x.VariantId == variantId && (x.MovementType == "receipt" || x.MovementType == "opening"));
        var total = await rows.LongCountAsync(ct);
        var items = await rows.OrderByDescending(x => x.OccurredAt).ThenByDescending(x => x.Id).Skip((page - 1) * pageSize).Take(pageSize)
            .Select(x => new
            {
                Row = x,
                Receipt = db.Set<Receipt>().Where(r => x.RefType == "receipt" && r.Id == x.RefId)
                    .Select(r => new { r.Id, r.Code, r.SupplierName }).FirstOrDefault(),
                Corrected = db.Set<CostCorrection>().Where(c => c.MovementId == x.Id).OrderByDescending(c => c.OccurredAt).ThenByDescending(c => c.Id)
                    .Select(c => new { c.NewUnitCostVnd, c.NewUnitCostCny, c.NewExchangeRate }).FirstOrDefault()
            }).ToArrayAsync(ct);
        return new(items.Select(x => new PurchaseHistoryItem(x.Row.Id, x.Row.MovementType, x.Row.OccurredAt, x.Receipt?.Id, x.Receipt?.Code,
            x.Receipt?.SupplierName, x.Row.Quantity, x.Row.UnitCostVnd, x.Row.UnitCostCny, x.Row.ExchangeRate,
            x.Corrected?.NewUnitCostVnd, x.Corrected?.NewUnitCostCny, x.Corrected?.NewExchangeRate)).ToArray(), page, pageSize, total);
    }

    public async Task<InventoryAlertsView> AlertsAsync(GetInventoryAlerts query, CancellationToken ct)
    {
        var ownsTransaction = db.Database.CurrentTransaction is null;
        await using var tx = ownsTransaction
            ? await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead, ct)
            : null;

        var checkedAt = clock.UtcNow.UtcDateTime;
        var deadCount = await db.OutboxMessages.AsNoTracking()
            .LongCountAsync(x => x.Type == InventoryAlert.Message && x.Status == "dead", ct);

        var lowQuery = from variant in db.Set<Variant>().AsNoTracking()
                       join product in db.Set<Product>().AsNoTracking() on variant.ProductId equals product.Id
                       join level in db.Set<StockLevel>().AsNoTracking() on variant.Id equals level.VariantId into levels
                       from level in levels.DefaultIfEmpty()
                       let onHand = level == null ? 0 : level.OnHand
                       let reserved = level == null ? 0 : level.Reserved
                       let available = onHand - reserved
                       where variant.LowStockThreshold > 0 && available <= variant.LowStockThreshold
                       select new { variant, product, onHand, reserved, available };

        var lowTotal = await lowQuery.LongCountAsync(ct);
        var lowItems = await lowQuery.OrderBy(x => x.variant.Sku).ThenBy(x => x.variant.Id)
            .Take(query.Limit)
            .Select(x => new LowStockAlertItem(
                x.variant.Id,
                x.variant.ProductId,
                x.product.Name,
                x.variant.Name,
                x.variant.Sku,
                x.onHand,
                x.reserved,
                x.available,
                x.variant.LowStockThreshold))
            .ToArrayAsync(ct);

        var mismatchQuery = from variant in db.Set<Variant>().AsNoTracking()
                            join product in db.Set<Product>().AsNoTracking() on variant.ProductId equals product.Id
                            join level in db.Set<StockLevel>().AsNoTracking() on variant.Id equals level.VariantId into levels
                            from level in levels.DefaultIfEmpty()
                            let hasLevel = level != null
                            let onHand = level == null ? 0 : level.OnHand
                            let ledgerQty = db.Set<StockMovement>().Where(m => m.VariantId == variant.Id).Sum(m => (long?)m.Quantity) ?? 0L
                            where ledgerQty != (long)onHand
                            select new { variant, product, hasLevel, onHand, ledgerQty };

        var mismatchTotal = await mismatchQuery.LongCountAsync(ct);
        var mismatches = await mismatchQuery.OrderBy(x => x.variant.Sku).ThenBy(x => x.variant.Id)
            .Take(query.Limit)
            .Select(x => new InventoryMismatchItem(
                x.variant.Id,
                x.variant.ProductId,
                x.product.Name,
                x.variant.Name,
                x.variant.Sku,
                x.hasLevel,
                x.onHand,
                x.ledgerQty,
                x.ledgerQty - x.onHand))
            .ToArrayAsync(ct);

        if (tx is not null)
            await tx.CommitAsync(ct);

        return new(checkedAt, deadCount, lowTotal, lowItems, mismatchTotal, mismatches);
    }
}
