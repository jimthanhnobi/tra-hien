using System.Globalization;
using System.Text.RegularExpressions;
using TeaPremium.Application.Results;

namespace TeaPremium.Application.Seo;

public static class SeoPageTypes
{
    public const string Product = "product";
    public const string Category = "category";
    public const string Collection = "collection";
    public const string Landing = "landing";
    public const string Material = "material";
    public const string Artisan = "artisan";
    public const string Article = "article";
    public const string Author = "author";
    public const string Page = "page";

    public static readonly string[] All =
    [
        Product, Category, Collection, Landing, Material, Artisan, Article, Author, Page
    ];

    public static readonly string[] AuditFilterTypes =
    [
        Product, Category, Collection, Landing, Material, Artisan, Article, Author, Page, "redirect", "sitemap"
    ];

    public static bool IsValidPageType(string? value) =>
        value is not null && All.Contains(value, StringComparer.Ordinal);

    public static bool IsValidAuditType(string? value) =>
        value is not null && AuditFilterTypes.Contains(value, StringComparer.Ordinal);
}

public static class SeoAuditLevels
{
    public const string Error = "error";
    public const string Warning = "warning";

    public static bool IsValid(string? value) => value is Error or Warning;
}

public static class SeoAuditCodes
{
    // Error-level rules (BR-SEO-60)
    public const string MissingTitle = "missing_title";
    public const string MissingDescription = "missing_description";
    public const string DuplicateTitle = "duplicate_title";
    public const string MissingH1 = "missing_h1";
    public const string MissingCoverAlt = "missing_cover_alt";
    public const string RedirectChain = "redirect_chain";
    public const string RedirectLoop = "redirect_loop";
    public const string SitemapStatusConflict = "sitemap_status_conflict";
    public const string CorePageUnexpectedNoindex = "core_page_unexpected_noindex";

    // Warning-level rules (BR-SEO-60)
    public const string ThinDescriptionNoindex = "thin_description_noindex";
    public const string DuplicateDescription = "duplicate_description";
    public const string DuplicateFocusKeyword = "duplicate_focus_keyword";
    public const string TitleLengthOutOfRange = "title_length_out_of_range";
    public const string DescriptionLengthOutOfRange = "description_length_out_of_range";
    public const string FewProductImages = "few_product_images";
    public const string CoverImageTooSmall = "cover_image_too_small";
    public const string OrphanPage = "orphan_page";
    public const string LandingBelowMinimumProducts = "landing_below_minimum_products";
    public const string SoldUniqueExpiringSoon = "sold_unique_expiring_soon";
    public const string ManualNoindex = "manual_noindex";
    public const string DuplicateMetaDescription = "duplicate_meta_description";
    public const string ContentBelowRecommendedWords = "content_below_recommended_words";
    public const string MissingProductCareGuide = "missing_product_care_guide";
    public const string MissingProductMaterial = "missing_product_material";
    public const string MissingProductArtisan = "missing_product_artisan";
    public const string MissingFocusKeyword = "missing_focus_keyword";
    public const string RedirectTargetNotPublic = "redirect_target_not_public";

    public static string Label(string code) => code switch
    {
        MissingTitle => "Thiếu tiêu đề trang",
        MissingDescription => "Thiếu mô tả meta",
        DuplicateTitle => "Trùng tiêu đề trang",
        MissingH1 => "Thiếu tiêu đề H1",
        MissingCoverAlt => "Ảnh bìa thiếu ALT",
        RedirectChain => "Chuỗi chuyển hướng (>1 bước)",
        RedirectLoop => "Vòng lặp chuyển hướng",
        SitemapStatusConflict => "Xung đột trạng thái sitemap",
        CorePageUnexpectedNoindex => "Trang cốt lõi bị noindex bất thường",
        ThinDescriptionNoindex => "Mô tả sản phẩm mỏng (<150 từ, đang noindex)",
        DuplicateDescription => "Trùng mô tả sản phẩm (>0,8)",
        DuplicateFocusKeyword => "Trùng từ khóa chính (ăn thịt từ khóa)",
        TitleLengthOutOfRange => "Độ dài tiêu đề ngoài khuyến nghị (10–60 ký tự)",
        DescriptionLengthOutOfRange => "Độ dài mô tả ngoài khuyến nghị (50–160 ký tự)",
        FewProductImages => "Sản phẩm có ít hơn 3 ảnh",
        CoverImageTooSmall => "Ảnh bìa cạnh ngắn dưới 500 px",
        OrphanPage => "Trang mồ côi (thiếu liên kết nội bộ)",
        LandingBelowMinimumProducts => "Trang chủ đề dưới 4 sản phẩm khớp",
        SoldUniqueExpiringSoon => "Hàng độc bản đã bán sắp hết hạn giữ (<=30 ngày)",
        ManualNoindex => "Trang đang bật noindex thủ công",
        DuplicateMetaDescription => "Trùng mô tả meta giữa nhiều trang",
        ContentBelowRecommendedWords => "Nội dung dưới mức khuyến nghị (400 từ)",
        MissingProductCareGuide => "Sản phẩm thiếu hướng dẫn sử dụng và bảo quản",
        MissingProductMaterial => "Sản phẩm chưa gắn chất liệu đã xuất bản",
        MissingProductArtisan => "Sản phẩm chưa gắn nghệ nhân đã xuất bản",
        MissingFocusKeyword => "Thiếu từ khóa chính (focus keyword)",
        RedirectTargetNotPublic => "Chuyển hướng tới trang không công khai",
        _ => code
    };
}

public sealed record SeoAuditIssue(
    string Level,
    string Code,
    string EntityType,
    Guid? EntityId,
    string Path,
    string Title,
    string Message,
    string? Detail = null);

public sealed record SeoAuditSummary(
    int TotalErrors,
    int TotalWarnings,
    int AuditedPages,
    IReadOnlyDictionary<string, int> ErrorsByCode,
    IReadOnlyDictionary<string, int> WarningsByCode);

public sealed record SeoAuditReport(
    DateTimeOffset RanAt,
    bool SiteIndexable,
    SeoAuditSummary Summary,
    IReadOnlyList<SeoAuditIssue> Items);

public sealed record SeoSerpPreview(
    string Title,
    string Description,
    string UrlPath,
    int TitleLength,
    int DescriptionLength);

public sealed record SeoOgPreview(
    string Title,
    string Description,
    string UrlPath,
    string? ImageUrl,
    string? ImageAlt,
    string OgType);

public sealed record SeoPageCheckResult(
    string EntityType,
    Guid EntityId,
    string Path,
    string Status,
    bool Indexable,
    int Score,
    string Grade,
    SeoSerpPreview SerpPreview,
    SeoOgPreview OgPreview,
    IReadOnlyList<SeoAuditIssue> Issues);

public sealed record NotFoundLogEntry(
    string Path,
    long Hits,
    long BotHits,
    string? LastReferrerHost,
    DateTime FirstSeenAt,
    DateTime LastSeenAt,
    bool Resolved);

public sealed record NotFoundLogList(
    IReadOnlyList<NotFoundLogEntry> Items,
    int Page,
    int PageSize,
    int TotalItems);

public sealed record ResolveNotFoundResponse(
    string Path,
    bool Resolved,
    string? RedirectTargetPath);

public interface ISeoAuditService
{
    /// <summary>The last finished audit, or null when none ran since the start. Reading it never starts one.</summary>
    SeoAuditReport? LatestReport { get; }
    Task<Result<SeoAuditReport>> GetAuditAsync(string? level, string? type, CancellationToken ct);
    Task<SeoAuditReport> RunAuditAsync(CancellationToken ct);
    Task<Result<SeoPageCheckResult>> CheckPageAsync(string type, Guid id, CancellationToken ct);
}

public interface INotFoundLogService
{
    Task<Result<bool>> RecordAsync(string path, string? referrerHost, bool isBot, CancellationToken ct);
    Task<Result<NotFoundLogList>> ListAsync(bool? resolved, int page, int pageSize, CancellationToken ct);
    Task<Result<ResolveNotFoundResponse>> ResolveAsync(string path, string? targetPath, CancellationToken ct);
}

public static class SeoAuditScoring
{
    public const int ErrorPenalty = 20;
    public const int WarningPenalty = 8;

    public static int ComputeScore(IEnumerable<SeoAuditIssue> issues)
    {
        var score = 100;
        foreach (var issue in issues)
        {
            score -= issue.Level == SeoAuditLevels.Error ? ErrorPenalty : WarningPenalty;
        }
        return Math.Clamp(score, 0, 100);
    }

    public static string ComputeGrade(int score) => score switch
    {
        >= 85 => "good",
        >= 60 => "needs_improvement",
        _ => "poor"
    };

    public static int TextElementLength(string? value) =>
        string.IsNullOrEmpty(value) ? 0 : StringInfo.ParseCombiningCharacters(value).Length;
}

public sealed record SeoMetaDescriptionCandidate(
    string EntityType,
    Guid EntityId,
    string Path,
    string DisplayName,
    bool IsIndexable,
    string EffectiveDescription);

public static class SeoAuditRules
{
    public const int MinRecommendedTaxonomyWords = 400;

    public static IReadOnlyList<SeoAuditIssue> FindDuplicateMetaDescriptions(
        IEnumerable<SeoMetaDescriptionCandidate> candidates)
    {
        var issues = new List<SeoAuditIssue>();
        var scope = candidates
            .Where(p => p.IsIndexable)
            .Select(p => (Page: p, Normalized: TeaPremium.Application.Catalog.CatalogSeo.Normalize(p.EffectiveDescription)))
            .Where(x => !string.IsNullOrWhiteSpace(x.Normalized))
            .ToArray();

        foreach (var group in scope.GroupBy(x => x.Normalized.ToLowerInvariant(), StringComparer.Ordinal))
        {
            var members = group.Select(x => x.Page).ToArray();
            if (members.Length < 2) continue;
            foreach (var member in members)
            {
                var peers = members
                    .Where(other => !(other.EntityType == member.EntityType && other.EntityId == member.EntityId))
                    .Select(other => other.Path)
                    .Take(3);
                issues.Add(new SeoAuditIssue(
                    SeoAuditLevels.Warning,
                    SeoAuditCodes.DuplicateMetaDescription,
                    member.EntityType,
                    member.EntityId,
                    member.Path,
                    member.DisplayName,
                    $"Trùng mô tả meta với {members.Length - 1} trang khác.",
                    "Trùng với: " + string.Join(", ", peers)));
            }
        }

        return issues;
    }

    public static string FormatCapacity(decimal value, string? unit)
    {
        var normalizedUnit = string.IsNullOrWhiteSpace(unit) ? "ml" : unit.Trim();
        return value.ToString("0.####", CultureInfo.InvariantCulture) + normalizedUnit;
    }

    public static string ResolveProductTitle(
        string? seoTitle,
        string name,
        string? materialName,
        string? capacityText,
        string? brand)
    {
        if (!string.IsNullOrWhiteSpace(seoTitle))
        {
            return seoTitle.Trim();
        }

        var core = string.IsNullOrWhiteSpace(name) ? "" : name.Trim();
        if (string.IsNullOrEmpty(core)) return "";
        var details = new[] { materialName?.Trim(), capacityText?.Trim() }
            .Where(x => !string.IsNullOrWhiteSpace(x))
            .ToArray();
        if (details.Length > 0)
        {
            core = $"{core} – {string.Join(" ", details)}";
        }
        return AppendBrandIfFits(core, brand);
    }

    public static string AppendBrandIfFits(string core, string? brand)
    {
        var normalizedCore = TeaPremium.Application.Catalog.CatalogSeo.Normalize(core);
        if (!string.IsNullOrWhiteSpace(brand))
        {
            var cleanBrand = TeaPremium.Application.Catalog.CatalogSeo.Normalize(brand);
            if (!string.IsNullOrEmpty(cleanBrand)
                && !normalizedCore.Contains(cleanBrand, StringComparison.OrdinalIgnoreCase))
            {
                var withBrand = TeaPremium.Application.Catalog.CatalogSeo.Normalize($"{normalizedCore} | {cleanBrand}");
                if (SeoAuditScoring.TextElementLength(withBrand) <= 60)
                {
                    return withBrand;
                }
            }
        }
        return TeaPremium.Application.Catalog.CatalogSeo.TrimWords(normalizedCore, 60);
    }
}

public static partial class NotFoundRules
{
    public const int MaxUnresolvedRows = 10_000;
    public const int MaxPathLength = 240;
    public const int MaxReferrerHostLength = 253;

    private static readonly string[] IgnoredPrefixes =
    [
        "/_next",
        "/api",
        "/health",
        "/admin"
    ];

    private static readonly string[] IgnoredExtensions =
    [
        ".ico", ".png", ".jpg", ".jpeg", ".webp", ".avif", ".svg", ".gif",
        ".css", ".js", ".mjs", ".map",
        ".woff", ".woff2", ".ttf", ".eot",
        ".txt", ".xml", ".json"
    ];

    private static readonly string[] ScannerTokens =
    [
        "wp-login", "wp-admin", "wp-content", "wp-includes",
        ".php", ".env", ".git", "xmlrpc", "phpmyadmin", "adminer",
        "cgi-bin", "boaform", ".well-known"
    ];

    public static bool TryNormalizePath(string? raw, out string normalized)
    {
        normalized = "";
        if (string.IsNullOrWhiteSpace(raw))
        {
            return false;
        }

        var trimmed = raw.Trim();
        if (trimmed.Length > MaxPathLength
            || trimmed[0] != '/'
            || trimmed.Contains('?')
            || trimmed.Contains('#')
            || trimmed.Contains('\\')
            || trimmed.Contains('\0')
            || trimmed.Any(char.IsControl)
            || trimmed.Any(char.IsWhiteSpace))
        {
            return false;
        }

        // Collapse repeated slashes and lowercase; trim trailing slash except root "/".
        var collapsed = MultiSlash().Replace(trimmed, "/").ToLowerInvariant();
        if (collapsed.Length > 1 && collapsed.EndsWith('/'))
        {
            collapsed = collapsed.TrimEnd('/');
        }

        if (collapsed.Length == 0 || collapsed.Length > MaxPathLength)
        {
            return false;
        }

        // Reject dot traversal segments.
        foreach (var seg in collapsed.Split('/', StringSplitOptions.RemoveEmptyEntries))
        {
            if (seg is "." or "..")
            {
                return false;
            }
        }

        normalized = collapsed;
        return true;
    }

    public static bool ShouldIgnorePath(string normalizedPath)
    {
        if (string.IsNullOrEmpty(normalizedPath) || normalizedPath == "/")
        {
            return true;
        }

        foreach (var prefix in IgnoredPrefixes)
        {
            if (normalizedPath.Equals(prefix, StringComparison.Ordinal)
                || normalizedPath.StartsWith(prefix + "/", StringComparison.Ordinal))
            {
                return true;
            }
        }

        foreach (var token in ScannerTokens)
        {
            if (normalizedPath.Contains(token, StringComparison.Ordinal))
            {
                return true;
            }
        }

        var lastSlash = normalizedPath.LastIndexOf('/');
        var lastSegment = lastSlash >= 0 ? normalizedPath[(lastSlash + 1)..] : normalizedPath;
        foreach (var ext in IgnoredExtensions)
        {
            if (lastSegment.EndsWith(ext, StringComparison.Ordinal))
            {
                return true;
            }
        }

        return false;
    }

    public static string? NormalizeReferrerHost(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return null;
        }

        var trimmed = raw.Trim().ToLowerInvariant();
        if (trimmed.Length > MaxReferrerHostLength
            || trimmed.Any(c => char.IsControl(c) || char.IsWhiteSpace(c))
            || trimmed.Contains('/')
            || trimmed.Contains(':')
            || trimmed.Contains('@')
            || trimmed.Contains('?')
            || trimmed.Contains('#')
            || trimmed.Contains('\\')
            || trimmed is "localhost" or "127.0.0.1" or "::1"
            || !HostPattern().IsMatch(trimmed))
        {
            return null;
        }

        return trimmed;
    }

    [GeneratedRegex("/+", RegexOptions.CultureInvariant)]
    private static partial Regex MultiSlash();

    [GeneratedRegex("^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$", RegexOptions.CultureInvariant)]
    private static partial Regex HostPattern();
}
