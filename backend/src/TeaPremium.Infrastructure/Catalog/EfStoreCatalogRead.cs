using System.Data;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Inventory;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Pricing;
using TeaPremium.Infrastructure.Media;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Catalog;

public sealed partial class EfStoreCatalogRead(AppDbContext db, IClock clock,
    IConfiguration config, ICatalogInventoryRead inventory, ICatalogStore catalog,
    ICatalogContent content, MediaStorageOptions media) : IStoreCatalogRead
{
    private bool SiteIndexable => string.Equals(config["SITE_INDEXABLE"], "true", StringComparison.OrdinalIgnoreCase);
    private static StorePrice Offer(long original, long effective) => new(effective, effective < original ? original : null);
    // BR-SEO-21: unique pieces with available == 0 and net commercial sales > 0 return "sold".
    private static string Availability(int available, bool isSold) => available > 0 ? "in_stock" : isSold ? "sold" : "out_of_stock";
    private static bool LowStock(int available) => available is > 0 and <= 3;

    private IQueryable<Variant> EligibleVariants => db.Set<Variant>().AsNoTracking()
        .Where(v => v.Status == "active" && v.PriceVnd >= 1 && v.PriceVnd <= 10_000_000_000L);

    // BR-CAT-09: the supported hierarchy is at most three levels, from a visible root.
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

    public Task<Dictionary<Guid, StoreImage>> ImagesByIdAsync(IEnumerable<Guid?> ids, CancellationToken ct) => ImagesAsync(ids, ct);

    private async Task<Dictionary<Guid, StoreImage>> ImagesAsync(IEnumerable<Guid?> ids, CancellationToken ct)
    {
        var keys = ids.OfType<Guid>().Distinct().ToArray();
        if (keys.Length == 0) return [];
        var assets = await EfPublicImageAssets.Query(db).Where(a => keys.Contains(a.Id) && !a.StorageKey.StartsWith("pending/"))
            .Select(a => new { a.Id, a.StorageKey, a.DefaultAlt, a.Width, a.Height }).ToArrayAsync(ct);
        var result = new Dictionary<Guid, StoreImage>();
        foreach (var asset in assets)
        {
            var url = EfPublicImageAssets.PublicUrl(media, asset.StorageKey);
            if (url is not null) result.Add(asset.Id, new(url, asset.DefaultAlt, asset.Width, asset.Height));
        }
        return result;
    }

    private static StoreImage? Image(Dictionary<Guid, StoreImage> images, Guid? id, string? alt = null)
        => id is { } key && images.TryGetValue(key, out var image) ? image with { Alt = alt ?? image.Alt } : null;

    public async Task<StoreProductDetail?> ProductAsync(string slug, CancellationToken ct)
    {
        if (slug.Contains('\0')) return null;
        var at = clock.UtcNow;
        await using var snapshot = await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead, ct);
        var row = await (
            from p in db.Set<Product>().AsNoTracking()
            join t in db.Set<ProductType>() on p.ProductTypeId equals t.Id
            join m in db.Set<Material>().Where(x => x.Status == "published") on p.MaterialId equals m.Id into materials
            from m in materials.DefaultIfEmpty()
            join a in db.Set<Artisan>().Where(x => x.Status == "published") on p.ArtisanId equals a.Id into artisans
            from a in artisans.DefaultIfEmpty()
            where p.Slug == slug && p.Status == "active"
            select new
            {
                p.Id,
                p.Slug,
                p.Name,
                p.Subtitle,
                p.ShortDescription,
                p.DescriptionHtml,
                p.CareHtml,
                p.OriginNote,
                p.DescriptionWordCount,
                p.RobotsNoindex,
                p.SeoTitle,
                p.SeoDescription,
                p.CanonicalUrl,
                p.OgMediaId,
                p.PrimaryCategoryId,
                Type = new StoreReference(t.Code, t.Name),
                Material = m == null ? null : new { m.Slug, m.Name, m.Summary, m.DescriptionHtml, m.CoverMediaId },
                Artisan = a == null ? null : new { a.Slug, a.Name, a.Title, a.BioHtml, a.PortraitMediaId }
            }).SingleOrDefaultAsync(ct);
        if (row is null) return null;

        var instant = at.UtcDateTime;
        var variants = await EligibleVariants.Where(v => v.ProductId == row.Id)
            .OrderBy(v => v.Position).ThenBy(v => v.Id)
            .Select(v => new
            {
                v.Id,
                v.Sku,
                v.Name,
                v.PriceVnd,
                v.IsUniquePiece,
                Promotions = db.Set<SalePrice>().Where(s => s.VariantId == v.Id && s.StartsAt <= instant && instant < s.EndsAt)
                    .Select(s => new { s.SalePriceVnd, s.StartsAt, s.EndsAt }).ToArray()
            }).AsSingleQuery().ToArrayAsync(ct);
        var ids = variants.Select(v => v.Id).ToArray();
        IReadOnlyDictionary<Guid, int> stock = ids.Length == 0 ? new Dictionary<Guid, int>() : await inventory.AvailableAsync(ids, ct);
        var zeroUniqueIds = variants.Where(v => v.IsUniquePiece && stock.GetValueOrDefault(v.Id) <= 0).Select(v => v.Id).ToArray();
        IReadOnlySet<Guid> soldIds = zeroUniqueIds.Length == 0
            ? new HashSet<Guid>()
            : await inventory.SoldUniqueVariantIdsAsync(zeroUniqueIds, ct);
        var values = await DetailAttributesAsync(row.Id, ids, ct);
        var views = variants.Select(v =>
        {
            var price = PricingCalculator.Calculate(true, v.PriceVnd,
                v.Promotions.Select(s => new ScheduledPrice(s.SalePriceVnd, s.StartsAt, s.EndsAt)), at)!;
            DateTime? saleEndsAt = price.EffectivePriceVnd < price.BasePriceVnd
                ? v.Promotions.Where(s => s.SalePriceVnd == price.EffectivePriceVnd)
                    .OrderBy(s => s.EndsAt)
                    .Select(s => (DateTime?)s.EndsAt)
                    .FirstOrDefault()
                : null;
            var available = stock.GetValueOrDefault(v.Id);
            return new StoreVariant(v.Id, v.Sku, v.Name, Offer(price.BasePriceVnd, price.EffectivePriceVnd),
                Availability(available, soldIds.Contains(v.Id)), LowStock(available), values[v.Id].ToArray(), saleEndsAt);
        }).ToArray();

        var links = await db.Set<ProductMedia>().Where(x => x.ProductId == row.Id &&
                (x.VariantId == null || ids.Contains(x.VariantId.Value)))
            .OrderBy(x => x.SortOrder).ThenBy(x => x.Id)
            .Select(x => new { x.AssetId, x.VariantId, x.AltText, x.IsCover }).ToArrayAsync(ct);
        var visibleCategories = await VisibleCategories
            .Select(c => new
            {
                c.Id,
                c.ParentId,
                c.Slug,
                c.Name,
                c.SortOrder,
                IsLinked = db.Set<ProductCategory>().Any(link => link.ProductId == row.Id && link.CategoryId == c.Id)
            })
            .ToArrayAsync(ct);
        var chainById = visibleCategories.ToDictionary(c => c.Id, c => new CategoryChainNode(c.Id, c.ParentId, c.Slug, c.Name));
        var linkedVisible = visibleCategories
            .Where(c => c.IsLinked)
            .OrderBy(c => c.SortOrder).ThenBy(c => c.Id)
            .ToArray();
        var categories = linkedVisible.Select(c => new StoreReference(c.Slug, c.Name)).ToArray();
        var breadcrumbLeafId = row.PrimaryCategoryId is { } primaryId && chainById.ContainsKey(primaryId)
            ? primaryId
            : linkedVisible.FirstOrDefault()?.Id;
        var categoryBreadcrumb = BuildCategoryChain(chainById, breadcrumbLeafId, includeSelf: true);

        var secondaryRefs = await (
            from link in db.Set<CollectionProduct>().AsNoTracking()
            join c in db.Set<CollectionRecord>().AsNoTracking().Where(x => x.Status == "visible") on link.CollectionId equals c.Id
            where link.ProductId == row.Id
            select new
            {
                Kind = "col",
                c.Slug,
                Title = c.Name,
                Excerpt = (string?)null,
                PublishedAt = (DateTime?)null,
                CoverMediaId = (Guid?)null,
                CoverAlt = (string?)null,
                c.SortOrder,
                TargetId = c.Id
            })
            .Concat(
                from link in db.Set<ProductRelation>().AsNoTracking()
                join p in db.Set<Product>().AsNoTracking() on link.RelatedProductId equals p.Id
                where link.ProductId == row.Id && p.Status == "active" && EligibleVariants.Any(v => v.ProductId == p.Id)
                select new
                {
                    Kind = "rel",
                    p.Slug,
                    Title = p.Name,
                    Excerpt = (string?)null,
                    PublishedAt = (DateTime?)null,
                    CoverMediaId = (Guid?)null,
                    CoverAlt = (string?)null,
                    link.SortOrder,
                    TargetId = p.Id
                })
            .Concat(
                from link in db.Set<ArticleLink>().AsNoTracking()
                join art in db.Set<Article>().AsNoTracking() on link.ArticleId equals art.Id
                join author in db.Set<ContentAuthor>().AsNoTracking() on art.AuthorId equals author.Id
                where link.TargetType == "product" && link.TargetId == row.Id
                    && art.Status == "published" && author.Status == "published" && art.PublishedAt != null
                select new
                {
                    Kind = "art",
                    art.Slug,
                    art.Title,
                    art.Excerpt,
                    art.PublishedAt,
                    art.CoverMediaId,
                    art.CoverAlt,
                    SortOrder = 0,
                    TargetId = art.Id
                })
            .ToArrayAsync(ct);

        var collections = secondaryRefs.Where(x => x.Kind == "col")
            .OrderBy(x => x.SortOrder).ThenBy(x => x.TargetId)
            .Select(x => new StoreReference(x.Slug, x.Title)).ToArray();
        var related = secondaryRefs.Where(x => x.Kind == "rel")
            .OrderBy(x => x.SortOrder).ThenBy(x => x.TargetId)
            .Select(x => new StoreReference(x.Slug, x.Title)).ToArray();
        var relatedArticleRows = secondaryRefs.Where(x => x.Kind == "art")
            .GroupBy(x => x.TargetId).Select(g => g.First())
            .OrderByDescending(x => x.PublishedAt).ThenBy(x => x.TargetId)
            .Take(6).ToArray();

        var assets = await ImagesAsync(
            links.Select(x => (Guid?)x.AssetId)
                .Append(row.OgMediaId)
                .Append(row.Material?.CoverMediaId)
                .Append(row.Artisan?.PortraitMediaId)
                .Concat(relatedArticleRows.Select(x => x.CoverMediaId)),
            ct);
        var pictures = links.Where(x => assets.ContainsKey(x.AssetId))
            .Select(x => new StoreProductImage(Image(assets, x.AssetId, x.AltText)!, x.VariantId, x.IsCover)).ToArray();
        var material = row.Material is null
            ? null
            : new StoreProductTaxonomySummary(row.Material.Slug, row.Material.Name, row.Material.Summary,
                PlainExcerpt(row.Material.DescriptionHtml), Image(assets, row.Material.CoverMediaId));
        var artisan = row.Artisan is null
            ? null
            : new StoreProductTaxonomySummary(row.Artisan.Slug, row.Artisan.Name, row.Artisan.Title,
                PlainExcerpt(row.Artisan.BioHtml), Image(assets, row.Artisan.PortraitMediaId));
        var relatedArticles = relatedArticleRows
            .Select(x => new StoreRelatedArticle(x.Slug, x.Title, x.Excerpt, x.PublishedAt!.Value, Image(assets, x.CoverMediaId, x.CoverAlt)))
            .ToArray();

        var thin = row.DescriptionWordCount < 150;
        var seo = new StoreProductSeo(row.SeoTitle, row.SeoDescription, SiteIndexable && !thin && !row.RobotsNoindex,
            row.RobotsNoindex, thin, row.DescriptionWordCount, Image(assets, row.OgMediaId), row.CanonicalUrl);
        return new(row.Slug, row.Name, row.Subtitle, row.ShortDescription, row.DescriptionHtml, row.CareHtml, row.OriginNote,
            row.Type, material, artisan, categories, views, values[row.Id].ToArray(), pictures, seo, related,
            categoryBreadcrumb, collections, relatedArticles);
    }

    private string? PlainExcerpt(string? html)
    {
        if (string.IsNullOrWhiteSpace(html)) return null;
        var plain = content.Sanitize(null, html).Text;
        var trimmed = CatalogSeo.TrimWords(plain, 240);
        return string.IsNullOrWhiteSpace(trimmed) ? null : trimmed;
    }

    public async Task<StoreEmbeddedProductCard[]> EmbeddedProductsAsync(Guid[] productIds, CancellationToken ct)
    {
        var ids = productIds.Where(x => x != Guid.Empty).Distinct().ToArray();
        if (ids.Length == 0) return [];
        var at = clock.UtcNow;
        var instant = at.UtcDateTime;
        var existingTransaction = db.Database.CurrentTransaction is not null;
        await using var snapshot = existingTransaction
            ? null
            : await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead, ct);

        var products = await db.Set<Product>().AsNoTracking()
            .Where(p => ids.Contains(p.Id) && p.Status == "active")
            .Select(p => new { p.Id, p.Slug, p.Name, p.Subtitle })
            .ToArrayAsync(ct);
        if (products.Length == 0) return [];
        var activeProductIds = products.Select(p => p.Id).ToArray();

        var variants = await EligibleVariants
            .Where(v => activeProductIds.Contains(v.ProductId))
            .OrderBy(v => v.Position).ThenBy(v => v.Id)
            .Select(v => new
            {
                v.Id,
                v.ProductId,
                v.Position,
                v.PriceVnd,
                v.IsUniquePiece,
                Promotions = db.Set<SalePrice>().Where(s => s.VariantId == v.Id && s.StartsAt <= instant && instant < s.EndsAt)
                    .Select(s => new { s.SalePriceVnd, s.StartsAt, s.EndsAt }).ToArray()
            }).AsSingleQuery().ToArrayAsync(ct);
        if (variants.Length == 0) return [];

        var variantIds = variants.Select(v => v.Id).ToArray();
        var stock = await inventory.AvailableAsync(variantIds, ct);
        var zeroUniqueIds = variants.Where(v => v.IsUniquePiece && stock.GetValueOrDefault(v.Id) <= 0).Select(v => v.Id).ToArray();
        IReadOnlySet<Guid> soldIds = zeroUniqueIds.Length == 0
            ? new HashSet<Guid>()
            : await inventory.SoldUniqueVariantIdsAsync(zeroUniqueIds, ct);

        var covers = await db.Set<ProductMedia>().AsNoTracking()
            .Where(m => activeProductIds.Contains(m.ProductId) && m.IsCover
                && (m.VariantId == null || variantIds.Contains(m.VariantId.Value)))
            .Select(m => new { m.ProductId, m.AssetId, m.AltText })
            .ToArrayAsync(ct);
        var images = await ImagesAsync(covers.Select(c => (Guid?)c.AssetId), ct);
        var coverByProduct = covers.GroupBy(c => c.ProductId).ToDictionary(g => g.Key, g => g.First());
        var variantsByProduct = variants.ToLookup(v => v.ProductId);

        List<StoreEmbeddedProductCard> cards = [];
        foreach (var product in products.OrderBy(p => Array.IndexOf(ids, p.Id)))
        {
            var prodVariants = variantsByProduct[product.Id].ToArray();
            if (prodVariants.Length == 0) continue;
            var priced = prodVariants.Select(v =>
            {
                var calc = PricingCalculator.Calculate(true, v.PriceVnd,
                    v.Promotions.Select(s => new ScheduledPrice(s.SalePriceVnd, s.StartsAt, s.EndsAt)), at)!;
                var avail = stock.GetValueOrDefault(v.Id);
                return (Variant: v, Calc: calc, Available: avail);
            })
            .OrderByDescending(x => x.Available > 0)
            .ThenBy(x => x.Calc.EffectivePriceVnd)
            .ThenBy(x => x.Variant.Position)
            .ThenBy(x => x.Variant.Id)
            .First();

            var cover = coverByProduct.TryGetValue(product.Id, out var c)
                ? Image(images, c.AssetId, c.AltText)
                : null;
            cards.Add(new StoreEmbeddedProductCard(
                product.Id,
                product.Slug,
                product.Name,
                product.Subtitle,
                Offer(priced.Calc.BasePriceVnd, priced.Calc.EffectivePriceVnd),
                Availability(priced.Available, soldIds.Contains(priced.Variant.Id)),
                LowStock(priced.Available),
                cover));
        }

        return [.. cards];
    }

    private static StoreReference[] BuildCategoryChain(
        IReadOnlyDictionary<Guid, CategoryChainNode> visibleById,
        Guid? startId,
        bool includeSelf)
    {
        if (startId is null || !visibleById.ContainsKey(startId.Value))
            return [];
        List<StoreReference> chain = [];
        HashSet<Guid> visited = [];
        var cursorId = startId;
        var isFirst = true;
        while (cursorId is { } id && visited.Add(id) && visibleById.TryGetValue(id, out var node))
        {
            if (!isFirst || includeSelf)
                chain.Add(new StoreReference(node.Slug, node.Name));
            isFirst = false;
            cursorId = node.ParentId;
            if (visited.Count >= 3) break;
        }
        chain.Reverse();
        return [.. chain];
    }

    private async Task<ILookup<Guid, StoreAttributeValue>> DetailAttributesAsync(Guid product, Guid[] variants, CancellationToken ct)
    {
        var raw = db.Set<ProductAttributeValue>().Where(x => x.ProductId == product)
            .Select(x => new { Owner = x.ProductId, Scope = "product", x.AttributeId, x.ValueText, x.ValueNumber, x.OptionId, x.ValueBool, x.ValueJson })
            .Concat(db.Set<VariantAttributeValue>().Where(x => variants.Contains(x.VariantId))
                .Select(x => new { Owner = x.VariantId, Scope = "variant", x.AttributeId, x.ValueText, x.ValueNumber, x.OptionId, x.ValueBool, x.ValueJson }));
        var values = await (
            from value in raw
            join definition in db.Set<AttributeDefinition>() on value.AttributeId equals definition.Id
            join option in db.Set<AttributeOption>().Where(o => o.IsActive) on
                new { Id = value.OptionId, AttributeId = value.AttributeId } equals
                new { Id = (Guid?)option.Id, option.AttributeId } into options
            from option in options.DefaultIfEmpty()
            where definition.IsActive && definition.IsVisible && definition.Scope == value.Scope
                && (value.OptionId == null || option != null)
            orderby definition.SortOrder, definition.Id
            select new
            {
                value.Owner,
                definition.Code,
                definition.Name,
                definition.Unit,
                definition.IsVariantAxis,
                value.ValueText,
                value.ValueNumber,
                OptionCode = option == null ? null : option.Code,
                OptionLabel = option == null ? null : option.Label,
                value.ValueBool,
                value.ValueJson
            }).ToArrayAsync(ct);
        return values.ToLookup(v => v.Owner, v => new StoreAttributeValue(v.Code, v.Name, v.Unit, v.ValueText, v.ValueNumber,
            v.OptionCode, v.OptionLabel, v.ValueBool, Dimensions(v.ValueJson), v.IsVariantAxis));
    }

    private static StoreDimensions? Dimensions(string? json)
    {
        if (json is null) return null;
        using var document = JsonDocument.Parse(json);
        var value = document.RootElement;
        if (value.ValueKind != JsonValueKind.Object) return null;
        decimal? Read(string key) => value.TryGetProperty(key, out var number) &&
            number.ValueKind == JsonValueKind.Number && number.TryGetDecimal(out var result) ? result : null;
        return new(Read("d"), Read("h"), Read("mouth"), Read("l"), Read("w"));
    }
}
