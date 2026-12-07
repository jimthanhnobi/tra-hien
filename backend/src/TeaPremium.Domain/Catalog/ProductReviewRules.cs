using System.Globalization;
using System.Text;

namespace TeaPremium.Domain.Catalog;

public static class ProductReviewRules
{
    public const string StatusPending = "pending";
    public const string StatusApproved = "approved";
    public const string StatusRejected = "rejected";

    public const short MinRating = 1;
    public const short MaxRating = 5;

    public const int MinContentLength = 20;
    public const int MaxContentLength = 3000;

    public const int MinRejectReasonLength = 3;
    public const int MaxRejectReasonLength = 500;

    public const int MaxMediaCount = 3;
    public const long MaxMediaBytes = 5 * 1024 * 1024;
    public const string MediaPurpose = "review";
    public const int MaxUploadSessionsPerOrderLine = 12;

    public const string TokenProtectorPurpose = "TeaPremium.Reviews.RequestToken.v1";
    public static readonly TimeSpan TokenLifetime = TimeSpan.FromDays(60);
    public static readonly TimeSpan RequestEmailDelay = TimeSpan.FromDays(7);

    public const string AnonymizedDisplayName = "Khách hàng đã ẩn danh";

    public static readonly IReadOnlySet<string> Statuses = new HashSet<string>(StringComparer.Ordinal)
    {
        StatusPending,
        StatusApproved,
        StatusRejected
    };

    public static readonly IReadOnlySet<string> AllowedImageMimeTypes = new HashSet<string>(StringComparer.Ordinal)
    {
        "image/jpeg",
        "image/png",
        "image/webp",
        "image/avif"
    };

    public static bool IsValidStatus(string? status) =>
        status is not null && Statuses.Contains(status);

    public static bool IsAllowedMedia(string? mimeType, long byteSize) =>
        mimeType is not null
        && AllowedImageMimeTypes.Contains(mimeType)
        && byteSize > 0
        && byteSize <= MaxMediaBytes;

    /// <summary>
    /// BR-SEO-91: Abbreviate buyer name to avoid exposing full customer PII publicly (e.g. "Nguyễn Văn Tuấn" -> "Nguyễn T.", "Anh Tuấn" -> "Anh T.").
    /// Erased customers always receive "Khách hàng đã ẩn danh".
    /// </summary>
    public static string FormatDisplayName(string? rawName, bool isErased = false)
    {
        if (isErased)
        {
            return AnonymizedDisplayName;
        }

        if (string.IsNullOrWhiteSpace(rawName))
        {
            return "Khách hàng";
        }

        var cleaned = new StringBuilder(rawName.Length);
        foreach (var ch in rawName)
        {
            if (!char.IsControl(ch))
            {
                cleaned.Append(ch);
            }
        }

        var parts = cleaned.ToString()
            .Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

        if (parts.Length == 0)
        {
            return "Khách hàng";
        }

        if (parts.Length == 1)
        {
            var initial = ExtractLeadingLetter(parts[0]);
            return initial is null ? "Khách hàng" : $"Khách {initial}.";
        }

        var first = parts[0];
        if (first.Length > 24)
        {
            first = first[..24];
        }

        var lastInitial = ExtractLeadingLetter(parts[^1]);
        return lastInitial is null ? first : $"{first} {lastInitial}.";
    }

    private static string? ExtractLeadingLetter(string token)
    {
        foreach (var rune in token.EnumerateRunes())
        {
            if (Rune.IsLetterOrDigit(rune))
            {
                return Rune.ToUpper(rune, CultureInfo.InvariantCulture).ToString();
            }
        }

        return null;
    }
}
