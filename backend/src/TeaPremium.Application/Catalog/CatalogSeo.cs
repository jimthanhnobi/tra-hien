using System.Globalization;
using System.Text.RegularExpressions;

namespace TeaPremium.Application.Catalog;

// Approved BR-SEO-31/32/35; fallbacks never mutate stored explicit metadata.
public static partial class CatalogSeo
{
    public static string Normalize(string value) => Whitespace().Replace(value, " ").Trim();
    public static string TrimWords(string value, int limit)
    {
        var normalized = Normalize(value);
        // Measured once: counting again after every word took most of the time of the Merchant feed (5,000 characters).
        var characters = StringInfo.ParseCombiningCharacters(normalized);
        if (characters.Length <= limit) return normalized;
        var end = normalized.LastIndexOf(' ', characters[limit]);
        // A first word that is already too long is kept whole.
        if (end < 0) end = normalized.IndexOf(' ', StringComparison.Ordinal);
        return end < 0 ? normalized : normalized[..end];
    }
    public static (string Title, string Description) Resolve(CatalogEntry entry, TeaPremium.Domain.Catalog.CatalogKind kind, string plain, string? brand)
    {
        var title = kind switch
        {
            TeaPremium.Domain.Catalog.CatalogKind.Material => entry.Name + ": đặc điểm, cách chọn và tác phẩm",
            TeaPremium.Domain.Catalog.CatalogKind.Artisan => "Nghệ nhân " + entry.Name,
            _ => entry.Name
        };
        if (!string.IsNullOrWhiteSpace(brand))
        {
            var withBrand = Normalize(title + " | " + brand);
            if (StringInfo.ParseCombiningCharacters(withBrand).Length <= 60) title = withBrand;
        }
        title = string.IsNullOrWhiteSpace(entry.SeoTitle) ? TrimWords(title, 60) : entry.SeoTitle;
        var description = kind == TeaPremium.Domain.Catalog.CatalogKind.Material && !string.IsNullOrWhiteSpace(entry.Summary) ? entry.Summary : plain;
        if (string.IsNullOrWhiteSpace(description)) description = kind switch
        {
            TeaPremium.Domain.Catalog.CatalogKind.Material => "Thông tin về chất liệu " + entry.Name + ".",
            TeaPremium.Domain.Catalog.CatalogKind.Artisan => "Thông tin về nghệ nhân " + entry.Name + ".",
            _ => "Thông tin về " + entry.Name + "."
        };
        return (title, string.IsNullOrWhiteSpace(entry.SeoDescription) ? TrimWords(description, 160) : entry.SeoDescription);
    }
    [GeneratedRegex("\\s+", RegexOptions.CultureInvariant)] private static partial Regex Whitespace();
}
