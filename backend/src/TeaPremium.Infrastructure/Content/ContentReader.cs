using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Media;
using TeaPremium.Application.Results;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Content;

internal static class ContentViews
{
    internal static NamedContent Author(ContentAuthor x) => new(x.Id, x.Name, x.Slug, CatalogVersions.Encode(x.Version), x.Status);
    internal static NamedContent Category(ArticleCategory x) => new(x.Id, x.Name, x.Slug, CatalogVersions.Encode(x.Version), null, x.Description, x.SortOrder);
    internal static ArticleSummary Summary(Article x) => new(x.Id, x.Slug, x.Title, x.Excerpt, x.Status, x.PublishedAt, x.AuthorId,
        x.CategoryId, CatalogVersions.Encode(x.Version));
    internal static ContentPageSummary Summary(ContentPage x) => new(x.Id, x.Slug, x.Title, x.Kind, x.Status, CatalogVersions.Encode(x.Version));
    internal static AdminContentPage Page(ContentPage x) =>
        new(Summary(x), JsonSerializer.Deserialize<JsonElement>(x.ContentJson), x.ContentHtml, x.SeoTitle, x.SeoDescription);
    internal static AdminArticle Article(Article x, ArticleReference[] links) =>
        new(Summary(x), JsonSerializer.Deserialize<JsonElement>(x.ContentJson), ContentRichText.Parts(x.ContentHtml, x.ContentJson),
            x.CoverMediaId, x.CoverAlt, x.FocusKeyword, x.SeoTitle, x.SeoDescription, x.CanonicalUrl, x.RobotsNoindex, x.OgMediaId, links);

    internal static Task<ArticleReference[]> Links(AppDbContext db, Guid id, CancellationToken ct) =>
        db.Set<ArticleLink>().AsNoTracking().Where(x => x.ArticleId == id).OrderBy(x => x.SortOrder)
            .ThenBy(x => x.TargetType).ThenBy(x => x.TargetId)
            .Select(x => new ArticleReference(x.TargetType, x.TargetId)).ToArrayAsync(ct);
}

public sealed class ContentReader(AppDbContext db, IPublicImageAssets media)
{
    public Task<Result<ContentList<NamedContent>>> Authors(int page, int pageSize, CancellationToken ct) =>
        List(db.Set<ContentAuthor>().AsNoTracking().OrderBy(x => x.Name).ThenBy(x => x.Id), ContentViews.Author, page, pageSize, ct);

    public Task<Result<ContentList<NamedContent>>> Categories(int page, int pageSize, CancellationToken ct) =>
        List(db.Set<ArticleCategory>().AsNoTracking().OrderBy(x => x.SortOrder).ThenBy(x => x.Name).ThenBy(x => x.Id),
            ContentViews.Category, page, pageSize, ct);

    public async Task<Result<NamedContent>> Category(Guid id, CancellationToken ct) =>
        await db.Set<ArticleCategory>().AsNoTracking().SingleOrDefaultAsync(x => x.Id == id, ct) is { } row
            ? Result.Success(ContentViews.Category(row)) : Result.Failure<NamedContent>(ContentRules.Missing);

    public async Task<Result<NamedContent>> Author(Guid id, CancellationToken ct) =>
        await db.Set<ContentAuthor>().AsNoTracking().SingleOrDefaultAsync(x => x.Id == id, ct) is { } row
            ? Result.Success(ContentViews.Author(row)) : Result.Failure<NamedContent>(ContentRules.Missing);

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

    public async Task<Result<ContentList<StoreArticleSummary>>> PublicArticles(string? category, string? relatedTo, int page,
        int pageSize, CancellationToken ct)
    {
        if (category is not null && !ContentRules.Slug(category)) return Result.Failure<ContentList<StoreArticleSummary>>(ContentRules.Bad("category"));
        var query = PublicArticleQuery();
        if (category is not null) query = query.Where(x => x.Category != null && x.Category.Slug == category);
        if (relatedTo is not null)
        {
            var reference = relatedTo.Split(':');
            if (reference.Length != 2 || !ContentRules.TargetTypes.Contains(reference[0]) ||
                !Guid.TryParseExact(reference[1], "D", out var id) || id == Guid.Empty)
                return Result.Failure<ContentList<StoreArticleSummary>>(ContentRules.Bad("relatedTo"));
            var type = reference[0];
            query = query.Where(x => db.Set<ArticleLink>().Any(link => link.ArticleId == x.Article.Id && link.TargetType == type && link.TargetId == id));
        }

        if (!ContentRules.ValidPage(page, pageSize)) return Result.Failure<ContentList<StoreArticleSummary>>(ContentRules.Bad("page"));
        var items = await query.OrderByDescending(x => x.Article.PublishedAt).ThenBy(x => x.Article.Id)
            .Skip((page - 1) * pageSize).Take(pageSize)
            .Select(x => new StoreArticleSummary(x.Article.Slug, x.Article.Title, x.Article.Excerpt, x.Article.PublishedAt!.Value,
                new PublicByline(x.Author.Name, x.Author.Slug),
                x.Category == null ? null : new PublicArticleCategory(x.Category.Name, x.Category.Slug))).ToArrayAsync(ct);
        return Result.Success(new ContentList<StoreArticleSummary>(items, page, pageSize, await query.CountAsync(ct)));
    }

    public async Task<Result<StoreArticle>> PublicArticle(string slug, CancellationToken ct)
    {
        var row = await PublicArticleQuery().SingleOrDefaultAsync(x => x.Article.Slug == slug, ct);
        if (row is null) return Result.Failure<StoreArticle>(ContentRules.Missing);
        var article = row.Article;
        var summary = new StoreArticleSummary(article.Slug, article.Title, article.Excerpt, article.PublishedAt!.Value,
            new(row.Author.Name, row.Author.Slug), row.Category is null ? null : new(row.Category.Name, row.Category.Slug));
        return Result.Success(new StoreArticle(summary, ContentRichText.Parts(article.ContentHtml, article.ContentJson),
            article.CoverMediaId is Guid cover ? await media.UrlAsync(cover, ct) : null, article.CoverAlt,
            article.SeoTitle, article.SeoDescription, article.CanonicalUrl, article.RobotsNoindex,
            article.OgMediaId is Guid og ? await media.UrlAsync(og, ct) : null, article.UpdatedAt));
    }

    public async Task<Result<StoreContentPage>> PublicPage(string slug, CancellationToken ct)
    {
        var row = await db.Set<ContentPage>().AsNoTracking().Where(x => x.Status == "published" && x.Slug == slug)
            .Select(x => new StoreContentPage(x.Slug, x.Title, x.Kind, x.ContentHtml, x.SeoTitle, x.SeoDescription, x.UpdatedAt))
            .SingleOrDefaultAsync(ct);
        return row is null ? Result.Failure<StoreContentPage>(ContentRules.Missing) : Result.Success(row);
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
