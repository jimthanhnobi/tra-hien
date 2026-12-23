using System.Data;
using System.Globalization;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Inventory;
using TeaPremium.Application.Settings;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Pricing;
using TeaPremium.Infrastructure.Media;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Catalog;

/// <summary>
/// BR-SEO-80, BR-SEO-81, BR-SEO-34, BR-CAT-15, BR-SHP-01, GAP-P315-01..03:
/// Builds the Google Merchant Center feed payload inside a single RepeatableRead snapshot
/// using only O(1) batched queries (zero N+1 queries).
/// </summary>
public sealed class EfStoreMerchantFeedRead(
    AppDbContext db,
    IClock clock,
    ISettingsStore settings,
    ICatalogInventoryRead inventory,
    ICatalogContent content,
    MediaStorageOptions media) : IStoreMerchantFeedRead
{
    private const string DefaultBrandName = "Trà Tâm Giao";
    private const int SoldUniqueFeedWindowDays = 30;
    private const int MaxAdditionalImages = 10;
    private const int MaxDescriptionChars = 5000;

    private static readonly string[] FeedSettingKeys =
    [
        "seo.brand_name",
        "site.name",
        "shipping.flat_fee_vnd",
        "shipping.free_threshold_vnd"
    ];

    private static readonly string[] CapacityAttributeCodes = ["capacity_ml", "capacity_g", "capacity"];

    private sealed record CategoryNode(Guid Id, Guid? ParentId, string Name);
    private sealed record ProductMediaLink(Guid ProductId, Guid? VariantId, Guid AssetId);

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

    public async Task<StoreMerchantFeed> ReadAsync(CancellationToken ct)
    {
        var at = clock.UtcNow;
        var instant = at.UtcDateTime;
        await using var snapshot = await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead, ct);

        var settingValues = await settings.ReadKeysAsync(FeedSettingKeys, ct);
        T? ReadSetting<T>(string key)
        {
            var json = settingValues.GetValueOrDefault(key) ?? SettingsCatalog.Defaults.GetValueOrDefault(key);
            return json is null ? default : JsonSerializer.Deserialize<T>(json);
        }

        var seoBrand = ReadSetting<string>("seo.brand_name");
        var siteName = ReadSetting<string>("site.name");
        var brandName = !string.IsNullOrWhiteSpace(seoBrand)
            ? seoBrand.Trim()
            : !string.IsNullOrWhiteSpace(siteName)
                ? siteName.Trim()
                : DefaultBrandName;
        var shippingFlatFeeVnd = Math.Max(0L, ReadSetting<long>("shipping.flat_fee_vnd"));
        var shippingFreeThresholdVnd = ReadSetting<long?>("shipping.free_threshold_vnd");

        if (!settings.IsSiteIndexable)
        {
            return new StoreMerchantFeed(
                SiteIndexable: false,
                BrandName: brandName,
                ShippingFlatFeeVnd: shippingFlatFeeVnd,
                ShippingFreeThresholdVnd: shippingFreeThresholdVnd,
                GeneratedAt: instant,
                Items: []);
        }

        // 1. Eligible indexable products (BR-SEO-34 & BR-SEO-80): active, not manual noindex, >= 150 words.
        var products = await (
            from p in db.Set<Product>().AsNoTracking()
            join t in db.Set<ProductType>().AsNoTracking() on p.ProductTypeId equals t.Id
            join m in db.Set<Material>().AsNoTracking().Where(x => x.Status == "published")
                on p.MaterialId equals m.Id into materials
            from m in materials.DefaultIfEmpty()
            where p.Status == "active" && !p.RobotsNoindex && p.DescriptionWordCount >= 150
            orderby p.Slug, p.Id
            select new
            {
                p.Id,
                p.Slug,
                p.Name,
                p.ShortDescription,
                p.DescriptionHtml,
                p.SeoDescription,
                p.PrimaryCategoryId,
                p.SoldOutAt,
                GoogleProductCategory = t.GoogleProductCategory,
                MaterialName = m == null ? null : m.Name
            }).ToArrayAsync(ct);

        if (products.Length == 0)
        {
            return new StoreMerchantFeed(
                SiteIndexable: true,
                BrandName: brandName,
                ShippingFlatFeeVnd: shippingFlatFeeVnd,
                ShippingFreeThresholdVnd: shippingFreeThresholdVnd,
                GeneratedAt: instant,
                Items: []);
        }

        var productById = products.ToDictionary(p => p.Id);
        var productIds = products.Select(p => p.Id).ToArray();

        // 2. Eligible active sellable variants (BR-CAT-15).
        var variants = await db.Set<Variant>().AsNoTracking()
            .Where(v => productIds.Contains(v.ProductId)
                && v.Status == "active"
                && v.PriceVnd >= 1
                && v.PriceVnd <= 10_000_000_000L)
            .OrderBy(v => v.Position)
            .ThenBy(v => v.Id)
            .Select(v => new
            {
                v.Id,
                v.ProductId,
                v.Sku,
                v.Name,
                v.Position,
                PriceVnd = v.PriceVnd!.Value,
                v.IsUniquePiece,
                v.WeightG
            })
            .ToArrayAsync(ct);

        if (variants.Length == 0)
        {
            return new StoreMerchantFeed(
                SiteIndexable: true,
                BrandName: brandName,
                ShippingFlatFeeVnd: shippingFlatFeeVnd,
                ShippingFreeThresholdVnd: shippingFreeThresholdVnd,
                GeneratedAt: instant,
                Items: []);
        }

        var allVariantIds = variants.Select(v => v.Id).ToArray();
        var activeVariantCountByProduct = variants.GroupBy(v => v.ProductId).ToDictionary(g => g.Key, g => g.Count());

        // 3. Batch availability + sold unique piece detection (same contract as store/products/{slug}).
        var stock = await inventory.AvailableAsync(allVariantIds, ct);
        var zeroUniqueIds = variants
            .Where(v => v.IsUniquePiece && stock.GetValueOrDefault(v.Id) <= 0)
            .Select(v => v.Id)
            .ToArray();
        IReadOnlySet<Guid> soldIds = zeroUniqueIds.Length == 0
            ? new HashSet<Guid>()
            : await inventory.SoldUniqueVariantIdsAsync(zeroUniqueIds, ct);

        // 4. GAP-P315-03: single GroupBy batch fallback for sold unique variants whose product.SoldOutAt is null.
        var fallbackVariantIds = variants
            .Where(v => soldIds.Contains(v.Id) && productById[v.ProductId].SoldOutAt is null)
            .Select(v => v.Id)
            .Distinct()
            .ToArray();
        var fallbackSoldAtByVariant = fallbackVariantIds.Length == 0
            ? new Dictionary<Guid, DateTime>()
            : await db.Set<StockMovement>().AsNoTracking()
                .Where(m => fallbackVariantIds.Contains(m.VariantId)
                    && m.MovementType == "sale"
                    && m.RefType == "order")
                .GroupBy(m => m.VariantId)
                .Select(g => new { VariantId = g.Key, SoldAt = g.Max(m => m.CreatedAt) })
                .ToDictionaryAsync(x => x.VariantId, x => x.SoldAt, ct);

        var soldCutoffUtc = instant.AddDays(-SoldUniqueFeedWindowDays);

        // Filter out sold unique pieces whose soldAt <= now - 30 days.
        var keptVariants = variants.Where(v =>
        {
            if (!soldIds.Contains(v.Id))
                return true;
            var soldAt = productById[v.ProductId].SoldOutAt
                ?? (fallbackSoldAtByVariant.TryGetValue(v.Id, out var fallback) ? fallback : (DateTime?)null);
            return soldAt is null || soldAt.Value > soldCutoffUtc;
        }).ToArray();

        if (keptVariants.Length == 0)
        {
            return new StoreMerchantFeed(
                SiteIndexable: true,
                BrandName: brandName,
                ShippingFlatFeeVnd: shippingFlatFeeVnd,
                ShippingFreeThresholdVnd: shippingFreeThresholdVnd,
                GeneratedAt: instant,
                Items: []);
        }

        var keptVariantIds = keptVariants.Select(v => v.Id).ToArray();
        var keptProductIds = keptVariants.Select(v => v.ProductId).Distinct().ToArray();
        var keptCountByProduct = keptVariants.GroupBy(v => v.ProductId).ToDictionary(g => g.Key, g => g.Count());
        var keptVariantsByProduct = keptVariants.ToLookup(v => v.ProductId);

        // 5. Batch active sale prices (BR-PRC-01/02).
        var promotionsByVariant = (await db.Set<SalePrice>().AsNoTracking()
            .Where(s => keptVariantIds.Contains(s.VariantId) && s.StartsAt <= instant && instant < s.EndsAt)
            .Select(s => new { s.VariantId, s.SalePriceVnd, s.StartsAt, s.EndsAt })
            .ToArrayAsync(ct))
            .ToLookup(s => s.VariantId);

        // 6. Batch public images.
        var mediaLinks = await db.Set<ProductMedia>().AsNoTracking()
            .Where(m => keptProductIds.Contains(m.ProductId)
                && (m.VariantId == null || keptVariantIds.Contains(m.VariantId.Value)))
            .OrderByDescending(m => m.IsCover)
            .ThenBy(m => m.SortOrder)
            .ThenBy(m => m.Id)
            .Select(m => new ProductMediaLink(m.ProductId, m.VariantId, m.AssetId))
            .ToArrayAsync(ct);

        var assetIds = mediaLinks.Select(m => m.AssetId).Distinct().ToArray();
        var imageUrlByAsset = new Dictionary<Guid, string>();
        if (assetIds.Length > 0)
        {
            var assets = await EfPublicImageAssets.Query(db)
                .Where(a => assetIds.Contains(a.Id) && !a.StorageKey.StartsWith("pending/"))
                .Select(a => new { a.Id, a.StorageKey })
                .ToArrayAsync(ct);
            foreach (var asset in assets)
            {
                var url = EfPublicImageAssets.PublicUrl(media, asset.StorageKey);
                if (url is not null)
                    imageUrlByAsset[asset.Id] = url;
            }
        }
        var mediaByProduct = mediaLinks.ToLookup(m => m.ProductId);

        // 7. Batch visible categories + links for g:product_type breadcrumb.
        var visibleCategories = await VisibleCategories
            .Select(c => new { c.Id, c.ParentId, c.Name, c.SortOrder })
            .ToArrayAsync(ct);
        var categoryNodes = visibleCategories.ToDictionary(c => c.Id, c => new CategoryNode(c.Id, c.ParentId, c.Name));
        var visibleCategorySort = visibleCategories.ToDictionary(c => c.Id, c => c.SortOrder);

        var productCategories = (await db.Set<ProductCategory>().AsNoTracking()
            .Where(pc => keptProductIds.Contains(pc.ProductId))
            .Select(pc => new { pc.ProductId, pc.CategoryId })
            .ToArrayAsync(ct))
            .Where(pc => categoryNodes.ContainsKey(pc.CategoryId))
            .ToLookup(pc => pc.ProductId, pc => pc.CategoryId);

        // 8. Batch capacity attributes for g:size.
        var rawCapacityValues = db.Set<VariantAttributeValue>().AsNoTracking()
            .Where(x => keptVariantIds.Contains(x.VariantId))
            .Select(x => new { OwnerId = x.VariantId, Scope = "variant", x.AttributeId, x.ValueNumber, x.ValueText })
            .Concat(db.Set<ProductAttributeValue>().AsNoTracking()
                .Where(x => keptProductIds.Contains(x.ProductId))
                .Select(x => new { OwnerId = x.ProductId, Scope = "product", x.AttributeId, x.ValueNumber, x.ValueText }));

        var capacityRows = await (
            from val in rawCapacityValues
            join def in db.Set<AttributeDefinition>().AsNoTracking() on val.AttributeId equals def.Id
            where def.IsActive && def.IsVisible && def.Scope == val.Scope
                && CapacityAttributeCodes.Contains(def.Code)
                && (val.ValueNumber != null || val.ValueText != null)
            orderby def.SortOrder, def.Id
            select new
            {
                val.OwnerId,
                val.Scope,
                def.Code,
                def.Unit,
                val.ValueNumber,
                val.ValueText
            }).ToArrayAsync(ct);

        var sizeByOwner = capacityRows
            .GroupBy(x => x.OwnerId)
            .ToDictionary(
                g => g.Key,
                g => g.OrderBy(x => Array.IndexOf(CapacityAttributeCodes, x.Code))
                    .Select(x => FormatCapacity(x.Code, x.Unit, x.ValueNumber, x.ValueText))
                    .FirstOrDefault(s => !string.IsNullOrWhiteSpace(s)));

        // 9. Assemble feed items deterministically (by product slug, then variant position & id).
        var items = new List<StoreMerchantFeedItem>(keptVariants.Length);
        foreach (var product in products)
        {
            var prodVariants = keptVariantsByProduct[product.Id].ToArray();
            if (prodVariants.Length == 0)
                continue;

            var description = BuildDescription(product.ShortDescription, product.DescriptionHtml, product.SeoDescription, product.Name);
            var googleCategory = string.IsNullOrWhiteSpace(product.GoogleProductCategory)
                ? null
                : product.GoogleProductCategory.Trim();
            var materialName = string.IsNullOrWhiteSpace(product.MaterialName)
                ? null
                : product.MaterialName.Trim();

            Guid? leafCategoryId = product.PrimaryCategoryId is { } primaryId && categoryNodes.ContainsKey(primaryId)
                ? primaryId
                : productCategories[product.Id]
                    .OrderBy(cid => visibleCategorySort[cid])
                    .ThenBy(cid => cid)
                    .Cast<Guid?>()
                    .FirstOrDefault();
            var productTypePath = BuildCategoryBreadcrumb(categoryNodes, leafCategoryId);

            var prodMedia = mediaByProduct[product.Id].ToArray();
            var isMultiVariantRoute = activeVariantCountByProduct[product.Id] > 1;
            var itemGroupId = keptCountByProduct[product.Id] > 1 ? product.Id : (Guid?)null;
            sizeByOwner.TryGetValue(product.Id, out var productSize);

            foreach (var variant in prodVariants)
            {
                var promos = promotionsByVariant[variant.Id].ToArray();
                var calc = PricingCalculator.Calculate(
                    true,
                    variant.PriceVnd,
                    promos.Select(s => new ScheduledPrice(s.SalePriceVnd, s.StartsAt, s.EndsAt)),
                    at)!;

                var activePromo = calc.EffectivePriceVnd < calc.BasePriceVnd
                    ? promos.Where(s => s.SalePriceVnd == calc.EffectivePriceVnd)
                        .OrderBy(s => s.EndsAt)
                        .FirstOrDefault()
                    : null;

                var available = stock.GetValueOrDefault(variant.Id);
                // BR-SEO-80 & GAP-P315-03: map in_stock -> in_stock, out_of_stock & sold -> out_of_stock.
                var availability = available > 0 ? "in_stock" : "out_of_stock";

                var shippingFeeVnd = shippingFreeThresholdVnd is { } threshold && calc.EffectivePriceVnd >= threshold
                    ? 0L
                    : shippingFlatFeeVnd;

                var title = !string.IsNullOrWhiteSpace(variant.Name)
                    ? $"{product.Name.Trim()} – {variant.Name.Trim()}"
                    : product.Name.Trim();

                var path = isMultiVariantRoute
                    ? $"/san-pham/{product.Slug}?bien-the={Uri.EscapeDataString(variant.Sku)}"
                    : $"/san-pham/{product.Slug}";

                var imageUrls = ResolveVariantImages(prodMedia, variant.Id, imageUrlByAsset);
                var imageLink = imageUrls.Length > 0 ? imageUrls[0] : null;
                var additionalImages = imageUrls.Length > 1
                    ? imageUrls.Skip(1).Take(MaxAdditionalImages).ToArray()
                    : [];

                sizeByOwner.TryGetValue(variant.Id, out var variantSize);
                var size = !string.IsNullOrWhiteSpace(variantSize) ? variantSize : productSize;

                items.Add(new StoreMerchantFeedItem(
                    Id: variant.Sku,
                    ItemGroupId: itemGroupId,
                    ProductSlug: product.Slug,
                    Title: title,
                    Description: description,
                    Path: path,
                    ImageLink: imageLink,
                    AdditionalImageLinks: additionalImages,
                    Availability: availability,
                    PriceVnd: calc.BasePriceVnd,
                    SalePriceVnd: activePromo is not null ? calc.EffectivePriceVnd : null,
                    SalePriceStartsAt: activePromo?.StartsAt,
                    SalePriceEndsAt: activePromo?.EndsAt,
                    Condition: "new",
                    Brand: brandName,
                    IdentifierExists: false,
                    GoogleProductCategory: googleCategory,
                    ProductType: productTypePath,
                    ShippingFeeVnd: shippingFeeVnd,
                    WeightG: variant.WeightG is > 0 ? variant.WeightG : null,
                    Material: materialName,
                    Size: size));
            }
        }

        return new StoreMerchantFeed(
            SiteIndexable: true,
            BrandName: brandName,
            ShippingFlatFeeVnd: shippingFlatFeeVnd,
            ShippingFreeThresholdVnd: shippingFreeThresholdVnd,
            GeneratedAt: instant,
            Items: [.. items]);
    }

    private string BuildDescription(string? shortDescription, string? descriptionHtml, string? seoDescription, string name)
    {
        var htmlPlain = string.IsNullOrWhiteSpace(descriptionHtml)
            ? ""
            : content.Sanitize(null, descriptionHtml).Text;
        var raw = !string.IsNullOrWhiteSpace(htmlPlain)
            ? htmlPlain
            : !string.IsNullOrWhiteSpace(shortDescription)
                ? shortDescription
                : !string.IsNullOrWhiteSpace(seoDescription)
                    ? seoDescription
                    : name;
        return CatalogSeo.TrimWords(raw, MaxDescriptionChars);
    }

    private static string[] ResolveVariantImages(
        IReadOnlyList<ProductMediaLink> prodMedia,
        Guid variantId,
        Dictionary<Guid, string> imageUrlByAsset)
    {
        List<string> urls = [];
        HashSet<string> seen = new(StringComparer.Ordinal);

        void Append(Guid assetId)
        {
            if (imageUrlByAsset.TryGetValue(assetId, out var url) && seen.Add(url))
                urls.Add(url);
        }

        // 1. Variant-specific images first (already sorted by IsCover DESC, SortOrder ASC, Id ASC).
        foreach (var item in prodMedia)
        {
            if (item.VariantId == variantId) Append(item.AssetId);
        }
        // 2. Shared product-level images next.
        foreach (var item in prodMedia)
        {
            if (item.VariantId is null) Append(item.AssetId);
        }
        // 3. Fallback to any other product image if still empty.
        if (urls.Count == 0)
        {
            foreach (var item in prodMedia)
            {
                Append(item.AssetId);
            }
        }

        return [.. urls];
    }

    private static string? BuildCategoryBreadcrumb(IReadOnlyDictionary<Guid, CategoryNode> nodes, Guid? leafId)
    {
        if (leafId is null || !nodes.ContainsKey(leafId.Value))
            return null;
        List<string> names = [];
        HashSet<Guid> visited = [];
        var cursor = leafId;
        while (cursor is { } id && visited.Add(id) && nodes.TryGetValue(id, out var node))
        {
            if (!string.IsNullOrWhiteSpace(node.Name))
                names.Add(node.Name.Trim());
            cursor = node.ParentId;
            if (visited.Count >= 3) break;
        }
        if (names.Count == 0) return null;
        names.Reverse();
        return string.Join(" > ", names);
    }

    private static string? FormatCapacity(string code, string? unit, decimal? valueNumber, string? valueText)
    {
        if (valueNumber is { } num)
        {
            var suffix = !string.IsNullOrWhiteSpace(unit)
                ? unit.Trim()
                : code == "capacity_g" ? "g" : "ml";
            return num.ToString("0.####", CultureInfo.InvariantCulture) + suffix;
        }
        return string.IsNullOrWhiteSpace(valueText) ? null : CatalogSeo.Normalize(valueText);
    }
}
