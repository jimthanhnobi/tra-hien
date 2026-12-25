using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Catalog;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Catalog;

public sealed class EfVariantCodes(AppDbContext db) : IVariantCodes
{
    public async Task<VariantLookupResult> LookupAsync(IReadOnlyList<string> lines, bool quantities, CancellationToken ct)
    {
        // Two reads however many lines: the names of the whole catalogue, then the stock of what was found.
        var rows = from v in db.Set<Variant>().AsNoTracking()
                   join p in db.Set<Product>() on v.ProductId equals p.Id
                   select new { v.Id, v.ProductId, v.Sku, ProductName = p.Name, VariantName = v.Name, VariantStatus = v.Status, ProductStatus = p.Status };
        var scanned = lines.Select(x => ProductQrCode.TryReadAddress(x.Trim(), out var id, out _) ? id : (Guid?)null).ToArray();
        if (scanned.OfType<Guid>().ToArray() is var only && only.Length == lines.Count) rows = rows.Where(x => only.Contains(x.Id));
        var matcher = new VariantMatcher((await rows.ToArrayAsync(ct))
            .Select(x => new VariantLookupRow(x.Id, x.ProductId, x.Sku, x.ProductName, x.VariantName, x.VariantStatus, x.ProductStatus)));
        var found = lines.Select(matcher.Match).ToArray();

        var ids = found.SelectMany(x => x.Suggestions.Append(x.Row)).OfType<VariantLookupRow>().Select(x => x.VariantId).Distinct().ToArray();
        var stock = await (from v in db.Set<Variant>().AsNoTracking()
                           where ids.Contains(v.Id)
                           join s in db.Set<StockLevel>() on v.Id equals s.VariantId into levels
                           from s in levels.DefaultIfEmpty()
                           select new { v.Id, v.IsUniquePiece, OnHand = s == null ? 0 : s.OnHand, Reserved = s == null ? 0 : s.Reserved }).ToDictionaryAsync(x => x.Id, ct);

        return new(found.Select((x, index) => new VariantLookupLine(index, x.Row is not null ? "matched" : x.Total > 0 ? "choose" : "not_found", x.By,
            x.Row is null ? null : Item(x.Row), x.Suggestions.Select(Item).ToArray(), x.Total)).ToArray());

        VariantLookupItem Item(VariantLookupRow row)
        {
            var level = stock.GetValueOrDefault(row.VariantId);
            var (onHand, reserved) = (level?.OnHand ?? 0, level?.Reserved ?? 0);
            return new(row.VariantId, row.ProductId, row.Sku, row.ProductName, row.VariantName, level?.IsUniquePiece ?? false, row.VariantStatus, row.ProductStatus,
                onHand > reserved ? "in_stock" : "out_of_stock", quantities ? onHand : null, quantities ? reserved : null, quantities ? onHand - reserved : null);
        }
    }

    public async Task<(ProductLabel[] Labels, Guid[] MissingIds)> LabelsAsync(IReadOnlyList<Guid> productIds, IReadOnlyList<Guid> variantIds,
        string storeBaseUrl, bool quantities, CancellationToken ct)
    {
        var rows = await (from v in db.Set<Variant>().AsNoTracking()
                          join p in db.Set<Product>() on v.ProductId equals p.Id
                          where variantIds.Contains(v.Id) || productIds.Contains(v.ProductId) && v.Status == "active"
                          join s in db.Set<StockLevel>() on v.Id equals s.VariantId into levels
                          from s in levels.DefaultIfEmpty()
                          orderby v.Position, v.Id
                          select new { v.Id, v.ProductId, v.Sku, ProductName = p.Name, VariantName = v.Name, v.PriceVnd, VariantStatus = v.Status, ProductStatus = p.Status, OnHand = s == null ? 0 : s.OnHand })
            .ToArrayAsync(ct);
        var byProduct = rows.Where(x => x.VariantStatus == "active").ToLookup(x => x.ProductId);
        var byVariant = rows.ToDictionary(x => x.Id);
        var labels = productIds.SelectMany(x => byProduct[x]).Concat(variantIds.Where(byVariant.ContainsKey).Select(x => byVariant[x])).DistinctBy(x => x.Id)
            .Select(x => new ProductLabel(x.Id, x.ProductId, x.Sku, x.ProductName, x.VariantName, ProductQrCode.Url(storeBaseUrl, x.Id), x.PriceVnd,
                x.VariantStatus, x.ProductStatus, quantities ? x.OnHand : null)).ToArray();
        return (labels, productIds.Where(x => !byProduct.Contains(x)).Concat(variantIds.Where(x => !byVariant.ContainsKey(x))).Distinct().ToArray());
    }

    public Task<StoreQrTarget?> StoreTargetAsync(Guid variantId, CancellationToken ct) =>
        (from v in db.Set<Variant>().AsNoTracking()
         join p in db.Set<Product>() on v.ProductId equals p.Id
         // An archived product keeps the redirect of its own page (BR-CAT-08); a draft stays unknown.
         where v.Id == variantId && (p.Status == "active" || p.Status == "archived" && p.FirstPublishedAt != null)
         select new StoreQrTarget(p.Slug, p.Status == "active" && v.Status == "active" && v.PriceVnd > 0 ? v.Sku : null)).SingleOrDefaultAsync(ct);
}
