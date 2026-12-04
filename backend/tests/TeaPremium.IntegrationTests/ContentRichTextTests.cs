using System.Text.Json;
using TeaPremium.Infrastructure.Catalog;
using TeaPremium.Infrastructure.Content;
using TeaPremium.Infrastructure.Media;

namespace TeaPremium.IntegrationTests;

public sealed class ContentRichTextTests
{
    private static readonly ContentRichText Renderer = new(new CatalogContentSanitizer(new MediaStorageOptions
    {
        PublicBaseUrl = "https://media.fixture.invalid"
    }));

    [Fact]
    public void BrCnt02EscapesLiteralAndSanitizesFormattingAndExternalLinks()
    {
        var output = Render("""
{"type":"doc","content":[{"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"Tiêu đề"}]},
{"type":"paragraph","content":[{"type":"text","text":"Ảnh <x> & trà","marks":[{"type":"bold"},{"type":"link","attrs":{"href":"https://example.invalid/"}}]}]},
{"type":"image","attrs":{"src":"https://media.fixture.invalid/content/sample.webp","alt":"Ảnh trà","width":600,"height":400}}]}
""");
        Assert.Contains("<h2>Tiêu đề</h2>", output.Html, StringComparison.Ordinal);
        Assert.Contains("&lt;x&gt; &amp; trà", output.Html, StringComparison.Ordinal);
        Assert.Contains("rel=\"noopener nofollow\"", output.Html, StringComparison.Ordinal);
        Assert.Contains("https://media.fixture.invalid/content/sample.webp", output.Html, StringComparison.Ordinal);
        Assert.Contains("width=\"600\"", output.Html, StringComparison.Ordinal);
        Assert.Contains("height=\"400\"", output.Html, StringComparison.Ordinal);
        Assert.Equal(6, output.Words);
    }

    [Theory]
    [InlineData("""{"type":"doc","content":[{"type":"script"}]}""")]
    [InlineData("""{"type":"doc","content":[{"type":"heading","attrs":{"level":1}}]}""")]
    [InlineData("""{"type":"doc","content":[{"type":"image","attrs":{"src":"https://private.fixture.invalid/asset"}}]}""")]
    [InlineData("""{"type":"doc","content":[{"type":"image","attrs":{"src":"https://media.fixture.invalid/evidence/private"}}]}""")]
    [InlineData("""{"type":"doc","content":[{"type":"paragraph","attrs":{"style":"invalid"}}]}""")]
    [InlineData("""{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"link","marks":[{"type":"link","attrs":{"href":"javascript:void(0)"}}]}]}]}""")]
    [InlineData("""{"type":"doc","type":"doc","content":[]}""")]
    [InlineData("""{"type":"doc","content":[{"type":"text","text":"inline at root"}]}""")]
    [InlineData("""{"type":"doc","content":[{"type":"productCard","attrs":{"productId":"00000000-0000-0000-0000-000000000001"}}]}""")]
    public void BrCnt02RejectsInvalidOrUnapprovedDocumentStructure(string source) =>
        Assert.Throws<ArgumentException>(() => Render(source));

    private static RenderedContent Render(string source) => Renderer.Render(JsonSerializer.Deserialize<JsonElement>(source), false);
}
