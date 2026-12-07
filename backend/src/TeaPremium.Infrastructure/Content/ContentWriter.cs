using System.Text.Json;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Media;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Content;

public sealed class ContentWriter(AppDbContext db, IUnitOfWork work, IClock clock, IAuditContext actor,
    ContentRichText richText, IPublicImageAssets media, ContentRouting routing, IStoreCatalogRead catalogRead,
    IConfiguration config, IDataProtectionProvider protection)
{
    private const string ArticlePrefix = "/kien-thuc/";
    private const string CategoryPrefix = "/kien-thuc/chuyen-muc/";
    private const string PagePrefix = "/trang/";
    private const string LandingPrefix = "/chu-de/";
    private const string AuthorPrefix = "/tac-gia/";
    private const int MinimumLandingIntroWords = 150;
    private const int MinimumLandingProducts = 4;
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private DateTime Now => clock.UtcNow.UtcDateTime;
    private bool SiteIndexable => string.Equals(config["SITE_INDEXABLE"], "true", StringComparison.OrdinalIgnoreCase);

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
        List<string> categoryTags = ["articles", "sitemap", "article-category:" + row.Slug];
        if (old is not null && old != row.Slug) categoryTags.Add("article-category:" + old);
        routing.Invalidate(categoryTags);
        return Result.Success(ContentViews.Category(row));
    }, ct);

    public Task<Result<AdminAuthor>> SaveAuthor(Guid? id, JsonElement body, bool canPublish, bool canManageStaff, CancellationToken ct) => Write(async token =>
    {
        if (body.ValueKind != JsonValueKind.Object) return Fail<AdminAuthor>("fields");
        // Fail-closed: enforce staff.manage BEFORE probing iam.staff_users or content.authors(staff_id).
        var touchesStaffId = body.EnumerateObject().Any(p => string.Equals(p.Name, "staffId", StringComparison.OrdinalIgnoreCase));
        if (touchesStaffId && !canManageStaff) return Result.Failure<AdminAuthor>(ContentRules.Forbidden);

        var row = id is null
            ? new ContentAuthor { Id = Guid.CreateVersion7(), CreatedAt = Now, UpdatedAt = Now }
            : await db.Set<ContentAuthor>().FindAsync([id.Value], token);
        if (row is null) return Result.Failure<AdminAuthor>(ContentRules.Missing);
        if (row.Status == "published" && !canPublish) return Result.Failure<AdminAuthor>(ContentRules.Forbidden);

        string? name;
        string? slug;
        string? jobTitle;
        string? bioHtml;
        Guid? avatarMediaId;
        Guid? staffId;
        if (id is null)
        {
            var created = ContentPatch.Read<AuthorRequest>(body, null);
            if (created is null) return Fail<AdminAuthor>("fields");
            name = created.Name;
            slug = created.Slug;
            jobTitle = created.JobTitle;
            bioHtml = created.BioHtml;
            avatarMediaId = created.AvatarMediaId;
            staffId = created.StaffId;
        }
        else
        {
            if (!body.TryGetProperty("rowVersion", out _)) return Fail<AdminAuthor>("rowVersion");
            var before = new AuthorPatch("", row.Name, row.Slug, row.JobTitle, row.BioHtml, row.AvatarMediaId, row.StaffId);
            var patched = ContentPatch.Read(body, before);
            if (patched is null) return Fail<AdminAuthor>("fields");
            if (ContentRules.CheckVersion(patched.RowVersion, row.Version) is { } versionError)
                return Result.Failure<AdminAuthor>(versionError);
            name = patched.Name;
            slug = patched.Slug;
            jobTitle = patched.JobTitle;
            bioHtml = patched.BioHtml;
            avatarMediaId = patched.AvatarMediaId;
            staffId = patched.StaffId;
        }

        if (!ContentRules.RequiredText(name, 200)) return Fail<AdminAuthor>("name");
        if (!ContentRules.Slug(slug)) return Fail<AdminAuthor>("slug");
        if (!ContentRules.OptionalText(jobTitle, 200)) return Fail<AdminAuthor>("jobTitle");
        if (!ContentRules.OptionalText(bioHtml, 50_000)) return Fail<AdminAuthor>("bioHtml");
        if (avatarMediaId is Guid avatar && (avatar == Guid.Empty || !await media.ExistsAsync(avatar, token)))
            return Fail<AdminAuthor>("avatarMediaId");

        string? sanitizedBio = null;
        if (!string.IsNullOrWhiteSpace(bioHtml))
        {
            var bio = await SanitizeHtmlAsync(bioHtml, token);
            if (bio is null) return Fail<AdminAuthor>("bioHtml");
            sanitizedBio = string.IsNullOrWhiteSpace(bio.Html) ? null : bio.Html;
        }

        if (touchesStaffId && staffId is Guid sid)
        {
            if (sid == Guid.Empty || !await db.Users.AnyAsync(x => x.Id == sid, token))
                return Fail<AdminAuthor>("staffId");
            if (await db.Set<ContentAuthor>().AnyAsync(x => x.StaffId == sid && x.Id != row.Id, token))
                return Result.Failure<AdminAuthor>(new("author_staff_already_linked", "Nhân viên đã được liên kết với tác giả khác.",
                    ErrorType.Conflict, new Dictionary<string, string[]> { ["staffId"] = ["Nhân viên đã được liên kết với tác giả khác."] }));
        }

        var previousSlug = row.Slug;
        row.Name = name!.Trim();
        row.Slug = slug!;
        row.JobTitle = ContentRules.Clean(jobTitle);
        row.BioHtml = sanitizedBio;
        row.AvatarMediaId = avatarMediaId;
        if (canManageStaff && touchesStaffId) row.StaffId = staffId;
        row.UpdatedAt = Now;
        if (id is null) db.Add(row);
        else db.Entry(row).Property(x => x.UpdatedAt).IsModified = true;

        await db.SaveChangesAsync(token);
        if (row.Status == "published")
        {
            if (previousSlug != row.Slug) await routing.Change(AuthorPrefix + previousSlug, AuthorPrefix + row.Slug, token);
            await InvalidateAuthorAsync(row.Id, previousSlug, row.Slug, token);
        }
        return Result.Success(ContentViews.Author(row, canManageStaff));
    }, ct);

    public Task<Result<AdminAuthor>> PublishAuthor(Guid id, string version, bool canManageStaff, CancellationToken ct) => Write(async token =>
    {
        var row = await db.Set<ContentAuthor>().FindAsync([id], token);
        if (row is null) return Result.Failure<AdminAuthor>(ContentRules.Missing);
        if (ContentRules.CheckVersion(version, row.Version) is { } error) return Result.Failure<AdminAuthor>(error);
        if (row.Status != "draft") return Result.Failure<AdminAuthor>(ContentRules.InvalidState);

        List<string> missing = [];
        if (row.AvatarMediaId is Guid avatar && !await media.ExistsAsync(avatar, token)) missing.Add("avatarMediaId");
        if (!string.IsNullOrWhiteSpace(row.BioHtml))
        {
            var bio = await SanitizeHtmlAsync(row.BioHtml, token);
            if (bio is null) missing.Add("bioHtml");
            else row.BioHtml = string.IsNullOrWhiteSpace(bio.Html) ? null : bio.Html;
        }
        if (missing.Count > 0) return Result.Failure<AdminAuthor>(ContentRules.Publication(missing));

        row.Status = "published";
        row.UpdatedAt = Now;
        await db.SaveChangesAsync(token);
        await routing.Change(null, AuthorPrefix + row.Slug, token);
        await InvalidateAuthorAsync(row.Id, row.Slug, row.Slug, token);
        return Result.Success(ContentViews.Author(row, canManageStaff));
    }, ct);

    public Task<Result<AdminLandingPage>> SaveLandingPage(Guid? id, JsonElement body, bool canPublish, CancellationToken ct) => Write(async token =>
    {
        if (body.ValueKind != JsonValueKind.Object) return Fail<AdminLandingPage>("fields");
        var row = id is null
            ? new LandingPage { Id = Guid.CreateVersion7(), CreatedAt = Now, UpdatedAt = Now }
            : await db.Set<LandingPage>().FindAsync([id.Value], token);
        if (row is null) return Result.Failure<AdminLandingPage>(ContentRules.Missing);
        if (row.Status == "published" && !canPublish) return Result.Failure<AdminLandingPage>(ContentRules.Forbidden);
        if (row.Status == "archived") return Result.Failure<AdminLandingPage>(ContentRules.InvalidState);

        LandingPageFilter? previousFilter = id is null ? null : DeserializeFilter(row.Filter);
        string? slug;
        string? title;
        string? h1;
        JsonElement introJson;
        JsonElement? bodyJson;
        LandingPageFilter? filter;
        Guid? coverMediaId;
        string? focusKeyword;
        string? seoTitle;
        string? seoDescription;
        bool robotsNoindex;

        if (id is null)
        {
            if (!body.TryGetProperty("introJson", out _) || !body.TryGetProperty("filter", out _))
                return Fail<AdminLandingPage>("fields");
            var created = ContentPatch.Read<LandingPageRequest>(body, null);
            if (created is null) return Fail<AdminLandingPage>("fields");
            slug = created.Slug;
            title = created.Title;
            h1 = created.H1;
            introJson = created.IntroJson;
            bodyJson = created.BodyJson;
            filter = created.Filter;
            coverMediaId = created.CoverMediaId;
            focusKeyword = created.FocusKeyword;
            seoTitle = created.SeoTitle;
            seoDescription = created.SeoDescription;
            robotsNoindex = created.RobotsNoindex;
        }
        else
        {
            if (!body.TryGetProperty("rowVersion", out _)) return Fail<AdminLandingPage>("rowVersion");
            var beforeIntro = JsonSerializer.Deserialize<JsonElement>(row.IntroJson);
            JsonElement? beforeBody = row.BodyJson is null ? null : JsonSerializer.Deserialize<JsonElement>(row.BodyJson);
            var before = new LandingPagePatch("", row.Slug, row.Title, row.H1, beforeIntro, beforeBody, previousFilter,
                row.CoverMediaId, row.FocusKeyword, row.SeoTitle, row.SeoDescription, row.RobotsNoindex);
            var patched = ContentPatch.Read(body, before);
            if (patched is null) return Fail<AdminLandingPage>("fields");
            if (ContentRules.CheckVersion(patched.RowVersion, row.Version) is { } versionError)
                return Result.Failure<AdminLandingPage>(versionError);
            slug = patched.Slug;
            title = patched.Title;
            h1 = patched.H1;
            introJson = patched.IntroJson ?? default;
            bodyJson = patched.BodyJson;
            filter = patched.Filter;
            coverMediaId = patched.CoverMediaId;
            focusKeyword = patched.FocusKeyword;
            seoTitle = patched.SeoTitle;
            seoDescription = patched.SeoDescription;
            robotsNoindex = patched.RobotsNoindex ?? row.RobotsNoindex;
        }

        if (!ContentRules.Slug(slug)) return Fail<AdminLandingPage>("slug");
        if (!ContentRules.RequiredText(title, 300)) return Fail<AdminLandingPage>("title");
        if (!ContentRules.RequiredText(h1, 300)) return Fail<AdminLandingPage>("h1");
        if (!ContentRules.OptionalText(focusKeyword, 200)) return Fail<AdminLandingPage>("focusKeyword");
        if (!ContentRules.OptionalText(seoTitle, 300)) return Fail<AdminLandingPage>("seoTitle");
        if (!ContentRules.OptionalText(seoDescription, 1_000)) return Fail<AdminLandingPage>("seoDescription");
        if (coverMediaId is Guid cover && (cover == Guid.Empty || !await media.ExistsAsync(cover, token)))
            return Fail<AdminLandingPage>("coverMediaId");
        if (introJson.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined)
            return Fail<AdminLandingPage>("introJson");

        var renderedIntro = await Render(introJson, false, token);
        if (renderedIntro is null) return Fail<AdminLandingPage>("introJson");

        RenderedContent? renderedBody = null;
        var hasBody = bodyJson.HasValue && bodyJson.Value.ValueKind is not (JsonValueKind.Null or JsonValueKind.Undefined);
        if (hasBody)
        {
            renderedBody = await Render(bodyJson!.Value, false, token);
            if (renderedBody is null) return Fail<AdminLandingPage>("bodyJson");
        }

        var normalizedFilter = await ValidateLandingFilterAsync(filter, token);
        if (normalizedFilter is null) return Fail<AdminLandingPage>("filter");

        var previousSlug = row.Slug;
        row.Slug = slug!;
        row.Title = title!.Trim();
        row.H1 = h1!.Trim();
        row.IntroJson = RawJson(introJson);
        row.IntroHtml = renderedIntro.Html;
        row.BodyJson = hasBody ? RawJson(bodyJson!.Value) : null;
        row.BodyHtml = hasBody ? renderedBody!.Html : null;
        row.Filter = JsonSerializer.Serialize(normalizedFilter, Json);
        row.CoverMediaId = coverMediaId;
        row.FocusKeyword = ContentRules.Clean(focusKeyword);
        row.SeoTitle = ContentRules.Clean(seoTitle);
        row.SeoDescription = ContentRules.Clean(seoDescription);
        row.RobotsNoindex = robotsNoindex;
        row.UpdatedAt = Now;

        if (row.Status == "published" && await LandingPublicationErrorAsync(row, renderedIntro.Words, normalizedFilter, token) is { } pubError)
            return Result.Failure<AdminLandingPage>(pubError);

        if (id is null) db.Add(row);
        else db.Entry(row).Property(x => x.UpdatedAt).IsModified = true;
        await db.SaveChangesAsync(token);

        if (row.Status == "published")
        {
            if (previousSlug != row.Slug) await routing.Change(LandingPrefix + previousSlug, LandingPrefix + row.Slug, token);
            await InvalidateLandingAsync(previousSlug, row.Slug, previousFilter, normalizedFilter, token);
        }

        var count = await catalogRead.CountLandingProductsAsync(normalizedFilter, token);
        return Result.Success(ContentViews.LandingPage(row, normalizedFilter, renderedIntro.Words, count, SiteIndexable));
    }, ct);

    public Task<Result<AdminLandingPage>> PublishLandingPage(Guid id, string version, CancellationToken ct) => Write(async token =>
    {
        var row = await db.Set<LandingPage>().FindAsync([id], token);
        if (row is null) return Result.Failure<AdminLandingPage>(ContentRules.Missing);
        if (ContentRules.CheckVersion(version, row.Version) is { } error) return Result.Failure<AdminLandingPage>(error);
        if (row.Status is not ("draft" or "archived")) return Result.Failure<AdminLandingPage>(ContentRules.InvalidState);

        var introDoc = JsonSerializer.Deserialize<JsonElement>(row.IntroJson);
        var renderedIntro = await Render(introDoc, false, token);
        RenderedContent? renderedBody = null;
        var hasBody = row.BodyJson is not null;
        if (hasBody)
            renderedBody = await Render(JsonSerializer.Deserialize<JsonElement>(row.BodyJson!), false, token);

        var parsedFilter = DeserializeFilter(row.Filter);
        var validFilter = await ValidateLandingFilterAsync(parsedFilter, token);
        List<string> missing = [];
        if (renderedIntro is null) missing.Add("introJson");
        if (hasBody && renderedBody is null) missing.Add("bodyJson");
        if (validFilter is null) missing.Add("filter");
        if (renderedIntro is not null && validFilter is not null)
        {
            if (await LandingPublicationErrorAsync(row, renderedIntro.Words, validFilter, token) is { } pubError)
                missing.AddRange(pubError.ValidationErrors?.Keys ?? []);
        }
        else
        {
            if (!ContentRules.RequiredText(row.Title, 300)) missing.Add("title");
            if (!ContentRules.RequiredText(row.H1, 300)) missing.Add("h1");
            if (!ContentRules.Slug(row.Slug)) missing.Add("slug");
            if (renderedIntro is not null && renderedIntro.Words < MinimumLandingIntroWords) missing.Add("introJson");
            if (validFilter is not null && !HasAnyFilterCriterion(validFilter)) missing.Add("filter");
            if (row.CoverMediaId is Guid cover && !await media.ExistsAsync(cover, token)) missing.Add("coverMediaId");
        }
        if (missing.Count > 0) return Result.Failure<AdminLandingPage>(ContentRules.Publication(missing.Distinct(StringComparer.Ordinal)));

        row.IntroHtml = renderedIntro!.Html;
        if (hasBody) row.BodyHtml = renderedBody!.Html;
        row.Status = "published";
        row.PublishedAt ??= Now;
        row.UpdatedAt = Now;
        await db.SaveChangesAsync(token);
        await routing.Change(null, LandingPrefix + row.Slug, token);
        await InvalidateLandingAsync(row.Slug, row.Slug, null, validFilter!, token);

        var count = await catalogRead.CountLandingProductsAsync(validFilter!, token);
        return Result.Success(ContentViews.LandingPage(row, validFilter!, renderedIntro.Words, count, SiteIndexable));
    }, ct);

    public Task<Result<AdminLandingPage>> ArchiveLandingPage(Guid id, LandingPageArchiveRequest request, CancellationToken ct) => Write(async token =>
    {
        var row = await db.Set<LandingPage>().FindAsync([id], token);
        if (row is null) return Result.Failure<AdminLandingPage>(ContentRules.Missing);
        if (ContentRules.CheckVersion(request.RowVersion, row.Version) is { } error) return Result.Failure<AdminLandingPage>(error);
        if (row.Status != "published") return Result.Failure<AdminLandingPage>(ContentRules.InvalidState);

        var filter = DeserializeFilter(row.Filter);
        var sourcePath = LandingPrefix + row.Slug;
        string destination;
        if (!string.IsNullOrWhiteSpace(request.RedirectTo))
        {
            var candidate = request.RedirectTo.Trim();
            if (!ContentRouting.CanonicalPath(candidate) || candidate == sourcePath ||
                !await routing.IsLivePublicPathAsync(candidate, protect: true, token))
                return Fail<AdminLandingPage>("redirectTo");
            destination = candidate;
        }
        else
        {
            destination = await DefaultLandingArchiveTargetAsync(filter, token);
        }

        row.Status = "archived";
        row.UpdatedAt = Now;
        await db.SaveChangesAsync(token);
        await routing.Change(sourcePath, destination, token);
        await InvalidateLandingAsync(row.Slug, row.Slug, filter, filter, token);

        var words = richText.PlainText(row.IntroHtml).Words;
        var count = await catalogRead.CountLandingProductsAsync(filter, token);
        return Result.Success(ContentViews.LandingPage(row, filter, words, count, SiteIndexable));
    }, ct);

    public Task<Result<AdminArticle>> SaveArticle(Guid? id, JsonElement body, bool canPublish, CancellationToken ct) => Write(async token =>
    {
        var row = id is null ? new Article { Id = Guid.CreateVersion7(), CreatedAt = Now, CreatedByStaffId = RequiredActor() }
            : await db.Set<Article>().FindAsync([id.Value], token);
        if (row is null) return Result.Failure<AdminArticle>(ContentRules.Missing);
        if (row.Status == "published" && !canPublish) return Result.Failure<AdminArticle>(ContentRules.Forbidden);
        var previousLinks = id is null ? [] : await ContentViews.Links(db, row.Id, token);
        var before = id is null ? null : new ArticleRequest(row.Slug, row.Title,
            JsonSerializer.Deserialize<JsonElement>(row.ContentJson), row.AuthorId, Excerpt: row.Excerpt, CategoryId: row.CategoryId,
            CoverMediaId: row.CoverMediaId, CoverAlt: row.CoverAlt, FocusKeyword: row.FocusKeyword, SeoTitle: row.SeoTitle,
            SeoDescription: row.SeoDescription, CanonicalUrl: row.CanonicalUrl, RobotsNoindex: row.RobotsNoindex, OgMediaId: row.OgMediaId,
            Links: previousLinks.Where(x => x.TargetType != "product").ToArray());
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
        if (!ContentRules.OptionalText(request.NoindexReason, 1_000)) return Fail<AdminArticle>("noindexReason");
        var oldNoindex = id is not null && row.RobotsNoindex;
        var cleanNoindexReason = ContentRules.Clean(request.NoindexReason);
        if (request.RobotsNoindex && !oldNoindex && cleanNoindexReason is null)
            return Fail<AdminArticle>("noindexReason");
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
        if (request.RobotsNoindex && !oldNoindex && cleanNoindexReason is not null)
        {
            // BR-SEO-23: protect free-text noindex reason via DataProtection so PII is never stored in plaintext audit JSON.
            db.AuditLogs.Add(new AuditLog
            {
                Id = Guid.CreateVersion7(),
                EntityType = "content.articles",
                EntityId = row.Id,
                Action = "state_change",
                ActorType = actor.ActorType,
                ActorId = actor.ActorId,
                OccurredAt = Now,
                CorrelationId = actor.CorrelationId,
                Changes = JsonSerializer.Serialize(new
                {
                    robots_noindex = new { before = oldNoindex, after = true },
                    reason = protection.CreateProtector("teapremium.content.noindex-reason.v1").Protect(cleanNoindexReason),
                    reason_format = "data_protection_v1"
                })
            });
        }
        await ReplaceLinks(row.Id, links, token);
        await db.SaveChangesAsync(token);
        if (row.Status == "published")
        {
            if (previousSlug != row.Slug) await routing.Change(ArticlePrefix + previousSlug, ArticlePrefix + row.Slug, token);
            await InvalidateArticleAsync(previousSlug, row.Slug, oldCategory, row.CategoryId, previousLinks, links, token);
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
        if (transition != ContentTransition.SubmitReview)
            await InvalidateArticleAsync(row.Slug, row.Slug, row.CategoryId, row.CategoryId, links, links, token);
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

    private async Task<Error?> LandingPublicationErrorAsync(LandingPage row, int introWords, LandingPageFilter filter, CancellationToken ct)
    {
        List<string> fields = [];
        if (!ContentRules.RequiredText(row.Title, 300)) fields.Add("title");
        if (!ContentRules.RequiredText(row.H1, 300)) fields.Add("h1");
        if (!ContentRules.Slug(row.Slug)) fields.Add("slug");
        if (introWords < MinimumLandingIntroWords) fields.Add("introJson");
        if (!HasAnyFilterCriterion(filter)) fields.Add("filter");
        if (row.CoverMediaId is Guid cover && !await media.ExistsAsync(cover, ct)) fields.Add("coverMediaId");
        return fields.Count == 0 ? null : ContentRules.Publication(fields);
    }

    private static bool HasAnyFilterCriterion(LandingPageFilter filter) =>
        filter.CategoryIds is { Length: > 0 }
        || filter.ProductTypeIds is { Length: > 0 }
        || filter.MaterialIds is { Length: > 0 }
        || filter.ArtisanIds is { Length: > 0 }
        || filter.Attributes is { Length: > 0 }
        || filter.PriceMin.HasValue
        || filter.PriceMax.HasValue
        || filter.InStockOnly;

    private async Task<LandingPageFilter?> ValidateLandingFilterAsync(LandingPageFilter? filter, CancellationToken ct)
    {
        if (filter is null) return null;
        if (!ValidGuidList(filter.CategoryIds, out var categories)
            || !ValidGuidList(filter.ProductTypeIds, out var types)
            || !ValidGuidList(filter.MaterialIds, out var materials)
            || !ValidGuidList(filter.ArtisanIds, out var artisans))
            return null;

        if (filter.PriceMin is < 0 or > 10_000_000_000L || filter.PriceMax is < 0 or > 10_000_000_000L
            || (filter.PriceMin.HasValue && filter.PriceMax.HasValue && filter.PriceMin > filter.PriceMax))
            return null;

        if (categories.Length > 0 && await db.Set<Category>().CountAsync(x => categories.Contains(x.Id), ct) != categories.Length) return null;
        if (types.Length > 0 && await db.Set<ProductType>().CountAsync(x => types.Contains(x.Id), ct) != types.Length) return null;
        if (materials.Length > 0 && await db.Set<Material>().CountAsync(x => materials.Contains(x.Id), ct) != materials.Length) return null;
        if (artisans.Length > 0 && await db.Set<Artisan>().CountAsync(x => artisans.Contains(x.Id), ct) != artisans.Length) return null;

        var attributes = filter.Attributes ?? [];
        if (attributes.Length > 20) return null;
        HashSet<string> seenCodes = new(StringComparer.Ordinal);
        List<LandingPageAttributeFilter> normalizedAttributes = [];
        if (attributes.Length > 0)
        {
            foreach (var attr in attributes)
            {
                if (attr is null || !CatalogRules.ValidReferenceCode(attr.Code) || !seenCodes.Add(attr.Code))
                    return null;
                var hasOptions = attr.OptionCodes is { Length: > 0 };
                var hasRange = attr.Min.HasValue || attr.Max.HasValue;
                if (hasOptions == hasRange) return null;
                if (attr.Min.HasValue && attr.Max.HasValue && attr.Min > attr.Max) return null;
                if (hasOptions)
                {
                    if (attr.OptionCodes!.Length > 50) return null;
                    HashSet<string> seenOptions = new(StringComparer.Ordinal);
                    foreach (var code in attr.OptionCodes)
                        if (!CatalogRules.ValidOptionCode(code) || !seenOptions.Add(code))
                            return null;
                }
            }

            var codes = seenCodes.ToArray();
            var definitions = await (
                from definition in db.Set<AttributeDefinition>().AsNoTracking()
                where definition.IsActive && definition.IsVisible && definition.IsFilterable
                    && codes.Contains(definition.Code)
                    && (types.Length == 0 || types.Contains(definition.ProductTypeId))
                select new
                {
                    definition.Id,
                    definition.Code,
                    definition.Scope,
                    definition.DataType,
                    definition.Unit,
                    Options = db.Set<AttributeOption>().AsNoTracking()
                        .Where(o => o.AttributeId == definition.Id && o.IsActive)
                        .Select(o => o.Code).ToArray()
                }).AsSingleQuery().ToListAsync(ct);

            foreach (var attr in attributes)
            {
                var matches = definitions.Where(x => x.Code == attr.Code).ToArray();
                if (matches.Length == 0 || matches.Select(x => (x.Scope, x.DataType, x.Unit)).Distinct().Count() != 1)
                    return null;
                var dataType = matches[0].DataType;
                if (attr.OptionCodes is { Length: > 0 })
                {
                    if (dataType != "option") return null;
                    var validOptions = matches.SelectMany(x => x.Options).ToHashSet(StringComparer.Ordinal);
                    if (attr.OptionCodes.Any(code => !validOptions.Contains(code))) return null;
                    normalizedAttributes.Add(new(attr.Code, attr.OptionCodes, null, null));
                }
                else
                {
                    if (dataType != "number") return null;
                    normalizedAttributes.Add(new(attr.Code, null, attr.Min, attr.Max));
                }
            }
        }

        return new LandingPageFilter(
            categories.Length == 0 ? null : categories,
            types.Length == 0 ? null : types,
            materials.Length == 0 ? null : materials,
            artisans.Length == 0 ? null : artisans,
            normalizedAttributes.Count == 0 ? null : [.. normalizedAttributes],
            filter.PriceMin,
            filter.PriceMax,
            filter.InStockOnly);
    }

    private static bool ValidGuidList(Guid[]? values, out Guid[] normalized)
    {
        normalized = [];
        if (values is null || values.Length == 0) return true;
        if (values.Length > 50) return false;
        HashSet<Guid> seen = [];
        foreach (var value in values)
            if (value == Guid.Empty || !seen.Add(value)) return false;
        normalized = values;
        return true;
    }

    private async Task<string> DefaultLandingArchiveTargetAsync(LandingPageFilter filter, CancellationToken ct)
    {
        if (filter.CategoryIds is [var catId])
        {
            var visible = db.Set<Category>().AsNoTracking().Where(c => c.Status == "visible");
            var roots = visible.Where(c => c.ParentId == null).Select(c => c.Id);
            var children = visible.Where(c => c.ParentId != null && roots.Contains(c.ParentId.Value)).Select(c => c.Id);
            var category = await visible
                .Where(c => c.Id == catId && (c.ParentId == null || roots.Contains(c.ParentId.Value) || children.Contains(c.ParentId.Value)))
                .Select(c => c.Slug).SingleOrDefaultAsync(ct);
            if (category is not null && await routing.IsLivePublicPathAsync("/danh-muc/" + category, protect: true, ct))
                return "/danh-muc/" + category;
        }
        if (filter.MaterialIds is [var matId])
        {
            var material = await db.Set<Material>().AsNoTracking()
                .Where(m => m.Id == matId && m.Status == "published")
                .Select(m => m.Slug).SingleOrDefaultAsync(ct);
            if (material is not null && await routing.IsLivePublicPathAsync("/chat-lieu/" + material, protect: true, ct))
                return "/chat-lieu/" + material;
        }
        return "/";
    }

    private async Task InvalidateAuthorAsync(Guid authorId, string previousSlug, string currentSlug, CancellationToken ct)
    {
        var articleSlugs = await db.Set<Article>().AsNoTracking()
            .Where(x => x.AuthorId == authorId && x.Status == "published")
            .Select(x => x.Slug).ToArrayAsync(ct);
        List<string> tags = ["author:" + previousSlug, "author:" + currentSlug, "authors", "sitemap"];
        foreach (var slug in articleSlugs) tags.Add("article:" + slug);
        routing.Invalidate(tags);
    }

    private async Task InvalidateLandingAsync(string previousSlug, string currentSlug, LandingPageFilter? previousFilter,
        LandingPageFilter currentFilter, CancellationToken ct)
    {
        var categoryIds = (previousFilter?.CategoryIds ?? []).Concat(currentFilter.CategoryIds ?? []).Distinct().ToArray();
        var materialIds = (previousFilter?.MaterialIds ?? []).Concat(currentFilter.MaterialIds ?? []).Distinct().ToArray();
        var categorySlugs = categoryIds.Length == 0
            ? []
            : await db.Set<Category>().AsNoTracking().Where(x => categoryIds.Contains(x.Id)).Select(x => x.Slug).ToArrayAsync(ct);
        var materialSlugs = materialIds.Length == 0
            ? []
            : await db.Set<Material>().AsNoTracking().Where(x => materialIds.Contains(x.Id)).Select(x => x.Slug).ToArrayAsync(ct);
        List<string> tags = ["landing:" + previousSlug, "landing:" + currentSlug, "landing-pages", "sitemap"];
        foreach (var slug in categorySlugs) tags.Add("category:" + slug);
        foreach (var slug in materialSlugs) tags.Add("material:" + slug);
        routing.Invalidate(tags);
    }

    private async Task<SanitizedHtmlContent?> SanitizeHtmlAsync(string html, CancellationToken ct)
    {
        SanitizedHtmlContent sanitized;
        try { sanitized = richText.SanitizeHtml(html); }
        catch (ArgumentException) { return null; }
        if (sanitized.HasInvalidImages) return null;
        return await media.CanonicalUrlsExistAsync(sanitized.Images, ct) ? sanitized : null;
    }

    internal static LandingPageFilter DeserializeFilter(string json) =>
        JsonSerializer.Deserialize<LandingPageFilter>(json, Json) ?? new LandingPageFilter();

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

    private async Task InvalidateArticleAsync(string previous, string current, Guid? oldCategory, Guid? newCategory,
        ArticleReference[] previousLinks, ArticleReference[] currentLinks, CancellationToken ct)
    {
        List<string> tags = ["article:" + previous, "article:" + current, "articles", "sitemap"];
        var articleCategoryIds = new[] { oldCategory, newCategory }.OfType<Guid>().Distinct().ToArray();
        if (articleCategoryIds.Length > 0)
        {
            foreach (var categoryId in articleCategoryIds) tags.Add("article-category:" + categoryId);
            var articleCategorySlugs = await db.Set<ArticleCategory>().AsNoTracking()
                .Where(x => articleCategoryIds.Contains(x.Id))
                .Select(x => x.Slug).ToArrayAsync(ct);
            foreach (var slug in articleCategorySlugs) tags.Add("article-category:" + slug);
        }

        var combinedLinks = previousLinks.Concat(currentLinks).Distinct().ToArray();
        var productIds = combinedLinks.Where(x => x.TargetType == "product").Select(x => x.TargetId).Distinct().ToArray();
        var materialIds = combinedLinks.Where(x => x.TargetType == "material").Select(x => x.TargetId).Distinct().ToArray();
        var artisanIds = combinedLinks.Where(x => x.TargetType == "artisan").Select(x => x.TargetId).Distinct().ToArray();
        var categoryIds = combinedLinks.Where(x => x.TargetType == "category").Select(x => x.TargetId).Distinct().ToArray();

        if (productIds.Length > 0)
            foreach (var slug in await db.Set<Product>().AsNoTracking().Where(x => productIds.Contains(x.Id)).Select(x => x.Slug).ToArrayAsync(ct))
                tags.Add("product:" + slug);
        if (materialIds.Length > 0)
            foreach (var slug in await db.Set<Material>().AsNoTracking().Where(x => materialIds.Contains(x.Id)).Select(x => x.Slug).ToArrayAsync(ct))
                tags.Add("material:" + slug);
        if (artisanIds.Length > 0)
            foreach (var slug in await db.Set<Artisan>().AsNoTracking().Where(x => artisanIds.Contains(x.Id)).Select(x => x.Slug).ToArrayAsync(ct))
                tags.Add("artisan:" + slug);
        if (categoryIds.Length > 0)
            foreach (var slug in await db.Set<Category>().AsNoTracking().Where(x => categoryIds.Contains(x.Id)).Select(x => x.Slug).ToArrayAsync(ct))
                tags.Add("category:" + slug);

        routing.Invalidate(tags);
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

    internal static LandingPageWarning[] WarningsForCount(int count) => count < MinimumLandingProducts
        ? [new LandingPageWarning("landing_below_minimum_products", "filter",
            "Trang chủ đề có ít hơn 4 sản phẩm khớp nên sẽ tự đặt noindex và chưa đưa vào sitemap.", count, MinimumLandingProducts)]
        : [];
}
