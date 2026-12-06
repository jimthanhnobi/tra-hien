using System.Net;
using System.Net.Http.Json;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Time;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.IntegrationTests;

[System.Diagnostics.CodeAnalysis.SuppressMessage("Naming", "CA1707", Justification = "Preserve required BR-* identifiers in test names.")]
public sealed class StoreVitalsApiTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private const string VitalsPath = "/api/v1/store/vitals";

    private sealed class FixedClock(DateTimeOffset now) : IClock
    {
        public DateTimeOffset UtcNow { get; set; } = now;
    }

    [Fact]
    public async Task BR_SEO_88_AcceptsJsonAndTextPlainWithoutCsrfClassifiesPageTypeAndStoresZeroPii()
    {
        var clock = new FixedClock(new DateTimeOffset(2026, 12, 6, 4, 30, 0, TimeSpan.Zero));
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock));
        using var anonClient = app.Factory.CreateClient();

        // 1. Standard application/json without cookies or CSRF header -> 204 No Content
        using (var req = new HttpRequestMessage(HttpMethod.Post, VitalsPath)
        {
            Content = new StringContent(
                """{"metric":"LCP","value":1842.5,"path":"/san-pham/am-van-lo-chu-ne?email=secret@example.com&phone=0912345678","device":"mobile"}""",
                Encoding.UTF8,
                "application/json")
        })
        using (var res = await anonClient.SendAsync(req))
        {
            Assert.Equal(HttpStatusCode.NoContent, res.StatusCode);
            Assert.Equal("no-store", res.Headers.CacheControl?.ToString());
        }

        // 2. text/plain JSON (sendBeacon fallback) -> 204 No Content
        using (var req = new HttpRequestMessage(HttpMethod.Post, VitalsPath)
        {
            Content = new StringContent(
                """{"metric":"CLS","value":0.03,"path":"/kien-thuc/cach-khai-am-tu-sa","device":"desktop"}""",
                Encoding.UTF8,
                "text/plain")
        })
        using (var res = await anonClient.SendAsync(req))
        {
            Assert.Equal(HttpStatusCode.NoContent, res.StatusCode);
        }

        // Verify persisted rows in platform.web_vitals_samples (only page_type/metric/value/device/recorded_at)
        await using var scope = app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var samples = await db.WebVitalsSamples.AsNoTracking().OrderBy(x => x.Id).ToListAsync();
        Assert.Equal(2, samples.Count);

        Assert.Equal("product", samples[0].PageType);
        Assert.Equal("LCP", samples[0].Metric);
        Assert.Equal(1842.5d, samples[0].Value);
        Assert.Equal("mobile", samples[0].Device);
        Assert.Equal(clock.UtcNow.UtcDateTime, samples[0].RecordedAt);

        Assert.Equal("article", samples[1].PageType);
        Assert.Equal("CLS", samples[1].Metric);
        Assert.Equal(0.03d, samples[1].Value);
        Assert.Equal("desktop", samples[1].Device);
    }

    [Theory]
    [InlineData("""{"metric":"FID","value":120,"path":"/","device":"mobile"}""")]
    [InlineData("""{"metric":"LCP","value":-1,"path":"/","device":"mobile"}""")]
    [InlineData("""{"metric":"LCP","value":"NaN","path":"/","device":"mobile"}""")]
    [InlineData("""{"metric":"LCP","value":1200,"path":"/","device":"tablet"}""")]
    [InlineData("""{"metric":"LCP","value":1200,"path":"no-leading-slash","device":"mobile"}""")]
    [InlineData("""{"metric":"LCP","value":1200,"path":"/","device":"mobile","extra":"disallowed"}""")]
    [InlineData("""{"metric":"LCP","value":1200,"path":"/"}""")]
    [InlineData("""[]""")]
    [InlineData("""{bad-json""")]
    public async Task BR_SEO_88_RejectsInvalidPayloadsWith400WithoutInsertingRows(string payload)
    {
        await using var app = await P009Harness.CreateAsync(fixture);
        using var anonClient = app.Factory.CreateClient();

        using var req = new HttpRequestMessage(HttpMethod.Post, VitalsPath)
        {
            Content = new StringContent(payload, Encoding.UTF8, "application/json")
        };
        using var res = await anonClient.SendAsync(req);
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);

        await using var scope = app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        Assert.Equal(0, await db.WebVitalsSamples.CountAsync());
    }

    [Fact]
    public async Task BR_SEO_88_RejectsOversizedBodyWith413AndUnsupportedMediaTypeWith415()
    {
        await using var app = await P009Harness.CreateAsync(fixture);
        using var anonClient = app.Factory.CreateClient();

        // > 1024 bytes -> 413 Payload Too Large
        var hugePath = "/" + new string('a', 1100);
        var hugeJson = $$"""{"metric":"LCP","value":1000,"path":"{{hugePath}}","device":"mobile"}""";
        Assert.True(Encoding.UTF8.GetByteCount(hugeJson) > 1024);
        using (var res = await anonClient.PostAsync(VitalsPath, new StringContent(hugeJson, Encoding.UTF8, "application/json")))
        {
            Assert.Equal(HttpStatusCode.RequestEntityTooLarge, res.StatusCode);
        }

        // Unsupported Content-Type -> 415 Unsupported Media Type
        using (var res = await anonClient.PostAsync(VitalsPath, new StringContent("<xml/>", Encoding.UTF8, "application/xml")))
        {
            Assert.Equal(HttpStatusCode.UnsupportedMediaType, res.StatusCode);
        }

        await using var scope = app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        Assert.Equal(0, await db.WebVitalsSamples.CountAsync());
    }

    [Fact]
    public async Task BR_SEO_88_EnforcesRateLimitOf60PerMinutePerIp()
    {
        await using var app = await P009Harness.CreateAsync(fixture);
        using var anonClient = app.Factory.CreateClient();
        const string validJson = """{"metric":"TTFB","value":125.4,"path":"/","device":"mobile"}""";

        for (var i = 0; i < 60; i++)
        {
            using var ok = await anonClient.PostAsync(VitalsPath, new StringContent(validJson, Encoding.UTF8, "application/json"));
            Assert.Equal(HttpStatusCode.NoContent, ok.StatusCode);
        }

        // 61st request within the same minute window must be rejected with 429 Too Many Requests.
        using var limited = await anonClient.PostAsync(VitalsPath, new StringContent(validJson, Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.TooManyRequests, limited.StatusCode);
    }

    [Fact]
    public async Task BR_SEO_84_AdminProductImageDtoIncludesAssetWidthAndHeight()
    {
        await using var app = await P009Harness.CreateAsync(fixture);
        await app.LoginAsync();

        var typeId = Guid.CreateVersion7();
        var catId = Guid.CreateVersion7();
        var assetId = Guid.CreateVersion7();
        var productId = Guid.CreateVersion7();
        var mediaId = Guid.CreateVersion7();

        await app.ExecuteAsync($"""
            INSERT INTO catalog.product_types(id,code,sku_prefix,name) VALUES ('{typeId}','teapot','AM','Ấm');
            INSERT INTO catalog.categories(id,slug,name,status,sort_order) VALUES ('{catId}','am-tu-sa','Ấm tử sa','visible',1);
            INSERT INTO media.assets(id,storage_key,mime_type,byte_size,width,height,checksum_sha256,purpose,created_at)
            VALUES ('{assetId}','catalog/am-van-lo/am-van-lo-abc123.webp','image/webp',12345,1600,1200,'{new string('a', 64)}','catalog',now());
            INSERT INTO catalog.products(id,product_type_id,primary_category_id,slug,sku_base,name,short_description,description_html,status)
            VALUES ('{productId}','{typeId}','{catId}','am-van-lo-dims','AM-XX-8801','Ấm Văn Lộ','Ngắn','<p>Mô tả</p>','draft');
            INSERT INTO catalog.product_media(id,product_id,asset_id,alt_text,sort_order,is_cover)
            VALUES ('{mediaId}','{productId}','{assetId}','Ấm Văn Lộ – Chu nê – Góc chính diện',0,true);
            """);

        using var response = await app.Client.GetAsync($"/api/v1/admin/products/{productId}");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var product = await response.Content.ReadFromJsonAsync<ProductData>();
        Assert.NotNull(product);
        var img = Assert.Single(product.Media);
        Assert.Equal(1600, img.Width);
        Assert.Equal(1200, img.Height);
    }
}
