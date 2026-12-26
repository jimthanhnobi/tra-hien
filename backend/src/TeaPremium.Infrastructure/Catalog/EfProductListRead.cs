using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Catalog;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Catalog;

public sealed class EfProductListRead(AppDbContext db) : IProductListRead
{
    public async Task<ProductListLine[]> ReadAsync(IReadOnlyList<Guid> productIds, CancellationToken ct)
    {
        var rows = await (from v in db.Set<Variant>().AsNoTracking()
                          join p in db.Set<Product>() on v.ProductId equals p.Id
                          where productIds.Contains(p.Id)
                          join t in db.Set<ProductType>() on p.ProductTypeId equals t.Id
                          join s in db.Set<StockLevel>() on v.Id equals s.VariantId into levels
                          from s in levels.DefaultIfEmpty()
                          orderby v.Position, v.Id
                          select new
                          {
                              v.Id,
                              v.ProductId,
                              v.Sku,
                              ProductName = p.Name,
                              VariantName = v.Name,
                              TypeName = t.Name,
                              p.PrimaryCategoryId,
                              v.PriceVnd,
                              ProductStatus = p.Status,
                              VariantStatus = v.Status,
                              OnHand = s == null ? 0 : s.OnHand,
                              Reserved = s == null ? 0 : s.Reserved
                          }).ToArrayAsync(ct);
        var categories = await db.Set<Category>().AsNoTracking().Select(x => new { x.Id, x.ParentId, x.Name }).ToDictionaryAsync(x => x.Id, ct);
        var byProduct = rows.ToLookup(x => x.ProductId);
        return productIds.SelectMany(x => byProduct[x]).Select(x => new ProductListLine(x.ProductId, x.Id, x.Sku, x.ProductName, x.VariantName, x.TypeName, Path(x.PrimaryCategoryId),
            x.PriceVnd, x.ProductStatus, x.VariantStatus, x.OnHand, x.Reserved)).ToArray();

        // "Trà cụ / Ấm", as in the filter of the product list. BR-CAT-09 allows three levels at most.
        string? Path(Guid? id)
        {
            var names = new List<string>();
            for (var level = 0; level < 3 && id is { } key && categories.TryGetValue(key, out var category); level++, id = category.ParentId) names.Insert(0, category.Name);
            return names.Count == 0 ? null : string.Join(" / ", names);
        }
    }
}
