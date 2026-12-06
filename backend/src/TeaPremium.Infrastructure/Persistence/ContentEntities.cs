using TeaPremium.Domain;

namespace TeaPremium.Infrastructure.Persistence;

[Audited]
public sealed class ArticleCategory
{
    public Guid Id { get; set; }
    public string Slug { get; set; } = "";
    public string Name { get; set; } = "";
    public string? Description { get; set; }
    public int SortOrder { get; set; }
    public uint Version { get; set; }
}

[Audited]
public sealed class ContentAuthor
{
    public Guid Id { get; set; }
    public Guid? StaffId { get; set; }
    public string Slug { get; set; } = "";
    public string Name { get; set; } = "";
    public string? JobTitle { get; set; }
    public string? BioHtml { get; set; }
    public Guid? AvatarMediaId { get; set; }
    public string Status { get; set; } = "draft";
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
    public uint Version { get; set; }
}

[Audited]
public sealed class Article
{
    public Guid Id { get; set; }
    public string Slug { get; set; } = "";
    public string Title { get; set; } = "";
    public string? Excerpt { get; set; }
    public string ContentJson { get; set; } = "";
    public string ContentHtml { get; set; } = "";
    public Guid? CoverMediaId { get; set; }
    public string? CoverAlt { get; set; }
    public Guid? CategoryId { get; set; }
    public Guid AuthorId { get; set; }
    public Guid CreatedByStaffId { get; set; }
    public string Status { get; set; } = "draft";
    public DateTime? PublishedAt { get; set; }
    public string? FocusKeyword { get; set; }
    public string SearchText { get; set; } = "";
    public string? SeoTitle { get; set; }
    public string? SeoDescription { get; set; }
    public string? CanonicalUrl { get; set; }
    public bool RobotsNoindex { get; set; }
    public Guid? OgMediaId { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
    public uint Version { get; set; }
}

public sealed class ArticleLink
{
    public Guid ArticleId { get; set; }
    public string TargetType { get; set; } = "";
    public Guid TargetId { get; set; }
    public int SortOrder { get; set; }
}

[Audited]
public sealed class ContentPage
{
    public Guid Id { get; set; }
    public string Slug { get; set; } = "";
    public string Kind { get; set; } = "custom";
    public string Title { get; set; } = "";
    public string ContentJson { get; set; } = "";
    public string ContentHtml { get; set; } = "";
    public string Status { get; set; } = "draft";
    public string? SeoTitle { get; set; }
    public string? SeoDescription { get; set; }
    public Guid? UpdatedBy { get; set; }
    public DateTime UpdatedAt { get; set; }
    public uint Version { get; set; }
}

[Audited]
public sealed class LandingPage
{
    public Guid Id { get; set; }
    public string Slug { get; set; } = "";
    public string Title { get; set; } = "";
    public string H1 { get; set; } = "";
    public string IntroJson { get; set; } = "";
    public string IntroHtml { get; set; } = "";
    public string? BodyJson { get; set; }
    public string? BodyHtml { get; set; }
    public string Filter { get; set; } = "{}";
    public Guid? CoverMediaId { get; set; }
    public string Status { get; set; } = "draft";
    public DateTime? PublishedAt { get; set; }
    public string? FocusKeyword { get; set; }
    public string? SeoTitle { get; set; }
    public string? SeoDescription { get; set; }
    public bool RobotsNoindex { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
    public uint Version { get; set; }
}

public sealed class NotFoundLog
{
    public string Path { get; set; } = "";
    public long Hits { get; set; }
    public long BotHits { get; set; }
    public string? LastReferrerHost { get; set; }
    public DateTime FirstSeenAt { get; set; }
    public DateTime LastSeenAt { get; set; }
    public bool Resolved { get; set; }
}
