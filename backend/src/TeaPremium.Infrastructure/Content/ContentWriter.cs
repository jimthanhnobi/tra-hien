using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Media;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Content;

public sealed class ContentWriter(AppDbContext db, IUnitOfWork work, IClock clock, IAuditContext actor,
    ContentRichText richText, IPublicImageAssets media, ContentRouting routing)
{
    private const string ArticlePrefix = "/kien-thuc/";
    private const string CategoryPrefix = "/kien-thuc/chuyen-muc/";
    private const string PagePrefix = "/trang/";
    private DateTime Now => clock.UtcNow.UtcDateTime;

    public Task<Result<NamedContent>> SaveCategory(Guid? id, JsonElement body, CancellationToken ct) => Write(async token =>
    {
        var row = id is null ? new ArticleCategory { Id = Guid.CreateVersion7() } :
            await db.Set<ArticleCategory>().FindAsync([id.Value], token);
        if (row is null) return Result.Failure<NamedContent>(ContentRules.Missing);
        var request = ContentPatch.Read(body, id is null ? null : new NamedContentRequest(row.Name, row.Slug,
            Description: row.Description, SortOrder: row.SortOrder));
        if (request is null) return Fail<NamedContent>("fields");
        if (!ContentRules.RequiredText(request.Name, 200)) return Fail<NamedContent>("name");
        if (!ContentRules.Slug(request.Slug) || request.Slug == "chuyen-muc") return Fail<NamedContent>("slug");
        if (!ContentRules.OptionalText(request.Description, 2_000)) return Fail<NamedContent>("description");
        if (id is not null && ContentRules.CheckVersion(request.RowVersion, row.Version) is { } error)
            return Result.Failure<NamedContent>(error);
        var old = id is null ? null : row.Slug;
        row.Name = request.Name!.Trim();
        row.Slug = request.Slug!;
        row.Description = ContentRules.Clean(request.Description);
        row.SortOrder = request.SortOrder ?? 0;
        if (id is null) db.Add(row);
        await db.SaveChangesAsync(token);
        if (old != row.Slug) await routing.Change(old is null ? null : CategoryPrefix + old, CategoryPrefix + row.Slug, token);
        routing.Invalidate(["articles", "sitemap"]);
        return Result.Success(ContentViews.Category(row));
    }, ct);

    public Task<Result<NamedContent>> CreateAuthor(NamedContentRequest request, CancellationToken ct) => Write(async token =>
    {
        if (!ContentRules.RequiredText(request.Name, 200)) return Fail<NamedContent>("name");
        if (!ContentRules.Slug(request.Slug)) return Fail<NamedContent>("slug");
        if (request.Description is not null || request.SortOrder is not null || request.RowVersion is not null)
            return Fail<NamedContent>("fields");
        var row = new ContentAuthor { Id = Guid.CreateVersion7(), Name = request.Name!.Trim(), Slug = request.Slug!, CreatedAt = Now, UpdatedAt = Now };
        db.Add(row);
        await db.SaveChangesAsync(token);
        return Result.Success(ContentViews.Author(row));
    }, ct);

    public Task<Result<NamedContent>> PublishAuthor(Guid id, string version, CancellationToken ct) => Write(async token =>
    {
        var row = await db.Set<ContentAuthor>().FindAsync([id], token);
        if (row is null) return Result.Failure<NamedContent>(ContentRules.Missing);
        if (ContentRules.CheckVersion(version, row.Version) is { } error) return Result.Failure<NamedContent>(error);
        if (row.Status != "draft") return Result.Failure<NamedContent>(ContentRules.InvalidState);
        row.Status = "published";
        row.UpdatedAt = Now;
        await db.SaveChangesAsync(token);
        return Result.Success(ContentViews.Author(row));
    }, ct);

    public Task<Result<AdminArticle>> SaveArticle(Guid? id, JsonElement body, bool canPublish, CancellationToken ct) => Write(async token =>
    {
        var row = id is null ? new Article { Id = Guid.CreateVersion7(), CreatedAt = Now, CreatedByStaffId = RequiredActor() }
            : await db.Set<Article>().FindAsync([id.Value], token);
        if (row is null) return Result.Failure<AdminArticle>(ContentRules.Missing);
        if (row.Status == "published" && !canPublish) return Result.Failure<AdminArticle>(ContentRules.Forbidden);
        var before = id is null ? null : new ArticleRequest(row.Slug, row.Title,
            JsonSerializer.Deserialize<JsonElement>(row.ContentJson), row.AuthorId, Excerpt: row.Excerpt, CategoryId: row.CategoryId,
            CoverMediaId: row.CoverMediaId, CoverAlt: row.CoverAlt, FocusKeyword: row.FocusKeyword, SeoTitle: row.SeoTitle,
            SeoDescription: row.SeoDescription, CanonicalUrl: row.CanonicalUrl, RobotsNoindex: row.RobotsNoindex, OgMediaId: row.OgMediaId,
            Links: (await ContentViews.Links(db, row.Id, token)).Where(x => x.TargetType != "product").ToArray());
        var request = ContentPatch.Read(body, before);
        if (request is null) return Fail<AdminArticle>("fields");
        if (id is not null && ContentRules.CheckVersion(request.RowVersion, row.Version) is { } error)
            return Result.Failure<AdminArticle>(error);
        if (row.Status == "archived") return Result.Failure<AdminArticle>(ContentRules.InvalidState);
        if (!ContentRules.Slug(request.Slug) || request.Slug == "chuyen-muc") return Fail<AdminArticle>("slug");
        if (!ContentRules.RequiredText(request.Title, 300)) return Fail<AdminArticle>("title");
        if (!ContentRules.OptionalText(request.Excerpt, 2_000)) return Fail<AdminArticle>("excerpt");
        if (!ContentRules.OptionalText(request.CoverAlt, 125)) return Fail<AdminArticle>("coverAlt");
        if (!ContentRules.OptionalText(request.SeoTitle, 300)) return Fail<AdminArticle>("seoTitle");
        if (!ContentRules.OptionalText(request.SeoDescription, 1_000)) return Fail<AdminArticle>("seoDescription");
        if (!ContentRules.OptionalText(request.FocusKeyword, 200)) return Fail<AdminArticle>("focusKeyword");
        if (!ContentRules.Canonical(ContentRules.Clean(request.CanonicalUrl))) return Fail<AdminArticle>("canonicalUrl");
        var author = await db.Set<ContentAuthor>().FindAsync([request.AuthorId], token);
        if (author is null) return Fail<AdminArticle>("authorId");
        if (request.CategoryId is Guid category && !await db.Set<ArticleCategory>().AnyAsync(x => x.Id == category, token))
            return Fail<AdminArticle>("categoryId");
        if (request.CoverMediaId is Guid cover && !await media.ExistsAsync(cover, token)) return Fail<AdminArticle>("coverMediaId");
        if (request.OgMediaId is Guid og && !await media.ExistsAsync(og, token)) return Fail<AdminArticle>("ogMediaId");
        var rendered = await Render(request.ContentJson, true, token);
        if (rendered is null) return Fail<AdminArticle>("contentJson");
        var supplied = request.Links ?? [];
        if (supplied.Length > 100 || supplied.Any(x => x is null || x.TargetType == "product" ||
            !ContentRules.TargetTypes.Contains(x.TargetType) || x.TargetId == Guid.Empty)) return Fail<AdminArticle>("links");
        var links = supplied.Concat(rendered.Products.Select(product => new ArticleReference("product", product))).Distinct().ToArray();
        if (links.Length > 100 || !await ReferencesExist(links, token)) return Fail<AdminArticle>("links");

        var previousSlug = row.Slug;
        row.Slug = request.Slug!;
        row.Title = request.Title!.Trim();
        row.Excerpt = ContentRules.Clean(request.Excerpt);
        row.AuthorId = author.Id;
        var oldCategory = row.CategoryId;
        row.CategoryId = request.CategoryId;
        row.CoverMediaId = request.CoverMediaId;
        row.CoverAlt = ContentRules.Clean(request.CoverAlt);
        row.ContentJson = RawJson(request.ContentJson);
        row.ContentHtml = rendered.Html;
        row.FocusKeyword = ContentRules.Clean(request.FocusKeyword);
        row.SeoTitle = ContentRules.Clean(request.SeoTitle);
        row.SeoDescription = ContentRules.Clean(request.SeoDescription);
        row.CanonicalUrl = ContentRules.Clean(request.CanonicalUrl);
        row.RobotsNoindex = request.RobotsNoindex;
        row.OgMediaId = request.OgMediaId;
        row.UpdatedAt = Now;
        var searchable = string.Join(' ', new[] { row.Title, row.Excerpt, rendered.Text }.OfType<string>());
        row.SearchText = await db.Database.SqlQuery<string>($"SELECT public.f_unaccent({searchable}) AS \"Value\"").SingleAsync(token);
        if (row.Status == "published" && await ArticlePublication(row, rendered.Words, token) is { } publicationError)
            return Result.Failure<AdminArticle>(publicationError);

        if (id is null) db.Add(row);
        else db.Entry(row).Property(x => x.UpdatedAt).IsModified = true;
        await ReplaceLinks(row.Id, links, token);
        await db.SaveChangesAsync(token);
        if (row.Status == "published")
        {
            if (previousSlug != row.Slug) await routing.Change(ArticlePrefix + previousSlug, ArticlePrefix + row.Slug, token);
            InvalidateArticle(previousSlug, row.Slug, oldCategory, row.CategoryId);
        }
        return Result.Success(ContentViews.Article(row, links));
    }, ct);

    public Task<Result<AdminArticle>> TransitionArticle(Guid id, string version, ContentTransition transition, CancellationToken ct) => Write(async token =>
    {
        var row = await db.Set<Article>().FindAsync([id], token);
        if (row is null) return Result.Failure<AdminArticle>(ContentRules.Missing);
        if (ContentRules.CheckVersion(version, row.Version) is { } error) return Result.Failure<AdminArticle>(error);
        var next = (row.Status, transition) switch
        {
            ("draft", ContentTransition.SubmitReview) => "in_review",
            ("in_review", ContentTransition.Publish) => "published",
            ("published", ContentTransition.Archive) => "archived",
            _ => null
        };
        if (next is null) return Result.Failure<AdminArticle>(ContentRules.InvalidState);
        var links = await ContentViews.Links(db, id, token);
        if (transition == ContentTransition.Publish)
        {
            var json = JsonSerializer.Deserialize<JsonElement>(row.ContentJson);
            var compiled = await Render(json, true, token);
            if (compiled is null) return Result.Failure<AdminArticle>(ContentRules.Publication(["contentJson"]));
            if (await ArticlePublication(row, compiled.Words, token, links) is { } publicationError)
                return Result.Failure<AdminArticle>(publicationError);
            row.ContentHtml = compiled.Html;
            row.PublishedAt ??= Now;
        }
        row.Status = next;
        row.UpdatedAt = Now;
        await db.SaveChangesAsync(token);
        if (transition == ContentTransition.Publish)
            await routing.Change(null, ArticlePrefix + row.Slug, token);
        if (transition == ContentTransition.Archive)
            await routing.Change(ArticlePrefix + row.Slug, "/kien-thuc", token);
        if (transition != ContentTransition.SubmitReview) InvalidateArticle(row.Slug, row.Slug, row.CategoryId, row.CategoryId);
        return Result.Success(ContentViews.Article(row, links));
    }, ct);

    public Task<Result<AdminContentPage>> SavePage(Guid? id, JsonElement body, bool canPublish, CancellationToken ct) => Write(async token =>
    {
        var row = id is null ? new ContentPage { Id = Guid.CreateVersion7() }
            : await db.Set<ContentPage>().FindAsync([id.Value], token);
        if (row is null) return Result.Failure<AdminContentPage>(ContentRules.Missing);
        if (row.Status == "published" && !canPublish) return Result.Failure<AdminContentPage>(ContentRules.Forbidden);
        var before = id is null ? null : new PageRequest(row.Slug, row.Title,
            JsonSerializer.Deserialize<JsonElement>(row.ContentJson), row.Kind, SeoTitle: row.SeoTitle, SeoDescription: row.SeoDescription);
        var request = ContentPatch.Read(body, before);
        if (request is null) return Fail<AdminContentPage>("fields");
        if (id is null) row.Kind = request.Kind ?? "custom";
        if (id is not null && ContentRules.CheckVersion(request.RowVersion, row.Version) is { } error)
            return Result.Failure<AdminContentPage>(error);
        if (!ContentRules.Slug(request.Slug)) return Fail<AdminContentPage>("slug");
        if (!ContentRules.RequiredText(request.Title, 300)) return Fail<AdminContentPage>("title");
        if (!ContentRules.Kinds.Contains(row.Kind) || request.Kind is not null && request.Kind != row.Kind) return Fail<AdminContentPage>("kind");
        if (!ContentRules.OptionalText(request.SeoTitle, 300)) return Fail<AdminContentPage>("seoTitle");
        if (!ContentRules.OptionalText(request.SeoDescription, 1_000)) return Fail<AdminContentPage>("seoDescription");
        var compiled = await Render(request.ContentJson, false, token);
        if (compiled is null) return Fail<AdminContentPage>("contentJson");
        if (row.Status == "published" && compiled.Words == 0 && compiled.Images.Length == 0)
            return Result.Failure<AdminContentPage>(ContentRules.Publication(["contentJson"]));
        var previousSlug = row.Slug;
        row.Slug = request.Slug!;
        row.Title = request.Title!.Trim();
        row.ContentJson = RawJson(request.ContentJson);
        row.ContentHtml = compiled.Html;
        row.SeoTitle = ContentRules.Clean(request.SeoTitle);
        row.SeoDescription = ContentRules.Clean(request.SeoDescription);
        row.UpdatedBy = RequiredActor();
        row.UpdatedAt = Now;
        if (id is null) db.Add(row);
        else db.Entry(row).Property(x => x.UpdatedAt).IsModified = true;
        await db.SaveChangesAsync(token);
        if (row.Status == "published")
        {
            if (previousSlug != row.Slug) await routing.Change(PagePrefix + previousSlug, PagePrefix + row.Slug, token);
            InvalidatePage(previousSlug, row.Slug);
        }
        return Result.Success(ContentViews.Page(row));
    }, ct);

    public Task<Result<AdminContentPage>> PublishPage(Guid id, string version, CancellationToken ct) => Write(async token =>
    {
        var row = await db.Set<ContentPage>().FindAsync([id], token);
        if (row is null) return Result.Failure<AdminContentPage>(ContentRules.Missing);
        if (ContentRules.CheckVersion(version, row.Version) is { } error) return Result.Failure<AdminContentPage>(error);
        if (row.Status != "draft") return Result.Failure<AdminContentPage>(ContentRules.InvalidState);
        var compiled = await Render(JsonSerializer.Deserialize<JsonElement>(row.ContentJson), false, token);
        if (compiled is null || (compiled.Words == 0 && compiled.Images.Length == 0))
            return Result.Failure<AdminContentPage>(ContentRules.Publication(["contentJson"]));
        row.ContentHtml = compiled.Html;
        row.Status = "published";
        row.UpdatedBy = RequiredActor();
        row.UpdatedAt = Now;
        await db.SaveChangesAsync(token);
        await routing.Change(null, PagePrefix + row.Slug, token);
        InvalidatePage(row.Slug, row.Slug);
        return Result.Success(ContentViews.Page(row));
    }, ct);

    private Task<Result<T>> Write<T>(Func<CancellationToken, Task<Result<T>>> operation, CancellationToken ct) =>
        ContentRules.Execute(work, async token =>
        {
            // Editorial writes are low volume. One transaction lock keeps versions, publication dependencies
            // and matching polymorphic link replacements consistent before touching the shared routing graph.
            await db.Database.ExecuteSqlRawAsync("SELECT pg_advisory_xact_lock(8104, 101)", token);
            return await operation(token);
        }, ct);

    private async Task<Error?> ArticlePublication(Article row, int words, CancellationToken ct, ArticleReference[]? links = null)
    {
        List<string> fields = [];
        if (!ContentRules.RequiredText(row.Title, 300)) fields.Add("title");
        if (row.Excerpt is null || row.Excerpt.EnumerateRunes().Count() is < 50 or > 300) fields.Add("excerpt");
        if (words < 300) fields.Add("contentJson");
        if (row.CoverMediaId is not Guid cover || !await media.ExistsAsync(cover, ct)) fields.Add("coverMediaId");
        if (string.IsNullOrWhiteSpace(row.CoverAlt)) fields.Add("coverAlt");
        if (string.IsNullOrWhiteSpace(row.SeoTitle)) fields.Add("seoTitle");
        if (string.IsNullOrWhiteSpace(row.SeoDescription)) fields.Add("seoDescription");
        if (row.OgMediaId is Guid og && !await media.ExistsAsync(og, ct)) fields.Add("ogMediaId");
        if (!await db.Set<ContentAuthor>().AnyAsync(x => x.Id == row.AuthorId && x.Status == "published", ct)) fields.Add("authorId");
        if (links is not null && !await ReferencesExist(links, ct)) fields.Add("links");
        return fields.Count == 0 ? null : ContentRules.Publication(fields);
    }

    private async Task<bool> ReferencesExist(ArticleReference[] links, CancellationToken ct)
    {
        foreach (var group in links.GroupBy(x => x.TargetType))
        {
            var ids = group.Select(x => x.TargetId).ToArray();
            var count = group.Key switch
            {
                "product" => await db.Set<Product>().CountAsync(x => ids.Contains(x.Id), ct),
                "material" => await db.Set<Material>().CountAsync(x => ids.Contains(x.Id), ct),
                "artisan" => await db.Set<Artisan>().CountAsync(x => ids.Contains(x.Id), ct),
                "category" => await db.Set<Category>().CountAsync(x => ids.Contains(x.Id), ct),
                "product_type" => await db.Set<ProductType>().CountAsync(x => ids.Contains(x.Id), ct),
                _ => -1
            };
            if (count != ids.Length) return false;
        }
        return true;
    }

    private async Task ReplaceLinks(Guid id, ArticleReference[] links, CancellationToken ct)
    {
        var old = await db.Set<ArticleLink>().Where(x => x.ArticleId == id)
            .ToDictionaryAsync(x => new ArticleReference(x.TargetType, x.TargetId), ct);
        for (var i = 0; i < links.Length; i++)
        {
            var link = links[i];
            if (old.Remove(link, out var existing)) existing.SortOrder = i;
            else db.Add(new ArticleLink { ArticleId = id, TargetType = link.TargetType, TargetId = link.TargetId, SortOrder = i });
        }
        db.RemoveRange(old.Values);
    }

    private void InvalidateArticle(string previous, string current, Guid? oldCategory, Guid? newCategory)
    {
        List<string> tags = ["article:" + previous, "article:" + current, "articles", "sitemap"];
        foreach (var category in new[] { oldCategory, newCategory }.OfType<Guid>()) tags.Add("article-category:" + category);
        routing.Invalidate([.. tags]);
    }

    private void InvalidatePage(string previous, string current) => routing.Invalidate(["page:" + previous, "page:" + current, "pages", "sitemap"]);
    private Guid RequiredActor() => actor.ActorId ?? throw new InvalidOperationException("Content writes require a staff actor.");

    private async Task<RenderedContent?> Render(JsonElement json, bool article, CancellationToken ct)
    {
        RenderedContent rendered;
        try { rendered = richText.Render(json, article); }
        catch (ArgumentException) { return null; }
        return await media.CanonicalUrlsExistAsync(rendered.Images, ct) ? rendered : null;
    }

    private static string RawJson(JsonElement json) => json.ValueKind == JsonValueKind.Undefined ? """{"type":"doc","content":[{"type":"paragraph"}]}""" : json.GetRawText();
    private static Result<T> Fail<T>(string field) => Result.Failure<T>(ContentRules.Bad(field));
}
