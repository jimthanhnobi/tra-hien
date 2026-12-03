using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using TeaPremium.Application.Settings;

namespace TeaPremium.IntegrationTests;

public sealed class PublicSettingsTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private const string Path = "/api/v1/store/settings";
    private static readonly string[] DefaultPayments = ["cod", "bank_transfer"];
    private static readonly string[] CodOnly = ["cod"];
    private static readonly string[] ShopEmails = ["private@example.test"];
    private static readonly string[] PublicFields = ["paymentMethodsEnabled", "shippingFlatFeeVnd", "shippingFreeThresholdVnd", "site"];
    private static readonly string[] SiteFields =
        ["address", "defaultOgAssetId", "facebookUrl", "faviconAssetId", "hotline", "logoAssetId", "name", "openingHours", "zaloUrl"];

    [Fact]
    public async Task AnonymousReadsDefaultsAndSeesAuditedAdminUpdatesThroughExplicitAllowlist()
    {
        await using var h = await P009Harness.CreateAsync(fixture);
        using var anonymous = h.Factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            BaseAddress = new("https://localhost"),
            HandleCookies = false,
            AllowAutoRedirect = false
        });

        using var initial = await anonymous.GetAsync(Path);
        Assert.Equal(HttpStatusCode.OK, initial.StatusCode);
        Assert.True(initial.Headers.CacheControl!.NoStore);
        var defaults = (await initial.Content.ReadFromJsonAsync<PublicSettings>())!;
        Assert.Equal(DefaultPayments, defaults.PaymentMethodsEnabled);
        Assert.Equal(30000, defaults.ShippingFlatFeeVnd);
        Assert.Equal(1000000, defaults.ShippingFreeThresholdVnd);
        Assert.Null(defaults.Site.Name);

        await h.LoginAsync();
        var logo = Guid.NewGuid();
        await UpdateAsync("site", new Dictionary<string, object?> { ["site.name"] = "Synthetic store", ["site.logo_asset_id"] = logo });
        await UpdateAsync("shipping", new Dictionary<string, object?> { ["shipping.flat_fee_vnd"] = 0, ["shipping.free_threshold_vnd"] = null });
        await UpdateAsync("payment", new Dictionary<string, object?>
        {
            ["payment.methods_enabled"] = CodOnly,
            ["payment.bank"] = new { bin = "123456", bank_name = "Synthetic bank", account_number = "123456789", account_name = "Private sentinel" }
        });
        await UpdateAsync("notify", new Dictionary<string, object?> { ["notify.shop_emails"] = ShopEmails });
        await h.ExecuteAsync("INSERT INTO platform.settings(key,value) VALUES ('site.unknown_internal',to_jsonb('private sentinel'::text))");

        using var result = await anonymous.GetAsync(Path);
        Assert.Equal(HttpStatusCode.OK, result.StatusCode);
        var payload = await result.Content.ReadAsStringAsync();
        using var json = JsonDocument.Parse(payload);
        var root = json.RootElement;
        Assert.Equal(PublicFields,
            root.EnumerateObject().Select(x => x.Name).Order().ToArray());
        var site = root.GetProperty("site");
        Assert.Equal(SiteFields,
            site.EnumerateObject().Select(x => x.Name).Order().ToArray());
        Assert.Equal("Synthetic store", site.GetProperty("name").GetString());
        Assert.Equal(logo, site.GetProperty("logoAssetId").GetGuid());
        Assert.Equal(0, root.GetProperty("shippingFlatFeeVnd").GetInt64());
        Assert.Equal(JsonValueKind.Null, root.GetProperty("shippingFreeThresholdVnd").ValueKind);
        Assert.Equal("cod", Assert.Single(root.GetProperty("paymentMethodsEnabled").EnumerateArray()).GetString());
        Assert.DoesNotContain("123456789", payload);
        Assert.DoesNotContain("private", payload, StringComparison.OrdinalIgnoreCase);

        async Task UpdateAsync(string groupName, Dictionary<string, object?> values)
        {
            var route = "/api/v1/admin/settings/" + groupName;
            var group = (await h.Client.GetFromJsonAsync<SettingsGroup>(route))!;
            using var put = await h.MutateAsync(HttpMethod.Put, route, new { version = group.Version, values });
            Assert.Equal(HttpStatusCode.OK, put.StatusCode);
        }
    }
}
