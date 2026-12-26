using System.Globalization;
using System.Text;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace TeaPremium.Application.Catalog;

/// <summary>Quantities follow the inventory permission: without inventory.write only <c>Availability</c> is told.</summary>
public sealed record VariantLookupItem(Guid VariantId, Guid ProductId, string Sku, string ProductName, string? VariantName,
    bool IsUniquePiece, string VariantStatus, string ProductStatus, string Availability,
    [property: JsonNumberHandling(JsonNumberHandling.Strict), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? OnHand = null,
    [property: JsonNumberHandling(JsonNumberHandling.Strict), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? Reserved = null,
    [property: JsonNumberHandling(JsonNumberHandling.Strict), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? Available = null);
/// <param name="Index">Position of the line in the request, from 0.</param>
/// <param name="Status">matched, choose (staff must pick one) or not_found.</param>
/// <param name="MatchedBy">qr, sku or name; null unless matched.</param>
/// <param name="Suggestions">At most five, only when Status is choose.</param>
/// <param name="SuggestionTotal">How many variants fit the line, also those not listed.</param>
public sealed record VariantLookupLine([property: JsonNumberHandling(JsonNumberHandling.Strict)] int Index, string Status, string? MatchedBy, VariantLookupItem? Match,
    IReadOnlyList<VariantLookupItem> Suggestions, [property: JsonNumberHandling(JsonNumberHandling.Strict)] int SuggestionTotal);
public sealed record VariantLookupResult(IReadOnlyList<VariantLookupLine> Lines);

public sealed record ProductLabel(Guid VariantId, Guid ProductId, string Sku, string ProductName, string? VariantName,
    string QrUrl, [property: JsonNumberHandling(JsonNumberHandling.Strict)] long? PriceVnd, string VariantStatus, string ProductStatus,
    [property: JsonNumberHandling(JsonNumberHandling.Strict), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? OnHand = null);
/// <param name="TestAddress">The labels must not go on goods: customers could not open them.</param>
/// <param name="MissingIds">Requested ids that do not exist, or products without an active variant.</param>
public sealed record ProductLabelSheet(string StoreBaseUrl, bool TestAddress, IReadOnlyList<ProductLabel> Labels, IReadOnlyList<Guid> MissingIds);

/// <summary>Where a customer who scanned a label goes. The SKU is null when that variant is no longer for sale.</summary>
public sealed record StoreQrTarget(string Slug, string? Sku);

public interface IVariantCodes
{
    /// <param name="quantities">Whether the reader may see stock numbers.</param>
    Task<VariantLookupResult> LookupAsync(IReadOnlyList<string> lines, bool quantities, CancellationToken ct);
    /// <summary>In the order asked for. A product gives its active variants; a variant asked for by id is given whatever its status.</summary>
    Task<(ProductLabel[] Labels, Guid[] MissingIds)> LabelsAsync(IReadOnlyList<Guid> productIds, IReadOnlyList<Guid> variantIds, string storeBaseUrl, bool quantities, CancellationToken ct);
    /// <summary>Null for an unknown variant and for a product that customers never saw, without telling them apart.</summary>
    Task<StoreQrTarget?> StoreTargetAsync(Guid variantId, CancellationToken ct);
}

public sealed record VariantLookupRow(Guid VariantId, Guid ProductId, string Sku, string ProductName, string? VariantName, string VariantStatus, string ProductStatus)
{
    internal bool Selling => ProductStatus == "active" && VariantStatus == "active";
}
public sealed record VariantLookupMatch(string? By, VariantLookupRow? Row, VariantLookupRow[] Suggestions, int Total)
{
    /// <summary>All goods the line names exactly, when they are several; empty for goods that are only close.</summary>
    internal VariantLookupRow[] Named { get; init; } = [];
}

/// <summary>
/// BR-INV-17: finds the variant each pasted line means. SKU, then exact name, then close names as suggestions only:
/// whenever two readings are possible the staff member chooses.
/// </summary>
public sealed partial class VariantMatcher
{
    public const int MaxLines = 500;
    public const int MaxLineLength = 1000;
    public const int MaxSuggestions = 5;
    private const int MaxWords = 30;
    private const double MinimumScore = 0.5;
    // One rare word, often just a number, must not outweigh a name that fits.
    private const double MaxWeight = 3;
    private const double UnknownWeight = 1;
    private static readonly VariantLookupMatch None = new(null, null, [], 0);

    private readonly VariantLookupRow[] _rows;
    private readonly Dictionary<Guid, VariantLookupRow> _byId;
    private readonly Dictionary<string, VariantLookupRow> _bySku = new(StringComparer.Ordinal);
    private readonly Dictionary<string, List<VariantLookupRow>> _byName = new(StringComparer.Ordinal);
    private readonly Dictionary<string, List<int>> _byWord = new(StringComparer.Ordinal);
    private readonly int[] _wordCounts;
    private readonly string[] _words;
    private readonly double[] _scores;
    private readonly Dictionary<string, VariantLookupMatch> _close = new(StringComparer.Ordinal);

    public VariantMatcher(IEnumerable<VariantLookupRow> rows)
    {
        _rows = rows.OrderBy(x => x.Sku, StringComparer.Ordinal).ToArray();
        _byId = _rows.ToDictionary(x => x.VariantId);
        _wordCounts = new int[_rows.Length];
        _scores = new double[_rows.Length];
        for (var i = 0; i < _rows.Length; i++)
        {
            var row = _rows[i];
            _bySku[row.Sku] = row;
            var name = Key(row.ProductName);
            Add(_byName, name, row);
            var full = row.VariantName is null ? name : Key(row.ProductName + " " + row.VariantName);
            if (full != name) Add(_byName, full, row);
            var words = Words(full).Concat(Words(Key(row.Sku))).ToHashSet(StringComparer.Ordinal);
            _wordCounts[i] = words.Count;
            foreach (var word in words) Add(_byWord, word, i);
        }
        _words = _byWord.Keys.Order(StringComparer.Ordinal).ToArray();
    }

    public VariantLookupMatch Match(string text)
    {
        var line = text.Trim().Trim('"').Trim();
        if (ProductQrCode.TryReadAddress(line, out var id, out var product))
            return _byId.GetValueOrDefault(id) is { } scanned && (product is null || product == scanned.ProductId) ? new("qr", scanned, [], 0) : None;
        if (line.Contains("://", StringComparison.Ordinal)) return line.Contains('\t', StringComparison.Ordinal) ? WithAddress(line) : None;
        return ReadUnmarked(line);
    }

    // A row of the shop's own Excel list ends with the QR address. It decides, unless the code or the name beside it means other goods.
    private VariantLookupMatch WithAddress(string line)
    {
        var cells = line.Split('\t').Select(x => x.Trim()).ToLookup(x => x.Contains("://", StringComparison.Ordinal));
        var labels = cells[true].Select(x => ProductQrCode.TryReadAddress(x, out var id, out var product) && _byId.GetValueOrDefault(id) is { } row
            && (product is null || product == row.ProductId) ? row : null).OfType<VariantLookupRow>().Distinct().ToArray();
        var beside = ReadUnmarked(string.Join('\t', cells[false]));
        if (labels.Length == 0) return beside;
        // A code written out in full is as certain as the address: when they name different goods the name cannot settle it.
        var coded = cells[false].Select(x => Sku(x.Trim('"').Trim())).OfType<VariantLookupRow>().Where(x => !labels.Contains(x)).ToArray();
        if (coded.Length > 0) return Choose(labels.Concat(coded));
        // So is a name shared by several goods, when those of the address are not among them.
        var named = beside.Row is null ? beside.Named : [beside.Row];
        if (labels.Length == 1 && (named.Length == 0 || named.Contains(labels[0]))) return new("qr", labels[0], [], 0);
        return Choose(labels.Concat(named), labels);
    }

    private VariantLookupMatch ReadUnmarked(string line)
    {
        var found = Read(line);
        if (found.Row is not null || ListMarker().Match(line) is not { Success: true } marker) return found;
        var unmarked = Read(line[marker.Length..]);
        return unmarked.Row is not null || found.Total == 0 ? unmarked : found;
    }

    private VariantLookupMatch Read(string line)
    {
        // A row copied from a spreadsheet: a cell with only a number is a quantity or a price, never a name.
        var cells = line.Split('\t').Select(x => x.Trim().Trim('"').Trim()).Where(x => x.Length > 0).ToArray();
        if (cells.Length > 1 && cells.Where(x => !NumberText().IsMatch(x)).ToArray() is { Length: > 0 } texts) cells = texts;
        if (cells.Length == 0) return None;

        var bySku = new HashSet<VariantLookupRow>();
        var rest = new List<string>();
        var unknownCode = false;
        foreach (var cell in cells)
        {
            if (Sku(cell) is { } row) { bySku.Add(row); continue; }
            var words = cell.Split([' ', ',', ';', '|', '(', ')', '[', ']'], StringSplitOptions.RemoveEmptyEntries);
            var codes = words.Where(x => x.Contains('-', StringComparison.Ordinal) && Sku(x) is not null).ToArray();
            foreach (var code in codes) bySku.Add(Sku(code)!);
            unknownCode |= words.Length == 1 && LooksLikeSku(cell);
            rest.Add(codes.Length == 0 ? cell : string.Join(' ', words.Except(codes, StringComparer.Ordinal)));
        }

        var full = _byName.GetValueOrDefault(Key(string.Join(' ', rest)));
        var named = full is not null ? [full] : rest.Select(x => _byName.GetValueOrDefault(Key(x))).OfType<List<VariantLookupRow>>().ToArray();
        if (bySku.Count == 1 && Array.TrueForAll(named, x => x.Contains(bySku.First()))) return new("sku", bySku.First(), [], 0);
        if (bySku.Count > 0) return Choose(bySku.Concat(named.SelectMany(x => x)));
        if (full is { Count: 1 } && !unknownCode) return new("name", full[0], [], 0);
        return named.Length > 0 ? Choose(named.SelectMany(x => x)) : Close(Key(string.Join(' ', cells)));
    }

    /// <param name="first">Always among the suggestions, however many goods share the name.</param>
    private static VariantLookupMatch Choose(IEnumerable<VariantLookupRow> rows, VariantLookupRow[]? first = null)
    {
        var all = rows.Distinct().OrderByDescending(x => first?.Contains(x) == true).ThenByDescending(x => x.Selling).ThenBy(x => x.Sku, StringComparer.Ordinal).ToArray();
        return new(null, null, all[..Math.Min(MaxSuggestions, all.Length)], all.Length) { Named = all };
    }

    // Shared words, the rare ones counting most. Never more than a suggestion, however close.
    private VariantLookupMatch Close(string key)
    {
        if (_close.TryGetValue(key, out var known)) return known;
        var total = 0d;
        var touched = new List<int>();
        foreach (var word in Words(key).Distinct(StringComparer.Ordinal).Take(MaxWords))
        {
            if (_byWord.TryGetValue(word, out var rows)) Score(rows, Weight(rows.Count));
            else if (Starting(word) is { Count: > 0 } longer) Score(longer, Weight(longer.Count));
            else total += UnknownWeight;
        }
        var fits = touched.Where(x => _scores[x] >= total * MinimumScore).ToArray();
        var best = fits.OrderByDescending(x => Math.Round(_scores[x], 6)).ThenByDescending(x => _rows[x].Selling).ThenBy(x => _wordCounts[x]).ThenBy(x => x)
            .Take(MaxSuggestions).Select(x => _rows[x]).ToArray();
        foreach (var row in touched) _scores[row] = 0;
        return _close[key] = best.Length == 0 ? None : new(null, null, best, fits.Length);

        double Weight(int rows) => Math.Min(MaxWeight, Math.Log(1 + (double)_rows.Length / rows));
        void Score(IEnumerable<int> rows, double weight)
        {
            total += weight;
            foreach (var row in rows)
            {
                if (_scores[row] == 0) touched.Add(row);
                _scores[row] += weight;
            }
        }
    }

    // A word still being typed, or a SKU cut short.
    private HashSet<int> Starting(string word)
    {
        var rows = new HashSet<int>();
        var at = Array.BinarySearch(_words, word, StringComparer.Ordinal);
        for (var i = at < 0 ? ~at : at; i < _words.Length && _words[i].StartsWith(word, StringComparison.Ordinal); i++) rows.UnionWith(_byWord[_words[i]]);
        return rows;
    }

    private VariantLookupRow? Sku(string text) => text.Length <= 40 ? _bySku.GetValueOrDefault(SkuText(text)) : null;
    private static bool LooksLikeSku(string text) => text.Contains('-', StringComparison.Ordinal) && ProductRules.ValidSku(SkuText(text));
    // Word processors turn a hyphen into a dash.
    private static string SkuText(string text) => DashText().Replace(text, "-").ToUpperInvariant();

    private static string[] Words(string key) => key.Split(' ', StringSplitOptions.RemoveEmptyEntries);

    /// <summary>Lower-case letters and digits without accents, one space between words.</summary>
    public static string Key(string text)
    {
        var key = new StringBuilder(text.Length);
        var gap = false;
        foreach (var c in text.Normalize(NormalizationForm.FormKD))
        {
            if (CharUnicodeInfo.GetUnicodeCategory(c) == UnicodeCategory.NonSpacingMark) continue;
            if (!char.IsLetterOrDigit(c)) { gap = key.Length > 0; continue; }
            if (gap) key.Append(' ');
            gap = false;
            key.Append(c is 'đ' or 'Đ' ? 'd' : char.ToLowerInvariant(c));
        }
        return key.ToString();
    }

    private static void Add<TKey, T>(Dictionary<TKey, List<T>> index, TKey key, T value) where TKey : notnull
    {
        if (index.TryGetValue(key, out var values)) values.Add(value);
        else index[key] = [value];
    }

    [GeneratedRegex(@"\A(?:[-*•+]|\d{1,3}[.)])\s+", RegexOptions.CultureInvariant)] private static partial Regex ListMarker();
    [GeneratedRegex(@"\A(?:(?:₫|vnđ|vnd|¥|￥|cny|rmb|\$)\s*\d[\d\s.,]*|[\d\s.,]+(?:đồng|đ|₫|vnđ|vnd|¥|￥|元|cny|rmb|tệ|\$|usd)?)\z", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)] private static partial Regex NumberText();
    [GeneratedRegex(@"[\u2010-\u2015\u2212]", RegexOptions.CultureInvariant)] private static partial Regex DashText();
}
