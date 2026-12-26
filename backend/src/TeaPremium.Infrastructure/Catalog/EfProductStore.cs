using System.Globalization;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Outbox;
using TeaPremium.Application.Results;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Catalog;

public sealed partial class EfProductStore(AppDbContext db, IConfiguration configuration, ICatalogStore routing,
    IOutboxWriter outbox, ProductAudit audit, TeaPremium.Application.Inventory.ICatalogInventoryRead inventory, IEnumerable<IVariantUsage> usage,
    TeaPremium.Application.Media.IPublicImageAssets assets, IProductSoldOutSync soldOutSync) : IProductStore
{
    public async Task LockAsync(bool routingWrite, CancellationToken ct)
    {
        // P1-03 reference contract: BEFORE all reads, rows, value writes and redirect graph.
        await db.Database.ExecuteSqlRawAsync("LOCK TABLE catalog.product_types, catalog.attribute_definitions, catalog.attribute_options, catalog.materials IN SHARE MODE", ct);
        if (routingWrite) await db.Database.ExecuteSqlRawAsync("SELECT pg_advisory_xact_lock(8104,4)", ct);
    }
    public async Task<ProductReference?> ReferenceAsync(Guid type, Guid? material, CancellationToken ct)
    {
        var t = await db.Set<ProductType>().AsNoTracking().SingleOrDefaultAsync(x => x.Id == type, ct);
        if (t is null) return null;
        var attributes = await db.Set<AttributeDefinition>().AsNoTracking().Where(x => x.ProductTypeId == type).ToArrayAsync(ct);
        var ids = attributes.Select(x => x.Id).ToArray();
        var options = await db.Set<AttributeOption>().AsNoTracking().Where(x => ids.Contains(x.AttributeId)).Select(x => new TypedAttributeOption(x.Id, x.AttributeId, x.IsActive)).ToArrayAsync(ct);
        var clay = material is null ? null : await db.Set<Material>().Where(x => x.Id == material).Select(x => new { x.SkuCode, x.Name }).SingleOrDefaultAsync(ct);
        return new(type, t.SkuPrefix, t.IsActive, clay?.SkuCode, attributes.Select(EfCatalogReference.View).ToArray(), options, t.Name, clay?.Name);
    }
    public async Task<string> AllocateBaseAsync(ProductReference reference, ProductData product, IReadOnlySet<string>? reservedSkus, CancellationToken ct)
    {
        var stem = ProductSkuName.Stem(reference, product);
        if (stem is null)
        {
            var number = await db.Database.SqlQueryRaw<long>("SELECT nextval('catalog.sku_number_seq') AS \"Value\"").SingleAsync(ct);
            stem = reference.Prefix + "-" + number.ToString("D4", CultureInfo.InvariantCulture) + ProductSkuName.Tail(reference, product);
        }
        // Names repeat, so choosing the next free number must be serialized until this product commits.
        await db.Database.ExecuteSqlRawAsync("SELECT pg_advisory_xact_lock(8104, 102)", ct);
        const int batch = 50;
        for (var first = 1; first <= ProductSkuName.MaxClashNumber; first += batch)
        {
            var candidates = Enumerable.Range(first, Math.Min(batch, ProductSkuName.MaxClashNumber - first + 1))
                .Select(x => ProductSkuName.Numbered(stem, x)).ToArray();
            var taken = (await db.Set<Product>().Where(x => candidates.Contains(x.SkuBase)).Select(x => x.SkuBase)
                .Union(db.Set<Variant>().Where(x => candidates.Contains(x.Sku)).Select(x => x.Sku)).ToArrayAsync(ct)).ToHashSet(StringComparer.Ordinal);
            if (candidates.FirstOrDefault(x => !taken.Contains(x) && reservedSkus?.Contains(x) != true) is { } free) return free;
        }
        throw Rejected("sku_allocation_exhausted");
    }
    public Task<bool> SlugExistsAsync(string slug, Guid id, CancellationToken ct) => db.Set<Product>().AnyAsync(x => x.Slug == slug && x.Id != id, ct);
    public async Task<bool> ReferencesExistAsync(ProductData p, CancellationToken ct)
    {
        // Lock mutable taxonomy state before graph access; never take a material row lock after SHARE.
        var categoryIds = p.CategoryIds.Concat(p.PrimaryCategoryId is { } primary ? [primary] : Array.Empty<Guid>()).Distinct().ToArray();
        var categories = await db.Set<Category>().FromSqlInterpolated($"SELECT *, xmin FROM catalog.categories WHERE id=ANY({categoryIds}) ORDER BY id FOR SHARE").ToArrayAsync(ct);
        if (categories.Length != categoryIds.Length) return false;
        if (p.MaterialId is { } material && !await db.Set<Material>().AnyAsync(x => x.Id == material, ct)) return false;
        if (p.ArtisanId is { } artisan && (await db.Set<Artisan>().FromSqlInterpolated($"SELECT *, xmin FROM catalog.artisans WHERE id={artisan} FOR SHARE").ToArrayAsync(ct)).Length != 1) return false;
        return await db.Set<Product>().CountAsync(x => p.RelatedProductIds.Contains(x.Id), ct) == p.RelatedProductIds.Count;
    }
    public Task<bool> CategoryVisibleAsync(Guid id, CancellationToken ct) => db.Set<Category>().AnyAsync(x => x.Id == id && x.Status == "visible", ct);
    public Task<bool> PublicImageAsync(Guid asset, CancellationToken ct) => assets.ExistsAsync(asset, ct);
    public Task<int> VariantOnHandAsync(Guid id, CancellationToken ct) => inventory.OnHandAsync(id, ct);
    public async Task<bool> VariantUsedAsync(Guid id, CancellationToken ct)
    {
        foreach (var source in usage) if (await source.UsedAsync(id, ct)) return true;
        return false;
    }
    public async Task<string?> ArchiveTargetAsync(ProductData p, CancellationToken ct)
    {
        if (p.ArtisanId is { } artisan)
        { var slug = await db.Set<Artisan>().Where(x => x.Id == artisan && x.Status == "published" && x.FirstPublishedAt != null).Select(x => x.Slug).SingleOrDefaultAsync(ct); if (slug is not null) return "/nghe-nhan/" + slug; }
        if (p.MaterialId is { } material)
        { var slug = await db.Set<Material>().Where(x => x.Id == material && x.Status == "published" && x.FirstPublishedAt != null).Select(x => x.Slug).SingleOrDefaultAsync(ct); if (slug is not null) return "/chat-lieu/" + slug; }
        if (p.PrimaryCategoryId is { } category)
        {
            var visible = db.Set<Category>().AsNoTracking().Where(c => c.Status == "visible");
            var roots = visible.Where(c => c.ParentId == null).Select(c => c.Id);
            var children = visible.Where(c => c.ParentId != null && roots.Contains(c.ParentId.Value)).Select(c => c.Id);
            var slug = await visible
                .Where(x => x.Id == category && x.FirstPublishedAt != null
                    && (x.ParentId == null || roots.Contains(x.ParentId.Value) || children.Contains(x.ParentId.Value)))
                .Select(x => x.Slug).SingleOrDefaultAsync(ct);
            if (slug is not null) return "/danh-muc/" + slug;
        }
        return null;
    }
    internal static async Task<Product?> LockProductAsync(AppDbContext db, Guid id, CancellationToken ct)
    {
        // Parent keys never change. NO KEY UPDATE serializes writers while allowing FK key-share
        // reads from related products, avoiding A->B / B->A relation-insert deadlocks.
        return (await db.Set<Product>().FromSqlInterpolated($"SELECT *, xmin FROM catalog.products WHERE id={id} FOR NO KEY UPDATE").ToArrayAsync(ct)).SingleOrDefault();
    }

    public async Task<ProductData?> LoadAsync(Guid id, bool update, CancellationToken ct)
    {
        var row = update ? await LockProductAsync(db, id, ct)
            : await db.Set<Product>().AsNoTracking().SingleOrDefaultAsync(x => x.Id == id, ct);
        if (row is null) return null;
        var variants = update ? await db.Set<Variant>().FromSqlInterpolated($"SELECT *, xmin FROM catalog.variants WHERE product_id={id} ORDER BY id FOR UPDATE").ToArrayAsync(ct)
            : await db.Set<Variant>().AsNoTracking().Where(x => x.ProductId == id).ToArrayAsync(ct);
        return (await ReadDetailsAsync([row], variants, ct))[0];
    }
    // One query per related table for the whole set, however many products it holds.
    private async Task<ProductData[]> ReadDetailsAsync(IReadOnlyList<Product> rows, Variant[] allVariants, CancellationToken ct)
    {
        var ids = rows.Select(x => x.Id).ToArray();
        var variantIds = allVariants.Select(x => x.Id).ToArray();
        var variants = allVariants.ToLookup(x => x.ProductId);
        var variantValues = (await db.Set<VariantAttributeValue>().AsNoTracking().Where(x => variantIds.Contains(x.VariantId)).ToArrayAsync(ct)).ToLookup(x => x.VariantId);
        var productValues = (await db.Set<ProductAttributeValue>().AsNoTracking().Where(x => ids.Contains(x.ProductId)).ToArrayAsync(ct)).ToLookup(x => x.ProductId);
        var categories = (await db.Set<ProductCategory>().Where(x => ids.Contains(x.ProductId)).OrderBy(x => x.CategoryId)
            .Select(x => new { x.ProductId, x.CategoryId }).ToArrayAsync(ct)).ToLookup(x => x.ProductId, x => x.CategoryId);
        var related = (await db.Set<ProductRelation>().Where(x => ids.Contains(x.ProductId)).OrderBy(x => x.SortOrder).ThenBy(x => x.RelatedProductId)
            .Select(x => new { x.ProductId, x.RelatedProductId }).ToArrayAsync(ct)).ToLookup(x => x.ProductId, x => x.RelatedProductId);
        var media = (await db.Set<ProductMedia>().AsNoTracking().Where(x => ids.Contains(x.ProductId)).OrderBy(x => x.SortOrder).ThenBy(x => x.Id)
            .ToArrayAsync(ct)).ToLookup(x => x.ProductId);
        var mediaMetadata = await assets.MetadataByIdAsync(media.SelectMany(x => x).Select(x => x.AssetId), ct);
        return rows.Select(row =>
        {
            var p = ToData(row);
            p.Variants = VariantRows(variants[row.Id], variantValues);
            p.Attributes = productValues[row.Id].Select(v => Value(v.AttributeId, v.ValueText, v.ValueNumber, v.OptionId, v.ValueBool, v.ValueJson)).ToList();
            p.CategoryIds = categories[row.Id].ToList();
            p.RelatedProductIds = related[row.Id].ToList();
            p.Media = media[row.Id].Select(x => new ProductImage { Id = x.Id, AssetId = x.AssetId, VariantId = x.VariantId, AltText = x.AltText, SortOrder = x.SortOrder, IsCover = x.IsCover }).ToList();
            foreach (var image in p.Media)
            {
                if (mediaMetadata.TryGetValue(image.AssetId, out var meta))
                {
                    image.Url = meta.Url;
                    image.Width = meta.Width;
                    image.Height = meta.Height;
                }
            }
            p.Indexable = p.Status == "active" && !p.RobotsNoindex && !p.ThinDescription && string.Equals(configuration["SITE_INDEXABLE"], "true", StringComparison.OrdinalIgnoreCase);
            if (p.ThinDescription) p.Warnings.Add(new("thin_description_noindex", "descriptionHtml", p.DescriptionWordCount, 150));
            return p;
        }).ToArray();
    }
    private static List<VariantData> VariantRows(IEnumerable<Variant> variants, ILookup<Guid, VariantAttributeValue> values) =>
        variants.OrderBy(x => x.Position).ThenBy(x => x.Id).Select(x => new VariantData
        {
            Id = x.Id,
            Sku = x.Sku,
            Name = x.Name,
            Position = x.Position,
            PriceVnd = x.PriceVnd,
            IsUniquePiece = x.IsUniquePiece,
            WeightG = x.WeightG,
            PackageDimsCm = x.PackageDimsCm,
            Barcode = x.Barcode,
            LowStockThreshold = x.LowStockThreshold,
            Status = x.Status,
            Version = x.Version,
            Attributes = values[x.Id].Select(v => Value(v.AttributeId, v.ValueText, v.ValueNumber, v.OptionId, v.ValueBool, v.ValueJson)).ToList()
        }).ToList();
    private async Task<IQueryable<Product>> FilterAsync(ListProducts query, CancellationToken ct)
    {
        var rows = db.Set<Product>().AsNoTracking();
        if (query.Q is { Length: > 0 } q)
        {
            var normalized = await db.Database.SqlQuery<string>($"SELECT public.f_unaccent({q}) AS \"Value\"").SingleAsync(ct);
            // Each captured token becomes a parameterized literal Contains predicate (AND).
            // Split(null) uses Unicode whitespace; Npgsql escapes LIKE metacharacters for Contains.
            foreach (var token in normalized.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries).Distinct(StringComparer.Ordinal))
                rows = rows.Where(x => x.SearchText.Contains(token));
        }
        if (query.Status is not null) rows = rows.Where(x => x.Status == query.Status);
        if (query.Type is { } type) rows = rows.Where(x => x.ProductTypeId == type);
        if (query.Category is { } category)
        {
            // Like the storefront, a category includes its descendants. BR-CAT-09 allows three levels at most.
            var categories = db.Set<Category>();
            var branch = categories.Where(c => c.Id == category || c.ParentId == category
                || categories.Any(parent => parent.Id == c.ParentId && parent.ParentId == category)).Select(c => c.Id);
            rows = rows.Where(x => db.Set<ProductCategory>().Any(c => c.ProductId == x.Id && branch.Contains(c.CategoryId)));
        }
        if (query.Material is { } material) rows = rows.Where(x => x.MaterialId == material);
        if (query.Artisan is { } artisan) rows = rows.Where(x => x.ArtisanId == artisan);
        // Same rule as the stock column (EfProductInsightRead): only active variants count, a product is out when none
        // of them can be sold, and BR-INV-11 low stock is per variant and includes zero.
        var active = db.Set<Variant>().Where(v => v.Status == "active");
        var levels = db.Set<StockLevel>();
        return query.Stock switch
        {
            "in" => rows.Where(x => active.Any(v => v.ProductId == x.Id && levels.Any(s => s.VariantId == v.Id && s.OnHand > s.Reserved))),
            "out" => rows.Where(x => !active.Any(v => v.ProductId == x.Id && levels.Any(s => s.VariantId == v.Id && s.OnHand > s.Reserved))),
            "low" => rows.Where(x => active.Any(v => v.ProductId == x.Id && v.LowStockThreshold > 0
                && !levels.Any(s => s.VariantId == v.Id && s.OnHand - s.Reserved > v.LowStockThreshold))),
            _ => rows
        };
    }
    public async Task<CatalogPage<ProductData>> ListAsync(ListProducts query, CancellationToken ct)
    {
        var rows = await FilterAsync(query, ct);
        var total = await rows.LongCountAsync(ct);
        var page = await rows.OrderByDescending(x => x.CreatedAt).ThenBy(x => x.Id).Skip((query.Page - 1) * query.PageSize).Take(query.PageSize).ToArrayAsync(ct);
        var ids = page.Select(x => x.Id).ToArray();
        var pageVariants = await db.Set<Variant>().AsNoTracking().Where(x => ids.Contains(x.ProductId)).ToArrayAsync(ct);
        return new(await ReadDetailsAsync(page, pageVariants, ct), query.Page, query.PageSize, total);
    }
    public async Task<ProductSelection> SelectAsync(ListProducts query, int max, CancellationToken ct)
    {
        var rows = await FilterAsync(query, ct);
        var total = await rows.CountAsync(ct);
        var products = await rows.OrderByDescending(x => x.CreatedAt).ThenBy(x => x.Id).Take(max).Select(x => new { x.Id, x.Name }).ToArrayAsync(ct);
        var ids = products.Select(x => x.Id).ToArray();
        var variants = (await db.Set<Variant>().AsNoTracking().Where(x => ids.Contains(x.ProductId)).OrderBy(x => x.Position).ThenBy(x => x.Id)
            .Select(x => new { x.ProductId, x.Sku, x.Name, x.Status }).ToArrayAsync(ct)).ToLookup(x => x.ProductId);
        return new(products.Select(x =>
        {
            var own = variants[x.Id].ToArray();
            var selling = own.Where(v => v.Status == "active").ToArray();
            return new SelectedProduct(x.Id, x.Name, (selling.Length > 0 ? selling : own).Select(v => new SelectedVariant(v.Sku, v.Name)).ToArray());
        }).ToArray(), total);
    }
    private static ProductValue Value(Guid id, string? text, decimal? number, Guid? option, bool? boolean, string? json)
        => new(id, text, number, option, boolean, json is null ? null : JsonSerializer.Deserialize<JsonElement>(json));
    private static ProductData ToData(Product x) => new()
    {
        Id = x.Id,
        SkuBase = x.SkuBase,
        ProductTypeId = x.ProductTypeId,
        Slug = x.Slug,
        Name = x.Name,
        Subtitle = x.Subtitle,
        ShortDescription = x.ShortDescription,
        DescriptionJson = x.DescriptionJson,
        DescriptionHtml = x.DescriptionHtml,
        CareHtml = x.CareHtml,
        DescriptionWordCount = x.DescriptionWordCount,
        PrimaryCategoryId = x.PrimaryCategoryId,
        MaterialId = x.MaterialId,
        ArtisanId = x.ArtisanId,
        OriginNote = x.OriginNote,
        Status = x.Status,
        PublishedAt = x.PublishedAt,
        FirstPublishedAt = x.FirstPublishedAt,
        ArchivedRedirectPath = x.ArchivedRedirectPath,
        SoldOutAt = x.SoldOutAt,
        SeoKeepAfterSold = x.SeoKeepAfterSold,
        IsFeatured = x.IsFeatured,
        FocusKeyword = x.FocusKeyword,
        SeoTitle = x.SeoTitle,
        SeoDescription = x.SeoDescription,
        CanonicalUrl = x.CanonicalUrl,
        RobotsNoindex = x.RobotsNoindex,
        OgMediaId = x.OgMediaId,
        SearchText = x.SearchText,
        CreatedAt = x.CreatedAt,
        UpdatedAt = x.UpdatedAt,
        Version = x.Version
    };
}
