#pragma warning disable CA1707 // Spec identifiers in test names (BR-SEO-*).
using System.Net.Http.Json;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using TeaPremium.Application.Seo;
using TeaPremium.Application.Time;
using TeaPremium.Infrastructure.Content;
using TeaPremium.Infrastructure.Jobs;
using TeaPremium.Infrastructure.Media;
using TeaPremium.Infrastructure.Notifications;

namespace TeaPremium.IntegrationTests;

/// <summary>SEO audit on a catalog with keywords, repeated descriptions and a landing page, which every raw SQL path needs.</summary>
public sealed class SeoAuditCatalogTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private sealed class FixedClock(DateTimeOffset now) : IClock
    {
        public DateTimeOffset UtcNow { get; } = now;
    }

    // 03:00 on Sunday 2026-12-06 in Vietnam: the nightly audit is due and the weekly message is not.
    private static readonly FixedClock Night = new(new DateTimeOffset(2026, 12, 5, 20, 0, 0, TimeSpan.Zero));

    [Fact]
    public async Task BR_SEO_60_NightlyJobAuditsARealCatalogUnderTheTransactionGuard()
    {
        await using var app = await CreateAsync();
        using var cache = new SeoAuditSnapshotCache();
        using var job = new SeoAuditJob(
            app.Factory.Services.GetRequiredService<IServiceScopeFactory>(), app.Configuration, TimeProvider.System, Night,
            new MediaStorageOptions { PublicBaseUrl = "https://assets.example.test" }, cache, new NotificationOptions(),
            NullLogger<SeoAuditJob>.Instance);

        Assert.True(await job.RunOnceAsync());

        var nightly = Assert.IsType<SeoAuditReport>(cache.Current);
        // One code for each raw SQL statement of the audit: keywords, descriptions and landing product counts.
        Assert.Contains(nightly.Items, i => i.Code == SeoAuditCodes.DuplicateFocusKeyword);
        Assert.Contains(nightly.Items, i => i.Code == SeoAuditCodes.DuplicateDescription);
        Assert.Contains(nightly.Items, i => i.Code == SeoAuditCodes.LandingBelowMinimumProducts && i.Path == "/chu-de/it-hang");
        Assert.DoesNotContain(nightly.Items, i => i.Code == SeoAuditCodes.LandingBelowMinimumProducts && i.Path == "/chu-de/du-hang");

        using var response = await app.MutateAsync(HttpMethod.Post, "/api/v1/admin/seo/audit/run", new { });
        response.EnsureSuccessStatusCode();
        var onDemand = (await response.Content.ReadFromJsonAsync<SeoAuditReport>())!;
        Assert.Equal(onDemand.Items, nightly.Items);
    }

    [Fact]
    public async Task BR_SEO_61_PageCheckReportsTheSameIssuesAsTheFullAudit()
    {
        await using var app = await CreateAsync();
        using var response = await app.MutateAsync(HttpMethod.Post, "/api/v1/admin/seo/audit/run", new { });
        response.EnsureSuccessStatusCode();
        var audit = (await response.Content.ReadFromJsonAsync<SeoAuditReport>())!;

        var codes = new HashSet<string>(StringComparer.Ordinal);
        var pages = audit.Items.Where(i => i.EntityId is not null).Select(i => (i.EntityType, Id: i.EntityId!.Value)).Distinct().ToArray();
        foreach (var (type, id) in pages)
        {
            var check = (await app.Client.GetFromJsonAsync<SeoPageCheckResult>($"/api/v1/admin/seo/page-check?type={type}&id={id}"))!;
            if (!check.Indexable) continue; // the page check also rates pages the audit leaves out
            var expected = audit.Items.Where(i => i.EntityType == type && i.EntityId == id).ToArray();
            Assert.Equal(Sorted(expected), Sorted(check.Issues));
            codes.UnionWith(expected.Select(i => i.Code));
        }

        // The rules that compare a page with others are the ones a partial read could break.
        Assert.Superset(new HashSet<string>(StringComparer.Ordinal)
        {
            SeoAuditCodes.DuplicateTitle, SeoAuditCodes.DuplicateMetaDescription,
            SeoAuditCodes.DuplicateFocusKeyword, SeoAuditCodes.DuplicateDescription
        }, codes);
        Assert.Contains(audit.Items, i => i.Code == SeoAuditCodes.DuplicateMetaDescription && i.EntityType == SeoPageTypes.Category);
    }

    [Fact]
    public async Task BR_SEO_34_AuditComparesHundredsOfLongDescriptionsWithinTheCommandTimeout()
    {
        await using var app = await CreateAsync();
        // Comparing every pair inside PostgreSQL took more than the 30 seconds Npgsql allows from about 500 descriptions.
        await app.ExecuteAsync("""
            INSERT INTO catalog.products(id,sku_base,product_type_id,slug,name,description_html,description_word_count,status,published_at,search_text)
            SELECT md5('long'||i)::uuid,'AM-YY-'||lpad(i::text,4,'0'),md5('type')::uuid,'dai-'||i,'Ấm dài '||i,
              '<p>'||string_agg(md5(CASE WHEN i=700 THEN 699 ELSE i END||'-'||w),' ' ORDER BY w)||'</p>',300,'active',now(),'dai'
            FROM generate_series(1,700) i CROSS JOIN generate_series(1,60) w GROUP BY i;
            """);
        using var response = await app.MutateAsync(HttpMethod.Post, "/api/v1/admin/seo/audit/run", new { });
        response.EnsureSuccessStatusCode();
        var audit = (await response.Content.ReadFromJsonAsync<SeoAuditReport>())!;
        Assert.Equal(["/san-pham/dai-699", "/san-pham/dai-700"], audit.Items
            .Where(i => i.Code == SeoAuditCodes.DuplicateDescription && i.Path.StartsWith("/san-pham/dai-", StringComparison.Ordinal)).Select(i => i.Path));
    }

    [Fact]
    public async Task BR_SEO_60_OnlyOneSiteAuditRunsAtATime()
    {
        using var cache = new SeoAuditSnapshotCache();
        var release = new TaskCompletionSource();
        var running = 0;
        var most = 0;
        var runs = 0;
        async Task<SeoAuditReport> Audit(CancellationToken ct)
        {
            most = Math.Max(most, Interlocked.Increment(ref running));
            runs++;
            await release.Task.WaitAsync(ct);
            await Task.Yield();
            Interlocked.Decrement(ref running);
            return new SeoAuditReport(Night.UtcNow, true, new SeoAuditSummary(0, 0, 0,
                new Dictionary<string, int>(), new Dictionary<string, int>()), []);
        }

        var audits = Enumerable.Range(0, 4).Select(_ => cache.RunExclusiveAsync(Audit, default)).ToArray();
        using var cancelled = new CancellationTokenSource();
        var gaveUp = cache.RunExclusiveAsync(Audit, cancelled.Token);
        await cancelled.CancelAsync();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => gaveUp);
        Assert.Equal(1, runs);
        release.SetResult();
        await Task.WhenAll(audits);
        Assert.Equal((4, 1), (runs, most));

        // A failed audit frees the slot.
        await Assert.ThrowsAsync<InvalidOperationException>(() => cache.RunExclusiveAsync(
            _ => throw new InvalidOperationException("synthetic"), default));
        await cache.RunExclusiveAsync(Audit, default);
        Assert.Equal(5, runs);
    }

    [Fact]
    public async Task BR_SEO_60_AuditRequestsWaitForTheAuditThatIsRunning()
    {
        await using var app = await CreateAsync();
        var cache = app.Factory.Services.GetRequiredService<SeoAuditSnapshotCache>();
        var release = new TaskCompletionSource();
        var busy = cache.RunExclusiveAsync(async ct =>
        {
            await release.Task.WaitAsync(ct);
            return cache.Current!;
        }, default);
        var request = app.MutateAsync(HttpMethod.Post, "/api/v1/admin/seo/audit/run", new { });
        try
        {
            Assert.NotSame(request, await Task.WhenAny(request, Task.Delay(TimeSpan.FromSeconds(3))));
        }
        finally
        {
            release.SetResult();
        }

        await busy;
        using var response = await request;
        response.EnsureSuccessStatusCode();
    }

    private static string[] Sorted(IEnumerable<SeoAuditIssue> issues) => issues.Select(i => i.ToString()).Order(StringComparer.Ordinal).ToArray();

    private async Task<P009Harness> CreateAsync()
    {
        var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: Night, ConfigOverrides: new Dictionary<string, string?>
        {
            ["SITE_INDEXABLE"] = "true",
            ["MediaStorage:PublicBaseUrl"] = "https://assets.example.test"
        }));
        await app.LoginAsync();
        // Products 1-12: 1-3 share a description, 4-5 a title made of name, material and capacity, 6-7 have no meta or
        // short description and so fall back to the same description text, 8 shares its meta description with a category,
        // 9-10 share a keyword without accents, 11 is thin and 12 is noindex but both repeat the text of product 1.
        await app.ExecuteAsync("""
            INSERT INTO catalog.product_types(id,code,name) VALUES (md5('type')::uuid,'teapot','Ấm');
            INSERT INTO catalog.attribute_definitions(id,product_type_id,code,name,data_type,unit,scope,is_visible,is_active,sort_order)
            VALUES (md5('cap')::uuid,md5('type')::uuid,'capacity_ml','Dung tích','number','ml','variant',true,true,1);
            INSERT INTO catalog.materials(id,slug,name,kind,status) VALUES (md5('mat')::uuid,'chu-ne','Chu Nê','clay','published');
            INSERT INTO catalog.artisans(id,slug,name,status,focus_keyword) VALUES (md5('art')::uuid,'chu-ban','Chu Bân','published','tu khoa chung');
            INSERT INTO catalog.categories(id,slug,name,status,sort_order,seo_description) VALUES
              (md5('cat')::uuid,'am','Ấm trà','visible',1,'Mô tả meta dùng chung cho danh mục và một sản phẩm, dài hơn năm mươi ký tự.');
            INSERT INTO catalog.collections(id,slug,name,status) VALUES (md5('col')::uuid,'moi','Hàng mới','visible');
            WITH body AS (
              SELECT i,'<p>'||string_agg(CASE WHEN i IN (1,2,3,11,12) THEN 'chung' WHEN i IN (6,7) AND w<=40 THEN 'dau' ELSE 'rieng'||i END||md5((CASE WHEN i IN (1,2,3,11,12) THEN 1 WHEN i IN (6,7) AND w<=40 THEN 6 ELSE i END)||'-'||w),' ' ORDER BY w)
                ||CASE WHEN i IN (2,3) THEN ' khác '||i ELSE '' END||'</p>' html
              FROM generate_series(1,12) i CROSS JOIN generate_series(1,160) w GROUP BY i)
            INSERT INTO catalog.products(id,sku_base,product_type_id,slug,name,short_description,description_html,description_word_count,
              primary_category_id,material_id,artisan_id,status,published_at,seo_title,seo_description,focus_keyword,robots_noindex,search_text)
            SELECT md5('p'||i)::uuid,'AM-XX-'||lpad(i::text,4,'0'),md5('type')::uuid,'am-'||lpad(i::text,2,'0'),
              CASE WHEN i IN (4,5) THEN 'Ấm trùng tên' ELSE 'Ấm số '||i END,
              CASE WHEN i IN (6,7) THEN ' ' ELSE 'Mô tả ngắn riêng của ấm số '||i END,html,CASE WHEN i=11 THEN 149 ELSE 160 END,
              md5('cat')::uuid,md5('mat')::uuid,md5('art')::uuid,'active',now(),
              CASE WHEN i IN (4,5) THEN NULL ELSE 'Ấm tử sa thủ công số '||i END,
              CASE WHEN i=8 THEN 'Mô tả meta dùng chung cho danh mục và một sản phẩm, dài hơn năm mươi ký tự.' WHEN i%2=0 THEN '' END,
              CASE WHEN i=9 THEN 'Từ khóa chung' WHEN i=10 THEN 'tu khoa chung' ELSE 'tu khoa '||i END,i=12,'am '||i
            FROM body;
            INSERT INTO catalog.variants(id,product_id,sku,price_vnd,status,position)
            SELECT md5('v'||i)::uuid,md5('p'||i)::uuid,'AM-XX-'||i,1000000,'active',1 FROM generate_series(1,12) i;
            INSERT INTO catalog.variant_attribute_values(variant_id,attribute_id,value_number)
            SELECT md5('v'||i)::uuid,md5('cap')::uuid,180 FROM generate_series(1,12) i;
            INSERT INTO catalog.product_categories(product_id,category_id) SELECT md5('p'||i)::uuid,md5('cat')::uuid FROM generate_series(1,12) i;
            INSERT INTO catalog.collection_products(collection_id,product_id) VALUES (md5('col')::uuid,md5('p1')::uuid);
            INSERT INTO content.landing_pages(id,slug,title,h1,intro_json,intro_html,filter,status,published_at) VALUES
              (md5('l1')::uuid,'du-hang','Chủ đề đủ hàng','Đủ hàng','{"type":"doc"}','<p>Giới thiệu chủ đề đủ hàng.</p>',jsonb_build_object('categoryIds',jsonb_build_array(md5('cat')::uuid)),'published',now()),
              (md5('l2')::uuid,'it-hang','Chủ đề ít hàng','Ít hàng','{"type":"doc"}','<p>Giới thiệu chủ đề ít hàng.</p>','{"priceMin":2000000}','published',now());
            """);
        return app;
    }
}
