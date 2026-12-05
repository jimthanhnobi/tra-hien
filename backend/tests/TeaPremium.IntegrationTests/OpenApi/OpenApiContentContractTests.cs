namespace TeaPremium.IntegrationTests.OpenApi;

public sealed class OpenApiContentContractTests
{
    [Fact]
    public async Task ContentArticlePatchRequiresTypedArticlePatchBody()
    {
        using var document = await OpenApiContractFixture.GetDocumentAsync();
        var paths = document.RootElement.GetProperty("paths");

        var articlePatch = paths.GetProperty("/api/v1/admin/articles/{id}").GetProperty("patch").GetProperty("requestBody");
        Assert.True(articlePatch.GetProperty("required").GetBoolean());
        Assert.Equal("#/components/schemas/ArticlePatch", articlePatch.GetProperty("content").GetProperty("application/json")
            .GetProperty("schema").GetProperty("$ref").GetString());
    }
}
