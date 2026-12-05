namespace TeaPremium.IntegrationTests.OpenApi;

public sealed class OpenApiContentContractTests
{
    private static readonly string[] ExpectedContentAdminOperations =
    [
        "DELETE /api/v1/admin/redirects/{sourcePath}",
        "GET /api/v1/admin/article-categories",
        "GET /api/v1/admin/article-categories/{id}",
        "GET /api/v1/admin/articles",
        "GET /api/v1/admin/articles/{id}",
        "GET /api/v1/admin/articles/{id}/preview",
        "GET /api/v1/admin/authors",
        "GET /api/v1/admin/authors/{id}",
        "GET /api/v1/admin/landing-pages",
        "GET /api/v1/admin/landing-pages/{id}",
        "GET /api/v1/admin/landing-pages/{id}/preview-products",
        "GET /api/v1/admin/pages",
        "GET /api/v1/admin/pages/{id}",
        "GET /api/v1/admin/redirects",
        "PATCH /api/v1/admin/article-categories/{id}",
        "PATCH /api/v1/admin/articles/{id}",
        "PATCH /api/v1/admin/authors/{id}",
        "PATCH /api/v1/admin/landing-pages/{id}",
        "PATCH /api/v1/admin/pages/{id}",
        "POST /api/v1/admin/article-categories",
        "POST /api/v1/admin/articles",
        "POST /api/v1/admin/articles/{id}/archive",
        "POST /api/v1/admin/articles/{id}/publish",
        "POST /api/v1/admin/articles/{id}/submit-review",
        "POST /api/v1/admin/authors",
        "POST /api/v1/admin/authors/{id}/publish",
        "POST /api/v1/admin/landing-pages",
        "POST /api/v1/admin/landing-pages/{id}/archive",
        "POST /api/v1/admin/landing-pages/{id}/publish",
        "POST /api/v1/admin/pages",
        "POST /api/v1/admin/pages/{id}/publish",
        "POST /api/v1/admin/redirects"
    ];

    [Fact]
    public async Task ContentArticlePatchRequiresTypedArticlePatchBody()
    {
        using var document = await OpenApiContractFixture.GetDocumentAsync();
        var paths = document.RootElement.GetProperty("paths");
        var schemas = document.RootElement.GetProperty("components").GetProperty("schemas");

        var articlePatch = paths.GetProperty("/api/v1/admin/articles/{id}").GetProperty("patch").GetProperty("requestBody");
        Assert.True(articlePatch.GetProperty("required").GetBoolean());
        Assert.Equal("#/components/schemas/ArticlePatch", articlePatch.GetProperty("content").GetProperty("application/json")
            .GetProperty("schema").GetProperty("$ref").GetString());

        // BR-SEO-23: optional noindexReason exposed on both ArticleRequest and ArticlePatch.
        foreach (var schemaName in new[] { "ArticleRequest", "ArticlePatch" })
        {
            var schema = schemas.GetProperty(schemaName);
            var props = schema.GetProperty("properties");
            Assert.True(props.TryGetProperty("noindexReason", out _), schemaName + ".noindexReason");
            if (schema.TryGetProperty("required", out var required))
            {
                Assert.DoesNotContain(required.EnumerateArray(), x => x.GetString() == "noindexReason");
            }
        }
    }

    [Fact]
    public async Task ContentAdminPublishesExactOperationsIncludingLandingPagesAndAuthorProfiles()
    {
        using var document = await OpenApiContractFixture.GetDocumentAsync();
        var paths = document.RootElement.GetProperty("paths");
        var schemas = document.RootElement.GetProperty("components").GetProperty("schemas");

        var contentOps = OpenApiContractFixture.CollectOperations(paths)
            .Where(op =>
                op.Contains(" /api/v1/admin/articles", StringComparison.Ordinal)
                || op.Contains(" /api/v1/admin/article-categories", StringComparison.Ordinal)
                || op.Contains(" /api/v1/admin/authors", StringComparison.Ordinal)
                || op.Contains(" /api/v1/admin/landing-pages", StringComparison.Ordinal)
                || op.Contains(" /api/v1/admin/pages", StringComparison.Ordinal)
                || op.Contains(" /api/v1/admin/redirects", StringComparison.Ordinal))
            .ToArray();
        Assert.Equal(ExpectedContentAdminOperations, contentOps);

        AssertTypedBody(paths, "/api/v1/admin/authors", "post", "AuthorRequest");
        AssertTypedBody(paths, "/api/v1/admin/authors/{id}", "patch", "AuthorPatch");
        AssertTypedBody(paths, "/api/v1/admin/landing-pages", "post", "LandingPageRequest");
        AssertTypedBody(paths, "/api/v1/admin/landing-pages/{id}", "patch", "LandingPagePatch");
        AssertTypedBody(paths, "/api/v1/admin/landing-pages/{id}/publish", "post", "ContentVersionRequest");
        AssertTypedBody(paths, "/api/v1/admin/landing-pages/{id}/archive", "post", "LandingPageArchiveRequest");

        var previewResponse = paths.GetProperty("/api/v1/admin/landing-pages/{id}/preview-products")
            .GetProperty("get").GetProperty("responses").GetProperty("200")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString();
        Assert.Equal("#/components/schemas/StoreProductPage", previewResponse);

        var adminLandingProps = schemas.GetProperty("AdminLandingPage").GetProperty("properties");
        Assert.True(adminLandingProps.TryGetProperty("warnings", out _));
        Assert.True(adminLandingProps.TryGetProperty("matchingProductCount", out _));
        Assert.True(adminLandingProps.TryGetProperty("indexable", out _));
        Assert.True(adminLandingProps.TryGetProperty("belowMinimumProducts", out _));
        Assert.True(adminLandingProps.TryGetProperty("introWordCount", out _));
    }

    private static void AssertTypedBody(System.Text.Json.JsonElement paths, string path, string method, string schemaName)
    {
        var body = paths.GetProperty(path).GetProperty(method).GetProperty("requestBody");
        Assert.True(body.GetProperty("required").GetBoolean());
        Assert.Equal("#/components/schemas/" + schemaName, body.GetProperty("content").GetProperty("application/json")
            .GetProperty("schema").GetProperty("$ref").GetString());
    }
}
