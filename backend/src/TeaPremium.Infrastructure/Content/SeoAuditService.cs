using System.Data;
using System.Globalization;
using System.Text;
using System.Text.Json;
using AngleSharp.Dom;
using AngleSharp.Html.Parser;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Npgsql;
using NpgsqlTypes;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Results;
using TeaPremium.Application.Seo;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Catalog;
using TeaPremium.Infrastructure.Catalog;
using TeaPremium.Infrastructure.Inventory;
using TeaPremium.Infrastructure.Media;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Content;

public sealed class SeoAuditService(
    AppDbContext db,
    IClock clock,
    IConfiguration config,
    MediaStorageOptions media,
    SeoAuditSnapshotCache cache) : ISeoAuditService
{
    private const int MinRecommendedTitleLength = 10;
    private const int MaxRecommendedTitleLength = 60;
    private const int MinRecommendedDescriptionLength = 50;
    private const int MaxRecommendedDescriptionLength = 160;
    private const int MinRecommendedProductImages = 3;
    private const int MinCoverShortEdgePx = 500;
    private const int MinLandingProducts = 4;
    private const int MinRecommendedTaxonomyWords = SeoAuditRules.MinRecommendedTaxonomyWords;
    private const int SoldUniqueExpiringWindowDays = 30;
    private const int MinDescriptionCharsForSimilarity = 20;
    private const double DuplicateDescriptionThreshold = 0.8;

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private static readonly HashSet<string> BlockTags = new(StringComparer.OrdinalIgnoreCase)
    {
        "p", "div", "h1", "h2", "h3", "h4", "h5", "h6",
        "ul", "ol", "li", "blockquote", "table", "thead", "tbody", "tr", "td", "th",
        "figure", "figcaption", "br", "section", "article"
    };

    public SeoAuditReport? LatestReport => cache.Current;

    public async Task<Result<SeoAuditReport>> GetAuditAsync(string? level, string? type, CancellationToken ct)
    {
        if (!string.IsNullOrWhiteSpace(level) && !SeoAuditLevels.IsValid(level))
        {
            return Result.Failure<SeoAuditReport>(ContentRules.Bad("level"));
        }

        if (!string.IsNullOrWhiteSpace(type) && !SeoPageTypes.IsValidAuditType(type))
        {
            return Result.Failure<SeoAuditReport>(ContentRules.Bad("type"));
        }

        var snapshot = cache.Current;
        if (snapshot is null)
        {
            // Whoever waited behind another audit takes its report.
            snapshot = await cache.RunExclusiveAsync(async token => cache.Current ?? await EvaluateSiteAsync(token), ct);
        }

        if (string.IsNullOrWhiteSpace(level) && string.IsNullOrWhiteSpace(type))
        {
            return Result.Success(snapshot);
        }

        var filtered = snapshot.Items
            .Where(item =>
                (string.IsNullOrWhiteSpace(level) || item.Level == level)
                && (string.IsNullOrWhiteSpace(type) || item.EntityType == type))
            .ToArray();

        return Result.Success(snapshot with { Items = filtered });
    }

    public Task<SeoAuditReport> RunAuditAsync(CancellationToken ct) =>
        cache.RunExclusiveAsync(EvaluateSiteAsync, ct);

    private async Task<SeoAuditReport> EvaluateSiteAsync(CancellationToken ct)
    {
        var report = await RunAuditFromContextAsync(db, clock, config, media, ct);
        cache.Update(report);
        return report;
    }

    public async Task<Result<SeoPageCheckResult>> CheckPageAsync(string type, Guid id, CancellationToken ct)
    {
        if (!SeoPageTypes.IsValidPageType(type))
        {
            return Result.Failure<SeoPageCheckResult>(ContentRules.Bad("type"));
        }

        if (id == Guid.Empty)
        {
            return Result.Failure<SeoPageCheckResult>(ContentRules.Bad("id"));
        }

        var evaluated = await EvaluateFromContextAsync(db, clock, config, media, target: (type, id), ct);
        if (evaluated.TargetResult is null)
        {
            return Result.Failure<SeoPageCheckResult>(ContentRules.Missing);
        }

        return Result.Success(evaluated.TargetResult);
    }

    internal static async Task<SeoAuditReport> RunAuditFromContextAsync(
        AppDbContext db,
        IClock clock,
        IConfiguration config,
        MediaStorageOptions media,
        CancellationToken ct)
    {
        var result = await EvaluateFromContextAsync(db, clock, config, media, target: null, ct);
        return result.Report;
    }

    private sealed record EvaluationOutput(SeoAuditReport Report, SeoPageCheckResult? TargetResult);

    private sealed class PageModel
    {
        public required string EntityType { get; init; }
        public required Guid EntityId { get; init; }
        public required string Path { get; init; }
        public required string DisplayName { get; init; }
        public required string Status { get; init; }
        public required bool IsPublicLive { get; init; }
        public required bool IsIndexable { get; init; }
        public required bool IsCorePage { get; init; }
        public required bool RobotsNoindex { get; init; }
        public required string EffectiveTitle { get; init; }
        public required string EffectiveDescription { get; init; }
        public required string H1Text { get; init; }
        public required string OgType { get; init; }
        public string? FocusKeyword { get; init; }
        public Guid? CoverAssetId { get; init; }
        public string? CoverExplicitAlt { get; init; }
        public Guid? OgAssetId { get; init; }
        public bool IncludeInSitemap { get; init; }
        public bool IsTargetOnly { get; init; }
        public bool SupportsFocusKeyword { get; init; }
    }

    private sealed record AssetSnapshot(Guid Id, string StorageKey, int? Width, int? Height, string? DefaultAlt);
    private sealed record DuplicateDescriptionRow(Guid FirstId, Guid SecondId, float Score);
    private sealed record DescriptionTrigramRow(Guid Id, string[] Trigrams);
    private sealed record UnaccentedKeywordRow(int Index, string Normalized);

    private static async Task<EvaluationOutput> EvaluateFromContextAsync(
        AppDbContext db,
        IClock clock,
        IConfiguration config,
        MediaStorageOptions media,
        (string Type, Guid Id)? target,
        CancellationToken ct)
    {
        // Raw SQL in this method must stay composed (OrderBy, SingleAsync...). EF then sends it as a subquery of its own
        // SELECT, where transaction control and writes are syntax errors, and JobExecutionGuard accepts it as a LINQ
        // read. Raw SQL sent as is makes the nightly SeoAuditJob fail on every run.
        var nowOffset = clock.UtcNow;
        var nowUtc = nowOffset.UtcDateTime;
        var siteIndexable = string.Equals(config["SITE_INDEXABLE"], "true", StringComparison.OrdinalIgnoreCase);

        var hasTx = db.Database.CurrentTransaction is not null;
        await using var snapshotTx = hasTx
            ? null
            : await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead, ct);

        // 1. Settings batch
        var settingsMap = await db.Settings.AsNoTracking()
            .Where(s => s.Key == "seo.brand_name"
                || s.Key == SoldUniqueLifecycleRules.KeepDaysSettingKey
                || s.Key == "site.default_og_asset_id")
            .ToDictionaryAsync(s => s.Key, s => s.Value, StringComparer.Ordinal, ct);

        var brandName = ParseJsonString(settingsMap.GetValueOrDefault("seo.brand_name"));
        var keepDays = SoldUniqueLifecycleRules.ParseKeepDays(settingsMap.GetValueOrDefault(SoldUniqueLifecycleRules.KeepDaysSettingKey));
        var defaultOgAssetId = ParseJsonGuid(settingsMap.GetValueOrDefault("site.default_og_asset_id"));

        // 2. Load entities in bulk (zero N+1)
        var targetProductId = target?.Type == SeoPageTypes.Product ? target.Value.Id : (Guid?)null;
        var fullAudit = target is null;
        var products = await db.Set<Product>().AsNoTracking()
            .Where(p => p.Status == "active" || (targetProductId != null && p.Id == targetProductId.Value))
            .OrderBy(p => p.Slug)
            // Only what the rules read. A single-page check compares other products by title, meta description and
            // keyword, so their long text stays in the database.
            .Select(p => new Product
            {
                Id = p.Id,
                Slug = p.Slug,
                Name = p.Name,
                Status = p.Status,
                ShortDescription = p.ShortDescription,
                DescriptionHtml = fullAudit || p.Id == targetProductId ? p.DescriptionHtml : null,
                CareHtml = fullAudit || p.Id == targetProductId ? p.CareHtml : null,
                DescriptionWordCount = p.DescriptionWordCount,
                PrimaryCategoryId = p.PrimaryCategoryId,
                MaterialId = p.MaterialId,
                ArtisanId = p.ArtisanId,
                SoldOutAt = p.SoldOutAt,
                SeoKeepAfterSold = p.SeoKeepAfterSold,
                FocusKeyword = p.FocusKeyword,
                SeoTitle = p.SeoTitle,
                SeoDescription = p.SeoDescription,
                RobotsNoindex = p.RobotsNoindex,
                OgMediaId = p.OgMediaId
            })
            .ToArrayAsync(ct);
        if (!fullAudit)
        {
            await LoadPeerDescriptionsAsync(db, products, targetProductId, ct);
        }

        var allCategories = await db.Set<Category>().AsNoTracking().OrderBy(c => c.Slug).ToArrayAsync(ct);
        var categoryById = allCategories.ToDictionary(c => c.Id);
        var visibleChainCategoryIds = ComputeVisibleChainCategoryIds(allCategories, categoryById);

        var targetCollectionId = target?.Type == SeoPageTypes.Collection ? target.Value.Id : (Guid?)null;
        var collections = await db.Set<CollectionRecord>().AsNoTracking()
            .Where(c => c.Status == "visible" || (targetCollectionId != null && c.Id == targetCollectionId.Value))
            .OrderBy(c => c.Slug)
            .ToArrayAsync(ct);
        var visibleCollectionIds = collections.Where(c => c.Status == "visible").Select(c => c.Id).ToHashSet();

        var targetMaterialId = target?.Type == SeoPageTypes.Material ? target.Value.Id : (Guid?)null;
        var materials = await db.Set<Material>().AsNoTracking()
            .Where(m => m.Status == "published" || (targetMaterialId != null && m.Id == targetMaterialId.Value))
            .OrderBy(m => m.Slug)
            .ToArrayAsync(ct);
        var publishedMaterialIds = materials.Where(m => m.Status == "published").Select(m => m.Id).ToHashSet();
        var materialNameById = materials.ToDictionary(m => m.Id, m => m.Name);

        var targetArtisanId = target?.Type == SeoPageTypes.Artisan ? target.Value.Id : (Guid?)null;
        var artisans = await db.Set<Artisan>().AsNoTracking()
            .Where(a => a.Status == "published" || (targetArtisanId != null && a.Id == targetArtisanId.Value))
            .OrderBy(a => a.Slug)
            .ToArrayAsync(ct);
        var publishedArtisanIds = artisans.Where(a => a.Status == "published").Select(a => a.Id).ToHashSet();

        var allAuthors = await db.Set<ContentAuthor>().AsNoTracking().OrderBy(a => a.Slug).ToArrayAsync(ct);
        var publishedAuthorIds = allAuthors.Where(a => a.Status == "published").Select(a => a.Id).ToHashSet();

        var targetArticleId = target?.Type == SeoPageTypes.Article ? target.Value.Id : (Guid?)null;
        var articles = await db.Set<Article>().AsNoTracking()
            .Where(a => a.Status == "published" || (targetArticleId != null && a.Id == targetArticleId.Value))
            .OrderBy(a => a.Slug)
            .ToArrayAsync(ct);

        var targetPageId = target?.Type == SeoPageTypes.Page ? target.Value.Id : (Guid?)null;
        var contentPages = await db.Set<ContentPage>().AsNoTracking()
            .Where(p => p.Status == "published" || (targetPageId != null && p.Id == targetPageId.Value))
            .OrderBy(p => p.Slug)
            .ToArrayAsync(ct);

        var targetLandingId = target?.Type == SeoPageTypes.Landing ? target.Value.Id : (Guid?)null;
        var landingPages = await db.Set<LandingPage>().AsNoTracking()
            .Where(l => l.Status == "published" || (targetLandingId != null && l.Id == targetLandingId.Value))
            .OrderBy(l => l.Slug)
            .ToArrayAsync(ct);

        // Product relations, active variants, capacities & media (batch)
        var productIds = products.Select(p => p.Id).ToArray();
        var activeVariants = productIds.Length == 0
            ? []
            : await db.Set<Variant>().AsNoTracking()
                .Where(v => productIds.Contains(v.ProductId) && v.Status == "active")
                .OrderBy(v => v.Position)
                .ThenBy(v => v.Id)
                .Select(v => new { v.Id, v.ProductId, v.PriceVnd })
                .ToArrayAsync(ct);
        // Images, categories and collections only matter for the product being checked.
        var detailProductIds = fullAudit ? productIds : productIds.Where(id => id == targetProductId).ToArray();
        var activeVariantsByProduct = activeVariants.ToLookup(v => v.ProductId);
        var allowedVariantIdsByProduct = new Dictionary<Guid, HashSet<Guid>>(products.Length);
        var representativeVariantByProduct = new Dictionary<Guid, Guid>();
        foreach (var p in products)
        {
            var prodVars = activeVariantsByProduct[p.Id].ToArray();
            var eligible = prodVars.Where(v => v.PriceVnd is >= 1 and <= 10_000_000_000L).ToArray();
            var chosen = p.Status == "active"
                ? eligible
                : eligible.Length > 0 ? eligible : prodVars;
            allowedVariantIdsByProduct[p.Id] = chosen.Select(v => v.Id).ToHashSet();
            if (chosen.Length > 0)
            {
                representativeVariantByProduct[p.Id] = chosen[0].Id;
            }
        }

        var repVariantIds = representativeVariantByProduct.Values.Distinct().ToArray();
        var variantCapacities = repVariantIds.Length == 0
            ? new Dictionary<Guid, string>()
            : (await (
                from vav in db.Set<VariantAttributeValue>().AsNoTracking()
                join def in db.Set<AttributeDefinition>().AsNoTracking() on vav.AttributeId equals def.Id
                where repVariantIds.Contains(vav.VariantId)
                    && def.IsActive && def.IsVisible && def.Scope == "variant"
                    && (def.Code == "capacity_ml" || def.Code == "capacity")
                    && vav.ValueNumber != null && vav.ValueNumber > 0
                orderby def.SortOrder, def.Id
                select new { vav.VariantId, Value = vav.ValueNumber!.Value, def.Unit })
                .ToArrayAsync(ct))
                .GroupBy(x => x.VariantId)
                .ToDictionary(g => g.Key, g => SeoAuditRules.FormatCapacity(g.First().Value, g.First().Unit));

        var productCapacities = productIds.Length == 0
            ? new Dictionary<Guid, string>()
            : (await (
                from pav in db.Set<ProductAttributeValue>().AsNoTracking()
                join def in db.Set<AttributeDefinition>().AsNoTracking() on pav.AttributeId equals def.Id
                where productIds.Contains(pav.ProductId)
                    && def.IsActive && def.IsVisible && def.Scope == "product"
                    && (def.Code == "capacity_ml" || def.Code == "capacity")
                    && pav.ValueNumber != null && pav.ValueNumber > 0
                orderby def.SortOrder, def.Id
                select new { pav.ProductId, Value = pav.ValueNumber!.Value, def.Unit })
                .ToArrayAsync(ct))
                .GroupBy(x => x.ProductId)
                .ToDictionary(g => g.Key, g => SeoAuditRules.FormatCapacity(g.First().Value, g.First().Unit));

        var productMediaRows = detailProductIds.Length == 0
            ? []
            : await db.Set<ProductMedia>().AsNoTracking()
                .Where(m => detailProductIds.Contains(m.ProductId))
                .OrderByDescending(m => m.IsCover)
                .ThenBy(m => m.SortOrder)
                .ThenBy(m => m.Id)
                .ToArrayAsync(ct);
        var mediaByProduct = productMediaRows.ToLookup(m => m.ProductId);

        var productCategories = detailProductIds.Length == 0
            ? []
            : await db.Set<ProductCategory>().AsNoTracking()
                .Where(pc => detailProductIds.Contains(pc.ProductId))
                .ToArrayAsync(ct);
        var categoriesByProduct = productCategories.ToLookup(pc => pc.ProductId, pc => pc.CategoryId);

        var collectionProducts = detailProductIds.Length == 0
            ? []
            : await db.Set<CollectionProduct>().AsNoTracking()
                .Where(cp => detailProductIds.Contains(cp.ProductId))
                .ToArrayAsync(ct);
        var collectionsByProduct = collectionProducts.ToLookup(cp => cp.ProductId, cp => cp.CollectionId);

        // Redirects
        var redirects = await db.Set<Redirect>().AsNoTracking()
            .ToDictionaryAsync(r => r.SourcePath, r => r.TargetPath, StringComparer.Ordinal, ct);

        // Count landing page matching products using exact StoreCatalogRead query on same DbContext.
        // For single-page check (target != null), only count when checking that specific landing page.
        var landingCounts = new Dictionary<Guid, int>();
        var landingFilters = new Dictionary<Guid, LandingPageFilter?>();
        var landingsToCount = target is null
            ? landingPages
            : target.Value.Type == SeoPageTypes.Landing
                ? landingPages.Where(lp => lp.Id == target.Value.Id).ToArray()
                : [];
        var contentSanitizer = new CatalogContentSanitizer(media);
        if (landingsToCount.Length > 0)
        {
            var catalogReader = new EfStoreCatalogRead(
                db,
                clock,
                config,
                new EfCatalogInventoryRead(db),
                null!,
                contentSanitizer,
                media);
            foreach (var lp in landingsToCount)
            {
                LandingPageFilter? parsed = null;
                try
                {
                    parsed = JsonSerializer.Deserialize<LandingPageFilter>(lp.Filter, Json);
                }
                catch (JsonException)
                {
                    parsed = null;
                }
                landingFilters[lp.Id] = parsed;
                landingCounts[lp.Id] = parsed is null
                    ? 0
                    : await catalogReader.CountLandingProductsAsync(parsed, ct);
            }
        }

        // Batch-load all referenced media assets
        var assetIdSet = new HashSet<Guid>();
        if (defaultOgAssetId.HasValue) assetIdSet.Add(defaultOgAssetId.Value);
        foreach (var pm in productMediaRows) assetIdSet.Add(pm.AssetId);
        foreach (var p in products) if (p.OgMediaId.HasValue) assetIdSet.Add(p.OgMediaId.Value);
        foreach (var c in allCategories) if (c.CoverMediaId.HasValue) assetIdSet.Add(c.CoverMediaId.Value);
        foreach (var c in collections) if (c.CoverMediaId.HasValue) assetIdSet.Add(c.CoverMediaId.Value);
        foreach (var l in landingPages) if (l.CoverMediaId.HasValue) assetIdSet.Add(l.CoverMediaId.Value);
        foreach (var m in materials) if (m.CoverMediaId.HasValue) assetIdSet.Add(m.CoverMediaId.Value);
        foreach (var a in artisans) if (a.PortraitMediaId.HasValue) assetIdSet.Add(a.PortraitMediaId.Value);
        foreach (var a in articles)
        {
            if (a.CoverMediaId.HasValue) assetIdSet.Add(a.CoverMediaId.Value);
            if (a.OgMediaId.HasValue) assetIdSet.Add(a.OgMediaId.Value);
        }
        foreach (var au in allAuthors) if (au.AvatarMediaId.HasValue) assetIdSet.Add(au.AvatarMediaId.Value);

        var assetIds = assetIdSet.ToArray();
        var assets = assetIds.Length == 0
            ? new Dictionary<Guid, AssetSnapshot>()
            : await EfPublicImageAssets.Query(db)
                .Where(a => assetIds.Contains(a.Id) && !a.StorageKey.StartsWith("pending/"))
                .Select(a => new AssetSnapshot(a.Id, a.StorageKey, a.Width, a.Height, a.DefaultAlt))
                .ToDictionaryAsync(a => a.Id, ct);

        // 3. Build unified page models across all 9 types
        var pages = new List<PageModel>();
        var productPlainDescriptions = new Dictionary<Guid, string>();
        var issues = new List<SeoAuditIssue>();

        // 3a. Products
        foreach (var p in products)
        {
            var isLive = p.Status == "active";
            var isTarget = targetProductId == p.Id;
            var isTargetOnly = isTarget && !isLive;
            var thin = p.DescriptionWordCount < 150;
            var isIndexable = isLive && !p.RobotsNoindex && !thin;

            var plainDesc = ExtractPlainText(p.DescriptionHtml);
            if (isLive || isTarget)
            {
                productPlainDescriptions[p.Id] = plainDesc;
            }

            var matName = p.MaterialId.HasValue ? materialNameById.GetValueOrDefault(p.MaterialId.Value) : null;
            string? capacityText = null;
            if (representativeVariantByProduct.TryGetValue(p.Id, out var repVarId)
                && variantCapacities.TryGetValue(repVarId, out var varCap))
            {
                capacityText = varCap;
            }
            else if (productCapacities.TryGetValue(p.Id, out var prodCap))
            {
                capacityText = prodCap;
            }

            var effectiveTitle = SeoAuditRules.ResolveProductTitle(p.SeoTitle, p.Name, matName, capacityText, brandName);
            var effectiveDesc = ResolveFirstNonEmpty(
                p.SeoDescription,
                TrimDescription(p.ShortDescription),
                TrimDescription(plainDesc));

            var allowedVariants = allowedVariantIdsByProduct[p.Id];
            var mediaList = mediaByProduct[p.Id]
                .Where(m => (m.VariantId == null || allowedVariants.Contains(m.VariantId.Value)) && assets.ContainsKey(m.AssetId))
                .ToArray();
            var cover = mediaList.FirstOrDefault();

            var model = new PageModel
            {
                EntityType = SeoPageTypes.Product,
                EntityId = p.Id,
                Path = "/san-pham/" + p.Slug,
                DisplayName = p.Name,
                Status = p.Status,
                IsPublicLive = isLive,
                IsIndexable = isIndexable,
                IsCorePage = false,
                RobotsNoindex = p.RobotsNoindex,
                EffectiveTitle = effectiveTitle,
                EffectiveDescription = effectiveDesc,
                H1Text = p.Name,
                OgType = "product",
                FocusKeyword = p.FocusKeyword,
                CoverAssetId = cover?.AssetId,
                CoverExplicitAlt = cover?.AltText,
                OgAssetId = ResolvePublicAssetId(assets, p.OgMediaId, cover?.AssetId, defaultOgAssetId),
                IncludeInSitemap = isIndexable,
                IsTargetOnly = isTargetOnly,
                SupportsFocusKeyword = true
            };
            pages.Add(model);

            if (fullAudit ? isLive : isTarget)
            {
                // BR-SEO-34: thin description < 150 words -> warning ONLY, never error!
                if (thin)
                {
                    issues.Add(new SeoAuditIssue(
                        SeoAuditLevels.Warning,
                        SeoAuditCodes.ThinDescriptionNoindex,
                        model.EntityType,
                        model.EntityId,
                        model.Path,
                        model.DisplayName,
                        $"Mô tả sản phẩm mới có {p.DescriptionWordCount} từ (< 150 từ); trang tự áp dụng noindex và không vào sitemap/feed.",
                        $"{p.DescriptionWordCount}/150 từ"));
                }

                // BR-SEO-34: < 3 images
                if (mediaList.Length < MinRecommendedProductImages)
                {
                    issues.Add(new SeoAuditIssue(
                        SeoAuditLevels.Warning,
                        SeoAuditCodes.FewProductImages,
                        model.EntityType,
                        model.EntityId,
                        model.Path,
                        model.DisplayName,
                        $"Sản phẩm hiện có {mediaList.Length} ảnh (khuyến nghị ít nhất {MinRecommendedProductImages} ảnh).",
                        $"{mediaList.Length}/{MinRecommendedProductImages} ảnh"));
                }

                // BR-SEO-34: missing care guide / published material / published artisan -> Warning
                if (string.IsNullOrWhiteSpace(ExtractPlainText(p.CareHtml)))
                {
                    issues.Add(new SeoAuditIssue(
                        SeoAuditLevels.Warning,
                        SeoAuditCodes.MissingProductCareGuide,
                        model.EntityType,
                        model.EntityId,
                        model.Path,
                        model.DisplayName,
                        "Sản phẩm chưa có hướng dẫn sử dụng và bảo quản."));
                }

                if (!p.MaterialId.HasValue || !publishedMaterialIds.Contains(p.MaterialId.Value))
                {
                    issues.Add(new SeoAuditIssue(
                        SeoAuditLevels.Warning,
                        SeoAuditCodes.MissingProductMaterial,
                        model.EntityType,
                        model.EntityId,
                        model.Path,
                        model.DisplayName,
                        "Sản phẩm chưa gắn chất liệu đã xuất bản."));
                }

                if (!p.ArtisanId.HasValue || !publishedArtisanIds.Contains(p.ArtisanId.Value))
                {
                    issues.Add(new SeoAuditIssue(
                        SeoAuditLevels.Warning,
                        SeoAuditCodes.MissingProductArtisan,
                        model.EntityType,
                        model.EntityId,
                        model.Path,
                        model.DisplayName,
                        "Sản phẩm chưa gắn nghệ nhân đã xuất bản."));
                }

                // BR-SEO-55: orphan product (no visible category chain AND no visible collection)
                var hasVisibleCategory = (p.PrimaryCategoryId.HasValue && visibleChainCategoryIds.Contains(p.PrimaryCategoryId.Value))
                    || categoriesByProduct[p.Id].Any(visibleChainCategoryIds.Contains);
                var hasVisibleCollection = collectionsByProduct[p.Id].Any(visibleCollectionIds.Contains);
                if (!hasVisibleCategory && !hasVisibleCollection)
                {
                    issues.Add(new SeoAuditIssue(
                        SeoAuditLevels.Warning,
                        SeoAuditCodes.OrphanPage,
                        model.EntityType,
                        model.EntityId,
                        model.Path,
                        model.DisplayName,
                        "Sản phẩm không thuộc danh mục hoặc bộ sưu tập đang hiển thị nào (trang mồ côi)."));
                }

                // BR-SEO-21: sold unique piece expiring within <= 30 days
                if (p.SoldOutAt.HasValue && !p.SeoKeepAfterSold)
                {
                    var expiresAt = p.SoldOutAt.Value + TimeSpan.FromDays(keepDays);
                    var remainingDays = (int)Math.Ceiling((expiresAt - nowUtc).TotalDays);
                    if (remainingDays <= SoldUniqueExpiringWindowDays)
                    {
                        var detail = remainingDays <= 0
                            ? "Đã đến hạn lưu trữ tự động"
                            : $"Còn {remainingDays} ngày trước hạn lưu trữ ({keepDays} ngày)";
                        issues.Add(new SeoAuditIssue(
                            SeoAuditLevels.Warning,
                            SeoAuditCodes.SoldUniqueExpiringSoon,
                            model.EntityType,
                            model.EntityId,
                            model.Path,
                            model.DisplayName,
                            "Sản phẩm độc bản đã bán sắp hết thời gian giữ trang (<= 30 ngày).",
                            detail));
                    }
                }
            }
        }

        // 3b. Categories
        var targetCategoryId = target?.Type == SeoPageTypes.Category ? target.Value.Id : (Guid?)null;
        var listedCategoryIds = StoreCategoryListings.WithAncestors(
            await StoreCategoryListings.Direct(db).Distinct().ToArrayAsync(ct),
            allCategories.Where(c => visibleChainCategoryIds.Contains(c.Id)).ToDictionary(c => c.Id, c => c.ParentId));
        foreach (var c in allCategories)
        {
            var isVisible = c.Status == "visible";
            var inVisibleChain = visibleChainCategoryIds.Contains(c.Id);
            var isTarget = targetCategoryId == c.Id;
            if (!isVisible && !isTarget) continue;

            var isTargetOnly = isTarget && !inVisibleChain;
            var isIndexable = inVisibleChain && !c.RobotsNoindex && listedCategoryIds.Contains(c.Id);
            var effectiveTitle = ResolveSimpleTitle(c.SeoTitle, c.Name, brandName);
            var effectiveDesc = ResolveFirstNonEmpty(
                c.SeoDescription,
                TrimDescription(ExtractPlainText(c.DescriptionHtml)),
                TrimDescription(ExtractPlainText(c.BodyHtml)));

            var model = new PageModel
            {
                EntityType = SeoPageTypes.Category,
                EntityId = c.Id,
                Path = "/danh-muc/" + c.Slug,
                DisplayName = c.Name,
                Status = c.Status,
                IsPublicLive = inVisibleChain,
                IsIndexable = isIndexable,
                IsCorePage = inVisibleChain && c.ParentId is null,
                RobotsNoindex = c.RobotsNoindex,
                EffectiveTitle = effectiveTitle,
                EffectiveDescription = effectiveDesc,
                H1Text = c.Name,
                OgType = "website",
                FocusKeyword = c.FocusKeyword,
                CoverAssetId = c.CoverMediaId,
                CoverExplicitAlt = null,
                OgAssetId = ResolvePublicAssetId(assets, c.CoverMediaId, defaultOgAssetId),
                IncludeInSitemap = isIndexable,
                IsTargetOnly = isTargetOnly,
                SupportsFocusKeyword = true
            };
            pages.Add(model);

            // Visible category with hidden ancestor -> sitemap/public conflict
            if (isVisible && !inVisibleChain)
            {
                issues.Add(new SeoAuditIssue(
                    SeoAuditLevels.Error,
                    SeoAuditCodes.SitemapStatusConflict,
                    model.EntityType,
                    model.EntityId,
                    model.Path,
                    model.DisplayName,
                    "Danh mục đang ở trạng thái hiển thị nhưng danh mục cha bị ẩn nên URL công khai không trả 200."));
            }
        }

        // 3c. Collections
        foreach (var c in collections)
        {
            var isLive = c.Status == "visible";
            var isTarget = targetCollectionId == c.Id;
            var isTargetOnly = isTarget && !isLive;
            var isIndexable = isLive && !c.RobotsNoindex;
            var effectiveTitle = ResolveSimpleTitle(c.SeoTitle, c.Name, brandName);
            var effectiveDesc = ResolveFirstNonEmpty(
                c.SeoDescription,
                TrimDescription(ExtractPlainText(c.DescriptionHtml)),
                TrimDescription(ExtractPlainText(c.BodyHtml)));

            pages.Add(new PageModel
            {
                EntityType = SeoPageTypes.Collection,
                EntityId = c.Id,
                Path = "/bo-suu-tap/" + c.Slug,
                DisplayName = c.Name,
                Status = c.Status,
                IsPublicLive = isLive,
                IsIndexable = isIndexable,
                IsCorePage = false,
                RobotsNoindex = c.RobotsNoindex,
                EffectiveTitle = effectiveTitle,
                EffectiveDescription = effectiveDesc,
                H1Text = c.Name,
                OgType = "website",
                FocusKeyword = c.FocusKeyword,
                CoverAssetId = c.CoverMediaId,
                CoverExplicitAlt = null,
                OgAssetId = ResolvePublicAssetId(assets, c.CoverMediaId, defaultOgAssetId),
                IncludeInSitemap = isIndexable,
                IsTargetOnly = isTargetOnly,
                SupportsFocusKeyword = true
            });
        }

        // 3d. Landing pages
        foreach (var l in landingPages)
        {
            var isLive = l.Status == "published";
            var isTarget = targetLandingId == l.Id;
            var isTargetOnly = isTarget && !isLive;
            var counted = landingCounts.TryGetValue(l.Id, out var matchingCount);
            var isIndexable = counted
                ? isLive && !l.RobotsNoindex && matchingCount >= MinLandingProducts
                : isLive && !l.RobotsNoindex;
            var effectiveTitle = ResolveSimpleTitle(l.SeoTitle, l.Title, brandName);
            var effectiveDesc = ResolveFirstNonEmpty(
                l.SeoDescription,
                TrimDescription(ExtractPlainText(l.IntroHtml)));

            var model = new PageModel
            {
                EntityType = SeoPageTypes.Landing,
                EntityId = l.Id,
                Path = "/chu-de/" + l.Slug,
                DisplayName = l.Title,
                Status = l.Status,
                IsPublicLive = isLive,
                IsIndexable = isIndexable,
                IsCorePage = false,
                RobotsNoindex = l.RobotsNoindex,
                EffectiveTitle = effectiveTitle,
                EffectiveDescription = effectiveDesc,
                H1Text = l.H1,
                OgType = "website",
                FocusKeyword = l.FocusKeyword,
                CoverAssetId = l.CoverMediaId,
                CoverExplicitAlt = null,
                OgAssetId = ResolvePublicAssetId(assets, l.CoverMediaId, defaultOgAssetId),
                IncludeInSitemap = isIndexable,
                IsTargetOnly = isTargetOnly,
                SupportsFocusKeyword = true
            };
            pages.Add(model);

            if (counted && (isLive || isTarget))
            {
                // BR-SEO-41: < 4 matching products -> warning (never error)
                if (matchingCount < MinLandingProducts)
                {
                    issues.Add(new SeoAuditIssue(
                        SeoAuditLevels.Warning,
                        SeoAuditCodes.LandingBelowMinimumProducts,
                        model.EntityType,
                        model.EntityId,
                        model.Path,
                        model.DisplayName,
                        $"Trang chủ đề chỉ có {matchingCount} sản phẩm khớp (cần tối thiểu {MinLandingProducts} để được index và vào sitemap).",
                        $"{matchingCount}/{MinLandingProducts} sản phẩm"));
                }

                // BR-SEO-55 / BR-SEO-42: orphan landing page if not linked by any visible category or published material
                var filter = landingFilters.GetValueOrDefault(l.Id);
                var linkedByCategory = filter?.CategoryIds?.Any(visibleChainCategoryIds.Contains) == true;
                var linkedByMaterial = filter?.MaterialIds?.Any(publishedMaterialIds.Contains) == true;
                if (!linkedByCategory && !linkedByMaterial)
                {
                    issues.Add(new SeoAuditIssue(
                        SeoAuditLevels.Warning,
                        SeoAuditCodes.OrphanPage,
                        model.EntityType,
                        model.EntityId,
                        model.Path,
                        model.DisplayName,
                        "Trang chủ đề chưa gắn danh mục hiển thị hoặc chất liệu đã xuất bản nào nên không có liên kết nội bộ trỏ tới (trang mồ côi)."));
                }
            }
        }

        // 3e. Materials
        foreach (var m in materials)
        {
            var isLive = m.Status == "published";
            var isTarget = targetMaterialId == m.Id;
            var isTargetOnly = isTarget && !isLive;
            var isIndexable = isLive && !m.RobotsNoindex;
            var defaultTitle = $"{m.Name}: đặc điểm, cách chọn và tác phẩm";
            var effectiveTitle = ResolveSimpleTitle(m.SeoTitle, defaultTitle, brandName);
            var effectiveDesc = ResolveFirstNonEmpty(
                m.SeoDescription,
                TrimDescription(m.Summary),
                TrimDescription(ExtractPlainText(m.DescriptionHtml)));

            var model = new PageModel
            {
                EntityType = SeoPageTypes.Material,
                EntityId = m.Id,
                Path = "/chat-lieu/" + m.Slug,
                DisplayName = m.Name,
                Status = m.Status,
                IsPublicLive = isLive,
                IsIndexable = isIndexable,
                IsCorePage = isLive,
                RobotsNoindex = m.RobotsNoindex,
                EffectiveTitle = effectiveTitle,
                EffectiveDescription = effectiveDesc,
                H1Text = m.Name,
                OgType = "website",
                FocusKeyword = m.FocusKeyword,
                CoverAssetId = m.CoverMediaId,
                CoverExplicitAlt = null,
                OgAssetId = ResolvePublicAssetId(assets, m.CoverMediaId, defaultOgAssetId),
                IncludeInSitemap = isIndexable,
                IsTargetOnly = isTargetOnly,
                SupportsFocusKeyword = true
            };
            pages.Add(model);

            // BR-SEO-35 / P1-04 OWNER_APPROVED: < 400 words on Material is Warning ONLY, never alters indexability or sitemap.
            if (fullAudit ? isLive : isTarget)
            {
                var words = contentSanitizer.Sanitize(null, m.DescriptionHtml).Words;
                if (words < MinRecommendedTaxonomyWords)
                {
                    issues.Add(new SeoAuditIssue(
                        SeoAuditLevels.Warning,
                        SeoAuditCodes.ContentBelowRecommendedWords,
                        model.EntityType,
                        model.EntityId,
                        model.Path,
                        model.DisplayName,
                        $"Nội dung trang chất liệu mới có {words} từ (khuyến nghị ít nhất {MinRecommendedTaxonomyWords} từ).",
                        $"{words}/{MinRecommendedTaxonomyWords} từ"));
                }
            }
        }

        // 3f. Artisans
        foreach (var a in artisans)
        {
            var isLive = a.Status == "published";
            var isTarget = targetArtisanId == a.Id;
            var isTargetOnly = isTarget && !isLive;
            var isIndexable = isLive && !a.RobotsNoindex;
            var defaultTitle = "Nghệ nhân " + a.Name;
            var effectiveTitle = ResolveSimpleTitle(a.SeoTitle, defaultTitle, brandName);
            var effectiveDesc = ResolveFirstNonEmpty(
                a.SeoDescription,
                TrimDescription(ExtractPlainText(a.BioHtml)));

            var model = new PageModel
            {
                EntityType = SeoPageTypes.Artisan,
                EntityId = a.Id,
                Path = "/nghe-nhan/" + a.Slug,
                DisplayName = a.Name,
                Status = a.Status,
                IsPublicLive = isLive,
                IsIndexable = isIndexable,
                IsCorePage = false,
                RobotsNoindex = a.RobotsNoindex,
                EffectiveTitle = effectiveTitle,
                EffectiveDescription = effectiveDesc,
                H1Text = a.Name,
                OgType = "website",
                FocusKeyword = a.FocusKeyword,
                CoverAssetId = a.PortraitMediaId,
                CoverExplicitAlt = null,
                OgAssetId = ResolvePublicAssetId(assets, a.PortraitMediaId, defaultOgAssetId),
                IncludeInSitemap = isIndexable,
                IsTargetOnly = isTargetOnly,
                SupportsFocusKeyword = true
            };
            pages.Add(model);

            // BR-SEO-35 / P1-04 OWNER_APPROVED: < 400 words on Artisan is Warning ONLY, never alters indexability or sitemap.
            if (fullAudit ? isLive : isTarget)
            {
                var words = contentSanitizer.Sanitize(null, a.BioHtml).Words;
                if (words < MinRecommendedTaxonomyWords)
                {
                    issues.Add(new SeoAuditIssue(
                        SeoAuditLevels.Warning,
                        SeoAuditCodes.ContentBelowRecommendedWords,
                        model.EntityType,
                        model.EntityId,
                        model.Path,
                        model.DisplayName,
                        $"Nội dung tiểu sử nghệ nhân mới có {words} từ (khuyến nghị ít nhất {MinRecommendedTaxonomyWords} từ).",
                        $"{words}/{MinRecommendedTaxonomyWords} từ"));
                }
            }
        }

        // 3g. Articles
        foreach (var a in articles)
        {
            var authorPublished = publishedAuthorIds.Contains(a.AuthorId);
            var isPublished = a.Status == "published";
            var isLive = isPublished && authorPublished;
            var isTarget = targetArticleId == a.Id;
            var isTargetOnly = isTarget && !isLive;
            var isIndexable = isLive && !a.RobotsNoindex;
            var articleTitle = a.Title ?? "";
            var effectiveTitle = !string.IsNullOrWhiteSpace(a.SeoTitle)
                ? a.SeoTitle.Trim()
                : CatalogSeo.TrimWords(articleTitle, 60);
            var effectiveDesc = ResolveFirstNonEmpty(
                a.SeoDescription,
                TrimDescription(a.Excerpt),
                TrimDescription(ExtractPlainText(a.ContentHtml)));

            var model = new PageModel
            {
                EntityType = SeoPageTypes.Article,
                EntityId = a.Id,
                Path = "/kien-thuc/" + a.Slug,
                DisplayName = articleTitle,
                Status = a.Status,
                IsPublicLive = isLive,
                IsIndexable = isIndexable,
                IsCorePage = false,
                RobotsNoindex = a.RobotsNoindex,
                EffectiveTitle = effectiveTitle,
                EffectiveDescription = effectiveDesc,
                H1Text = articleTitle,
                OgType = "article",
                FocusKeyword = a.FocusKeyword,
                CoverAssetId = a.CoverMediaId,
                CoverExplicitAlt = a.CoverAlt,
                OgAssetId = ResolvePublicAssetId(assets, a.OgMediaId, a.CoverMediaId, defaultOgAssetId),
                IncludeInSitemap = isIndexable,
                IsTargetOnly = isTargetOnly,
                SupportsFocusKeyword = true
            };
            pages.Add(model);

            if (isPublished && !authorPublished)
            {
                issues.Add(new SeoAuditIssue(
                    SeoAuditLevels.Error,
                    SeoAuditCodes.SitemapStatusConflict,
                    model.EntityType,
                    model.EntityId,
                    model.Path,
                    model.DisplayName,
                    "Bài viết đã xuất bản nhưng tác giả chưa xuất bản nên trang không hiển thị công khai và bị loại khỏi sitemap."));
            }

            if ((isLive || isTarget) && a.CategoryId is null)
            {
                issues.Add(new SeoAuditIssue(
                    SeoAuditLevels.Warning,
                    SeoAuditCodes.OrphanPage,
                    model.EntityType,
                    model.EntityId,
                    model.Path,
                    model.DisplayName,
                    "Bài viết chưa thuộc chuyên mục nào (trang mồ côi)."));
            }
        }

        // 3h. Authors
        var targetAuthorId = target?.Type == SeoPageTypes.Author ? target.Value.Id : (Guid?)null;
        foreach (var au in allAuthors)
        {
            var isLive = au.Status == "published";
            var isTarget = targetAuthorId == au.Id;
            if (!isLive && !isTarget) continue;

            var isTargetOnly = isTarget && !isLive;
            var effectiveTitle = ResolveSimpleTitle(null, au.Name, brandName);
            var effectiveDesc = ResolveFirstNonEmpty(
                TrimDescription(ExtractPlainText(au.BioHtml)),
                TrimDescription(au.JobTitle));

            pages.Add(new PageModel
            {
                EntityType = SeoPageTypes.Author,
                EntityId = au.Id,
                Path = "/tac-gia/" + au.Slug,
                DisplayName = au.Name,
                Status = au.Status,
                IsPublicLive = isLive,
                IsIndexable = isLive,
                IsCorePage = false,
                RobotsNoindex = false,
                EffectiveTitle = effectiveTitle,
                EffectiveDescription = effectiveDesc,
                H1Text = au.Name,
                OgType = "website",
                FocusKeyword = null,
                CoverAssetId = au.AvatarMediaId,
                CoverExplicitAlt = null,
                OgAssetId = ResolvePublicAssetId(assets, au.AvatarMediaId, defaultOgAssetId),
                IncludeInSitemap = isLive,
                IsTargetOnly = isTargetOnly
            });
        }

        // 3i. Static Content Pages
        foreach (var pg in contentPages)
        {
            var isLive = pg.Status == "published";
            var isTarget = targetPageId == pg.Id;
            var isTargetOnly = isTarget && !isLive;
            var effectiveTitle = ResolveSimpleTitle(pg.SeoTitle, pg.Title, brandName);
            var effectiveDesc = ResolveFirstNonEmpty(
                pg.SeoDescription,
                TrimDescription(ExtractPlainText(pg.ContentHtml)));

            pages.Add(new PageModel
            {
                EntityType = SeoPageTypes.Page,
                EntityId = pg.Id,
                Path = "/trang/" + pg.Slug,
                DisplayName = pg.Title,
                Status = pg.Status,
                IsPublicLive = isLive,
                IsIndexable = isLive,
                IsCorePage = isLive && pg.Kind != "custom",
                RobotsNoindex = false,
                EffectiveTitle = effectiveTitle,
                EffectiveDescription = effectiveDesc,
                H1Text = pg.Title,
                OgType = "website",
                FocusKeyword = null,
                CoverAssetId = null,
                CoverExplicitAlt = null,
                OgAssetId = ResolvePublicAssetId(assets, defaultOgAssetId),
                IncludeInSitemap = isLive,
                IsTargetOnly = isTargetOnly
            });
        }

        // 4. Per-page common rules (title, description, H1, cover ALT, cover dimensions, manual noindex, sitemap conflict, core unexpected noindex)
        foreach (var p in pages)
        {
            var isTargetPage = target is { } t && t.Type == p.EntityType && t.Id == p.EntityId;
            if (!fullAudit && !isTargetPage) continue;
            var evaluateQuality = p.IsIndexable || isTargetPage;

            if (p.RobotsNoindex && (p.IsPublicLive || isTargetPage))
            {
                issues.Add(new SeoAuditIssue(
                    SeoAuditLevels.Warning,
                    SeoAuditCodes.ManualNoindex,
                    p.EntityType,
                    p.EntityId,
                    p.Path,
                    p.DisplayName,
                    "Trang đang bật cờ noindex thủ công (robots_noindex = true)."));

                // BR-SEO-60: SITE_INDEXABLE=true but core page has unexpected noindex
                if (siteIndexable && p.IsCorePage)
                {
                    issues.Add(new SeoAuditIssue(
                        SeoAuditLevels.Error,
                        SeoAuditCodes.CorePageUnexpectedNoindex,
                        p.EntityType,
                        p.EntityId,
                        p.Path,
                        p.DisplayName,
                        "SITE_INDEXABLE=true nhưng trang cốt lõi đang bị đặt noindex."));
                }
            }

            if (evaluateQuality)
            {
                // Missing title / title length
                if (string.IsNullOrWhiteSpace(p.EffectiveTitle))
                {
                    issues.Add(new SeoAuditIssue(
                        SeoAuditLevels.Error,
                        SeoAuditCodes.MissingTitle,
                        p.EntityType,
                        p.EntityId,
                        p.Path,
                        p.DisplayName,
                        "Trang thiếu tiêu đề SEO (<title>)."));
                }
                else
                {
                    var titleLen = SeoAuditScoring.TextElementLength(p.EffectiveTitle);
                    if (titleLen < MinRecommendedTitleLength || titleLen > MaxRecommendedTitleLength)
                    {
                        issues.Add(new SeoAuditIssue(
                            SeoAuditLevels.Warning,
                            SeoAuditCodes.TitleLengthOutOfRange,
                            p.EntityType,
                            p.EntityId,
                            p.Path,
                            p.DisplayName,
                            $"Tiêu đề có {titleLen} ký tự (khuyến nghị {MinRecommendedTitleLength}–{MaxRecommendedTitleLength} ký tự).",
                            $"{titleLen} ký tự"));
                    }
                }

                // Missing description / description length
                if (string.IsNullOrWhiteSpace(p.EffectiveDescription))
                {
                    issues.Add(new SeoAuditIssue(
                        SeoAuditLevels.Error,
                        SeoAuditCodes.MissingDescription,
                        p.EntityType,
                        p.EntityId,
                        p.Path,
                        p.DisplayName,
                        "Trang thiếu mô tả meta (meta description)."));
                }
                else
                {
                    var descLen = SeoAuditScoring.TextElementLength(p.EffectiveDescription);
                    if (descLen < MinRecommendedDescriptionLength || descLen > MaxRecommendedDescriptionLength)
                    {
                        issues.Add(new SeoAuditIssue(
                            SeoAuditLevels.Warning,
                            SeoAuditCodes.DescriptionLengthOutOfRange,
                            p.EntityType,
                            p.EntityId,
                            p.Path,
                            p.DisplayName,
                            $"Mô tả meta có {descLen} ký tự (khuyến nghị {MinRecommendedDescriptionLength}–{MaxRecommendedDescriptionLength} ký tự).",
                            $"{descLen} ký tự"));
                    }
                }

                // Missing H1
                if (string.IsNullOrWhiteSpace(p.H1Text))
                {
                    issues.Add(new SeoAuditIssue(
                        SeoAuditLevels.Error,
                        SeoAuditCodes.MissingH1,
                        p.EntityType,
                        p.EntityId,
                        p.Path,
                        p.DisplayName,
                        "Trang thiếu tiêu đề chính <h1>."));
                }

                // Missing focus keyword (Warning on entity types that support focus_keyword)
                if (p.SupportsFocusKeyword && string.IsNullOrWhiteSpace(p.FocusKeyword))
                {
                    issues.Add(new SeoAuditIssue(
                        SeoAuditLevels.Warning,
                        SeoAuditCodes.MissingFocusKeyword,
                        p.EntityType,
                        p.EntityId,
                        p.Path,
                        p.DisplayName,
                        "Trang chưa khai báo từ khóa chính (focus keyword)."));
                }

                // Cover image ALT & dimensions (BR-SEO-60, BR-SEO-83, BR-SEO-84)
                if (p.CoverAssetId.HasValue)
                {
                    assets.TryGetValue(p.CoverAssetId.Value, out var coverAsset);
                    var effectiveAlt = !string.IsNullOrWhiteSpace(p.CoverExplicitAlt)
                        ? p.CoverExplicitAlt
                        : coverAsset?.DefaultAlt;

                    if (string.IsNullOrWhiteSpace(effectiveAlt))
                    {
                        issues.Add(new SeoAuditIssue(
                            SeoAuditLevels.Error,
                            SeoAuditCodes.MissingCoverAlt,
                            p.EntityType,
                            p.EntityId,
                            p.Path,
                            p.DisplayName,
                            "Ảnh bìa thiếu văn bản thay thế (ALT).",
                            CoverAltAdvice(p.EntityType)));
                    }

                    if (coverAsset is { Width: > 0, Height: > 0 })
                    {
                        var shortEdge = Math.Min(coverAsset.Width.Value, coverAsset.Height.Value);
                        if (shortEdge < MinCoverShortEdgePx)
                        {
                            issues.Add(new SeoAuditIssue(
                                SeoAuditLevels.Warning,
                                SeoAuditCodes.CoverImageTooSmall,
                                p.EntityType,
                                p.EntityId,
                                p.Path,
                                p.DisplayName,
                                $"Ảnh bìa kích thước {coverAsset.Width.Value}×{coverAsset.Height.Value} px có cạnh ngắn nhỏ hơn {MinCoverShortEdgePx} px.",
                                $"{coverAsset.Width.Value}×{coverAsset.Height.Value} px"));
                        }
                    }
                }
            }

            // Deterministic internal sitemap conflict: sitemap-eligible path shadowed by active redirect (would return 301 instead of 200)
            if (p.IncludeInSitemap && redirects.TryGetValue(p.Path, out var redirectTarget))
            {
                issues.Add(new SeoAuditIssue(
                    SeoAuditLevels.Error,
                    SeoAuditCodes.SitemapStatusConflict,
                    p.EntityType,
                    p.EntityId,
                    p.Path,
                    p.DisplayName,
                    $"Trang có trong sitemap nhưng bị luật chuyển hướng 301 đè sang {redirectTarget} (không trả 200).",
                    $"{p.Path} -> {redirectTarget}"));
            }
        }

        // 5. Cross-page Duplicate Title (BR-SEO-30 / BR-SEO-60 / AC-P3-15)
        var titleScope = pages
            .Where(p => (p.IsIndexable || (target is { } t && t.Type == p.EntityType && t.Id == p.EntityId))
                && !string.IsNullOrWhiteSpace(p.EffectiveTitle))
            .ToArray();

        foreach (var group in titleScope.GroupBy(p => CatalogSeo.Normalize(p.EffectiveTitle).ToLowerInvariant(), StringComparer.Ordinal))
        {
            var members = group.ToArray();
            if (members.Length < 2) continue;
            foreach (var member in members)
            {
                var peers = members.Where(other => !(other.EntityType == member.EntityType && other.EntityId == member.EntityId))
                    .Select(other => other.Path)
                    .Take(3);
                issues.Add(new SeoAuditIssue(
                    SeoAuditLevels.Error,
                    SeoAuditCodes.DuplicateTitle,
                    member.EntityType,
                    member.EntityId,
                    member.Path,
                    member.DisplayName,
                    $"Trùng tiêu đề \"{member.EffectiveTitle}\" với {members.Length - 1} trang khác.",
                    "Trùng với: " + string.Join(", ", peers)));
            }
        }

        // 5b. Cross-page Duplicate Meta Description (Decision 3: Warning, -8 pts; indexable pages with non-empty normalized description only)
        issues.AddRange(SeoAuditRules.FindDuplicateMetaDescriptions(
            pages.Select(p => new SeoMetaDescriptionCandidate(p.EntityType, p.EntityId, p.Path, p.DisplayName, p.IsIndexable, p.EffectiveDescription))));

        // 6. Cross-page Duplicate Focus Keyword using PostgreSQL public.f_unaccent (BR-SEO-36)
        var keywordPages = pages
            .Where(p => (p.IsIndexable || (target is { } t && t.Type == p.EntityType && t.Id == p.EntityId))
                && !string.IsNullOrWhiteSpace(p.FocusKeyword))
            .ToArray();

        if (keywordPages.Length >= 2)
        {
            var rawKeywords = keywordPages.Select(p => p.FocusKeyword!.Trim()).ToArray();
            var normalizedRows = await db.Database.SqlQueryRaw<UnaccentedKeywordRow>(
                """
                SELECT idx::int AS "Index", lower(trim(public.f_unaccent(kw))) AS "Normalized"
                FROM unnest(@keywords) WITH ORDINALITY AS t(kw, idx)
                """,
                new NpgsqlParameter("keywords", NpgsqlDbType.Array | NpgsqlDbType.Text) { Value = rawKeywords })
                .OrderBy(r => r.Index) // composed, see the note on raw SQL at the top of this method
                .ToArrayAsync(ct);

            var byKeyword = normalizedRows
                .Where(r => !string.IsNullOrWhiteSpace(r.Normalized) && r.Index >= 1 && r.Index <= keywordPages.Length)
                .GroupBy(r => r.Normalized, StringComparer.Ordinal);

            foreach (var group in byKeyword)
            {
                var members = group.Select(r => keywordPages[r.Index - 1]).ToArray();
                if (members.Length < 2) continue;
                foreach (var member in members)
                {
                    var peers = members.Where(other => !(other.EntityType == member.EntityType && other.EntityId == member.EntityId))
                        .Select(other => other.Path)
                        .Take(3);
                    issues.Add(new SeoAuditIssue(
                        SeoAuditLevels.Warning,
                        SeoAuditCodes.DuplicateFocusKeyword,
                        member.EntityType,
                        member.EntityId,
                        member.Path,
                        member.DisplayName,
                        $"Trùng từ khóa chính \"{member.FocusKeyword}\" (sau bỏ dấu) với {members.Length - 1} trang khác.",
                        "Trùng với: " + string.Join(", ", peers)));
                }
            }
        }

        // 7. Cross-product Duplicate Description using PostgreSQL pg_trgm similarity > 0.8 (BR-SEO-34)
        // Full audit evaluates active product pairs; single-page check only runs O(N) single-target similarity when checking a product.
        if (target is null || target.Value.Type == SeoPageTypes.Product)
        {
            var eligibleDescProducts = products
                .Where(p => productPlainDescriptions.TryGetValue(p.Id, out var text) && text.Length >= MinDescriptionCharsForSimilarity)
                .ToArray();

            DuplicateDescriptionRow[] pairs = [];
            if (target is { Type: SeoPageTypes.Product, Id: var singleProdId })
            {
                if (productPlainDescriptions.TryGetValue(singleProdId, out var targetText)
                    && targetText.Length >= MinDescriptionCharsForSimilarity)
                {
                    var peerProducts = eligibleDescProducts.Where(p => p.Id != singleProdId).ToArray();
                    if (peerProducts.Length > 0)
                    {
                        var peerIds = peerProducts.Select(p => p.Id).ToArray();
                        var peerTexts = peerProducts.Select(p => productPlainDescriptions[p.Id]).ToArray();
                        pairs = await db.Database.SqlQueryRaw<DuplicateDescriptionRow>(
                            """
                            WITH peers AS (
                                SELECT id, plain_text
                                FROM unnest(@ids, @texts) AS t(id, plain_text)
                            )
                            SELECT @targetId AS "FirstId", p.id AS "SecondId", similarity(@targetText, p.plain_text) AS "Score"
                            FROM peers p
                            WHERE similarity(@targetText, p.plain_text) > 0.8
                            """,
                            new NpgsqlParameter("targetId", NpgsqlDbType.Uuid) { Value = singleProdId },
                            new NpgsqlParameter("targetText", NpgsqlDbType.Text) { Value = targetText },
                            new NpgsqlParameter("ids", NpgsqlDbType.Array | NpgsqlDbType.Uuid) { Value = peerIds },
                            new NpgsqlParameter("texts", NpgsqlDbType.Array | NpgsqlDbType.Text) { Value = peerTexts })
                            .OrderBy(row => row.SecondId)
                            .ToArrayAsync(ct);
                    }
                }
            }
            else if (eligibleDescProducts.Length >= 2)
            {
                var descIds = eligibleDescProducts.Select(p => p.Id).ToArray();
                var descTexts = eligibleDescProducts.Select(p => productPlainDescriptions[p.Id]).ToArray();
                // PostgreSQL extracts each trigram set once; comparing the sets here keeps similarity() semantics
                // without recomputing trigrams for every one of the N*(N-1)/2 pairs.
                var trigramRows = await db.Database.SqlQueryRaw<DescriptionTrigramRow>(
                    """
                    SELECT t.id AS "Id", show_trgm(t.plain_text) AS "Trigrams"
                    FROM unnest(@ids, @texts) AS t(id, plain_text)
                    """,
                    new NpgsqlParameter("ids", NpgsqlDbType.Array | NpgsqlDbType.Uuid) { Value = descIds },
                    new NpgsqlParameter("texts", NpgsqlDbType.Array | NpgsqlDbType.Text) { Value = descTexts })
                    .OrderBy(row => row.Id)
                    .ToArrayAsync(ct);
                pairs = DescriptionSimilarity.FindPairs(
                        trigramRows.Select(row => (row.Id, row.Trigrams)).ToArray(),
                        DuplicateDescriptionThreshold,
                        ct)
                    .Select(pair => new DuplicateDescriptionRow(pair.FirstId, pair.SecondId, pair.Score))
                    .ToArray();
            }

            if (pairs.Length > 0)
            {
                var productById = products.ToDictionary(p => p.Id);
                // Several matches for one product are listed in slug order.
                var slugOrder = products.Select((p, index) => (p.Id, index)).ToDictionary(x => x.Id, x => x.index);
                foreach (var pair in pairs.OrderBy(x => slugOrder[x.FirstId]).ThenBy(x => slugOrder[x.SecondId]))
                {
                    if (!productById.TryGetValue(pair.FirstId, out var first) || !productById.TryGetValue(pair.SecondId, out var second))
                    {
                        continue;
                    }

                    var pct = Math.Round(pair.Score * 100, 1).ToString("0.0", CultureInfo.InvariantCulture);
                    issues.Add(new SeoAuditIssue(
                        SeoAuditLevels.Warning,
                        SeoAuditCodes.DuplicateDescription,
                        SeoPageTypes.Product,
                        first.Id,
                        "/san-pham/" + first.Slug,
                        first.Name,
                        $"Mô tả sản phẩm giống {pct}% (> 80%) so với /san-pham/{second.Slug}.",
                        $"Tương đồng {pct}% với /san-pham/{second.Slug}"));

                    if (target is null)
                    {
                        issues.Add(new SeoAuditIssue(
                            SeoAuditLevels.Warning,
                            SeoAuditCodes.DuplicateDescription,
                            SeoPageTypes.Product,
                            second.Id,
                            "/san-pham/" + second.Slug,
                            second.Name,
                            $"Mô tả sản phẩm giống {pct}% (> 80%) so với /san-pham/{first.Slug}.",
                            $"Tương đồng {pct}% với /san-pham/{first.Slug}"));
                    }
                }
            }
        }

        // 8. Redirect Chains & Loops, dead targets (BR-SEO-03 / BR-SEO-60 / AC-P3-15, full audit only)
        if (target is null)
        {
            var publicPaths = pages.Where(p => p.IsPublicLive).Select(p => p.Path)
                .Concat(await db.Set<ArticleCategory>().AsNoTracking().Select(c => "/kien-thuc/chuyen-muc/" + c.Slug).ToArrayAsync(ct))
                .ToHashSet(StringComparer.Ordinal);
            foreach (var (source, directTarget) in redirects.OrderBy(r => r.Key, StringComparer.Ordinal))
            {
                if (source == directTarget)
                {
                    issues.Add(new SeoAuditIssue(
                        SeoAuditLevels.Error,
                        SeoAuditCodes.RedirectLoop,
                        "redirect",
                        null,
                        source,
                        source,
                        $"Vòng lặp chuyển hướng tự trỏ về chính mình: {source} -> {directTarget}.",
                        $"{source} -> {directTarget}"));
                    continue;
                }

                if (!redirects.ContainsKey(directTarget))
                {
                    if (!publicPaths.Contains(directTarget) && !ContentRouting.LiveRoots.Contains(directTarget))
                    {
                        issues.Add(new SeoAuditIssue(
                            SeoAuditLevels.Warning,
                            SeoAuditCodes.RedirectTargetNotPublic,
                            "redirect",
                            null,
                            source,
                            source,
                            $"Đường cũ {source} chuyển hướng tới {directTarget}, nhưng trang đó không công khai nên khách gặp lỗi 404.",
                            $"{source} -> {directTarget}"));
                    }

                    continue;
                }

                var visited = new HashSet<string>(StringComparer.Ordinal) { source };
                var chain = new List<string> { source };
                var cursor = directTarget;
                var isLoop = false;

                while (true)
                {
                    chain.Add(cursor);
                    if (!visited.Add(cursor))
                    {
                        isLoop = true;
                        break;
                    }

                    if (!redirects.TryGetValue(cursor, out var nextTarget))
                    {
                        break;
                    }

                    cursor = nextTarget;
                    if (chain.Count > 25)
                    {
                        isLoop = true;
                        break;
                    }
                }

                var chainText = string.Join(" -> ", chain);
                issues.Add(new SeoAuditIssue(
                    SeoAuditLevels.Error,
                    isLoop ? SeoAuditCodes.RedirectLoop : SeoAuditCodes.RedirectChain,
                    "redirect",
                    null,
                    source,
                    source,
                    isLoop
                        ? $"Phát hiện vòng lặp chuyển hướng: {chainText}."
                        : $"Phát hiện chuỗi chuyển hướng nhiều bước: {chainText}.",
                    chainText));
            }
        }

        // 9. Build page-check result if requested
        SeoPageCheckResult? targetResult = null;
        if (target is { } targetSpec)
        {
            var pageModel = pages.FirstOrDefault(p => p.EntityType == targetSpec.Type && p.EntityId == targetSpec.Id);
            if (pageModel is not null)
            {
                var pageIssues = issues
                    .Where(i => i.EntityType == pageModel.EntityType && i.EntityId == pageModel.EntityId)
                    .OrderBy(i => i.Level == SeoAuditLevels.Error ? 0 : 1)
                    .ThenBy(i => i.Code, StringComparer.Ordinal)
                    .ToArray();

                var score = SeoAuditScoring.ComputeScore(pageIssues);
                var grade = SeoAuditScoring.ComputeGrade(score);

                string? ogUrl = null;
                string? ogAlt = pageModel.CoverExplicitAlt;
                if (pageModel.OgAssetId.HasValue && assets.TryGetValue(pageModel.OgAssetId.Value, out var ogAsset))
                {
                    ogUrl = EfPublicImageAssets.PublicUrl(media, ogAsset.StorageKey);
                    if (string.IsNullOrWhiteSpace(ogAlt))
                    {
                        ogAlt = ogAsset.DefaultAlt;
                    }
                }

                targetResult = new SeoPageCheckResult(
                    pageModel.EntityType,
                    pageModel.EntityId,
                    pageModel.Path,
                    pageModel.Status,
                    pageModel.IsIndexable && siteIndexable,
                    score,
                    grade,
                    new SeoSerpPreview(
                        pageModel.EffectiveTitle,
                        pageModel.EffectiveDescription,
                        pageModel.Path,
                        SeoAuditScoring.TextElementLength(pageModel.EffectiveTitle),
                        SeoAuditScoring.TextElementLength(pageModel.EffectiveDescription)),
                    new SeoOgPreview(
                        pageModel.EffectiveTitle,
                        pageModel.EffectiveDescription,
                        pageModel.Path,
                        ogUrl,
                        ogAlt,
                        pageModel.OgType),
                    pageIssues);
            }
        }

        // 10. Build overall audit report (excluding target-only draft pages when running site-wide audit)
        var siteWideIssues = issues
            .Where(i => !pages.Any(p => p.IsTargetOnly && p.EntityType == i.EntityType && p.EntityId == i.EntityId))
            .OrderBy(i => i.Level == SeoAuditLevels.Error ? 0 : 1)
            .ThenBy(i => i.EntityType, StringComparer.Ordinal)
            .ThenBy(i => i.Path, StringComparer.Ordinal)
            .ThenBy(i => i.Code, StringComparer.Ordinal)
            .ToArray();

        var errorsByCode = siteWideIssues
            .Where(i => i.Level == SeoAuditLevels.Error)
            .GroupBy(i => i.Code, StringComparer.Ordinal)
            .ToDictionary(g => g.Key, g => g.Count(), StringComparer.Ordinal);

        var warningsByCode = siteWideIssues
            .Where(i => i.Level == SeoAuditLevels.Warning)
            .GroupBy(i => i.Code, StringComparer.Ordinal)
            .ToDictionary(g => g.Key, g => g.Count(), StringComparer.Ordinal);

        var auditedPages = pages.Count(p => !p.IsTargetOnly);
        var summary = new SeoAuditSummary(
            siteWideIssues.Count(i => i.Level == SeoAuditLevels.Error),
            siteWideIssues.Count(i => i.Level == SeoAuditLevels.Warning),
            auditedPages,
            errorsByCode,
            warningsByCode);

        var report = new SeoAuditReport(nowOffset, siteIndexable, summary, siteWideIssues);
        return new EvaluationOutput(report, targetResult);
    }

    // BR-SEO-34 compares a product with every live description. Any other page only needs the text of indexable
    // products that have neither a meta description nor a short description, because theirs is cut from it.
    private static async Task LoadPeerDescriptionsAsync(
        AppDbContext db,
        Product[] products,
        Guid? targetProductId,
        CancellationToken ct)
    {
        var peerIds = products
            .Where(p => p.Id != targetProductId
                && (targetProductId is not null
                    || !p.RobotsNoindex && p.DescriptionWordCount >= 150
                        && string.IsNullOrWhiteSpace(p.SeoDescription) && TrimDescription(p.ShortDescription) is null))
            .Select(p => p.Id)
            .ToArray();
        if (peerIds.Length == 0) return;

        var htmlById = await db.Set<Product>().AsNoTracking()
            .Where(p => peerIds.Contains(p.Id))
            .Select(p => new { p.Id, p.DescriptionHtml })
            .ToDictionaryAsync(p => p.Id, p => p.DescriptionHtml, ct);
        foreach (var product in products)
        {
            if (htmlById.TryGetValue(product.Id, out var html)) product.DescriptionHtml = html;
        }
    }

    // Page types without an ALT field in Admin say so instead of sending staff looking for one.
    private static string CoverAltAdvice(string entityType) => entityType switch
    {
        SeoPageTypes.Product => "Mở sản phẩm, sửa ảnh bìa và nhập ALT.",
        SeoPageTypes.Article => "Mở bài viết và nhập mô tả ALT ảnh bìa.",
        SeoPageTypes.Category or SeoPageTypes.Collection or SeoPageTypes.Material or SeoPageTypes.Artisan =>
            "Mở mục này và nhập “Mô tả ảnh (ALT)” ngay dưới ảnh.",
        _ => "Loại trang này chưa có ô nhập ALT. Trang đang tạm dùng tên của mục làm ALT, nhân viên chưa cần làm gì."
    };

    private static HashSet<Guid> ComputeVisibleChainCategoryIds(Category[] allCategories, Dictionary<Guid, Category> byId)
    {
        var result = new HashSet<Guid>();
        foreach (var c in allCategories)
        {
            if (c.Status != "visible") continue;
            if (c.ParentId is null)
            {
                result.Add(c.Id);
                continue;
            }
            if (!byId.TryGetValue(c.ParentId.Value, out var parent) || parent.Status != "visible") continue;
            if (parent.ParentId is null)
            {
                result.Add(c.Id);
                continue;
            }
            if (byId.TryGetValue(parent.ParentId.Value, out var grandParent)
                && grandParent.Status == "visible"
                && grandParent.ParentId is null)
            {
                result.Add(c.Id);
            }
        }
        return result;
    }

    private static Guid? ResolvePublicAssetId(
        IReadOnlyDictionary<Guid, AssetSnapshot> publicAssets,
        params Guid?[] candidates)
    {
        foreach (var candidate in candidates)
        {
            if (candidate.HasValue && publicAssets.ContainsKey(candidate.Value))
            {
                return candidate.Value;
            }
        }
        return null;
    }

    private static string ResolveSimpleTitle(string? seoTitle, string fallback, string? brand)
    {
        if (!string.IsNullOrWhiteSpace(seoTitle))
        {
            return seoTitle.Trim();
        }

        var core = string.IsNullOrWhiteSpace(fallback) ? "" : fallback.Trim();
        if (string.IsNullOrEmpty(core)) return "";
        return SeoAuditRules.AppendBrandIfFits(core, brand);
    }

    private static string ResolveFirstNonEmpty(params string?[] candidates)
    {
        foreach (var candidate in candidates)
        {
            if (!string.IsNullOrWhiteSpace(candidate))
            {
                return candidate.Trim();
            }
        }
        return "";
    }

    private static string? TrimDescription(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return null;
        var trimmed = CatalogSeo.TrimWords(raw, 160);
        return string.IsNullOrWhiteSpace(trimmed) ? null : trimmed;
    }

    internal static string ExtractPlainText(string? html)
    {
        if (string.IsNullOrWhiteSpace(html)) return "";
        var parser = new HtmlParser();
        var doc = parser.ParseDocument("<!doctype html><html><body>" + html + "</body></html>");
        foreach (var node in doc.QuerySelectorAll("script,style,template,noscript"))
        {
            node.Remove();
        }
        var sb = new StringBuilder();
        CollectVisible(doc.Body!, sb);
        return CatalogSeo.Normalize(sb.ToString());
    }

    private static void CollectVisible(INode node, StringBuilder sb)
    {
        if (node is IText text)
        {
            sb.Append(text.Data);
            return;
        }
        var isBlock = node is IElement el && BlockTags.Contains(el.LocalName);
        if (isBlock) sb.Append(' ');
        foreach (var child in node.ChildNodes)
        {
            CollectVisible(child, sb);
        }
        if (isBlock) sb.Append(' ');
    }

    private static string? ParseJsonString(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        try
        {
            using var doc = JsonDocument.Parse(json);
            return doc.RootElement.ValueKind == JsonValueKind.String
                ? ContentRules.Clean(doc.RootElement.GetString())
                : null;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static Guid? ParseJsonGuid(string? json)
    {
        var str = ParseJsonString(json);
        return Guid.TryParse(str, out var id) && id != Guid.Empty ? id : null;
    }
}
