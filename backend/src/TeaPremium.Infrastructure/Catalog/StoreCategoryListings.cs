using Microsoft.EntityFrameworkCore;
using TeaPremium.Domain.Catalog;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Catalog;

/// <summary>
/// 09-seo.md §2: a visible category is indexable only while its public listing shows at least one product.
/// Uses the same eligibility as the storefront listing (active product, active variant with a valid price,
/// products of visible descendants included), so page, sitemap and SEO audit always agree.
/// </summary>
internal static class StoreCategoryListings
{
    /// <summary>Categories linked directly to a listed product; may contain duplicates.</summary>
    public static IQueryable<Guid> Direct(AppDbContext db) =>
        db.Set<ProductCategory>().AsNoTracking()
            .Where(pc => db.Set<Product>().Any(p => p.Id == pc.ProductId && p.Status == "active")
                && db.Set<Variant>().Any(v => v.ProductId == pc.ProductId && v.Status == "active"
                    && v.PriceVnd >= 1 && v.PriceVnd <= 10_000_000_000L))
            .Select(pc => pc.CategoryId);

    /// <summary>Adds every ancestor of a visible category that directly lists a product.</summary>
    public static HashSet<Guid> WithAncestors(IEnumerable<Guid> direct, IReadOnlyDictionary<Guid, Guid?> visibleParents)
    {
        var result = new HashSet<Guid>();
        foreach (var id in direct)
        {
            Guid? current = id;
            while (current is { } node && visibleParents.TryGetValue(node, out var parent) && result.Add(node))
                current = parent;
        }
        return result;
    }
}
