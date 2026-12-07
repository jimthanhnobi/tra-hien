namespace TeaPremium.IntegrationTests.OpenApi;

public sealed class OpenApiMarketingContractTests
{
    [Fact]
    public async Task MarketingTrackingLinkEndpointsPublishStrictSchemasWithoutPii()
    {
        using var document = await OpenApiContractFixture.GetDocumentAsync();
        var paths = document.RootElement.GetProperty("paths");
        var schemas = document.RootElement.GetProperty("components").GetProperty("schemas");

        var listPath = paths.GetProperty("/api/v1/admin/tracking-links");
        Assert.True(listPath.TryGetProperty("get", out _));
        var postOp = listPath.GetProperty("post");
        Assert.Equal("#/components/schemas/CreateTrackingLinkRequest", postOp.GetProperty("requestBody")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());

        var itemPath = paths.GetProperty("/api/v1/admin/tracking-links/{id}");
        Assert.True(itemPath.TryGetProperty("get", out _));
        Assert.True(itemPath.TryGetProperty("patch", out _));
        Assert.True(itemPath.TryGetProperty("delete", out _));

        var clickPath = paths.GetProperty("/api/v1/store/links/{code}/click");
        var clickPost = clickPath.GetProperty("post");
        Assert.Equal("#/components/schemas/StoreLinkClickRequest", clickPost.GetProperty("requestBody")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        var clickResponses = clickPost.GetProperty("responses");
        foreach (var status in new[] { "200", "400", "401", "403", "413", "415", "429" })
        {
            Assert.True(clickResponses.TryGetProperty(status, out _), $"Missing status {status} on store click endpoint.");
        }

        var createSchema = schemas.GetProperty("CreateTrackingLinkRequest");
        Assert.False(createSchema.GetProperty("additionalProperties").GetBoolean());
        Assert.Equal(["targetPath"], createSchema.GetProperty("required").EnumerateArray().Select(x => x.GetString()!).ToArray());

        var updateSchema = schemas.GetProperty("UpdateTrackingLinkRequest");
        Assert.False(updateSchema.GetProperty("additionalProperties").GetBoolean());

        var viewSchema = schemas.GetProperty("TrackingLinkView");
        Assert.False(viewSchema.GetProperty("additionalProperties").GetBoolean());
        var viewProps = viewSchema.GetProperty("properties");
        foreach (var forbidden in new[] { "customerId", "phone", "phoneE164", "email", "fullName", "zaloName", "ip", "ipAddress" })
        {
            Assert.False(viewProps.TryGetProperty(forbidden, out _), $"TrackingLinkView must not leak {forbidden}.");
        }

        var clickReqSchema = schemas.GetProperty("StoreLinkClickRequest");
        Assert.False(clickReqSchema.GetProperty("additionalProperties").GetBoolean());
        var clickResSchema = schemas.GetProperty("StoreLinkClickResponse");
        Assert.False(clickResSchema.GetProperty("additionalProperties").GetBoolean());
    }
}
