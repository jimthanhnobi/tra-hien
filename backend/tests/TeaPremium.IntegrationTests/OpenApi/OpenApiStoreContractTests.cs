namespace TeaPremium.IntegrationTests.OpenApi;

public sealed class OpenApiStoreContractTests
{
    private static readonly string[] PublicSettingsFields = ["paymentMethodsEnabled", "shippingFlatFeeVnd", "shippingFreeThresholdVnd", "site"];

    [Fact]
    public async Task StorePublishesSixteenReadOperationsAndPublicSchemas()
    {
        using var document = await OpenApiContractFixture.GetDocumentAsync();
        var paths = document.RootElement.GetProperty("paths");
        var schemas = document.RootElement.GetProperty("components").GetProperty("schemas");

        var store = paths.EnumerateObject().Where(p => p.Name.StartsWith("/api/v1/store/", StringComparison.Ordinal)).ToArray();
        Assert.Equal(16, store.Length);
        Assert.All(store, path => Assert.Equal("get", Assert.Single(path.Value.EnumerateObject()).Name));

        var settings = paths.GetProperty("/api/v1/store/settings").GetProperty("get");
        Assert.Equal("#/components/schemas/PublicSettings", settings.GetProperty("responses").GetProperty("200")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        Assert.Equal(PublicSettingsFields,
            schemas.GetProperty("PublicSettings").GetProperty("properties").EnumerateObject().Select(x => x.Name).Order().ToArray());

        Assert.True(paths.TryGetProperty("/api/v1/store/provinces", out var storeProvincesPath));
        Assert.True(storeProvincesPath.TryGetProperty("get", out _));
        Assert.True(paths.TryGetProperty("/api/v1/store/provinces/{code}/wards", out var storeWardsPath));
        Assert.True(storeWardsPath.TryGetProperty("get", out _));
        Assert.True(paths.GetProperty("/api/v1/store/redirects").TryGetProperty("get", out _));

        var parameters = paths.GetProperty("/api/v1/store/products").GetProperty("get")
            .GetProperty("parameters").EnumerateArray().ToDictionary(x => x.GetProperty("name").GetString()!);
        OpenApiContractFixture.AssertOpenApiEnum(parameters["sort"].GetProperty("schema"), "newest", "price_asc", "price_desc");
        var attributes = parameters["attributes"];
        Assert.Equal("query", attributes.GetProperty("in").GetString());
        // form and explode=true are the OpenAPI defaults for a query parameter.
        if (attributes.TryGetProperty("style", out var style)) Assert.Equal("form", style.GetString());
        if (attributes.TryGetProperty("explode", out var explode)) Assert.True(explode.GetBoolean());
        var schema = attributes.GetProperty("schema");
        Assert.Equal("object", schema.GetProperty("type").GetString());
        Assert.False(schema.GetProperty("additionalProperties").GetBoolean());
        Assert.Equal("string", schema.GetProperty("patternProperties").GetProperty(@"^attr\.[a-z0-9_]{2,40}$").GetProperty("type").GetString());

        foreach (var name in new[] { "StoreProductCard", "StoreVariant" })
            OpenApiContractFixture.AssertOpenApiEnum(schemas.GetProperty(name).GetProperty("properties").GetProperty("availability"), "in_stock", "out_of_stock", "sold");

        foreach (var name in new[] { "StoreProvinceListView", "StoreWardListView", "AdministrativeProvinceItem", "AdministrativeWardItem" })
        {
            var props = schemas.GetProperty(name).GetProperty("properties");
            Assert.All(props.EnumerateObject(), prop =>
            {
                Assert.DoesNotContain("cost", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("profit", prop.Name, StringComparison.OrdinalIgnoreCase);
            });
        }
        Assert.Equal("integer", schemas.GetProperty("AdministrativeProvinceItem").GetProperty("properties").GetProperty("sortOrder").GetProperty("type").GetString());
    }
}
