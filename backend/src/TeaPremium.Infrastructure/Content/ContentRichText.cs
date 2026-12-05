using System.Text.Json;
using AngleSharp.Html.Parser;
using TeaPremium.Infrastructure.Catalog;

namespace TeaPremium.Infrastructure.Content;

public sealed record ContentPart(string? Html, Guid? ProductId);
public sealed record RenderedContent(string Html, string Text, int Words, Guid[] Products, string[] Images);
public sealed record SanitizedHtmlContent(string Html, string Text, int Words, string[] Images, bool HasInvalidImages);

public sealed class ContentRichText(CatalogContentSanitizer renderer)
{
    private const string CardBoundary = "<!--product-card-->";
    private const string EmptyDocument = """{"type":"doc","content":[]}""";
    private static readonly JsonElement Empty = JsonSerializer.Deserialize<JsonElement>(EmptyDocument);

    public SanitizedHtmlContent SanitizeHtml(string html)
    {
        var parser = new HtmlParser();
        var raw = parser.ParseDocument("<!doctype html><html><body>" + html + "</body></html>");
        foreach (var node in raw.QuerySelectorAll("script,style,template,noscript")) node.Remove();
        var rawImages = raw.QuerySelectorAll("img").Select(img => img.GetAttribute("src")).ToArray();

        var clean = renderer.Sanitize(null, html);
        var sanitized = parser.ParseDocument("<!doctype html><html><body>" + clean.Html + "</body></html>");
        var keptImages = sanitized.QuerySelectorAll("img").Select(img => img.GetAttribute("src") ?? "").ToArray();
        var hasInvalidImages = rawImages.Length != keptImages.Length
            || keptImages.Any(src => string.IsNullOrWhiteSpace(src) || src.Contains('?') || src.Contains('#'));
        return new(clean.Html, clean.Text, clean.Words, keptImages.Distinct(StringComparer.Ordinal).ToArray(), hasInvalidImages);
    }

    public (string Text, int Words) PlainText(string html)
    {
        var result = renderer.Sanitize(null, html);
        return (result.Text, result.Words);
    }

    public RenderedContent Render(JsonElement json, bool article)
    {
        if (json.ValueKind == JsonValueKind.Undefined) json = Empty;
        if (json.GetRawText().Length > 250_000) throw Invalid();

        var budget = 4_000;
        HashSet<string> images = new(StringComparer.Ordinal);
        ValidateNode(json, "root", article, 0, ref budget, images);
        List<string> html = [];
        List<string> text = [];
        List<JsonElement> blocks = [];
        List<Guid> products = [];

        foreach (var node in Children(json))
        {
            if (Type(node) != "productCard")
            {
                blocks.Add(node);
                continue;
            }
            Flush();
            products.Add(ProductId(node));
        }
        Flush();
        var plain = string.Join(' ', text.Where(x => x.Length > 0));
        return new(string.Join(CardBoundary, html), plain, plain.Split(' ', StringSplitOptions.RemoveEmptyEntries).Length, [.. products], [.. images]);

        void Flush()
        {
            var part = renderer.SanitizeContent(JsonSerializer.Serialize(new { type = "doc", content = blocks }));
            html.Add(part.Html);
            text.Add(part.Text);
            blocks.Clear();
        }
    }

    public static ContentPart[] Parts(string html, string json)
    {
        using var doc = JsonDocument.Parse(json);
        var products = Children(doc.RootElement).Where(x => Type(x) == "productCard").Select(ProductId).ToArray();
        var parts = html.Split(CardBoundary, StringSplitOptions.None);
        if (parts.Length != products.Length + 1) throw new InvalidOperationException("Rich content boundaries are inconsistent.");
        List<ContentPart> result = [];
        for (var i = 0; i < parts.Length; i++)
        {
            if (parts[i].Length > 0) result.Add(new(parts[i], null));
            if (i < products.Length) result.Add(new(null, products[i]));
        }
        return [.. result];
    }

    private static void ValidateNode(JsonElement node, string parent, bool article, int depth, ref int budget, HashSet<string> images)
    {
        if (--budget < 0 || depth > 24) throw Invalid();
        Fields(node, "type", "attrs", "content", "text", "marks");
        var type = Type(node);
        if (!AllowedChild(parent, type, article)) throw Invalid();
        var attrs = Field(node, "attrs");
        var children = Children(node);
        var literal = Field(node, "text");
        var marks = Field(node, "marks");

        if (type == "text")
        {
            Fields(node, "type", "text", "marks");
            if (literal.ValueKind != JsonValueKind.String || string.IsNullOrEmpty(literal.GetString()) || literal.GetString()!.Contains((char)0)) throw Invalid();
            HashSet<string> seen = new(StringComparer.Ordinal);
            foreach (var mark in Array(marks))
            {
                var markType = Type(mark);
                if (!seen.Add(markType)) throw Invalid();
                if (markType == "link")
                {
                    Fields(mark, "type", "attrs");
                    var link = Field(mark, "attrs");
                    Fields(link, "href", "target", "rel");
                    TextAttribute(link, "href", 2048, required: true);
                    TextAttribute(link, "target", 20);
                    TextAttribute(link, "rel", 100);
                }
                else
                {
                    Fields(mark, "type");
                    if (markType is not ("bold" or "italic")) throw Invalid();
                }
            }
            return;
        }
        if (literal.ValueKind != JsonValueKind.Undefined || marks.ValueKind != JsonValueKind.Undefined) throw Invalid();

        switch (type)
        {
            case "heading":
                Fields(attrs, "level");
                NumberAttribute(attrs, "level", 2, 4, required: true);
                break;
            case "orderedList":
                OptionalFields(attrs, "start");
                NumberAttribute(attrs, "start", 1, 1);
                break;
            case "image":
                Fields(attrs, "src", "alt", "width", "height");
                TextAttribute(attrs, "src", 2048, required: true);
                images.Add(Field(attrs, "src").GetString()!);
                TextAttribute(attrs, "alt", 125);
                NumberAttribute(attrs, "width", 1, 8192);
                NumberAttribute(attrs, "height", 1, 8192);
                break;
            case "tableCell":
            case "tableHeader":
                OptionalFields(attrs, "colspan", "rowspan", "colwidth");
                NumberAttribute(attrs, "colspan", 1, 1);
                NumberAttribute(attrs, "rowspan", 1, 1);
                if (Field(attrs, "colwidth").ValueKind is not (JsonValueKind.Undefined or JsonValueKind.Null)) throw Invalid();
                break;
            case "productCard":
                Fields(attrs, "productId");
                _ = ProductId(node);
                break;
            default:
                OptionalFields(attrs);
                break;
        }

        if (type is "listItem" && (children.Length == 0 || Type(children[0]) != "paragraph")) throw Invalid();
        if (type is ("table" or "tableRow" or "tableCell" or "tableHeader" or "bulletList" or "orderedList" or "blockquote") && children.Length == 0) throw Invalid();
        foreach (var child in children) ValidateNode(child, type, article, depth + 1, ref budget, images);
    }

    private static bool AllowedChild(string parent, string child, bool article) => parent switch
    {
        "root" => child == "doc",
        "doc" => Block(child) || (article && child == "productCard"),
        "listItem" or "blockquote" or "tableCell" or "tableHeader" => Block(child),
        "figure" => child is "image" or "figcaption",
        "figcaption" => Inline(child) || child == "paragraph",
        "heading" or "paragraph" => Inline(child),
        "orderedList" or "bulletList" => child == "listItem",
        "table" => child == "tableRow",
        "tableRow" => child is "tableCell" or "tableHeader",
        _ => false
    };

    private static bool Block(string node) => node is "paragraph" or "heading" or "bulletList" or "orderedList" or "blockquote" or "table" or "figure" or "image";
    private static bool Inline(string node) => node is "text" or "hardBreak";
    private static string Type(JsonElement value) => Field(value, "type") is { ValueKind: JsonValueKind.String } field
        ? field.GetString()! : throw Invalid();
    private static JsonElement Field(JsonElement value, string name) =>
        value.ValueKind == JsonValueKind.Object && value.TryGetProperty(name, out var field) ? field : default;
    private static JsonElement[] Children(JsonElement value) => Array(Field(value, "content"));
    private static JsonElement[] Array(JsonElement value) => value.ValueKind switch
    {
        JsonValueKind.Undefined => [],
        JsonValueKind.Array => value.EnumerateArray().ToArray(),
        _ => throw Invalid()
    };

    private static Guid ProductId(JsonElement node) =>
        Field(Field(node, "attrs"), "productId") is { ValueKind: JsonValueKind.String } id && id.TryGetGuid(out var guid) && guid != Guid.Empty
            ? guid : throw Invalid();

    private static void Fields(JsonElement value, params string[] allowed)
    {
        if (value.ValueKind != JsonValueKind.Object) throw Invalid();
        HashSet<string> seen = new(StringComparer.Ordinal);
        foreach (var field in value.EnumerateObject())
            if (!allowed.Contains(field.Name) || !seen.Add(field.Name)) throw Invalid();
    }

    private static void OptionalFields(JsonElement value, params string[] allowed)
    {
        if (value.ValueKind is not (JsonValueKind.Undefined or JsonValueKind.Null)) Fields(value, allowed);
    }

    private static void TextAttribute(JsonElement value, string name, int max, bool required = false)
    {
        var field = Field(value, name);
        if (!required && field.ValueKind is (JsonValueKind.Undefined or JsonValueKind.Null)) return;
        if (field.ValueKind != JsonValueKind.String || (field.GetString()!.Length > max || field.GetString()!.Contains((char)0))) throw Invalid();
    }

    private static void NumberAttribute(JsonElement value, string name, int min, int max, bool required = false)
    {
        var field = Field(value, name);
        if (!required && field.ValueKind is (JsonValueKind.Undefined or JsonValueKind.Null)) return;
        if (field.ValueKind != JsonValueKind.Number || !field.TryGetInt32(out var number) || number < min || number > max) throw Invalid();
    }

    private static ArgumentException Invalid() => new("Invalid Content Tiptap document.");
}
