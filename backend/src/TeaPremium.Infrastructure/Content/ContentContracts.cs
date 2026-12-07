using System.Text.Json;
using System.Text.Json.Serialization;
using TeaPremium.Application.Catalog;

namespace TeaPremium.Infrastructure.Content;

public sealed record ContentList<T>(T[] Items, int Page, int PageSize, int TotalItems);
public sealed record NamedContent(Guid Id, string Name, string Slug, string RowVersion, string? Status,
    string? Description = null, int? SortOrder = null);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record NamedContentRequest(string? Name = null, string? Slug = null, string? RowVersion = null,
    string? Description = null, int? SortOrder = null);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AuthorRequest(string? Name = null, string? Slug = null, string? JobTitle = null,
    string? BioHtml = null, Guid? AvatarMediaId = null, Guid? StaffId = null);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AuthorPatch(string RowVersion, string? Name = null, string? Slug = null, string? JobTitle = null,
    string? BioHtml = null, Guid? AvatarMediaId = null, Guid? StaffId = null);

public sealed record AdminAuthor(Guid Id, string Name, string Slug, string RowVersion, string Status,
    string? JobTitle = null, string? BioHtml = null, Guid? AvatarMediaId = null, Guid? StaffId = null);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ContentVersionRequest(string RowVersion);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record LandingPageArchiveRequest(string RowVersion, string? RedirectTo = null);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ArticleReference(string TargetType, Guid TargetId);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ArticleRequest(string? Slug, string? Title, JsonElement ContentJson, Guid AuthorId, string? RowVersion = null,
    string? Excerpt = null, Guid? CategoryId = null, Guid? CoverMediaId = null, string? CoverAlt = null, string? FocusKeyword = null,
    string? SeoTitle = null, string? SeoDescription = null, string? CanonicalUrl = null, bool RobotsNoindex = false,
    Guid? OgMediaId = null, ArticleReference[]? Links = null, string? NoindexReason = null);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record PageRequest(string? Slug, string? Title, JsonElement ContentJson, string? Kind = null,
    string? RowVersion = null, string? SeoTitle = null, string? SeoDescription = null);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ArticlePatch(string RowVersion, string? Slug = null, string? Title = null, JsonElement? ContentJson = null,
    Guid? AuthorId = null, string? Excerpt = null, Guid? CategoryId = null, Guid? CoverMediaId = null, string? CoverAlt = null,
    string? FocusKeyword = null, string? SeoTitle = null, string? SeoDescription = null, string? CanonicalUrl = null,
    bool? RobotsNoindex = null, Guid? OgMediaId = null, ArticleReference[]? Links = null, string? NoindexReason = null);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record PagePatch(string RowVersion, string? Slug = null, string? Title = null, JsonElement? ContentJson = null,
    string? Kind = null, string? SeoTitle = null, string? SeoDescription = null);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record LandingPageRequest(string? Slug, string? Title, string? H1, JsonElement IntroJson,
    LandingPageFilter? Filter, JsonElement? BodyJson = null, Guid? CoverMediaId = null, string? FocusKeyword = null,
    string? SeoTitle = null, string? SeoDescription = null, bool RobotsNoindex = false);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record LandingPagePatch(string RowVersion, string? Slug = null, string? Title = null, string? H1 = null,
    JsonElement? IntroJson = null, JsonElement? BodyJson = null, LandingPageFilter? Filter = null, Guid? CoverMediaId = null,
    string? FocusKeyword = null, string? SeoTitle = null, string? SeoDescription = null, bool? RobotsNoindex = null);

public sealed record LandingPageWarning(string Code, string Field, string Message, int ActualCount, int MinimumCount);
public sealed record LandingPageSummary(Guid Id, string Slug, string Title, string H1, string Status, DateTime? PublishedAt,
    bool RobotsNoindex, string RowVersion);
public sealed record AdminLandingPage(LandingPageSummary LandingPage, JsonElement IntroJson, string IntroHtml, int IntroWordCount,
    JsonElement? BodyJson, string? BodyHtml, LandingPageFilter Filter, Guid? CoverMediaId, string? FocusKeyword,
    string? SeoTitle, string? SeoDescription, int MatchingProductCount, bool Indexable, bool BelowMinimumProducts,
    LandingPageWarning[] Warnings);

public sealed record ArticleSummary(Guid Id, string Slug, string Title, string? Excerpt, string Status,
    DateTime? PublishedAt, Guid AuthorId, Guid? CategoryId, string RowVersion);
public sealed record ContentPageSummary(Guid Id, string Slug, string Title, string Kind, string Status, string RowVersion);
public sealed record AdminArticle(ArticleSummary Article, JsonElement ContentJson, ContentPart[] Parts, Guid? CoverMediaId,
    string? CoverAlt, string? FocusKeyword, string? SeoTitle, string? SeoDescription, string? CanonicalUrl,
    bool RobotsNoindex, Guid? OgMediaId, ArticleReference[] Links);
public sealed record AdminContentPage(ContentPageSummary Page, JsonElement ContentJson, string ContentHtml,
    string? SeoTitle, string? SeoDescription);

public sealed record PublicByline(string Name, string Slug);
public sealed record PublicArticleCategory(string Name, string Slug);
public sealed record StoreArticleCategory(string Slug, string Name, string? Description);
public sealed record StoreArticleSummary(string Slug, string Title, string? Excerpt, DateTime PublishedAt,
    PublicByline Author, PublicArticleCategory? Category);
public sealed record StoreArticleList(StoreArticleSummary[] Items, int Page, int PageSize, int TotalItems,
    StoreArticleCategory? Category = null);
public sealed record StoreArticle(StoreArticleSummary Article, ContentPart[] Parts, string? CoverUrl, string? CoverAlt,
    string? SeoTitle, string? SeoDescription, string? CanonicalUrl, bool RobotsNoindex, string? OgUrl, DateTime UpdatedAt,
    bool Indexable, StoreEmbeddedProductCard[] EmbeddedProducts);
public sealed record StoreContentPage(string Slug, string Title, string Kind, string ContentHtml, string? SeoTitle,
    string? SeoDescription, DateTime UpdatedAt);
public sealed record StoreAuthorDetail(string Slug, string Name, string? JobTitle, string? BioHtml, StoreImage? Avatar,
    DateTime UpdatedAt, ContentList<StoreArticleSummary> Articles);
public sealed record StoreLandingPageSeo(string Title, string Description, bool Indexable);
public sealed record StoreLandingPageSummary(string Slug, string Title, string H1, StoreImage? Cover, bool Indexable,
    bool RobotsNoindex, int MatchingProductCount, bool BelowMinimumProducts);
public sealed record StoreLandingPage(string Slug, string Title, string H1, string IntroHtml, string? BodyHtml,
    StoreImage? Cover, bool Indexable, bool RobotsNoindex, int MatchingProductCount, bool BelowMinimumProducts,
    StoreLandingPageSeo Seo, DateTime UpdatedAt);
public sealed record RedirectEntry(string SourcePath, string TargetPath, DateTime CreatedAt, long HitCount);
public sealed record RedirectLocation(string TargetPath);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record RedirectRequest(string SourcePath, string TargetPath);

public enum ContentTransition { SubmitReview, Publish, Archive }
