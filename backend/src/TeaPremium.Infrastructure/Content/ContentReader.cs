using System.Data;
using System.Globalization;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Media;
using TeaPremium.Application.Results;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Content;

internal static class ContentViews
{
    internal static AdminAuthor Author(ContentAuthor x, bool includeStaffId) =>
        new(x.Id, x.Name, x.Slug, CatalogVersions.Encode(x.Version), x.Status, x.JobTitle, x.BioHtml, x.AvatarMediaId,
            includeStaffId ? x.StaffId : null);
    internal static NamedContent Category(ArticleCategory x) => new(x.Id, x.Name, x.Slug, CatalogVersions.Encode(x.Version), null, x.Description, x.SortOrder);
    internal static ArticleSummary Summary(Article x) => new(x.Id, x.Slug, x.Title, x.Excerpt, x.Status, x.PublishedAt, x.AuthorId,
        x.CategoryId, CatalogVersions.Encode(x.Version));
    internal static ContentPageSummary Summary(ContentPage x) => new(x.Id, x.Slug, x.Title, x.Kind, x.Status, CatalogVersions.Encode(x.Version));
    internal static LandingPageSummary Summary(LandingPage x) => new(x.Id, x.Slug, x.Title, x.H1, x.Status, x.PublishedAt,
        x.RobotsNoindex, CatalogVersions.Encode(x.Version));
    internal static AdminContentPage Page(ContentPage x) =>
        new(Summary(x), JsonSerializer.Deserialize<JsonElement>(x.ContentJson), x.ContentHtml, x.SeoTitle, x.SeoDescription);
    internal static AdminArticle Article(Article x, ArticleReference[] links) =>
        new(Summary(x), JsonSerializer.Deserialize<JsonElement>(x.ContentJson), ContentRichText.Parts(x.ContentHtml, x.ContentJson),
            x.CoverMediaId, x.CoverAlt, x.FocusKeyword, x.SeoTitle, x.SeoDescription, x.CanonicalUrl, x.RobotsNoindex, x.OgMediaId, links);
    internal static AdminLandingPage LandingPage(LandingPage x, LandingPageFilter filter, int introWordCount,
        int matchingProductCount, bool siteIndexable)
    {
        var belowMinimum = matchingProductCount < 4;
        var indexable = siteIndexable && x.Status == "published" && !x.RobotsNoindex && !belowMinimum;
        return new(Summary(x), JsonSerializer.Deserialize<JsonElement>(x.IntroJson), x.IntroHtml, introWordCount,
            x.BodyJson is null ? null : JsonSerializer.Deserialize<JsonElement>(x.BodyJson), x.BodyHtml, filter,
            x.CoverMediaId, x.FocusKeyword, x.SeoTitle, x.SeoDescription, matchingProductCount, indexable, belowMinimum,
            ContentWriter.WarningsForCount(matchingProductCount));
    }

    internal static Task<ArticleReference[]> Links(AppDbContext db, Guid id, CancellationToken ct) =>
        db.Set<ArticleLink>().AsNoTracking().Where(x => x.ArticleId == id).OrderBy(x => x.SortOrder)
            .ThenBy(x => x.TargetType).ThenBy(x => x.TargetId)
            .Select(x => new ArticleReference(x.TargetType, x.TargetId)).ToArrayAsync(ct);
}

public sealed class ContentReader(AppDbContext db, IPublicImageAssets media, IStoreCatalogRead catalogRead,
    ContentRichText richText, IConfiguration config)
{
    private bool SiteIndexable => string.Equals(config["SITE_INDEXABLE"], "true", StringComparison.OrdinalIgnoreCase);

    public Task<Result<ContentList<AdminAuthor>>> Authors(int page, int pageSize, bool includeStaffId, CancellationToken ct) =>
        List(db.Set<ContentAuthor>().AsNoTracking().OrderBy(x => x.Name).ThenBy(x => x.Id),
            row => ContentViews.Author(row, includeStaffId), page, pageSize, ct);

    public Task<Result<ContentList<NamedContent>>> Categories(int page, int pageSize, CancellationToken ct) =>
        List(db.Set<ArticleCategory>().AsNoTracking().OrderBy(x => x.SortOrder).ThenBy(x => x.Name).ThenBy(x => x.Id),
            ContentViews.Category, page, pageSize, ct);

    public async Task<Result<NamedContent>> Category(Guid id, CancellationToken ct) =>
        await db.Set<ArticleCategory>().AsNoTracking().SingleOrDefaultAsync(x => x.Id == id, ct) is { } row
            ? Result.Success(ContentViews.Category(row)) : Result.Failure<NamedContent>(ContentRules.Missing);

    public async Task<Result<AdminAuthor>> Author(Guid id, bool includeStaffId, CancellationToken ct) =>
        await db.Set<ContentAuthor>().AsNoTracking().SingleOrDefaultAsync(x => x.Id == id, ct) is { } row
            ? Result.Success(ContentViews.Author(row, includeStaffId)) : Result.Failure<AdminAuthor>(ContentRules.Missing);

    public Task<Result<ContentList<ArticleSummary>>> Articles(int page, int pageSize, CancellationToken ct) =>
        List(db.Set<Article>().AsNoTracking().OrderByDescending(x => x.UpdatedAt).ThenBy(x => x.Id), ContentViews.Summary, page, pageSize, ct);

    public async Task<Result<AdminArticle>> Article(Guid id, CancellationToken ct)
    {
        var row = await db.Set<Article>().AsNoTracking().SingleOrDefaultAsync(x => x.Id == id, ct);
        return row is null ? Result.Failure<AdminArticle>(ContentRules.Missing) :
            Result.Success(ContentViews.Article(row, await ContentViews.Links(db, id, ct)));
    }

    public Task<Result<ContentList<ContentPageSummary>>> Pages(int page, int pageSize, CancellationToken ct) =>
        List(db.Set<ContentPage>().AsNoTracking().OrderBy(x => x.Title).ThenBy(x => x.Id), ContentViews.Summary, page, pageSize, ct);

    public async Task<Result<AdminContentPage>> Page(Guid id, CancellationToken ct) =>
        await db.Set<ContentPage>().AsNoTracking().SingleOrDefaultAsync(x => x.Id == id, ct) is { } row
            ? Result.Success(ContentViews.Page(row)) : Result.Failure<AdminContentPage>(ContentRules.Missing);

    public Task<Result<ContentList<LandingPageSummary>>> LandingPages(int page, int pageSize, CancellationToken ct) =>
        List(db.Set<LandingPage>().AsNoTracking().OrderByDescending(x => x.UpdatedAt).ThenBy(x => x.Id),
            ContentViews.Summary, page, pageSize, ct);

    public async Task<Result<AdminLandingPage>> LandingPage(Guid id, CancellationToken ct)
    {
        var row = await db.Set<LandingPage>().AsNoTracking().SingleOrDefaultAsync(x => x.Id == id, ct);
        if (row is null) return Result.Failure<AdminLandingPage>(ContentRules.Missing);
        var filter = ContentWriter.DeserializeFilter(row.Filter);
        var words = richText.PlainText(row.IntroHtml).Words;
        var count = await catalogRead.CountLandingProductsAsync(filter, ct);
        return Result.Success(ContentViews.LandingPage(row, filter, words, count, SiteIndexable));
    }

    public async Task<Result<StoreProductPage>> PreviewLandingProducts(Guid id, int page, int pageSize, CancellationToken ct)
    {
        if (!ContentRules.ValidPage(page, pageSize)) return Result.Failure<StoreProductPage>(ContentRules.Bad("page"));
        var rawFilter = await db.Set<LandingPage>().AsNoTracking().Where(x => x.Id == id).Select(x => x.Filter).SingleOrDefaultAsync(ct);
        if (rawFilter is null) return Result.Failure<StoreProductPage>(ContentRules.Missing);
        var filter = ContentWriter.DeserializeFilter(rawFilter);
        return Result.Success(await catalogRead.LandingProductsAsync(filter, page, pageSize, ct));
    }

    public async Task<Result<StoreArticleList>> PublicArticles(string? category, string? relatedTo, int page,
        int pageSize, CancellationToken ct)
    {
        if (category is not null && !ContentRules.Slug(category)) return Result.Failure<StoreArticleList>(ContentRules.Bad("category"));
        string? relatedType = null;
        var relatedId = Guid.Empty;
        if (relatedTo is not null)
        {
            var reference = relatedTo.Split(':');
            if (reference.Length != 2 || !ContentRules.TargetTypes.Contains(reference[0]) ||
                !Guid.TryParseExact(reference[1], "D", out relatedId) || relatedId == Guid.Empty)
                return Result.Failure<StoreArticleList>(ContentRules.Bad("relatedTo"));
            relatedType = reference[0];
        }
        if (!ContentRules.ValidPage(page, pageSize)) return Result.Failure<StoreArticleList>(ContentRules.Bad("page"));

        var query = PublicArticleQuery();
        StoreArticleCategory? categoryInfo = null;
        if (category is not null)
        {
            var categoryRow = await db.Set<ArticleCategory>().AsNoTracking()
                .SingleOrDefaultAsync(x => x.Slug == category, ct);
            if (categoryRow is null) return Result.Failure<StoreArticleList>(ContentRules.Missing);
            categoryInfo = new StoreArticleCategory(categoryRow.Slug, categoryRow.Name, categoryRow.Description);
            var categoryId = categoryRow.Id;
            query = query.Where(x => x.Article.CategoryId == categoryId);
        }
        if (relatedType is not null)
        {
            query = query.Where(x => db.Set<ArticleLink>().Any(link => link.ArticleId == x.Article.Id && link.TargetType == relatedType && link.TargetId == relatedId));
        }

        var items = await query.OrderByDescending(x => x.Article.PublishedAt).ThenBy(x => x.Article.Id)
            .Skip((page - 1) * pageSize).Take(pageSize)
            .Select(x => new StoreArticleSummary(x.Article.Slug, x.Article.Title, x.Article.Excerpt, x.Article.PublishedAt!.Value,
                new PublicByline(x.Author.Name, x.Author.Slug),
                x.Category == null ? null : new PublicArticleCategory(x.Category.Name, x.Category.Slug))).ToArrayAsync(ct);
        return Result.Success(new StoreArticleList(items, page, pageSize, await query.CountAsync(ct), categoryInfo));
    }

    public async Task<Result<StoreArticle>> PublicArticle(string slug, CancellationToken ct)
    {
        var row = await PublicArticleQuery().SingleOrDefaultAsync(x => x.Article.Slug == slug, ct);
        if (row is null) return Result.Failure<StoreArticle>(ContentRules.Missing);
        var article = row.Article;
        var summary = new StoreArticleSummary(article.Slug, article.Title, article.Excerpt, article.PublishedAt!.Value,
            new(row.Author.Name, row.Author.Slug), row.Category is null ? null : new(row.Category.Name, row.Category.Slug));
        var parts = ContentRichText.Parts(article.ContentHtml, article.ContentJson);
        var embeddedIds = parts.Where(p => p.ProductId.HasValue).Select(p => p.ProductId!.Value).Distinct().ToArray();
        var embeddedProducts = embeddedIds.Length == 0
            ? []
            : await catalogRead.EmbeddedProductsAsync(embeddedIds, ct);
        var indexable = SiteIndexable && !article.RobotsNoindex;
        return Result.Success(new StoreArticle(summary, parts,
            article.CoverMediaId is Guid cover ? await media.UrlAsync(cover, ct) : null, article.CoverAlt,
            article.SeoTitle, article.SeoDescription, article.CanonicalUrl, article.RobotsNoindex,
            article.OgMediaId is Guid og ? await media.UrlAsync(og, ct) : null, article.UpdatedAt,
            indexable, embeddedProducts));
    }

    public async Task<Result<StoreContentPage>> PublicPage(string slug, CancellationToken ct)
    {
        var row = await db.Set<ContentPage>().AsNoTracking().Where(x => x.Status == "published" && x.Slug == slug)
            .Select(x => new StoreContentPage(x.Slug, x.Title, x.Kind, x.ContentHtml, x.SeoTitle, x.SeoDescription, x.UpdatedAt))
            .SingleOrDefaultAsync(ct);
        return row is null ? Result.Failure<StoreContentPage>(ContentRules.Missing) : Result.Success(row);
    }

    public async Task<Result<StoreAuthorDetail>> PublicAuthor(string slug, int page, int pageSize, CancellationToken ct)
    {
        if (!ContentRules.ValidPage(page, pageSize)) return Result.Failure<StoreAuthorDetail>(ContentRules.Bad("page"));
        if (!ContentRules.Slug(slug)) return Result.Failure<StoreAuthorDetail>(ContentRules.Missing);
        var author = await db.Set<ContentAuthor>().AsNoTracking()
            .SingleOrDefaultAsync(x => x.Status == "published" && x.Slug == slug, ct);
        if (author is null) return Result.Failure<StoreAuthorDetail>(ContentRules.Missing);

        var images = await catalogRead.ImagesByIdAsync([author.AvatarMediaId], ct);
        var avatar = author.AvatarMediaId is Guid avatarId && images.TryGetValue(avatarId, out var img) ? img : null;
        var articlesQuery = PublicArticleQuery().Where(x => x.Author.Id == author.Id);
        var items = await articlesQuery.OrderByDescending(x => x.Article.PublishedAt).ThenBy(x => x.Article.Id)
            .Skip((page - 1) * pageSize).Take(pageSize)
            .Select(x => new StoreArticleSummary(x.Article.Slug, x.Article.Title, x.Article.Excerpt, x.Article.PublishedAt!.Value,
                new PublicByline(x.Author.Name, x.Author.Slug),
                x.Category == null ? null : new PublicArticleCategory(x.Category.Name, x.Category.Slug))).ToArrayAsync(ct);
        var total = await articlesQuery.CountAsync(ct);
        return Result.Success(new StoreAuthorDetail(author.Slug, author.Name, author.JobTitle, author.BioHtml, avatar,
            author.UpdatedAt, new ContentList<StoreArticleSummary>(items, page, pageSize, total)));
    }

    public async Task<Result<ContentList<StoreLandingPageSummary>>> PublicLandingPages(string? category, string? material,
        int page, int pageSize, CancellationToken ct)
    {
        if (!ContentRules.ValidPage(page, pageSize)) return Result.Failure<ContentList<StoreLandingPageSummary>>(ContentRules.Bad("page"));
        if (category is not null && !ContentRules.Slug(category)) return Result.Failure<ContentList<StoreLandingPageSummary>>(ContentRules.Bad("category"));
        if (material is not null && !ContentRules.Slug(material)) return Result.Failure<ContentList<StoreLandingPageSummary>>(ContentRules.Bad("material"));

        var existingTransaction = db.Database.CurrentTransaction is not null;
        await using var snapshot = existingTransaction
            ? null
            : await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead, ct);

        Guid? categoryId = null;
        if (category is not null)
        {
            var visible = db.Set<Category>().AsNoTracking().Where(c => c.Status == "visible");
            var roots = visible.Where(c => c.ParentId == null).Select(c => c.Id);
            var children = visible.Where(c => c.ParentId != null && roots.Contains(c.ParentId.Value)).Select(c => c.Id);
            categoryId = await visible
                .Where(c => (c.ParentId == null || roots.Contains(c.ParentId.Value) || children.Contains(c.ParentId.Value)) && c.Slug == category)
                .Select(c => (Guid?)c.Id).SingleOrDefaultAsync(ct);
            if (categoryId is null) return Result.Success(new ContentList<StoreLandingPageSummary>([], page, pageSize, 0));
        }

        Guid? materialId = null;
        if (material is not null)
        {
            materialId = await db.Set<Material>().AsNoTracking()
                .Where(m => m.Status == "published" && m.Slug == material)
                .Select(m => (Guid?)m.Id).SingleOrDefaultAsync(ct);
            if (materialId is null) return Result.Success(new ContentList<StoreLandingPageSummary>([], page, pageSize, 0));
        }

        var rows = await db.Set<LandingPage>().AsNoTracking()
            .Where(x => x.Status == "published")
            .OrderByDescending(x => x.PublishedAt).ThenBy(x => x.Id)
            .Select(x => new { x.Id, x.Slug, x.Title, x.H1, x.Filter, x.CoverMediaId, x.RobotsNoindex, x.PublishedAt })
            .ToArrayAsync(ct);

        var filtered = rows
            .Select(row => (Row: row, Filter: ContentWriter.DeserializeFilter(row.Filter)))
            .Where(x => (categoryId is null || (x.Filter.CategoryIds?.Contains(categoryId.Value) ?? false))
                && (materialId is null || (x.Filter.MaterialIds?.Contains(materialId.Value) ?? false)))
            .ToArray();

        var paged = filtered.Skip((page - 1) * pageSize).Take(pageSize).ToArray();
        var covers = await catalogRead.ImagesByIdAsync(paged.Select(x => x.Row.CoverMediaId), ct);
        List<StoreLandingPageSummary> items = [];
        foreach (var entry in paged)
        {
            var count = await catalogRead.CountLandingProductsAsync(entry.Filter, ct);
            var belowMinimum = count < 4;
            var indexable = SiteIndexable && !entry.Row.RobotsNoindex && !belowMinimum;
            var cover = entry.Row.CoverMediaId is Guid coverId && covers.TryGetValue(coverId, out var img) ? img : null;
            items.Add(new(entry.Row.Slug, entry.Row.Title, entry.Row.H1, cover, indexable, entry.Row.RobotsNoindex, count, belowMinimum));
        }
        return Result.Success(new ContentList<StoreLandingPageSummary>([.. items], page, pageSize, filtered.Length));
    }

    public async Task<Result<StoreLandingPage>> PublicLandingPage(string slug, CancellationToken ct)
    {
        if (!ContentRules.Slug(slug)) return Result.Failure<StoreLandingPage>(ContentRules.Missing);
        var row = await db.Set<LandingPage>().AsNoTracking()
            .SingleOrDefaultAsync(x => x.Status == "published" && x.Slug == slug, ct);
        if (row is null) return Result.Failure<StoreLandingPage>(ContentRules.Missing);

        var filter = ContentWriter.DeserializeFilter(row.Filter);
        var count = await catalogRead.CountLandingProductsAsync(filter, ct);
        var belowMinimum = count < 4;
        var indexable = SiteIndexable && !row.RobotsNoindex && !belowMinimum;
        var covers = await catalogRead.ImagesByIdAsync([row.CoverMediaId], ct);
        var cover = row.CoverMediaId is Guid coverId && covers.TryGetValue(coverId, out var img) ? img : null;

        string seoTitle;
        if (!string.IsNullOrWhiteSpace(row.SeoTitle))
        {
            seoTitle = row.SeoTitle;
        }
        else
        {
            var brand = await BrandNameAsync(ct);
            var candidateTitle = row.Title;
            if (!string.IsNullOrWhiteSpace(brand))
            {
                var withBrand = CatalogSeo.Normalize(candidateTitle + " | " + brand);
                if (StringInfo.ParseCombiningCharacters(withBrand).Length <= 60)
                    candidateTitle = withBrand;
            }
            seoTitle = CatalogSeo.TrimWords(candidateTitle, 60);
        }
        var plainIntro = richText.PlainText(row.IntroHtml).Text;
        var seoDescription = !string.IsNullOrWhiteSpace(row.SeoDescription)
            ? row.SeoDescription
            : CatalogSeo.TrimWords(plainIntro, 160);

        return Result.Success(new StoreLandingPage(row.Slug, row.Title, row.H1, row.IntroHtml, row.BodyHtml, cover,
            indexable, row.RobotsNoindex, count, belowMinimum,
            new StoreLandingPageSeo(seoTitle, seoDescription, indexable), row.UpdatedAt));
    }

    private async Task<string?> BrandNameAsync(CancellationToken ct)
    {
        var raw = await db.Settings.AsNoTracking().Where(x => x.Key == "seo.brand_name").Select(x => x.Value).SingleOrDefaultAsync(ct);
        if (raw is null) return null;
        try
        {
            using var doc = JsonDocument.Parse(raw);
            if (doc.RootElement.ValueKind == JsonValueKind.String && doc.RootElement.GetString() is { } brand && !string.IsNullOrWhiteSpace(brand))
                return brand.Trim();
        }
        catch (JsonException) { }
        return null;
    }

    private IQueryable<PublicRow> PublicArticleQuery() =>
        from article in db.Set<Article>().AsNoTracking()
        where article.Status == "published"
        join author in db.Set<ContentAuthor>().AsNoTracking().Where(x => x.Status == "published") on article.AuthorId equals author.Id
        join category in db.Set<ArticleCategory>().AsNoTracking() on article.CategoryId equals category.Id into categories
        from category in categories.DefaultIfEmpty()
        select new PublicRow { Article = article, Author = author, Category = category };

    private static async Task<Result<ContentList<TView>>> List<TRow, TView>(IQueryable<TRow> rows, Func<TRow, TView> project,
        int page, int pageSize, CancellationToken ct)
    {
        if (!ContentRules.ValidPage(page, pageSize)) return Result.Failure<ContentList<TView>>(ContentRules.Bad("page"));
        var items = await rows.Skip((page - 1) * pageSize).Take(pageSize).ToArrayAsync(ct);
        return Result.Success(new ContentList<TView>(items.Select(project).ToArray(), page, pageSize, await rows.CountAsync(ct)));
    }

    private sealed class PublicRow
    {
        public required Article Article { get; init; }
        public required ContentAuthor Author { get; init; }
        public ArticleCategory? Category { get; init; }
    }
}
