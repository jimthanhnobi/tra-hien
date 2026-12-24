using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using TeaPremium.Application.Settings;
using TeaPremium.Infrastructure.Crm;

namespace TeaPremium.IntegrationTests;

public sealed class PublicSettingsTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private const string Path = "/api/v1/store/settings";
    private static readonly string[] DefaultPayments = ["cod", "bank_transfer"];
    private static readonly string[] CodOnly = ["cod"];
    private static readonly string[] ShopEmails = ["private@example.test"];
    private static readonly string[] PublicFields = ["googleLoginEnabled", "marketing", "paymentMethodsEnabled", "returnsWindowDays", "seo", "shippingFlatFeeVnd", "shippingFreeThresholdVnd", "site"];
    private static readonly string[] MarketingFields = ["attributionRequiresCookieConsent"];
    private static readonly string[] SiteFields =
        ["address", "defaultOgAssetId", "defaultOgUrl", "facebookUrl", "faviconAssetId", "hotline", "logoAssetId", "logoUrl", "name", "openingHours", "zaloUrl"];
    private static readonly string[] SeoFields =
        ["brandName", "ga4MeasurementId", "handlingDays", "siteIndexable", "soldUniqueKeepDays", "transitDays"];

    [Theory]
    [InlineData("synthetic-secret", true)]
    [InlineData("", false)]
    public async Task GoogleLoginIsAnnouncedOnlyWhenFullyConfigured(string secret, bool expected)
    {
        // The provider reads its settings once, when the host starts, so this test needs a host of its own.
        var google = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["GOOGLE_CLIENT_ID"] = "synthetic-client",
            ["GOOGLE_CLIENT_SECRET"] = secret,
            ["GOOGLE_REDIRECT_URI"] = "https://shop.example.test/api/v1/account/auth/google/callback"
        }).Build();
        await using var h = await P009Harness.CreateAsync(fixture, services =>
            services.Replace(ServiceDescriptor.Singleton(GoogleOAuthOptions.Bind(google))));
        using var client = h.Factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new("https://localhost") });
        var payload = await client.GetStringAsync(Path);
        using var json = JsonDocument.Parse(payload);
        Assert.Equal(expected, json.RootElement.GetProperty("googleLoginEnabled").GetBoolean());
        Assert.DoesNotContain("synthetic-", payload, StringComparison.Ordinal);
    }

    [Fact]
    public async Task AnonymousReadsDefaultsAndSeesAuditedAdminUpdatesThroughExplicitAllowlist()
    {
        await using var h = await P009Harness.CreateAsync(fixture);
        h.Configuration["MediaStorage:PublicBaseUrl"] = "https://assets.example.test";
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
        Assert.Equal(7, defaults.ReturnsWindowDays);
        Assert.Equal(180, defaults.Seo.SoldUniqueKeepDays);
        Assert.Equal(new PublicDaysRange(0, 1), defaults.Seo.HandlingDays);
        Assert.Equal(new PublicDaysRange(1, 5), defaults.Seo.TransitDays);
        Assert.False(defaults.Marketing.AttributionRequiresCookieConsent);
        Assert.Null(defaults.Site.Name);
        Assert.False(defaults.GoogleLoginEnabled);

        await h.LoginAsync();
        var logo = Guid.NewGuid();
        var defaultOg = Guid.NewGuid();
        await h.ExecuteAsync($"""
            INSERT INTO media.assets(id,storage_key,mime_type,byte_size,purpose) VALUES
              ('{logo}','branding/logo.png','image/png',100,'branding'),
              ('{defaultOg}','branding/og.jpg','image/jpeg',200,'branding');
            """);
        await UpdateAsync("site", new Dictionary<string, object?> { ["site.name"] = "Synthetic store", ["site.logo_asset_id"] = logo, ["site.default_og_asset_id"] = defaultOg });
        await UpdateAsync("seo", new Dictionary<string, object?>
        {
            ["seo.brand_name"] = "Trà Hiên",
            ["seo.analytics"] = new { ga4_measurement_id = "G-AB12CD34EF" },
            ["seo.handling_days"] = new { min = 0, max = 2 },
            ["seo.transit_days"] = new { min = 1, max = 4 },
            ["seo.sold_unique_keep_days"] = 180
        });
        await UpdateAsync("shipping", new Dictionary<string, object?> { ["shipping.flat_fee_vnd"] = 0, ["shipping.free_threshold_vnd"] = null });
        await UpdateAsync("payment", new Dictionary<string, object?>
        {
            ["payment.methods_enabled"] = CodOnly,
            ["payment.bank"] = new { bin = "123456", bank_name = "Synthetic bank", account_number = "123456789", account_name = "Private sentinel" }
        });
        await UpdateAsync("notify", new Dictionary<string, object?> { ["notify.shop_emails"] = ShopEmails });
        await UpdateAsync("marketing", new Dictionary<string, object?> { ["marketing.attribution_requires_cookie_consent"] = true });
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
        Assert.Equal("https://assets.example.test/branding/logo.png", site.GetProperty("logoUrl").GetString());
        Assert.Equal("https://assets.example.test/branding/og.jpg", site.GetProperty("defaultOgUrl").GetString());
        var seo = root.GetProperty("seo");
        Assert.Equal(SeoFields, seo.EnumerateObject().Select(x => x.Name).Order().ToArray());
        Assert.Equal("Trà Hiên", seo.GetProperty("brandName").GetString());
        Assert.Equal("G-AB12CD34EF", seo.GetProperty("ga4MeasurementId").GetString());
        Assert.Equal(2, seo.GetProperty("handlingDays").GetProperty("max").GetInt32());
        Assert.Equal(4, seo.GetProperty("transitDays").GetProperty("max").GetInt32());
        Assert.Equal(180, seo.GetProperty("soldUniqueKeepDays").GetInt32());
        var marketing = root.GetProperty("marketing");
        Assert.Equal(MarketingFields, marketing.EnumerateObject().Select(x => x.Name).Order().ToArray());
        Assert.True(marketing.GetProperty("attributionRequiresCookieConsent").GetBoolean());
        Assert.Equal(7, root.GetProperty("returnsWindowDays").GetInt32());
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
