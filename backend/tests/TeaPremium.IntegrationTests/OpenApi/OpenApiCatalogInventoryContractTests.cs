namespace TeaPremium.IntegrationTests.OpenApi;

public sealed class OpenApiCatalogInventoryContractTests
{
    [Fact]
    public async Task InventoryRoutesAndAlertSchemasExposeExpectedContractsWithoutCost()
    {
        using var document = await OpenApiContractFixture.GetDocumentAsync();
        var paths = document.RootElement.GetProperty("paths");
        var schemas = document.RootElement.GetProperty("components").GetProperty("schemas");

        Assert.True(paths.TryGetProperty("/api/v1/admin/inventory", out _));
        Assert.True(paths.TryGetProperty("/api/v1/admin/inventory/summary", out _));
        Assert.True(paths.TryGetProperty("/api/v1/admin/inventory/alerts", out var alertsPath));
        Assert.True(paths.TryGetProperty("/api/v1/admin/inventory/opening-import", out _));

        var alertsGet = Assert.Single(alertsPath.EnumerateObject());
        Assert.Equal("get", alertsGet.Name);
        Assert.Contains(alertsGet.Value.GetProperty("parameters").EnumerateArray(),
            x => x.GetProperty("name").GetString() == "limit" && x.GetProperty("in").GetString() == "query");

        foreach (var name in new[] { "InventoryAlertsView", "LowStockAlertItem", "InventoryMismatchItem" })
        {
            var props = schemas.GetProperty(name).GetProperty("properties");
            Assert.All(props.EnumerateObject(), prop =>
                Assert.DoesNotContain("cost", prop.Name, StringComparison.OrdinalIgnoreCase));
        }
    }
}
