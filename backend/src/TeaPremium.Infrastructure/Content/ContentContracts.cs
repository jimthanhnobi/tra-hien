using System.Text.Json;
using System.Text.Json.Serialization;

namespace TeaPremium.Infrastructure.Content;

public sealed record ContentList<T>(T[] Items, int Page, int PageSize, int TotalItems);
public sealed record NamedContent(Guid Id, string Name, string Slug, string RowVersion, string? Status,
    string? Description = null, int? SortOrder = null);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record NamedContentRequest(string? Name = null, string? Slug = null, string? RowVersion = null,
    string? Description = null, int? SortOrder = null);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ContentVersionRequest(string RowVersion);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ArticleReference(string TargetType, Guid TargetId);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ArticleRequest(string? Slug, string? Title, JsonElement ContentJson, Guid AuthorId, string? RowVersion = null,
    string? Excerpt = null, Guid? CategoryId = null, Guid? CoverMediaId = null, string? CoverAlt = null, string? FocusKeyword = null,
    string? SeoTitle = null, string? SeoDescription = null, string? CanonicalUrl = null, bool RobotsNoindex = false,
    Guid? OgMediaId = null, ArticleReference[]? Links = null);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record PageRequest(string? Slug, string? Title, JsonElement ContentJson, string? Kind = null,
    string? RowVersion = null, string? SeoTitle = null, string? SeoDescription = null);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ArticlePatch(string RowVersion, string? Slug = null, string? Title = null, JsonElement? ContentJson = null,
    Guid? AuthorId = null, string? Excerpt = null, Guid? CategoryId = null, Guid? CoverMediaId = null, string? CoverAlt = null,
    string? FocusKeyword = null, string? SeoTitle = null, string? SeoDescription = null, string? CanonicalUrl = null,
    bool? RobotsNoindex = null, Guid? OgMediaId = null, ArticleReference[]? Links = null);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record PagePatch(string RowVersion, string? Slug = null, string? Title = null, JsonElement? ContentJson = null,
    string? Kind = null, string? SeoTitle = null, string? SeoDescription = null);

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
public sealed record StoreArticleSummary(string Slug, string Title, string? Excerpt, DateTime PublishedAt,
    PublicByline Author, PublicArticleCategory? Category);
public sealed record StoreArticle(StoreArticleSummary Article, ContentPart[] Parts, string? CoverUrl, string? CoverAlt,
    string? SeoTitle, string? SeoDescription, string? CanonicalUrl, bool RobotsNoindex, string? OgUrl, DateTime UpdatedAt);
public sealed record StoreContentPage(string Slug, string Title, string Kind, string ContentHtml, string? SeoTitle,
    string? SeoDescription, DateTime UpdatedAt);
public sealed record RedirectEntry(string SourcePath, string TargetPath, DateTime CreatedAt, long HitCount);
public sealed record RedirectLocation(string TargetPath);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record RedirectRequest(string SourcePath, string TargetPath);

public enum ContentTransition { SubmitReview, Publish, Archive }
