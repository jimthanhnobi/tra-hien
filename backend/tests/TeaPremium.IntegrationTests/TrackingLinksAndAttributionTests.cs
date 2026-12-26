using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using TeaPremium.Api.Store;
using TeaPremium.Application.Marketing;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Results;
using TeaPremium.Application.Settings;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Marketing;
using TeaPremium.Infrastructure.Marketing;
using TeaPremium.Infrastructure.Persistence;
using OrderRow = TeaPremium.Infrastructure.Persistence.Order;

namespace TeaPremium.IntegrationTests;

[System.Diagnostics.CodeAnalysis.SuppressMessage("Naming", "CA1707", Justification = "Preserve required BR/GAP identifiers in test names.")]
public sealed class TrackingLinksAndAttributionTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private const string InternalSecret = "test-p501-internal-secret-value";
    private const string HumanUserAgent =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);
    private static readonly string[] ContentRoles = ["content"];

    private static DateTimeOffset CurrentSecondUtc()
    {
        var utc = DateTimeOffset.UtcNow.AddMinutes(5);
        return new DateTimeOffset(utc.Year, utc.Month, utc.Day, utc.Hour, utc.Minute, utc.Second, TimeSpan.Zero);
    }

    private sealed class MutableClock(DateTimeOffset now) : IClock
    {
        public DateTimeOffset UtcNow { get; set; } = now;
    }

    [Fact]
    public async Task P5_01_AdminTrackingLinksCrudEnforcesPermissionsAuditRedactionOpenRedirectAndInUseProtection()
    {
        var clock = new MutableClock(new DateTimeOffset(2026, 12, 7, 10, 0, 0, TimeSpan.Zero));
        await using var h = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock));

        // 1. Unauthenticated -> 401.
        Assert.Equal(HttpStatusCode.Unauthorized, (await h.Client.GetAsync("/api/v1/admin/tracking-links")).StatusCode);

        // 2. Owner (has marketing.write) creates link with auto-generated code + custom code.
        await h.LoginAsync();
        using var createRes = await h.MutateAsync(HttpMethod.Post, "/api/v1/admin/tracking-links", new
        {
            targetPath = "/san-pham/am-tu-sa",
            channel = "zalo_personal",
            label = "Sensitive staff note 0909123456"
        });
        Assert.Equal(HttpStatusCode.Created, createRes.StatusCode);
        Assert.True(createRes.Headers.CacheControl?.NoStore);
        var created = (await createRes.Content.ReadFromJsonAsync<TrackingLinkView>(WebJson))!;
        Assert.True(TrackingLinkRules.IsValidCode(created.Code));
        Assert.Equal(8, created.Code.Length);
        Assert.Equal("/san-pham/am-tu-sa", created.TargetPath);
        Assert.Equal("zalo_personal", created.Channel);
        Assert.Equal(0, created.ClickCount);
        Assert.False(created.IsExpired);

        // Audit log records code/target_path/channel safely and redacts free-text label.
        await using (var db = h.OwnerContext())
        {
            var audit = await db.AuditLogs.SingleAsync(x => x.EntityType == "marketing.tracking_links" && x.EntityId == created.Id);
            Assert.Contains(created.Code, audit.Changes, StringComparison.Ordinal);
            Assert.Contains("/san-pham/am-tu-sa", audit.Changes, StringComparison.Ordinal);
            Assert.DoesNotContain("0909123456", audit.Changes, StringComparison.Ordinal);
            Assert.Contains("[redacted]", audit.Changes, StringComparison.Ordinal);
        }

        // Open Redirect targetPath rejected with 400.
        using (var evilRes = await h.MutateAsync(HttpMethod.Post, "/api/v1/admin/tracking-links", new
        {
            targetPath = "https://evil.example/phish",
            channel = "facebook"
        }))
        {
            Assert.Equal(HttpStatusCode.BadRequest, evilRes.StatusCode);
        }

        using (var customRes = await h.MutateAsync(HttpMethod.Post, "/api/v1/admin/tracking-links", new
        {
            targetPath = "/danh-muc/am",
            channel = "offline",
            code = "QrTet26A"
        }))
        {
            Assert.Equal(HttpStatusCode.Created, customRes.StatusCode);
        }

        // Duplicate custom code -> 409 tracking_link_code_exists.
        using (var dupRes = await h.MutateAsync(HttpMethod.Post, "/api/v1/admin/tracking-links", new
        {
            targetPath = "/",
            code = "QrTet26A"
        }))
        {
            Assert.Equal(HttpStatusCode.Conflict, dupRes.StatusCode);
            Assert.Contains("tracking_link_code_exists", await dupRes.Content.ReadAsStringAsync(), StringComparison.Ordinal);
        }

        // List with channel filter + GetById + Patch + Delete.
        var list = (await h.Client.GetFromJsonAsync<TrackingLinkPage>("/api/v1/admin/tracking-links?channel=zalo_personal", WebJson))!;
        Assert.Single(list.Items);
        Assert.Equal(created.Id, list.Items[0].Id);

        var fetched = (await h.Client.GetFromJsonAsync<TrackingLinkView>($"/api/v1/admin/tracking-links/{created.Id}", WebJson))!;
        Assert.Equal(created.Code, fetched.Code);

        using (var patchRes = await h.MutateAsync(HttpMethod.Patch, $"/api/v1/admin/tracking-links/{created.Id}", new
        {
            targetPath = "/chu-de/am-tu-sa",
            channel = "facebook",
            label = "Updated label"
        }))
        {
            Assert.Equal(HttpStatusCode.OK, patchRes.StatusCode);
            var updated = (await patchRes.Content.ReadFromJsonAsync<TrackingLinkView>(WebJson))!;
            Assert.Equal("/chu-de/am-tu-sa", updated.TargetPath);
            Assert.Equal("facebook", updated.Channel);
            Assert.Equal("Updated label", updated.Label);
        }

        // Content role (without marketing.write) receives 403.
        using (var createStaff = await h.MutateAsync(HttpMethod.Post, "/api/v1/admin/staff/", new
        {
            email = "content-mkt@example.test",
            displayName = "Content Staff",
            initialPassword = P009Harness.Password,
            roles = ContentRoles
        }))
        {
            Assert.Equal(HttpStatusCode.OK, createStaff.StatusCode);
        }

        await h.ExecuteAsync("UPDATE iam.staff_users SET must_change_password = false WHERE email = 'content-mkt@example.test'");
        await h.LoginAsync("content-mkt@example.test", P009Harness.Password);
        Assert.Equal(HttpStatusCode.Forbidden, (await h.Client.GetAsync("/api/v1/admin/tracking-links")).StatusCode);
        using (var forbiddenPost = await h.MutateAsync(HttpMethod.Post, "/api/v1/admin/tracking-links", new { targetPath = "/" }))
        {
            Assert.Equal(HttpStatusCode.Forbidden, forbiddenPost.StatusCode);
        }

        // Re-login as owner and delete unused link -> 204.
        await h.LoginAsync();
        using (var delRes = await DeleteAdminAsync(h, $"/api/v1/admin/tracking-links/{created.Id}"))
        {
            Assert.Equal(HttpStatusCode.NoContent, delRes.StatusCode);
        }
        Assert.Equal(HttpStatusCode.NotFound, (await h.Client.GetAsync($"/api/v1/admin/tracking-links/{created.Id}")).StatusCode);
    }

    [Fact]
    public async Task BR_MKT_04_GAP_P5_04_StoreClickEnforcesInternalSecretBotFilter5MinDedupeConsentGateAndRateLimit()
    {
        var clock = new MutableClock(new DateTimeOffset(2026, 12, 7, 10, 0, 0, TimeSpan.Zero));
        await using var h = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock));
        h.Configuration[StoreNotFoundEndpoints.SecretConfigKey] = InternalSecret;

        var activeLinkId = Guid.CreateVersion7();
        var expiredLinkId = Guid.CreateVersion7();
        await h.ExecuteAsync($"""
            INSERT INTO marketing.tracking_links(id,code,target_path,channel,expires_at)
            VALUES ('{activeLinkId}','ClickT01','/san-pham/am-tu-sa','zalo_personal','2027-01-01T00:00:00Z'),
                   ('{expiredLinkId}','ExpLnk01','/san-pham/am-tu-sa','zalo_personal','2026-12-01T00:00:00Z');
            """);

        using var client = h.Factory.CreateClient(new Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactoryClientOptions
        {
            BaseAddress = new("https://localhost"),
            HandleCookies = false,
            AllowAutoRedirect = false
        });

        // 1. Missing internal secret -> 401; wrong secret -> 403 (SkipStoreCsrf active).
        using (var noSecret = await PostClickAsync(client, "ClickT01", null, new { userAgent = HumanUserAgent }))
        {
            Assert.Equal(HttpStatusCode.Unauthorized, noSecret.StatusCode);
        }
        using (var badSecret = await PostClickAsync(client, "ClickT01", "wrong-secret", new { userAgent = HumanUserAgent }))
        {
            Assert.Equal(HttpStatusCode.Forbidden, badSecret.StatusCode);
        }

        // 2. Bot User-Agents -> 200 targetPath, setAttribution=false, 0 click_count, 0 rows in marketing.link_clicks.
        foreach (var botUa in new[] { "Googlebot/2.1", "ZaloPreview/1.0", "Zalo/24.08", "curl/8.5.0", "HeadlessChrome/131.0", "Chrome-Lighthouse" })
        {
            using var botRes = await PostClickAsync(client, "ClickT01", InternalSecret, new { userAgent = botUa });
            Assert.Equal(HttpStatusCode.OK, botRes.StatusCode);
            var payload = (await botRes.Content.ReadFromJsonAsync<StoreLinkClickResponse>(WebJson))!;
            Assert.Equal("/san-pham/am-tu-sa", payload.TargetPath);
            Assert.False(payload.SetAttribution);
            Assert.Null(payload.VisitorId);
        }

        await using (var db = h.OwnerContext())
        {
            Assert.Equal(0, await db.Set<LinkClick>().CountAsync());
            Assert.Equal(0, (await db.Set<TrackingLink>().SingleAsync(x => x.Id == activeLinkId)).ClickCount);
        }

        // 3. Human click #1 -> creates visitorId, increments click_count=1, inserts 1 link_click.
        Guid visitorId;
        using (var firstRes = await PostClickAsync(client, "ClickT01", InternalSecret, new
        {
            userAgent = HumanUserAgent,
            referrerHost = "l.facebook.com"
        }))
        {
            Assert.Equal(HttpStatusCode.OK, firstRes.StatusCode);
            Assert.True(firstRes.Headers.CacheControl?.NoStore);
            var payload = (await firstRes.Content.ReadFromJsonAsync<StoreLinkClickResponse>(WebJson))!;
            Assert.Equal("/san-pham/am-tu-sa", payload.TargetPath);
            Assert.True(payload.SetAttribution);
            Assert.NotNull(payload.VisitorId);
            Assert.NotNull(payload.ClickedAt);
            visitorId = payload.VisitorId!.Value;
        }

        // 4. Same (link_id, visitor_id) 2 minutes later (within 5-min dedupe window) -> still setAttribution=true, click_count stays 1, 1 row.
        clock.UtcNow = clock.UtcNow.AddMinutes(2);
        using (var dupRes = await PostClickAsync(client, "ClickT01", InternalSecret, new
        {
            visitorId,
            userAgent = HumanUserAgent
        }))
        {
            Assert.Equal(HttpStatusCode.OK, dupRes.StatusCode);
            var payload = (await dupRes.Content.ReadFromJsonAsync<StoreLinkClickResponse>(WebJson))!;
            Assert.True(payload.SetAttribution);
            Assert.Equal(visitorId, payload.VisitorId);
        }

        await using (var db = h.OwnerContext())
        {
            Assert.Equal(1, await db.Set<LinkClick>().CountAsync());
            Assert.Equal(1, (await db.Set<TrackingLink>().SingleAsync(x => x.Id == activeLinkId)).ClickCount);
        }

        // 5. Same visitor 6 minutes later (outside 5-min window) -> increments click_count=2, 2 rows.
        clock.UtcNow = clock.UtcNow.AddMinutes(6);
        using (var secondRes = await PostClickAsync(client, "ClickT01", InternalSecret, new
        {
            visitorId,
            userAgent = HumanUserAgent
        }))
        {
            Assert.Equal(HttpStatusCode.OK, secondRes.StatusCode);
            var payload = (await secondRes.Content.ReadFromJsonAsync<StoreLinkClickResponse>(WebJson))!;
            Assert.True(payload.SetAttribution);
        }

        await using (var db = h.OwnerContext())
        {
            Assert.Equal(2, await db.Set<LinkClick>().CountAsync());
            Assert.Equal(2, (await db.Set<TrackingLink>().SingleAsync(x => x.Id == activeLinkId)).ClickCount);
        }

        // 6. Expired or nonexistent link -> targetPath="/", setAttribution=false.
        foreach (var badCode in new[] { "ExpLnk01", "Missing99" })
        {
            using var res = await PostClickAsync(client, badCode, InternalSecret, new { userAgent = HumanUserAgent });
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            var payload = (await res.Content.ReadFromJsonAsync<StoreLinkClickResponse>(WebJson))!;
            Assert.Equal("/", payload.TargetPath);
            Assert.False(payload.SetAttribution);
        }

        // 7. GAP-P5-03: enable marketing.attribution_requires_cookie_consent=true -> click without consent skips cookies & DB count.
        await h.ExecuteAsync("INSERT INTO platform.settings(key,value) VALUES ('marketing.attribution_requires_cookie_consent','true'::jsonb)");
        using (var noConsent = await PostClickAsync(client, "ClickT01", InternalSecret, new
        {
            userAgent = HumanUserAgent,
            hasCookieConsent = false
        }))
        {
            Assert.Equal(HttpStatusCode.OK, noConsent.StatusCode);
            var payload = (await noConsent.Content.ReadFromJsonAsync<StoreLinkClickResponse>(WebJson))!;
            Assert.Equal("/san-pham/am-tu-sa", payload.TargetPath);
            Assert.False(payload.SetAttribution);
        }
        using (var withConsent = await PostClickAsync(client, "ClickT01", InternalSecret, new
        {
            userAgent = HumanUserAgent,
            hasCookieConsent = true
        }))
        {
            Assert.Equal(HttpStatusCode.OK, withConsent.StatusCode);
            var payload = (await withConsent.Content.ReadFromJsonAsync<StoreLinkClickResponse>(WebJson))!;
            Assert.True(payload.SetAttribution);
        }

        // 7b. Real Zalo mobile WebView click with consent -> counted as human (not dropped by bot filter).
        const string zaloIosWebViewUa =
            "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Zalo/24.08 ZaloTheme/light";
        using (var zaloHuman = await PostClickAsync(client, "ClickT01", InternalSecret, new
        {
            userAgent = zaloIosWebViewUa,
            hasCookieConsent = true
        }))
        {
            Assert.Equal(HttpStatusCode.OK, zaloHuman.StatusCode);
            var payload = (await zaloHuman.Content.ReadFromJsonAsync<StoreLinkClickResponse>(WebJson))!;
            Assert.Equal("/san-pham/am-tu-sa", payload.TargetPath);
            Assert.True(payload.SetAttribution);
            Assert.NotNull(payload.VisitorId);
        }

        await using (var db = h.OwnerContext())
        {
            Assert.Equal(4, (await db.Set<TrackingLink>().SingleAsync(x => x.Id == activeLinkId)).ClickCount);
        }

        // 8. Rate limit 60 req/min/IP -> eventually returns 429 rate_limited.
        HttpStatusCode? limited = null;
        for (var i = 0; i < 65; i++)
        {
            using var res = await PostClickAsync(client, "Missing99", InternalSecret, new { userAgent = HumanUserAgent });
            if (res.StatusCode == HttpStatusCode.TooManyRequests)
            {
                limited = res.StatusCode;
                break;
            }
        }
        Assert.Equal(HttpStatusCode.TooManyRequests, limited);
    }

    [Fact]
    public async Task BR_MKT_09_GAP_P5_03_CheckoutAttachesTrackingLinkCampaignAndRespectsCookieConsentFlag()
    {
        var now = CurrentSecondUtc();
        var clock = new MutableClock(now);
        await using var h = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock));

        var typeId = Guid.CreateVersion7();
        var catId = Guid.CreateVersion7();
        var productId = Guid.CreateVersion7();
        var variantId = Guid.CreateVersion7();
        var campaignId = Guid.CreateVersion7();
        var trackingLinkId = Guid.CreateVersion7();

        var csv = "province_code,province_name,ward_code,ward_name\n"
            + "79,TP Ho Chi Minh,,\n"
            + "79,TP Ho Chi Minh,79001,Phuong Ben Nghe\n";
        var bundle = P009ImportTests.Bundle(1, csv);
        var plan = await h.PlanAsync(bundle);
        var applied = await h.ApplyAsync(bundle, h.Approve(bundle, plan));
        Assert.True(applied.IsSuccess, applied.IsSuccess ? "" : applied.Error.Code);

        var publishedAt = now.AddDays(-6).ToString("O");
        await h.ExecuteAsync($"""
            INSERT INTO catalog.product_types(id,code,sku_prefix,name) VALUES ('{typeId}','teapot','AM','Ấm');
            INSERT INTO catalog.categories(id,slug,name,status,sort_order) VALUES ('{catId}','am','Ấm','visible',1);
            INSERT INTO catalog.products(id,product_type_id,primary_category_id,slug,sku_base,name,short_description,description_html,status,published_at)
            VALUES ('{productId}','{typeId}','{catId}','am-attr','AM-AT-0001','Ấm Attr','S','<p>D</p>','active','{publishedAt}');
            INSERT INTO catalog.variants(id,product_id,sku,name,price_vnd,is_unique_piece,status,position)
            VALUES ('{variantId}','{productId}','AM-AT-0001','180ml',1200000,false,'active',1);
            INSERT INTO inventory.stock_levels(variant_id,on_hand,reserved,avg_cost_vnd) VALUES ('{variantId}',20,0,500000);
            INSERT INTO marketing.campaigns(id,code,name,kind,channel,status,created_by)
            VALUES ('{campaignId}','zalo-dec','Zalo Tháng 12','new_arrival','zalo_personal','active','{h.OwnerId}');
            INSERT INTO marketing.tracking_links(id,code,target_path,campaign_id,channel,created_by)
            VALUES ('{trackingLinkId}','ZaloCmp1','/san-pham/am-attr','{campaignId}','zalo_personal','{h.OwnerId}');
            """);

        // 1. Default flag (attribution_requires_cookie_consent=false):
        // Place web order with tp_attr (3 days old) + tp_utm (facebook) -> tracking link channel zalo_personal wins over UTM!
        var clicked3DaysAgo = now.AddDays(-3).ToString("O");
        var tpAttrCookie = Uri.EscapeDataString(JsonSerializer.Serialize(new { link_code = "ZaloCmp1", clicked_at = clicked3DaysAgo }));
        var tpUtmCookie = Uri.EscapeDataString(JsonSerializer.Serialize(new { utm_source = "facebook", utm_medium = "social" }));

        var orderCode1 = await PlaceWebOrderWithCookiesAsync(
            h, variantId, "0901112201",
            extraCookies: $"tp_attr={tpAttrCookie}; tp_utm={tpUtmCookie}");

        await using (var db = h.OwnerContext())
        {
            var order = await db.Set<OrderRow>().SingleAsync(o => o.Code == orderCode1);
            Assert.Equal(trackingLinkId, order.TrackingLinkId);
            Assert.Equal(campaignId, order.CampaignId);
            Assert.Equal("zalo_personal", order.AcquisitionSource);
            Assert.NotNull(order.Utm);

            var customer = await db.Set<Customer>().SingleAsync(c => c.Id == order.CustomerId);
            Assert.Equal("zalo_personal", customer.AcquisitionSource);
        }

        // Deleting a tracking link attached to an order MUST fail with 409 tracking_link_in_use.
        await h.LoginAsync();
        using (var delUsed = await DeleteAdminAsync(h, $"/api/v1/admin/tracking-links/{trackingLinkId}"))
        {
            Assert.Equal(HttpStatusCode.Conflict, delUsed.StatusCode);
            Assert.Contains("tracking_link_in_use", await delUsed.Content.ReadAsStringAsync(), StringComparison.Ordinal);
        }

        // 2. Enable marketing.attribution_requires_cookie_consent = true -> WITHOUT tp_consent, attribution cookies are ignored.
        var marketingGroup = (await h.Client.GetFromJsonAsync<SettingsGroup>("/api/v1/admin/settings/marketing", WebJson))!;
        using (var put = await h.MutateAsync(HttpMethod.Put, "/api/v1/admin/settings/marketing", new
        {
            version = marketingGroup.Version,
            values = new Dictionary<string, object?> { ["marketing.attribution_requires_cookie_consent"] = true }
        }))
        {
            Assert.Equal(HttpStatusCode.OK, put.StatusCode);
        }

        var orderCodeNoConsent = await PlaceWebOrderWithCookiesAsync(
            h, variantId, "0901112202",
            extraCookies: $"tp_attr={tpAttrCookie}; tp_utm={tpUtmCookie}");

        await using (var db = h.OwnerContext())
        {
            var order = await db.Set<OrderRow>().SingleAsync(o => o.Code == orderCodeNoConsent);
            Assert.Null(order.TrackingLinkId);
            Assert.Null(order.CampaignId);
            Assert.Null(order.Utm);
            Assert.Equal("direct", order.AcquisitionSource);
        }

        // 3. With tp_consent={"v":1,"analytics":true} -> attribution cookies ARE applied!
        var tpConsentGranted = Uri.EscapeDataString("""{"v":1,"analytics":true}""");
        var orderCodeWithConsent = await PlaceWebOrderWithCookiesAsync(
            h, variantId, "0901112203",
            extraCookies: $"tp_attr={tpAttrCookie}; tp_utm={tpUtmCookie}; tp_consent={tpConsentGranted}");

        await using (var db = h.OwnerContext())
        {
            var order = await db.Set<OrderRow>().SingleAsync(o => o.Code == orderCodeWithConsent);
            Assert.Equal(trackingLinkId, order.TrackingLinkId);
            Assert.Equal(campaignId, order.CampaignId);
            Assert.Equal("zalo_personal", order.AcquisitionSource);
            Assert.NotNull(order.Utm);
        }

        // 4. A returning customer keeps the source of the customer record; the order still gets this visit's link and UTM.
        await h.ExecuteAsync("""
            INSERT INTO crm.customers(id,code,full_name,phone_e164,origin,acquisition_source,contact_status,had_legacy_purchase)
            VALUES (gen_random_uuid(),'KH990001','Khách Danh Sách Cũ','+84901112204','legacy_import','legacy','active',true);
            """);
        var legacyWithLink = await PlaceWebOrderWithCookiesAsync(
            h, variantId, "0901112204",
            extraCookies: $"tp_attr={tpAttrCookie}; tp_utm={tpUtmCookie}; tp_consent={tpConsentGranted}");
        var legacyDirect = await PlaceWebOrderWithCookiesAsync(h, variantId, "0901112204", extraCookies: "");

        await using (var db = h.OwnerContext())
        {
            var order = await db.Set<OrderRow>().SingleAsync(o => o.Code == legacyWithLink);
            Assert.Equal("legacy", order.AcquisitionSource);
            Assert.Equal(trackingLinkId, order.TrackingLinkId);
            Assert.Equal(campaignId, order.CampaignId);
            Assert.NotNull(order.Utm);

            var direct = await db.Set<OrderRow>().SingleAsync(o => o.Code == legacyDirect);
            Assert.Equal("legacy", direct.AcquisitionSource);
            Assert.Null(direct.TrackingLinkId);
            var customer = await db.Set<Customer>().SingleAsync(c => c.Id == direct.CustomerId);
            Assert.Equal("legacy", customer.AcquisitionSource);
        }
    }

    [Fact]
    public async Task BR_MKT_04_LinkClickRateLimitPartitionsByTrustedClientIpAndBlocksSpoofingWithoutValidSecret()
    {
        // Isolated WebApplicationFactory with a fresh RateLimiter so permit counts are exact and deterministic.
        await using var h = await P009Harness.CreateAsync(fixture, configureServices: _ => { });
        h.Configuration[StoreNotFoundEndpoints.SecretConfigKey] = InternalSecret;

        var linkId = Guid.CreateVersion7();
        await h.ExecuteAsync($"""
            INSERT INTO marketing.tracking_links(id,code,target_path,channel)
            VALUES ('{linkId}','RateIp01','/san-pham/am-tu-sa','zalo_personal');
            """);

        using var client = h.Factory.CreateClient(new Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactoryClientOptions
        {
            BaseAddress = new("https://localhost"),
            HandleCookies = false,
            AllowAutoRedirect = false
        });

        // (a) Two distinct client IPs with valid X-Store-Internal-Secret receive independent 60/min buckets.
        for (var i = 0; i < 60; i++)
        {
            using var res = await PostClickAsync(client, "RateIp01", InternalSecret, new { userAgent = "Googlebot/2.1" }, clientIp: "203.0.113.10");
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        }

        // 61st request for IP A -> 429 TooManyRequests; IPv4-mapped IPv6 for IP A maps to the SAME exhausted bucket -> 429.
        using (var ipALimited = await PostClickAsync(client, "RateIp01", InternalSecret, new { userAgent = "Googlebot/2.1" }, clientIp: "203.0.113.10"))
        {
            Assert.Equal(HttpStatusCode.TooManyRequests, ipALimited.StatusCode);
        }
        using (var ipAMappedLimited = await PostClickAsync(client, "RateIp01", InternalSecret, new { userAgent = "Googlebot/2.1" }, clientIp: "::ffff:203.0.113.10"))
        {
            Assert.Equal(HttpStatusCode.TooManyRequests, ipAMappedLimited.StatusCode);
        }

        // IP B MUST NOT be blocked by IP A's exhaustion.
        using (var ipBAllowed = await PostClickAsync(client, "RateIp01", InternalSecret, new { userAgent = "Googlebot/2.1" }, clientIp: "203.0.113.11"))
        {
            Assert.Equal(HttpStatusCode.OK, ipBAllowed.StatusCode);
            var payload = (await ipBAllowed.Content.ReadFromJsonAsync<StoreLinkClickResponse>(WebJson))!;
            Assert.Equal("/san-pham/am-tu-sa", payload.TargetPath);
        }

        // (b) Missing or wrong secret rotating spoofed X-Store-Client-Ip values MUST fall back to remote IP bucket and hit 429 on request 61.
        for (var i = 0; i < 60; i++)
        {
            var spoofedIp = $"198.51.100.{(i % 250) + 1}";
            var suppliedSecret = i % 2 == 0 ? null : "wrong-secret";
            using var res = await PostClickAsync(client, "RateIp01", suppliedSecret, new { userAgent = HumanUserAgent }, clientIp: spoofedIp);
            Assert.Equal(i % 2 == 0 ? HttpStatusCode.Unauthorized : HttpStatusCode.Forbidden, res.StatusCode);
        }

        using (var spoofBlocked = await PostClickAsync(client, "RateIp01", "wrong-secret", new { userAgent = HumanUserAgent }, clientIp: "198.51.100.251"))
        {
            Assert.Equal(HttpStatusCode.TooManyRequests, spoofBlocked.StatusCode);
        }
    }

    [Fact]
    public async Task P5_01_DeleteTrackingLinkMapsConcurrentForeignKeyViolation23503ToConflictInUse()
    {
        await using var h = await P009Harness.CreateAsync(fixture);

        var campaignId = Guid.CreateVersion7();
        var customerId = Guid.CreateVersion7();
        var linkId = Guid.CreateVersion7();

        await h.ExecuteAsync($"""
            INSERT INTO crm.customers(id,code,full_name,phone_e164,origin,acquisition_source)
            VALUES ('{customerId}','KH-RACE-01','Khách Race','+84909998877','web','direct');
            INSERT INTO marketing.campaigns(id,code,name,kind,channel,status,created_by)
            VALUES ('{campaignId}','race-fk-01','Chiến dịch Race','promotion','zalo_personal','active','{h.OwnerId}');
            INSERT INTO marketing.tracking_links(id,code,target_path,channel,created_by)
            VALUES ('{linkId}','RaceFk01','/san-pham/am-tu-sa','zalo_personal','{h.OwnerId}');
            """);

        // Simulate a concurrent insert into marketing.campaign_recipients that commits AFTER DeleteAsync's
        // pre-checks pass and RIGHT BEFORE EF Core executes DELETE FROM marketing.tracking_links (triggers Postgres 23503).
        var interceptor = new ConcurrentRecipientInsertInterceptor(async ct =>
        {
            var recipientId = Guid.CreateVersion7();
            await h.ExecuteAsync($"""
                INSERT INTO marketing.campaign_recipients(id,campaign_id,customer_id,tracking_link_id,status)
                VALUES ('{recipientId}','{campaignId}','{customerId}','{linkId}','selected');
                """);
        });

        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseNpgsql(h.RuntimeConnection)
            .AddInterceptors(interceptor)
            .Options;

        await using var raceDb = new AppDbContext(options);
        var store = new EfTrackingLinkStore(raceDb);

        var result = await store.DeleteAsync(linkId, CancellationToken.None);

        Assert.True(interceptor.Injected);
        Assert.False(result.IsSuccess);
        Assert.Equal("tracking_link_in_use", result.Error.Code);
        Assert.Equal(ErrorType.Conflict, result.Error.Type);

        await using var verifyDb = h.OwnerContext();
        Assert.True(await verifyDb.Set<TrackingLink>().AnyAsync(x => x.Id == linkId));
    }

    private sealed class ConcurrentRecipientInsertInterceptor(Func<CancellationToken, Task> injectAsync) : SaveChangesInterceptor
    {
        public bool Injected { get; private set; }

        public override async ValueTask<InterceptionResult<int>> SavingChangesAsync(
            DbContextEventData eventData,
            InterceptionResult<int> result,
            CancellationToken cancellationToken = default)
        {
            if (!Injected)
            {
                Injected = true;
                await injectAsync(cancellationToken);
            }

            return await base.SavingChangesAsync(eventData, result, cancellationToken);
        }
    }

    private static Task<HttpResponseMessage> PostClickAsync(
        HttpClient client,
        string code,
        string? secret,
        object body,
        string? clientIp = null)
    {
        var req = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/store/links/{code}/click")
        {
            Content = new StringContent(JsonSerializer.Serialize(body, WebJson), Encoding.UTF8, "application/json")
        };
        if (secret is not null)
        {
            req.Headers.Add(StoreNotFoundEndpoints.SecretHeaderName, secret);
        }
        if (clientIp is not null)
        {
            req.Headers.Add(StoreSecurity.InternalClientIpHeaderName, clientIp);
        }
        return client.SendAsync(req);
    }

    private static async Task<HttpResponseMessage> DeleteAdminAsync(P009Harness h, string path)
    {
        using var csrf = await h.Client.GetAsync("/api/v1/admin/auth/csrf");
        var token = (await csrf.Content.ReadFromJsonAsync<TeaPremium.Api.Iam.CsrfResponse>())!.Token;
        using var request = new HttpRequestMessage(HttpMethod.Delete, path);
        request.Headers.Add("X-CSRF-TOKEN", token);
        request.Headers.Add("X-Correlation-ID", "3cfd2f4d-8d0b-4fc5-b39e-7c81701a221d");
        return await h.Client.SendAsync(request);
    }

    private static async Task<string> PlaceWebOrderWithCookiesAsync(
        P009Harness h,
        Guid variantId,
        string phone,
        string extraCookies)
    {
        using var client = h.Factory.CreateClient(new Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactoryClientOptions
        {
            BaseAddress = new("https://localhost"),
            HandleCookies = false,
            AllowAutoRedirect = false
        });

        var cookieJar = new Dictionary<string, string>(StringComparer.Ordinal);

        void CollectCookies(HttpResponseMessage response)
        {
            if (!response.Headers.TryGetValues("Set-Cookie", out var values))
            {
                return;
            }
            foreach (var raw in values)
            {
                var pair = raw.Split(';', 2)[0];
                var eq = pair.IndexOf('=', StringComparison.Ordinal);
                if (eq > 0)
                {
                    cookieJar[pair[..eq].Trim()] = pair[(eq + 1)..].Trim();
                }
            }
        }

        string BuildCookieHeader() => string.Join("; ", cookieJar.Select(kv => $"{kv.Key}={kv.Value}"));

        using var csrfRes = await client.GetAsync("/api/v1/store/auth/csrf");
        Assert.Equal(HttpStatusCode.OK, csrfRes.StatusCode);
        CollectCookies(csrfRes);
        using var csrfDoc = JsonDocument.Parse(await csrfRes.Content.ReadAsStringAsync());
        var csrfToken = csrfDoc.RootElement.GetProperty("token").GetString()!;

        using (var putCart = new HttpRequestMessage(HttpMethod.Put, $"/api/v1/store/cart/items/{variantId}")
        {
            Content = new StringContent("""{"quantity":1}""", Encoding.UTF8, "application/json")
        })
        {
            putCart.Headers.Add(StoreSecurity.CsrfHeaderName, csrfToken);
            putCart.Headers.Add("Cookie", BuildCookieHeader());
            using var cartRes = await client.SendAsync(putCart);
            Assert.Equal(HttpStatusCode.OK, cartRes.StatusCode);
            CollectCookies(cartRes);
        }

        foreach (var pair in extraCookies.Split(';', StringSplitOptions.RemoveEmptyEntries))
        {
            var idx = pair.IndexOf('=', StringComparison.Ordinal);
            if (idx > 0)
            {
                cookieJar[pair[..idx].Trim()] = pair[(idx + 1)..].Trim();
            }
        }

        var orderPayload = new
        {
            contact = new { name = "Khách Attribution", phone },
            shipping = new
            {
                receiverName = "Khách Attribution",
                receiverPhone = phone,
                provinceCode = "79",
                wardCode = "79001",
                addressLine = "12 Lê Lợi"
            },
            paymentMethod = "cod",
            acceptTerms = true,
            marketingConsent = false,
            expectedTotalVnd = 1200000L
        };

        using var placeReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/store/checkout/orders")
        {
            Content = new StringContent(JsonSerializer.Serialize(orderPayload, WebJson), Encoding.UTF8, "application/json")
        };
        placeReq.Headers.Add(StoreSecurity.CsrfHeaderName, csrfToken);
        placeReq.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString("D"));
        placeReq.Headers.Add("Cookie", BuildCookieHeader());

        using var placeRes = await client.SendAsync(placeReq);
        var bodyText = await placeRes.Content.ReadAsStringAsync();
        Assert.True(placeRes.StatusCode == HttpStatusCode.Created, $"Expected 201 Created, got {(int)placeRes.StatusCode}: {bodyText}");
        var created = JsonSerializer.Deserialize<StoreOrderCreatedView>(bodyText, WebJson)!;
        return created.OrderCode;
    }
}
