using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Finance;
using TeaPremium.Domain.Finance;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Finance;

/// <summary>
/// Read-only RepeatableRead snapshot query for BR-FIN-07 slow-moving inventory report (P4-04, GAP-P4-03/07/09).
/// Filters on_hand &gt; 0 and COALESCE(last_sale_at, last_inbound_at, variant.created_at) &lt;= cutoff(days),
/// retains inactive variants still holding stock capital, and reports inventoryValueVnd + missingAvgCostCount.
/// Never selects PII.
/// </summary>
public sealed class EfSlowStockReportQuery(AppDbContext db) : ISlowStockReportQuery
{
    public async Task<SlowStockReportView> GetAsync(
        int days,
        int page,
        int pageSize,
        DateTimeOffset nowUtc,
        CancellationToken ct)
    {
        await using var tx = await FinanceQueryPredicates.BeginReadOnlySnapshotAsync(db, ct);

        var inStockVariants = await (
            from stock in db.Set<StockLevel>().AsNoTracking()
            where stock.OnHand > 0
            join variant in db.Set<Variant>().AsNoTracking() on stock.VariantId equals variant.Id
            join product in db.Set<Product>().AsNoTracking() on variant.ProductId equals product.Id
            join productType in db.Set<ProductType>().AsNoTracking() on product.ProductTypeId equals productType.Id
            join material in db.Set<Material>().AsNoTracking() on product.MaterialId equals (Guid?)material.Id into materialGroup
            from material in materialGroup.DefaultIfEmpty()
            join artisan in db.Set<Artisan>().AsNoTracking() on product.ArtisanId equals (Guid?)artisan.Id into artisanGroup
            from artisan in artisanGroup.DefaultIfEmpty()
            select new
            {
                variant.Id,
                variant.ProductId,
                variant.Sku,
                ProductName = product.Name,
                VariantName = variant.Name,
                ProductTypeName = productType.Name,
                MaterialName = material == null ? null : material.Name,
                ArtisanName = artisan == null ? null : artisan.Name,
                ProductStatus = product.Status,
                VariantStatus = variant.Status,
                variant.IsUniquePiece,
                stock.OnHand,
                stock.Reserved,
                stock.AvgCostVnd,
                variant.CreatedAt
            })
            .ToArrayAsync(ct);

        Dictionary<Guid, DateTime> lastSaleByVariant;
        Dictionary<Guid, DateTime> lastInboundByVariant;

        if (inStockVariants.Length == 0)
        {
            lastSaleByVariant = [];
            lastInboundByVariant = [];
        }
        else
        {
            var variantIds = inStockVariants.Select(v => v.Id).ToArray();

            var movementDates = await db.Set<StockMovement>().AsNoTracking()
                .Where(m => variantIds.Contains(m.VariantId)
                    && (m.MovementType == "sale"
                        || m.MovementType == "receipt"
                        || m.MovementType == "opening"))
                .GroupBy(m => new { m.VariantId, m.MovementType })
                .Select(g => new
                {
                    g.Key.VariantId,
                    g.Key.MovementType,
                    LastOccurredAt = g.Max(m => m.OccurredAt)
                })
                .ToArrayAsync(ct);

            lastSaleByVariant = new Dictionary<Guid, DateTime>();
            lastInboundByVariant = new Dictionary<Guid, DateTime>();
            foreach (var row in movementDates)
            {
                if (string.Equals(row.MovementType, "sale", StringComparison.Ordinal))
                {
                    lastSaleByVariant[row.VariantId] = row.LastOccurredAt;
                }
                else if (!lastInboundByVariant.TryGetValue(row.VariantId, out var existingInbound)
                    || row.LastOccurredAt > existingInbound)
                {
                    lastInboundByVariant[row.VariantId] = row.LastOccurredAt;
                }
            }
        }

        await tx.CommitAsync(ct);

        var candidates = inStockVariants.Select(v => new SlowStockCandidateInput(
            VariantId: v.Id,
            ProductId: v.ProductId,
            Sku: v.Sku,
            ProductName: v.ProductName,
            VariantName: v.VariantName,
            ProductTypeName: v.ProductTypeName,
            MaterialName: v.MaterialName,
            ArtisanName: v.ArtisanName,
            ProductStatus: v.ProductStatus,
            VariantStatus: v.VariantStatus,
            IsUniquePiece: v.IsUniquePiece,
            OnHand: v.OnHand,
            Reserved: v.Reserved,
            AvgCostVnd: v.AvgCostVnd,
            LastSaleAtUtc: lastSaleByVariant.TryGetValue(v.Id, out var saleAt) ? saleAt : null,
            LastInboundAtUtc: lastInboundByVariant.TryGetValue(v.Id, out var inboundAt) ? inboundAt : null,
            VariantCreatedAtUtc: v.CreatedAt)).ToArray();

        var calculated = SlowStockCalculator.Calculate(days, nowUtc, candidates);
        var skipLong = checked((long)(page - 1) * pageSize);
        var pagedItems = skipLong >= calculated.Items.Count
            ? []
            : calculated.Items
                .Skip((int)skipLong)
                .Take(pageSize)
                .Select(SlowStockItemView.FromDomain)
                .ToArray();

        return new SlowStockReportView(
            DaysThreshold: calculated.DaysThreshold,
            CutoffUtc: calculated.CutoffUtc,
            GeneratedAtUtc: nowUtc,
            Page: page,
            PageSize: pageSize,
            TotalItems: calculated.Items.Count,
            TotalOnHandQuantity: calculated.TotalOnHandQuantity,
            InventoryValueVnd: calculated.TotalInventoryValueVnd,
            MissingAvgCostCount: calculated.MissingAvgCostCount,
            HasIncompleteValuation: calculated.HasIncompleteValuation,
            WarningMessage: calculated.WarningMessage,
            Items: pagedItems);
    }
}
