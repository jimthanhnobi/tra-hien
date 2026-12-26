using System.Data;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Infrastructure.Media;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Catalog;

public sealed class EfStoreSitemapRead(
    AppDbContext db,
    IConfiguration config,
    IStoreCatalogRead catalogRead,
    MediaStorageOptions media,
    IClock clock) : IStoreSitemapRead
{
    private const int MaxEntriesPerSitemap = 50_000;
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private bool SiteIndexable => string.Equals(config["SITE_INDEXABLE"], "true", StringComparison.OrdinalIgnoreCase);

    private IQueryable<Category> VisibleCategories
    {
        get
        {
            var visible = db.Set<Category>().AsNoTracking().Where(c => c.Status == "visible");
            var roots = visible.Where(c => c.ParentId == null).Select(c => c.Id);
            var children = visible.Where(c => c.ParentId != null && roots.Contains(c.ParentId.Value)).Select(c => c.Id);
            return visible.Where(c => c.ParentId == null || roots.Contains(c.ParentId.Value) || children.Contains(c.ParentId.Value));
        }
    }

    public async Task<Result<StoreSitemapEntry[]>> ReadAsync(string? type, CancellationToken ct)
    {
        if (!StoreSitemapTypes.IsValid(type))
        {
            return Result.Failure<StoreSitemapEntry[]>(
                new("validation_failed", "Loại sitemap không hợp lệ.", ErrorType.Validation));
        }

        if (!SiteIndexable)
            return Result.Success(Array.Empty<StoreSitemapEntry>());

        await using var snapshot = await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead, ct);

        return Result.Success(type switch
        {
            StoreSitemapTypes.Products => await ProductsAsync(ct),
            StoreSitemapTypes.Categories => await CategoriesAsync(ct),
            StoreSitemapTypes.Collections => await CollectionsAsync(ct),
            StoreSitemapTypes.Landing => await LandingAsync(ct),
            StoreSitemapTypes.Materials => await MaterialsAsync(ct),
            StoreSitemapTypes.Artisans => await ArtisansAsync(ct),
            StoreSitemapTypes.Articles => await ArticlesAsync(ct),
            StoreSitemapTypes.Authors => await AuthorsAsync(ct),
            StoreSitemapTypes.Pages => await PagesAsync(ct),
            _ => []
        });
    }

    private async Task<StoreSitemapEntry[]> ProductsAsync(CancellationToken ct)
    {
        var rows = await db.Set<Product>().AsNoTracking()
            .Where(p => p.Status == "active" && !p.RobotsNoindex && p.DescriptionWordCount >= 150)
            .OrderBy(p => p.Slug)
            .Take(MaxEntriesPerSitemap)
            .Select(p => new { p.Id, p.Slug, p.UpdatedAt })
            .ToArrayAsync(ct);

        if (rows.Length == 0) return [];
        var productIds = rows.Select(r => r.Id).ToArray();

        var activeVariants = await db.Set<Variant>().AsNoTracking()
            .Where(v => productIds.Contains(v.ProductId) && v.Status == "active" && v.PriceVnd >= 1 && v.PriceVnd <= 10_000_000_000L)
            .Select(v => new { v.Id, v.ProductId, v.UpdatedAt })
            .ToArrayAsync(ct);
        var activeVariantIds = activeVariants.Select(v => v.Id).ToHashSet();

        var stockUpdates = activeVariantIds.Count == 0
            ? []
            : await db.Set<StockLevel>().AsNoTracking()
                .Where(s => activeVariantIds.Contains(s.VariantId))
                .Select(s => new { s.VariantId, s.UpdatedAt })
                .ToArrayAsync(ct);
        var variantToProduct = activeVariants.ToDictionary(v => v.Id, v => v.ProductId);

        var latestByProduct = rows.ToDictionary(r => r.Id, r => r.UpdatedAt);
        foreach (var v in activeVariants)
        {
            if (v.UpdatedAt > latestByProduct[v.ProductId])
                latestByProduct[v.ProductId] = v.UpdatedAt;
        }
        foreach (var s in stockUpdates)
        {
            if (variantToProduct.TryGetValue(s.VariantId, out var pid) && s.UpdatedAt > latestByProduct[pid])
                latestByProduct[pid] = s.UpdatedAt;
        }
        // BR-SEO-77: the price on the page also changes when a scheduled sale starts or ends, and no row is written then.
        var now = clock.UtcNow.UtcDateTime;
        var startedSales = await db.Set<SalePrice>().AsNoTracking()
            .Where(s => activeVariantIds.Contains(s.VariantId) && s.StartsAt <= now)
            .Select(s => new { s.VariantId, s.StartsAt, s.EndsAt, s.CreatedAt })
            .ToArrayAsync(ct);
        foreach (var s in startedSales)
        {
            var changed = s.EndsAt <= now ? s.EndsAt : s.StartsAt > s.CreatedAt ? s.StartsAt : s.CreatedAt;
            var pid = variantToProduct[s.VariantId];
            if (changed > latestByProduct[pid]) latestByProduct[pid] = changed;
        }

        var mediaLinks = await db.Set<ProductMedia>().AsNoTracking()
            .Where(m => productIds.Contains(m.ProductId) && (m.VariantId == null || activeVariantIds.Contains(m.VariantId.Value)))
            .OrderByDescending(m => m.IsCover)
            .ThenBy(m => m.SortOrder)
            .ThenBy(m => m.Id)
            .Select(m => new { m.ProductId, m.AssetId, m.AltText })
            .ToArrayAsync(ct);

        var assetIds = mediaLinks.Select(m => m.AssetId).Distinct().ToArray();
        var assets = assetIds.Length == 0
            ? new Dictionary<Guid, (string StorageKey, string? DefaultAlt)>()
            : await EfPublicImageAssets.Query(db)
                .Where(a => assetIds.Contains(a.Id) && !a.StorageKey.StartsWith("pending/"))
                .Select(a => new { a.Id, a.StorageKey, a.DefaultAlt })
                .ToDictionaryAsync(a => a.Id, a => (a.StorageKey, a.DefaultAlt), ct);

        var imagesByProduct = mediaLinks.ToLookup(m => m.ProductId);

        return rows.Select(r =>
        {
            var images = imagesByProduct[r.Id]
                .Select(m =>
                {
                    if (!assets.TryGetValue(m.AssetId, out var asset)) return null;
                    var url = EfPublicImageAssets.PublicUrl(media, asset.StorageKey);
                    if (url is null) return null;
                    var title = !string.IsNullOrWhiteSpace(m.AltText) ? m.AltText : asset.DefaultAlt;
                    return new StoreSitemapImage(url, title);
                })
                .Where(img => img is not null)
                .Cast<StoreSitemapImage>()
                .DistinctBy(img => img.Url, StringComparer.Ordinal)
                .ToArray();

            return new StoreSitemapEntry("/san-pham/" + r.Slug, latestByProduct[r.Id], images);
        }).ToArray();
    }

    private async Task<StoreSitemapEntry[]> CategoriesAsync(CancellationToken ct)
    {
        var rows = await VisibleCategories
            .Where(c => !c.RobotsNoindex)
            .OrderBy(c => c.Slug)
            .Take(MaxEntriesPerSitemap)
            .Select(c => new { c.Id, c.Slug, c.UpdatedAt })
            .ToArrayAsync(ct);
        // Categories without any listed product stay reachable but are not offered to search engines.
        var parents = await VisibleCategories.ToDictionaryAsync(c => c.Id, c => c.ParentId, ct);
        var listed = StoreCategoryListings.WithAncestors(await StoreCategoryListings.Direct(db).Distinct().ToArrayAsync(ct), parents);
        return rows.Where(r => listed.Contains(r.Id))
            .Select(r => new StoreSitemapEntry("/danh-muc/" + r.Slug, r.UpdatedAt, [])).ToArray();
    }

    private async Task<StoreSitemapEntry[]> CollectionsAsync(CancellationToken ct)
    {
        var rows = await db.Set<CollectionRecord>().AsNoTracking()
            .Where(c => c.Status == "visible" && !c.RobotsNoindex)
            .OrderBy(c => c.Slug)
            .Take(MaxEntriesPerSitemap)
            .Select(c => new { c.Slug, c.UpdatedAt })
            .ToArrayAsync(ct);
        return rows.Select(r => new StoreSitemapEntry("/bo-suu-tap/" + r.Slug, r.UpdatedAt, [])).ToArray();
    }

    private async Task<StoreSitemapEntry[]> LandingAsync(CancellationToken ct)
    {
        var rows = await db.Set<LandingPage>().AsNoTracking()
            .Where(lp => lp.Status == "published" && !lp.RobotsNoindex)
            .OrderBy(lp => lp.Slug)
            .Take(MaxEntriesPerSitemap)
            .Select(lp => new { lp.Slug, lp.Filter, lp.UpdatedAt })
            .ToArrayAsync(ct);

        List<StoreSitemapEntry> entries = [];
        foreach (var row in rows)
        {
            var filter = JsonSerializer.Deserialize<LandingPageFilter>(row.Filter, Json) ?? new LandingPageFilter();
            var matchingCount = await catalogRead.CountLandingProductsAsync(filter, ct);
            if (matchingCount >= 4)
            {
                entries.Add(new StoreSitemapEntry("/chu-de/" + row.Slug, row.UpdatedAt, []));
            }
        }
        return [.. entries];
    }

    private async Task<StoreSitemapEntry[]> MaterialsAsync(CancellationToken ct)
    {
        var rows = await db.Set<Material>().AsNoTracking()
            .Where(m => m.Status == "published" && !m.RobotsNoindex)
            .OrderBy(m => m.Slug)
            .Take(MaxEntriesPerSitemap)
            .Select(m => new { m.Slug, m.UpdatedAt })
            .ToArrayAsync(ct);
        return rows.Select(r => new StoreSitemapEntry("/chat-lieu/" + r.Slug, r.UpdatedAt, [])).ToArray();
    }

    private async Task<StoreSitemapEntry[]> ArtisansAsync(CancellationToken ct)
    {
        var rows = await db.Set<Artisan>().AsNoTracking()
            .Where(a => a.Status == "published" && !a.RobotsNoindex)
            .OrderBy(a => a.Slug)
            .Take(MaxEntriesPerSitemap)
            .Select(a => new { a.Slug, a.UpdatedAt })
            .ToArrayAsync(ct);
        return rows.Select(r => new StoreSitemapEntry("/nghe-nhan/" + r.Slug, r.UpdatedAt, [])).ToArray();
    }

    private async Task<StoreSitemapEntry[]> ArticlesAsync(CancellationToken ct)
    {
        var rows = await (
            from article in db.Set<Article>().AsNoTracking()
            join author in db.Set<ContentAuthor>().AsNoTracking().Where(a => a.Status == "published") on article.AuthorId equals author.Id
            where article.Status == "published" && !article.RobotsNoindex
            orderby article.Slug
            select new { article.Slug, article.UpdatedAt })
            .Take(MaxEntriesPerSitemap)
            .ToArrayAsync(ct);
        return rows.Select(r => new StoreSitemapEntry("/kien-thuc/" + r.Slug, r.UpdatedAt, [])).ToArray();
    }

    private async Task<StoreSitemapEntry[]> AuthorsAsync(CancellationToken ct)
    {
        var rows = await db.Set<ContentAuthor>().AsNoTracking()
            .Where(a => a.Status == "published")
            .OrderBy(a => a.Slug)
            .Take(MaxEntriesPerSitemap)
            .Select(a => new { a.Slug, a.UpdatedAt })
            .ToArrayAsync(ct);
        return rows.Select(r => new StoreSitemapEntry("/tac-gia/" + r.Slug, r.UpdatedAt, [])).ToArray();
    }

    private async Task<StoreSitemapEntry[]> PagesAsync(CancellationToken ct)
    {
        var rows = await db.Set<ContentPage>().AsNoTracking()
            .Where(p => p.Status == "published")
            .OrderBy(p => p.Slug)
            .Take(MaxEntriesPerSitemap)
            .Select(p => new { p.Slug, p.UpdatedAt })
            .ToArrayAsync(ct);
        return rows.Select(r => new StoreSitemapEntry("/trang/" + r.Slug, r.UpdatedAt, [])).ToArray();
    }
}
