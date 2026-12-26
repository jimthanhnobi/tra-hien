using System.Globalization;
using System.Text.RegularExpressions;
using TeaPremium.Domain.Catalog;

namespace TeaPremium.Application.Catalog;

// BR-CAT-14 (owner-approved 24/12/2026): the base SKU is read from the product name so staff can recall it,
// e.g. "Ấm tử sa Phúc Vận Biển Cổ – Đoạn Nê 275ml" -> ATS-PHUCVAN-BC-DN-275.
public static partial class ProductSkuName
{
    public const int MaxStemLength = 32; // Leaves room for clash numbers and variant suffixes inside the 40-character SKU.
    public const int MaxClashNumber = 999;

    /// <summary>Returns null when the name has no usable Latin word; the caller then falls back to a number.</summary>
    public static string? Stem(ProductReference reference, ProductData product)
    {
        var name = product.Name.Normalize();
        var words = NameWords(CapacityText().Replace(name, " "), reference.TypeName, reference.MaterialName);
        if (words.Length == 0) return null;
        var tail = Tail(reference, product);
        var head = string.Concat(words.Take(2));
        var initials = string.Concat(words.Skip(2).Select(x => char.IsAsciiDigit(x[0]) ? x : x[..1]));
        var budget = MaxStemLength - reference.Prefix!.Length - 1 - tail.Length;
        // Only very long names reach the limit; keep the memorable leading words and shorten the initials first.
        head = head[..Math.Min(head.Length, budget)];
        initials = initials[..Math.Min(initials.Length, Math.Max(0, budget - head.Length - 1))];
        return reference.Prefix + "-" + head + (initials.Length == 0 ? "" : "-" + initials) + tail;
    }

    /// <summary>Clay code and capacity, each omitted when unknown.</summary>
    public static string Tail(ProductReference reference, ProductData product)
        => (product.MaterialId is null ? "" : "-" + reference.MaterialCode) + (Capacity(reference, product) is { } ml ? "-" + ml : "");

    public static string Numbered(string stem, int attempt)
        => attempt == 1 ? stem : stem + "-" + attempt.ToString(CultureInfo.InvariantCulture);

    private static string? Capacity(ProductReference reference, ProductData product)
    {
        // Several sizes share one base; each extra variant then carries its own size in the suffix.
        if (product.Variants.Count > 1) return null;
        var id = reference.Attributes.FirstOrDefault(x => x.Code == "capacity_ml")?.Id;
        var value = product.Variants.SelectMany(x => x.Attributes).Concat(product.Attributes)
            .FirstOrDefault(x => x.AttributeId == id)?.ValueNumber;
        if (value is null && CapacityText().Match(product.Name.Normalize()) is { Success: true } match)
            value = decimal.Parse(match.Groups[1].Value.Replace(',', '.'), CultureInfo.InvariantCulture);
        return value is > 0 and < 100_000 ? Math.Round(value.Value).ToString(CultureInfo.InvariantCulture) : null;
    }

    private static string[] NameWords(string name, string typeName, string? materialName)
    {
        // Each dash-separated part is read on its own because a slug keeps only 80 characters.
        var words = StripType(DashText().Split(name).SelectMany(Words).ToArray(), typeName);
        // The catalog writes "<tên> – <đất>"; the clay has its own part of the code.
        var material = Words(materialName ?? "");
        // Names often shorten a long clay: "Trầm Hương Nê" for "Vân Vụ Trầm Hương Nê". One shared word is not enough.
        for (var skip = 0; skip < material.Length && (skip == 0 || material.Length - skip > 1); skip++)
            if (words.Length > material.Length - skip && words.AsSpan().EndsWith(material.AsSpan(skip)))
                return words[..^(material.Length - skip)];
        return words;
    }

    private static string[] StripType(string[] words, string typeName)
    {
        // "Bộ ly/bình rượu" or "Phụ kiện: kẹp, lọc" name several things; any of them may open a product name.
        var type = typeName.Split('/', ',', ':').Select(Words).Where(x => x.Length > 0)
            .SelectMany(x => new[] { x, x[..1] }).OrderByDescending(x => x.Length)
            .FirstOrDefault(x => words.AsSpan().StartsWith(x));
        var rest = type is null ? words : words[type.Length..];
        if (type is { Length: 1 } && rest is ["TU", "SA", ..]) rest = rest[2..];
        return rest.Length == 0 ? words : rest;
    }

    private static string[] Words(string text) => TaxonomyRules.Slug(text).ToUpperInvariant().Split('-', StringSplitOptions.RemoveEmptyEntries);

    [GeneratedRegex(@"(?<![\p{L}\d])(\d{1,5}(?:[.,]\d{1,2})?)\s*ml(?!\p{L})", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)] private static partial Regex CapacityText();
    [GeneratedRegex(@"\s+[–—-]\s+", RegexOptions.CultureInvariant)] private static partial Regex DashText();
}
