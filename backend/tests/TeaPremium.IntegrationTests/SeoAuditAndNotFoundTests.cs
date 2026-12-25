using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Npgsql;
using TeaPremium.Api.Iam;
using TeaPremium.Api.Store;
using TeaPremium.Application.Notifications;
using TeaPremium.Application.Seo;
using TeaPremium.Application.Time;
using TeaPremium.Infrastructure.Content;
using TeaPremium.Infrastructure.Jobs;
using TeaPremium.Infrastructure.Media;
using TeaPremium.Infrastructure.Notifications;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.IntegrationTests;

[System.Diagnostics.CodeAnalysis.SuppressMessage("Naming", "CA1707", Justification = "Preserve required BR-*/AC-* identifiers in test names.")]
public sealed class SeoAuditAndNotFoundTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private const string TestInternalSecret = "p3-17-synthetic-store-internal-secret-value";

    private sealed class FixedClock(DateTimeOffset now) : IClock
    {
        public DateTimeOffset UtcNow { get; set; } = now;
    }

    private sealed class FixedTimeProvider(FixedClock clock) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => clock.UtcNow;
    }

    [Fact]
    public async Task BR_SEO_34_DescriptionSimilarityMatchesPostgresTrigramSimilarity()
    {
        string[] words = ["ấm", "tử", "sa", "chu", "nê", "nghi", "hưng", "dung", "tích", "Thủ", "CÔNG", "nghệ", "nhân", "quai", "vòi", "200ml", "宜兴", "trà"];
        // Fixed, varied word order without a random source.
        var texts = Enumerable.Range(0, 60)
            .Select(i => string.Join(' ', Enumerable.Range(0, 6 + (i % 14)).Select(j => words[((i * 7) + (j * (1 + (i % 5)))) % words.Length])))
            .ToList();
        texts.AddRange(texts.Take(15).Select(text => text + " mới").ToArray());
        texts.AddRange([texts[0], "", "!!!"]);
        var ids = texts.Select(_ => Guid.NewGuid()).ToArray();

        var dbName = "teapremium_seo34_" + Guid.NewGuid().ToString("N");
        var ownerConn = await fixture.CreateDatabaseAsync(dbName);
        await using var source = NpgsqlDataSource.Create(ownerConn);
        await using var connection = await source.OpenConnectionAsync();
        var documents = new List<(Guid Id, string[] Trigrams)>();
        await using (var command = new NpgsqlCommand("SELECT t.id, show_trgm(t.body) FROM unnest(@ids, @texts) AS t(id, body)", connection))
        {
            command.Parameters.AddWithValue("ids", ids);
            command.Parameters.AddWithValue("texts", texts.ToArray());
            await using var reader = await command.ExecuteReaderAsync();
            while (await reader.ReadAsync()) documents.Add((reader.GetGuid(0), reader.GetFieldValue<string[]>(1)));
        }

        foreach (var threshold in new[] { 0.3, 0.8 })
        {
            var expected = new HashSet<(Guid, Guid, float)>();
            await using var command = new NpgsqlCommand(
                """
                WITH docs AS (SELECT * FROM unnest(@ids, @texts) AS t(id, body))
                SELECT a.id, b.id, similarity(a.body, b.body) FROM docs a JOIN docs b ON a.id < b.id
                WHERE similarity(a.body, b.body) > @threshold
                """, connection);
            command.Parameters.AddWithValue("ids", ids);
            command.Parameters.AddWithValue("texts", texts.ToArray());
            command.Parameters.AddWithValue("threshold", threshold);
            await using var reader = await command.ExecuteReaderAsync();
            while (await reader.ReadAsync()) expected.Add((reader.GetGuid(0), reader.GetGuid(1), reader.GetFloat(2)));

            Assert.NotEmpty(expected);
            var actual = DescriptionSimilarity.FindPairs(documents, threshold, CancellationToken.None)
                .Select(pair => (pair.FirstId, pair.SecondId, pair.Score));
            Assert.True(expected.SetEquals(actual));
        }
    }

    [Fact]
    public async Task Migration13_NotFoundLogs_UpDownIdempotentAndLeastPrivilegeGrants()
    {
        var dbName = "teapremium_p317_mig_" + Guid.NewGuid().ToString("N");
        var ownerConn = await fixture.CreateDatabaseAsync(dbName);
        var runtimeConn = DatabaseProvisioning.Login(ownerConn, "tp_app");
        var readonlyConn = DatabaseProvisioning.Login(ownerConn, "tp_readonly");
        try
        {
            var opts = new DbContextOptionsBuilder<AppDbContext>().UseNpgsql(ownerConn).Options;
            await using var db = new AppDbContext(opts);
            Assert.False(db.Database.HasPendingModelChanges());

            var applied = (await db.Database.GetAppliedMigrationsAsync()).ToArray();
            Assert.Equal(ExpectedMigrationHistory.UpToNotFoundLogs, applied.Take(ExpectedMigrationHistory.UpToNotFoundLogs.Count).ToArray());

            var migrator = db.GetService<IMigrator>();
            // Down to P3-16
            await migrator.MigrateAsync(ExpectedMigrationHistory.WebVitalsSamples);
            Assert.Equal(false, await ScalarAsync(ownerConn, "SELECT EXISTS (SELECT 1 FROM pg_tables WHERE schemaname='content' AND tablename='not_found_logs')"));

            // Up via idempotent script twice
            var script = migrator.GenerateScript(
                ExpectedMigrationHistory.WebVitalsSamples,
                ExpectedMigrationHistory.NotFoundLogs,
                MigrationsSqlGenerationOptions.Idempotent);
            await ExecuteAsync(ownerConn, script);
            await ExecuteAsync(ownerConn, script);

            // Verify exact 7 columns
            var columns = (string?)await ScalarAsync(ownerConn, """
                SELECT string_agg(column_name || ':' || data_type || ':' || is_nullable, ',' ORDER BY ordinal_position)
                FROM information_schema.columns
                WHERE table_schema = 'content' AND table_name = 'not_found_logs'
                """);
            Assert.Equal(
                "path:text:NO,hits:bigint:NO,bot_hits:bigint:NO,last_referrer_host:text:YES,first_seen_at:timestamp with time zone:NO,last_seen_at:timestamp with time zone:NO,resolved:boolean:NO",
                columns);

            // Verify partial descending index ix_not_found_hits
            var indexDef = (string?)await ScalarAsync(ownerConn,
                "SELECT indexdef FROM pg_indexes WHERE schemaname='content' AND tablename='not_found_logs' AND indexname='ix_not_found_hits'");
            Assert.NotNull(indexDef);
            Assert.Contains("(hits DESC)", indexDef, StringComparison.Ordinal);
            Assert.Contains("WHERE (NOT resolved)", indexDef, StringComparison.Ordinal);

            // Verify least-privilege grants
            Assert.Equal(true, await ScalarAsync(ownerConn, """
                SELECT has_table_privilege('tp_app', 'content.not_found_logs', 'SELECT')
                   AND has_table_privilege('tp_app', 'content.not_found_logs', 'INSERT')
                   AND has_table_privilege('tp_app', 'content.not_found_logs', 'UPDATE')
                   AND has_table_privilege('tp_app', 'content.not_found_logs', 'DELETE')
                   AND NOT has_table_privilege('tp_app', 'content.not_found_logs', 'TRUNCATE')
                   AND NOT has_table_privilege('tp_app', 'content.not_found_logs', 'MAINTAIN')
                   AND has_table_privilege('tp_readonly', 'content.not_found_logs', 'SELECT')
                   AND NOT has_table_privilege('tp_readonly', 'content.not_found_logs', 'INSERT')
                   AND NOT has_table_privilege('tp_readonly', 'content.not_found_logs', 'UPDATE')
                   AND NOT has_table_privilege('tp_readonly', 'content.not_found_logs', 'DELETE')
                """));

            // Runtime DML succeeds under tp_app and read succeeds under tp_readonly
            await ExecuteAsync(runtimeConn, "INSERT INTO content.not_found_logs(path, hits) VALUES ('/mig-check', 1)");
            Assert.Equal(1L, await ScalarAsync(readonlyConn, "SELECT hits FROM content.not_found_logs WHERE path='/mig-check'"));
            await Assert.ThrowsAsync<PostgresException>(() =>
                ExecuteAsync(readonlyConn, "DELETE FROM content.not_found_logs WHERE path='/mig-check'"));
        }
        finally
        {
            await fixture.DropDatabaseAsync(dbName);
        }
    }

    [Fact]
    public async Task AC_P3_16_StoreNotFound_EnforcesSecretFailClosed_Filtering_HitsAccumulation_And_10000Cap()
    {
        var clock = new FixedClock(new DateTimeOffset(2026, 12, 6, 5, 0, 0, TimeSpan.Zero));

        // 1. Fail-closed when STORE_INTERNAL_SECRET is NOT configured
        await using (var unconfigured = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(
            Clock: clock,
            ConfigOverrides: new Dictionary<string, string?> { [StoreNotFoundEndpoints.SecretConfigKey] = "" })))
        {
            using var anon = unconfigured.Factory.CreateClient();
            using var req = CreateNotFoundRequest("""{"path":"/missing-secret","isBot":false}""", "anything");
            using var res = await anon.SendAsync(req);
            Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
            Assert.Equal(0L, await ScalarAsync(unconfigured.RuntimeConnection, "SELECT count(*) FROM content.not_found_logs"));
        }

        // 2. Configured secret: reject missing (401) & wrong (403); accept valid secret; accumulate 3 hits -> Admin lists hits=3
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(
            Clock: clock,
            ConfigOverrides: new Dictionary<string, string?> { [StoreNotFoundEndpoints.SecretConfigKey] = TestInternalSecret }));
        await app.LoginAsync();
        using var anonClient = app.Factory.CreateClient();

        using (var noHeader = CreateNotFoundRequest("""{"path":"/no-secret"}""", null))
        using (var res = await anonClient.SendAsync(noHeader))
            Assert.Equal(HttpStatusCode.Unauthorized, res.StatusCode);

        using (var wrongHeader = CreateNotFoundRequest("""{"path":"/wrong-secret"}""", "wrong-secret"))
        using (var res = await anonClient.SendAsync(wrongHeader))
            Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);

        // Invalid path with query string (PII guard) -> 400
        using (var withQuery = CreateNotFoundRequest("""{"path":"/san-pham/x?email=test@example.com"}""", TestInternalSecret))
        using (var res = await anonClient.SendAsync(withQuery))
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);

        // Ignored static assets, scanner probes, internal prefixes -> 204 without writing DB
        foreach (var ignored in new[]
        {
            "/favicon.ico", "/images/test.webp", "/assets/app.js", "/robots.txt", "/sitemap.xml",
            "/wp-login.php", "/wp-admin/install.php", "/.env", "/.git/config", "/phpmyadmin/index.php",
            "/_next/data/abc", "/api/v1/store/products", "/health/live", "/"
        })
        {
            using var ignoredReq = CreateNotFoundRequest(JsonSerializer.Serialize(new { path = ignored, isBot = false }), TestInternalSecret);
            using var res = await anonClient.SendAsync(ignoredReq);
            Assert.Equal(HttpStatusCode.NoContent, res.StatusCode);
        }
        Assert.Equal(0L, await ScalarAsync(app.RuntimeConnection, "SELECT count(*) FROM content.not_found_logs"));

        // AC-P3-16: 3 hits on missing path (case + trailing slash normalized, 2 human + 1 bot)
        using (var r1 = CreateNotFoundRequest("""{"path":"/San-Pham/Am-Khong-Ton-Tai/","referrerHost":"google.com","isBot":false}""", TestInternalSecret))
        using (var res = await anonClient.SendAsync(r1))
            Assert.Equal(HttpStatusCode.NoContent, res.StatusCode);

        using (var r2 = CreateNotFoundRequest("""{"path":"/san-pham/am-khong-ton-tai","referrerHost":null,"isBot":true}""", TestInternalSecret))
        using (var res = await anonClient.SendAsync(r2))
            Assert.Equal(HttpStatusCode.NoContent, res.StatusCode);

        using (var r3 = CreateNotFoundRequest("""{"path":"/san-pham/am-khong-ton-tai","referrerHost":"facebook.com","isBot":false}""", TestInternalSecret))
        using (var res = await anonClient.SendAsync(r3))
            Assert.Equal(HttpStatusCode.NoContent, res.StatusCode);

        using (var listRes = await app.Client.GetAsync("/api/v1/admin/seo/not-found?resolved=false"))
        {
            Assert.Equal(HttpStatusCode.OK, listRes.StatusCode);
            var list = await listRes.Content.ReadFromJsonAsync<NotFoundLogList>();
            Assert.NotNull(list);
            var entry = Assert.Single(list.Items);
            Assert.Equal("/san-pham/am-khong-ton-tai", entry.Path);
            Assert.Equal(3, entry.Hits);
            Assert.Equal(1, entry.BotHits);
            Assert.Equal("facebook.com", entry.LastReferrerHost);
            Assert.False(entry.Resolved);
        }

        // 3. Verify 10,000 unresolved row cap: a new path replaces the least useful one, existing paths still increment!
        await app.ExecuteAsync("""
            INSERT INTO content.not_found_logs(path, hits, bot_hits, first_seen_at, last_seen_at, resolved)
            SELECT '/cap-row-' || g, 1, 0, now(), now(), false
            FROM generate_series(1, 9999) g;
            """);
        Assert.Equal(10_000L, await ScalarAsync(app.RuntimeConnection, "SELECT count(*) FROM content.not_found_logs WHERE NOT resolved"));

        // A path only bots asked for goes first, so the shop still sees every address people look for.
        await app.ExecuteAsync("UPDATE content.not_found_logs SET hits = 5, bot_hits = 5 WHERE path = '/cap-row-77';");
        using (var overCapReq = CreateNotFoundRequest("""{"path":"/san-pham/over-cap-new","isBot":false}""", TestInternalSecret))
        using (var res = await anonClient.SendAsync(overCapReq))
            Assert.Equal(HttpStatusCode.NoContent, res.StatusCode);
        Assert.Equal(10_000L, await ScalarAsync(app.RuntimeConnection, "SELECT count(*) FROM content.not_found_logs WHERE NOT resolved"));
        Assert.Equal(1L, await ScalarAsync(app.RuntimeConnection, "SELECT count(*) FROM content.not_found_logs WHERE path = '/san-pham/over-cap-new'"));
        Assert.Equal(0L, await ScalarAsync(app.RuntimeConnection, "SELECT count(*) FROM content.not_found_logs WHERE path = '/cap-row-77'"));

        // Existing path still increments even when at cap
        using (var existingReq = CreateNotFoundRequest("""{"path":"/san-pham/am-khong-ton-tai","isBot":false}""", TestInternalSecret))
        using (var res = await anonClient.SendAsync(existingReq))
            Assert.Equal(HttpStatusCode.NoContent, res.StatusCode);
        Assert.Equal(4L, await ScalarAsync(app.RuntimeConnection, "SELECT hits FROM content.not_found_logs WHERE path = '/san-pham/am-khong-ton-tai'"));
    }

    [Fact]
    public async Task GAP_P317_02_ResolveNotFound_AtomicRedirectWithGraphLockAndInvalidation_AndDismiss()
    {
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(
            ConfigOverrides: new Dictionary<string, string?> { [StoreNotFoundEndpoints.SecretConfigKey] = TestInternalSecret }));
        await app.LoginAsync();
        using var anonClient = app.Factory.CreateClient();

        var catId = Guid.CreateVersion7();
        await app.ExecuteAsync($"""
            INSERT INTO catalog.categories(id, slug, name, status, sort_order)
            VALUES ('{catId}', 'am-tu-sa', 'Ấm tử sa', 'visible', 1);
            INSERT INTO content.not_found_logs(path, hits, bot_hits, resolved)
            VALUES ('/san-pham/cu-da-xoa', 12, 2, false),
                   ('/san-pham/chuoi-moi', 5, 0, false),
                   ('/san-pham/bo-qua-di', 3, 1, false);
            """);

        // 1. Resolve with targetPath -> creates redirect + marks resolved + enqueues StorefrontInvalidate(["redirects"]) + audit
        using (var res = await app.MutateAsync(HttpMethod.Post, "/api/v1/admin/seo/not-found/resolve",
            new { path = "/san-pham/cu-da-xoa", targetPath = "/danh-muc/am-tu-sa" }))
        {
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            var payload = await res.Content.ReadFromJsonAsync<ResolveNotFoundResponse>();
            Assert.NotNull(payload);
            Assert.Equal("/san-pham/cu-da-xoa", payload.Path);
            Assert.True(payload.Resolved);
            Assert.Equal("/danh-muc/am-tu-sa", payload.RedirectTargetPath);
        }

        Assert.Equal("/danh-muc/am-tu-sa", await ScalarAsync(app.RuntimeConnection,
            "SELECT target_path FROM content.redirects WHERE source_path = '/san-pham/cu-da-xoa'"));
        Assert.Equal(true, await ScalarAsync(app.RuntimeConnection,
            "SELECT resolved FROM content.not_found_logs WHERE path = '/san-pham/cu-da-xoa'"));

        var outboxPayload = (string?)await ScalarAsync(app.RuntimeConnection,
            "SELECT payload::text FROM platform.outbox_messages WHERE type = 'StorefrontInvalidate' ORDER BY occurred_at DESC LIMIT 1");
        Assert.NotNull(outboxPayload);
        Assert.Contains("redirects", outboxPayload, StringComparison.Ordinal);

        Assert.True((long)(await ScalarAsync(app.RuntimeConnection,
            "SELECT count(*) FROM platform.audit_logs WHERE entity_type = 'content.not_found_logs' AND entity_key = '/san-pham/cu-da-xoa'") ?? 0L) >= 1L);

        // 2. Chain conflict: trying to resolve /san-pham/chuoi-moi -> /san-pham/cu-da-xoa (which is already a redirect source) fails atomically
        using (var conflictRes = await app.MutateAsync(HttpMethod.Post, "/api/v1/admin/seo/not-found/resolve",
            new { path = "/san-pham/chuoi-moi", targetPath = "/san-pham/cu-da-xoa" }))
        {
            Assert.True(conflictRes.StatusCode is HttpStatusCode.BadRequest or HttpStatusCode.Conflict);
        }
        Assert.Equal(false, await ScalarAsync(app.RuntimeConnection,
            "SELECT resolved FROM content.not_found_logs WHERE path = '/san-pham/chuoi-moi'"));

        // 3. Dismiss (targetPath = null) -> marks resolved without creating redirect
        using (var dismissRes = await app.MutateAsync(HttpMethod.Post, "/api/v1/admin/seo/not-found/resolve",
            new { path = "/san-pham/bo-qua-di", targetPath = (string?)null }))
        {
            Assert.Equal(HttpStatusCode.OK, dismissRes.StatusCode);
            var payload = await dismissRes.Content.ReadFromJsonAsync<ResolveNotFoundResponse>();
            Assert.NotNull(payload);
            Assert.True(payload.Resolved);
            Assert.Null(payload.RedirectTargetPath);
        }
        Assert.Equal(true, await ScalarAsync(app.RuntimeConnection,
            "SELECT resolved FROM content.not_found_logs WHERE path = '/san-pham/bo-qua-di'"));
        Assert.Equal(0L, await ScalarAsync(app.RuntimeConnection,
            "SELECT count(*) FROM content.redirects WHERE source_path = '/san-pham/bo-qua-di'"));

        // 4. Subsequent 404 hits on a dismissed path accumulate hits/bot_hits WITHOUT reopening resolved=false!
        using (var postHit1 = CreateNotFoundRequest("""{"path":"/san-pham/bo-qua-di","referrerHost":"google.com","isBot":false}""", TestInternalSecret))
        using (var res = await anonClient.SendAsync(postHit1))
            Assert.Equal(HttpStatusCode.NoContent, res.StatusCode);

        using (var postHit2 = CreateNotFoundRequest("""{"path":"/san-pham/bo-qua-di","referrerHost":null,"isBot":true}""", TestInternalSecret))
        using (var res = await anonClient.SendAsync(postHit2))
            Assert.Equal(HttpStatusCode.NoContent, res.StatusCode);

        Assert.Equal(true, await ScalarAsync(app.RuntimeConnection,
            "SELECT resolved FROM content.not_found_logs WHERE path = '/san-pham/bo-qua-di'"));
        Assert.Equal(5L, await ScalarAsync(app.RuntimeConnection,
            "SELECT hits FROM content.not_found_logs WHERE path = '/san-pham/bo-qua-di'"));

        using (var unresolvedRes = await app.Client.GetAsync("/api/v1/admin/seo/not-found?resolved=false"))
        {
            Assert.Equal(HttpStatusCode.OK, unresolvedRes.StatusCode);
            var unresolved = await unresolvedRes.Content.ReadFromJsonAsync<NotFoundLogList>();
            Assert.NotNull(unresolved);
            Assert.DoesNotContain(unresolved.Items, x => x.Path == "/san-pham/bo-qua-di");
        }
    }

    [Fact]
    public async Task AC_P3_15_And_BR_SEO_60_SeoAudit_DetectsAllRequiredErrorsAndWarnings()
    {
        var clock = new FixedClock(new DateTimeOffset(2026, 12, 6, 6, 0, 0, TimeSpan.Zero));
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(
            Clock: clock,
            ConfigOverrides: new Dictionary<string, string?> { ["SITE_INDEXABLE"] = "true" }));
        await app.LoginAsync();

        var longWords = string.Join(' ', Enumerable.Range(1, 165).Select(i => $"tra{i}"));
        var richHtml = $"<p>Ấm tử sa thủ công Nghi Hưng được chế tác tỉ mỉ từ đất nguyên khoáng quý hiếm. {longWords}</p>";
        var slightlyEditedHtml = $"<p>Ấm tử sa thủ công Nghi Hưng được chế tác tỉ mỉ từ đất nguyên khoáng quý hiếm tinh xảo. {longWords}</p>";

        var typeId = Guid.CreateVersion7();
        var catVisibleId = Guid.CreateVersion7();
        var catCoreNoindexId = Guid.CreateVersion7();
        var assetSmallNoAltId = Guid.CreateVersion7();
        var assetLargeWithAltId = Guid.CreateVersion7();
        var prodAId = Guid.CreateVersion7();
        var prodBId = Guid.CreateVersion7();
        var prodOrphanId = Guid.CreateVersion7();
        var prodThinId = Guid.CreateVersion7();
        var prodSoldExpiringId = Guid.CreateVersion7();
        var landingFewId = Guid.CreateVersion7();

        var soldOutAt = (clock.UtcNow - TimeSpan.FromDays(160)).UtcDateTime; // 20 days remaining before 180-day keep limit

        await app.ExecuteAsync($$"""
            INSERT INTO catalog.product_types(id, code, name, sort_order, is_active)
            VALUES ('{{typeId}}', 'teapot', 'Ấm trà', 1, true);

            INSERT INTO media.assets(id, storage_key, mime_type, byte_size, width, height, default_alt, purpose)
            VALUES ('{{assetSmallNoAltId}}', 'catalog/am-a/am-a-111111.webp', 'image/webp', 50000, 800, 499, NULL, 'catalog'),
                   ('{{assetLargeWithAltId}}', 'catalog/am-b/am-b-222222.webp', 'image/webp', 120000, 1600, 1200, 'Ấm tử sa chu nê góc chính', 'catalog');

            INSERT INTO catalog.categories(id, slug, name, description_html, cover_media_id, status, sort_order, seo_title, seo_description, robots_noindex)
            VALUES ('{{catVisibleId}}', 'am-tu-sa', 'Ấm tử sa', '<p>Bộ sưu tập ấm tử sa nguyên khoáng thủ công tuyển chọn.</p>', '{{assetSmallNoAltId}}', 'visible', 1, 'Ấm tử sa nguyên khoáng thủ công', 'Khám phá các mẫu ấm tử sa nguyên khoáng thủ công được chế tác bởi nghệ nhân lâu năm tại Trà Hiên.', false),
                   ('{{catCoreNoindexId}}', 'am-men-co', 'Ấm men cổ', '<p>Ấm men cổ truyền thống.</p>', NULL, 'visible', 2, 'Ấm men cổ truyền thống Trà Hiên', 'Khám phá các mẫu ấm men cổ truyền thống với lớp men tự nhiên và kiểu dáng thanh lịch tại Trà Hiên.', true);

            INSERT INTO catalog.products(id, sku_base, product_type_id, slug, name, short_description, description_html, description_word_count, primary_category_id, status, published_at, seo_title, seo_description, focus_keyword, robots_noindex, sold_out_at, seo_keep_after_sold, search_text)
            VALUES
              ('{{prodAId}}', 'AM-CN-0001', '{{typeId}}', 'am-van-lo-a', 'Ấm Văn Lộ A', 'Mô tả ngắn ấm văn lộ nguyên khoáng thủ công chất lượng cao dành cho người yêu trà.', '{{richHtml.Replace("'", "''")}}', 180, '{{catVisibleId}}', 'active', now(), 'Ấm Văn Lộ Chu Nê Thủ Công', 'Ấm Văn Lộ Chu Nê thủ công nguyên khoáng được nung chuẩn nhiệt độ, giữ trọn hương trà tự nhiên.', 'Ấm tử sa chu nê', false, NULL, false, 'am van lo a'),
              ('{{prodBId}}', 'AM-CN-0002', '{{typeId}}', 'am-van-lo-b', 'Ấm Văn Lộ B', 'Mô tả ngắn ấm văn lộ phiên bản hai nguyên khoáng thủ công chất lượng cao.', '{{slightlyEditedHtml.Replace("'", "''")}}', 182, '{{catVisibleId}}', 'active', now(), 'Ấm Văn Lộ Chu Nê Thủ Công', 'Ấm Văn Lộ Chu Nê phiên bản đặc biệt giữ hương trà tinh tế và dòng chảy mượt mà khi pha trà.', 'am tu sa chu ne', false, NULL, false, 'am van lo b'),
              ('{{prodOrphanId}}', 'AM-CN-0003', '{{typeId}}', 'am-mo-coi', 'Ấm Mồ Côi', 'Ấm trà độc lập chưa gắn danh mục hay bộ sưu tập nào trong hệ thống.', '<p>Nội dung độc lập hoàn toàn khác biệt về ấm đất nung truyền thống với hơn một trăm năm mươi từ mô tả chi tiết cho người sưu tầm. {{string.Join(' ', Enumerable.Range(1, 155).Select(i => $"doclap{i}"))}}</p>', 175, NULL, 'active', now(), 'Ấm Đất Nung Mồ Côi Thủ Công', 'Ấm đất nung thủ công độc lập với kiểu dáng cổ điển, phù hợp cho bàn trà tối giản và thưởng trà.', 'am dat nung', false, NULL, false, 'am mo coi'),
              ('{{prodThinId}}', 'AM-CN-0004', '{{typeId}}', 'am-mo-ta-mong', 'Ấm Mô Tả Mỏng', 'Mô tả ngắn cho ấm mỏng.', '<p>Chỉ có vài từ mô tả.</p>', 12, '{{catVisibleId}}', 'active', now(), 'Ấm Mô Tả Mỏng Thử Nghiệm', 'Mô tả SEO đủ độ dài khuyến nghị cho trang sản phẩm đang có nội dung mô tả mỏng dưới 150 từ.', 'am mong', false, NULL, false, 'am mong'),
              ('{{prodSoldExpiringId}}', 'AM-CN-0005', '{{typeId}}', 'am-doc-ban-sap-het-han', 'Ấm Độc Bản Sắp Hết Hạn', 'Ấm độc bản đã bán sắp hết hạn giữ 180 ngày.', '<p>Tác phẩm độc bản quý hiếm được chế tác duy nhất một chiếc, nay đã bán và sắp hết thời gian giữ trang theo vòng đời sản phẩm. {{string.Join(' ', Enumerable.Range(1, 155).Select(i => $"docban{i}"))}}</p>', 180, '{{catVisibleId}}', 'active', now(), 'Ấm Độc Bản Sắp Hết Hạn Giữ', 'Tác phẩm độc bản đã bán, còn dưới 30 ngày trước khi job tự động lưu trữ và chuyển hướng 301.', 'am doc ban', false, '{{soldOutAt:O}}', false, 'am doc ban');

            INSERT INTO catalog.product_media(id, product_id, asset_id, alt_text, sort_order, is_cover)
            VALUES ('{{Guid.CreateVersion7()}}', '{{prodAId}}', '{{assetSmallNoAltId}}', 'Ấm A góc chính', 0, true),
                   ('{{Guid.CreateVersion7()}}', '{{prodBId}}', '{{assetLargeWithAltId}}', 'Ấm B góc chính', 0, true),
                   ('{{Guid.CreateVersion7()}}', '{{prodOrphanId}}', '{{assetLargeWithAltId}}', 'Ấm mồ côi góc chính', 0, true),
                   ('{{Guid.CreateVersion7()}}', '{{prodThinId}}', '{{assetLargeWithAltId}}', 'Ấm mỏng góc chính', 0, true),
                   ('{{Guid.CreateVersion7()}}', '{{prodSoldExpiringId}}', '{{assetLargeWithAltId}}', 'Ấm độc bản góc chính', 0, true);

            INSERT INTO catalog.variants(id, product_id, sku, price_vnd, status, position)
            VALUES ('{{Guid.CreateVersion7()}}', '{{prodAId}}', 'AM-CN-0001', 1000000, 'active', 1);
            INSERT INTO catalog.product_categories(product_id, category_id) VALUES ('{{prodAId}}', '{{catVisibleId}}');

            INSERT INTO content.landing_pages(id, slug, title, h1, intro_json, intro_html, filter, status, published_at, seo_title, seo_description, robots_noindex)
            VALUES ('{{landingFewId}}', 'chu-de-it-san-pham', 'Chủ đề ít sản phẩm', 'Chủ đề ít sản phẩm', '{"type":"doc"}'::jsonb, '<p>Giới thiệu trang chủ đề thử nghiệm có dưới 4 sản phẩm khớp bộ lọc.</p>', '{"inStockOnly":true}'::jsonb, 'published', now(), 'Chủ Đề Ít Sản Phẩm Thử Nghiệm', 'Trang chủ đề thử nghiệm chỉ có dưới bốn sản phẩm khớp bộ lọc nên cần hiển thị cảnh báo SEO.', false);

            -- Simulated redirect chain A -> B -> C, redirect loop X -> Y -> X, and sitemap shadowing redirect
            INSERT INTO content.redirects(source_path, target_path)
            VALUES ('/cu-buoc-1', '/cu-buoc-2'),
                   ('/cu-buoc-2', '/danh-muc/am-tu-sa'),
                   ('/vong-1', '/vong-2'),
                   ('/vong-2', '/vong-1'),
                   ('/san-pham/am-van-lo-b', '/danh-muc/am-tu-sa'),
                   ('/cu-cua-hang', '/cua-hang'),
                   ('/cu-am-a', '/san-pham/am-van-lo-a'),
                   ('/cu-nghe-nhan', '/nghe-nhan/da-luu-tru');
            """);

        using var runRes = await app.MutateAsync(HttpMethod.Post, "/api/v1/admin/seo/audit/run", new { });
        Assert.Equal(HttpStatusCode.OK, runRes.StatusCode);
        var report = await runRes.Content.ReadFromJsonAsync<SeoAuditReport>();
        Assert.NotNull(report);
        Assert.True(report.SiteIndexable);

        // AC-P3-15 core assertions
        Assert.Contains(report.Items, i => i.Level == SeoAuditLevels.Error && i.Code == SeoAuditCodes.DuplicateTitle && i.EntityId == prodAId);
        Assert.Contains(report.Items, i => i.Level == SeoAuditLevels.Error && i.Code == SeoAuditCodes.DuplicateTitle && i.EntityId == prodBId);
        Assert.Contains(report.Items, i => i.Level == SeoAuditLevels.Error && i.Code == SeoAuditCodes.MissingCoverAlt && i.EntityId == catVisibleId
            && i.Detail!.Contains("Mô tả ảnh (ALT)", StringComparison.Ordinal));
        Assert.Contains(report.Items, i => i.Level == SeoAuditLevels.Error && i.Code == SeoAuditCodes.RedirectChain && i.Path == "/cu-buoc-1");
        Assert.Contains(report.Items, i => i.Level == SeoAuditLevels.Error && i.Code == SeoAuditCodes.RedirectLoop && i.Path == "/vong-1");
        Assert.Contains(report.Items, i => i.Level == SeoAuditLevels.Error && i.Code == SeoAuditCodes.SitemapStatusConflict && i.EntityId == prodBId);
        Assert.Contains(report.Items, i => i.Level == SeoAuditLevels.Error && i.Code == SeoAuditCodes.CorePageUnexpectedNoindex && i.EntityId == catCoreNoindexId);

        // BR-SEO-60 warning assertions
        Assert.Equal("/cu-nghe-nhan", Assert.Single(report.Items, i => i.Level == SeoAuditLevels.Warning && i.Code == SeoAuditCodes.RedirectTargetNotPublic).Path);
        Assert.Contains(report.Items, i => i.Level == SeoAuditLevels.Warning && i.Code == SeoAuditCodes.OrphanPage && i.EntityId == prodOrphanId);
        Assert.Contains(report.Items, i => i.Level == SeoAuditLevels.Warning && i.Code == SeoAuditCodes.CoverImageTooSmall && i.EntityId == prodAId);
        Assert.Contains(report.Items, i => i.Level == SeoAuditLevels.Warning && i.Code == SeoAuditCodes.FewProductImages && i.EntityId == prodAId);
        Assert.Contains(report.Items, i => i.Level == SeoAuditLevels.Warning && i.Code == SeoAuditCodes.DuplicateDescription && i.EntityId == prodAId);
        Assert.Contains(report.Items, i => i.Level == SeoAuditLevels.Warning && i.Code == SeoAuditCodes.DuplicateFocusKeyword && i.EntityId == prodAId);
        Assert.Contains(report.Items, i => i.Level == SeoAuditLevels.Warning && i.Code == SeoAuditCodes.DuplicateFocusKeyword && i.EntityId == prodBId);
        Assert.Contains(report.Items, i => i.Level == SeoAuditLevels.Warning && i.Code == SeoAuditCodes.LandingBelowMinimumProducts && i.EntityId == landingFewId);
        Assert.Contains(report.Items, i => i.Level == SeoAuditLevels.Warning && i.Code == SeoAuditCodes.SoldUniqueExpiringSoon && i.EntityId == prodSoldExpiringId);
        Assert.Contains(report.Items, i => i.Level == SeoAuditLevels.Warning && i.Code == SeoAuditCodes.ManualNoindex && i.EntityId == catCoreNoindexId);

        // BR-SEO-34 / BR-SEO-60: thin product MUST report warning ONLY, NEVER error!
        Assert.Contains(report.Items, i => i.Level == SeoAuditLevels.Warning && i.Code == SeoAuditCodes.ThinDescriptionNoindex && i.EntityId == prodThinId);
        Assert.DoesNotContain(report.Items, i => i.Level == SeoAuditLevels.Error && i.EntityId == prodThinId);

        // GET /api/v1/admin/seo/audit filtering
        using var filterRes = await app.Client.GetAsync("/api/v1/admin/seo/audit?level=error&type=redirect");
        Assert.Equal(HttpStatusCode.OK, filterRes.StatusCode);
        var filtered = await filterRes.Content.ReadFromJsonAsync<SeoAuditReport>();
        Assert.NotNull(filtered);
        Assert.NotEmpty(filtered.Items);
        Assert.All(filtered.Items, item =>
        {
            Assert.Equal(SeoAuditLevels.Error, item.Level);
            Assert.Equal("redirect", item.EntityType);
        });

        // Single-page CheckPageAsync O(N) pg_trgm duplicate description + scoped landing count accuracy
        using (var prodCheckRes = await app.Client.GetAsync($"/api/v1/admin/seo/page-check?type=product&id={prodAId}"))
        {
            Assert.Equal(HttpStatusCode.OK, prodCheckRes.StatusCode);
            var prodCheck = await prodCheckRes.Content.ReadFromJsonAsync<SeoPageCheckResult>();
            Assert.NotNull(prodCheck);
            Assert.Contains(prodCheck.Issues, i => i.Code == SeoAuditCodes.DuplicateDescription && i.Detail!.Contains("/san-pham/am-van-lo-b", StringComparison.Ordinal));
            Assert.Contains(prodCheck.Issues, i => i.Code == SeoAuditCodes.DuplicateTitle);
            Assert.Contains(prodCheck.Issues, i => i.Code == SeoAuditCodes.DuplicateFocusKeyword);
        }

        using (var landingCheckRes = await app.Client.GetAsync($"/api/v1/admin/seo/page-check?type=landing&id={landingFewId}"))
        {
            Assert.Equal(HttpStatusCode.OK, landingCheckRes.StatusCode);
            var landingCheck = await landingCheckRes.Content.ReadFromJsonAsync<SeoPageCheckResult>();
            Assert.NotNull(landingCheck);
            Assert.Contains(landingCheck.Issues, i => i.Code == SeoAuditCodes.LandingBelowMinimumProducts);
        }
    }

    [Fact]
    public async Task BR_SEO_61_PageCheck_EvaluatesAllNinePageTypesAndReturnsScoreAndPreviews()
    {
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(
            ConfigOverrides: new Dictionary<string, string?> { ["SITE_INDEXABLE"] = "true" }));
        await app.LoginAsync();

        var typeId = Guid.CreateVersion7();
        var catId = Guid.CreateVersion7();
        var colId = Guid.CreateVersion7();
        var matId = Guid.CreateVersion7();
        var artId = Guid.CreateVersion7();
        var prodId = Guid.CreateVersion7();
        var authorId = Guid.CreateVersion7();
        var artCatId = Guid.CreateVersion7();
        var articleId = Guid.CreateVersion7();
        var landingId = Guid.CreateVersion7();
        var pageId = Guid.CreateVersion7();

        await app.ExecuteAsync($$"""
            INSERT INTO catalog.product_types(id, code, name, sort_order, is_active) VALUES ('{{typeId}}', 'teapot', 'Ấm', 1, true);
            INSERT INTO catalog.categories(id, slug, name, status, sort_order, seo_title, seo_description) VALUES ('{{catId}}', 'cat-9', 'Danh mục chín', 'visible', 1, 'Danh mục chín Trà Hiên', 'Mô tả danh mục chín đủ dài trên năm mươi ký tự để đạt chuẩn SEO cơ bản tại Trà Hiên.');
            INSERT INTO catalog.collections(id, slug, name, status, sort_order, seo_title, seo_description) VALUES ('{{colId}}', 'col-9', 'Bộ sưu tập chín', 'visible', 1, 'Bộ sưu tập chín Trà Hiên', 'Mô tả bộ sưu tập chín đủ dài trên năm mươi ký tự để đạt chuẩn SEO cơ bản tại Trà Hiên.');
            INSERT INTO catalog.materials(id, slug, name, kind, status, sort_order, seo_title, seo_description) VALUES ('{{matId}}', 'mat-9', 'Đất chu nê', 'clay', 'published', 1, 'Chất liệu đất chu nê Trà Hiên', 'Mô tả chất liệu đất chu nê đủ dài trên năm mươi ký tự để đạt chuẩn SEO cơ bản tại Trà Hiên.');
            INSERT INTO catalog.artisans(id, slug, name, status, seo_title, seo_description) VALUES ('{{artId}}', 'artisan-9', 'Chu Bân', 'published', 'Nghệ nhân Chu Bân Trà Hiên', 'Tiểu sử nghệ nhân Chu Bân đủ dài trên năm mươi ký tự để đạt chuẩn SEO cơ bản tại Trà Hiên.');
            INSERT INTO catalog.products(id, sku_base, product_type_id, slug, name, short_description, description_html, description_word_count, primary_category_id, status, published_at, seo_title, seo_description, search_text) VALUES ('{{prodId}}', 'AM-CN-0009', '{{typeId}}', 'prod-9', 'Ấm tử sa chín', 'Mô tả ngắn', '<p>Nội dung mô tả</p>', 160, '{{catId}}', 'active', now(), 'Ấm tử sa chín nguyên khoáng', 'Mô tả sản phẩm ấm tử sa chín nguyên khoáng đủ dài trên năm mươi ký tự đạt chuẩn SEO.', 'prod-9');
            INSERT INTO content.authors(id, slug, name, job_title, bio_html, status) VALUES ('{{authorId}}', 'author-9', 'Minh Trí', 'Biên tập trà cụ', '<p>Biên tập viên nghiên cứu trà cụ thủ công nhiều năm kinh nghiệm tại Trà Hiên.</p>', 'published');
            INSERT INTO content.article_categories(id, slug, name, sort_order) VALUES ('{{artCatId}}', 'kien-thuc-tra', 'Kiến thức trà', 1);
            INSERT INTO content.articles(id, slug, title, excerpt, content_json, content_html, category_id, author_id, created_by_staff_id, status, published_at, seo_title, seo_description) VALUES ('{{articleId}}', 'article-9', 'Cách khai ấm tử sa', 'Hướng dẫn chi tiết cách khai ấm tử sa mới mua trước khi pha trà.', '{"type":"doc"}'::jsonb, '<p>Nội dung bài viết.</p>', '{{artCatId}}', '{{authorId}}', '{{app.OwnerId}}', 'published', now(), 'Cách khai ấm tử sa chuẩn nhất', 'Hướng dẫn chi tiết cách khai ấm tử sa mới mua chuẩn mực giúp ấm giữ hương trà lâu dài.');
            INSERT INTO content.landing_pages(id, slug, title, h1, intro_json, intro_html, filter, status, published_at, seo_title, seo_description) VALUES ('{{landingId}}', 'landing-9', 'Chủ đề ấm chu nê', 'Ấm chu nê thủ công', '{"type":"doc"}'::jsonb, '<p>Giới thiệu trang chủ đề ấm chu nê thủ công.</p>', '{"categoryIds":["{{catId}}"]}'::jsonb, 'published', now(), 'Chủ đề ấm chu nê Trà Hiên', 'Khám phá tuyển tập ấm chu nê thủ công chọn lọc tại Trà Hiên dành cho người sành trà.');
            INSERT INTO content.pages(id, slug, kind, title, content_json, content_html, status, seo_title, seo_description) VALUES ('{{pageId}}', 'page-9', 'about', 'Giới thiệu Trà Hiên', '{"type":"doc"}'::jsonb, '<p>Câu chuyện Trà Hiên.</p>', 'published', 'Giới thiệu về Trà Hiên', 'Câu chuyện thương hiệu Trà Hiên và hành trình tuyển chọn trà cụ thủ công nguyên khoáng.');
            """);

        var targets = new (string Type, Guid Id, string ExpectedPrefix)[]
        {
            (SeoPageTypes.Product, prodId, "/san-pham/"),
            (SeoPageTypes.Category, catId, "/danh-muc/"),
            (SeoPageTypes.Collection, colId, "/bo-suu-tap/"),
            (SeoPageTypes.Landing, landingId, "/chu-de/"),
            (SeoPageTypes.Material, matId, "/chat-lieu/"),
            (SeoPageTypes.Artisan, artId, "/nghe-nhan/"),
            (SeoPageTypes.Article, articleId, "/kien-thuc/"),
            (SeoPageTypes.Author, authorId, "/tac-gia/"),
            (SeoPageTypes.Page, pageId, "/trang/")
        };

        foreach (var (type, id, expectedPrefix) in targets)
        {
            using var res = await app.Client.GetAsync($"/api/v1/admin/seo/page-check?type={type}&id={id}");
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            var check = await res.Content.ReadFromJsonAsync<SeoPageCheckResult>();
            Assert.NotNull(check);
            Assert.Equal(type, check.EntityType);
            Assert.Equal(id, check.EntityId);
            Assert.StartsWith(expectedPrefix, check.Path, StringComparison.Ordinal);
            Assert.InRange(check.Score, 0, 100);
            Assert.False(string.IsNullOrWhiteSpace(check.SerpPreview.Title));
            Assert.False(string.IsNullOrWhiteSpace(check.OgPreview.Title));
        }

        // Invalid type -> 400; unknown UUID -> 404
        using (var badType = await app.Client.GetAsync($"/api/v1/admin/seo/page-check?type=invalid&id={prodId}"))
            Assert.Equal(HttpStatusCode.BadRequest, badType.StatusCode);
        using (var notFound = await app.Client.GetAsync($"/api/v1/admin/seo/page-check?type=product&id={Guid.CreateVersion7()}"))
            Assert.Equal(HttpStatusCode.NotFound, notFound.StatusCode);
    }

    [Fact]
    public async Task SeoAuditRemediation_SixWarningRules_CapacityTitleParity_AndPublicOnlyOgAssets()
    {
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(
            ConfigOverrides: new Dictionary<string, string?>
            {
                ["SITE_INDEXABLE"] = "true",
                ["MediaStorage:PublicBaseUrl"] = "https://assets.example.test"
            }));
        await app.LoginAsync();

        var typeId = Guid.CreateVersion7();
        var capAttrId = Guid.CreateVersion7();
        var catId = Guid.CreateVersion7();
        var matShortId = Guid.CreateVersion7();
        var matRichId = Guid.CreateVersion7();
        var matDraftId = Guid.CreateVersion7();
        var artShortId = Guid.CreateVersion7();
        var artRichId = Guid.CreateVersion7();
        var prodFullId = Guid.CreateVersion7();
        var prodMissingId = Guid.CreateVersion7();
        var prodNoindexDupDescId = Guid.CreateVersion7();
        var prodDraftTargetId = Guid.CreateVersion7();
        var authorId = Guid.CreateVersion7();
        var pageId = Guid.CreateVersion7();
        var publicCoverId = Guid.CreateVersion7();
        var pendingOgId = Guid.CreateVersion7();
        var evidenceOgId = Guid.CreateVersion7();
        var inactiveVarCoverId = Guid.CreateVersion7();
        var activeVarId = Guid.CreateVersion7();
        var inactiveVarId = Guid.CreateVersion7();
        var draftVarId = Guid.CreateVersion7();

        var rich420Words = "<p>" + string.Join(' ', Enumerable.Range(1, 420).Select(i => $"tu{i}")) + "</p>";
        var prodWords160 = "<p>" + string.Join(' ', Enumerable.Range(1, 160).Select(i => $"sp{i}")) + "</p>";
        var prodWords160Alt = "<p>" + string.Join(' ', Enumerable.Range(1, 160).Select(i => $"khac{i}")) + "</p>";
        var sharedMetaDesc = "Mô tả meta trùng nhau chuẩn độ dài trên năm mươi ký tự để kiểm chứng cảnh báo trùng lặp tại Trà Hiên.";

        await app.ExecuteAsync($$"""
            INSERT INTO platform.settings(key, value)
            VALUES ('seo.brand_name', '"Trà Hiên"'::jsonb)
            ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

            INSERT INTO media.assets(id, storage_key, mime_type, byte_size, width, height, default_alt, purpose) VALUES
              ('{{publicCoverId}}', 'catalog/remed/public-cover.webp', 'image/webp', 80000, 1400, 1200, 'Ảnh bìa công khai', 'catalog'),
              ('{{pendingOgId}}', 'pending/remed/not-done.webp', 'image/webp', 80000, 1400, 1200, 'Pending', 'catalog'),
              ('{{evidenceOgId}}', 'evidence/remed/private.webp', 'image/webp', 80000, 1400, 1200, 'Private', 'evidence'),
              ('{{inactiveVarCoverId}}', 'catalog/remed/inactive-var.webp', 'image/webp', 80000, 1400, 1200, 'Inactive Var', 'catalog');

            INSERT INTO catalog.product_types(id, code, name, sort_order, is_active) VALUES ('{{typeId}}', 'teapot', 'Ấm', 1, true);
            INSERT INTO catalog.attribute_definitions(id, product_type_id, code, name, data_type, unit, scope, is_variant_axis, is_visible, is_active, sort_order)
            VALUES ('{{capAttrId}}', '{{typeId}}', 'capacity_ml', 'Dung tích', 'number', 'ml', 'variant', true, true, true, 1);

            INSERT INTO catalog.categories(id, slug, name, status, sort_order, seo_title, seo_description, focus_keyword)
            VALUES ('{{catId}}', 'cat-remed', 'Danh mục kiểm thử', 'visible', 1, 'Danh mục kiểm thử SEO', '{{sharedMetaDesc}}', 'danh muc kiem thu');

            INSERT INTO catalog.materials(id, slug, name, kind, status, sort_order, description_html, seo_title, seo_description, focus_keyword) VALUES
              ('{{matShortId}}', 'chu-ne-ngan', 'Chu Nê', 'clay', 'published', 1, '<p>Mô tả ngắn vài chục từ về đất chu nê.</p>', 'Chu Nê ngắn Trà Hiên', 'Mô tả chất liệu Chu Nê đủ dài năm mươi ký tự nhưng bài chi tiết dưới bốn trăm từ.', 'dat chu ne'),
              ('{{matRichId}}', 'tu-ne-day-du', 'Tử Nê', 'clay', 'published', 2, '{{rich420Words}}', 'Tử Nê đầy đủ Trà Hiên', 'Mô tả chất liệu Tử Nê đầy đủ dài hơn năm mươi ký tự và bài chi tiết trên bốn trăm từ.', 'dat tu ne'),
              ('{{matDraftId}}', 'dat-nhap', 'Đất Nháp', 'clay', 'draft', 3, '<p>Nháp.</p>', NULL, NULL, NULL);

            INSERT INTO catalog.artisans(id, slug, name, status, bio_html, seo_title, seo_description, focus_keyword) VALUES
              ('{{artShortId}}', 'chu-ban-ngan', 'Chu Bân', 'published', '<p>Tiểu sử ngắn dưới bốn trăm từ.</p>', 'Nghệ nhân Chu Bân', 'Tiểu sử nghệ nhân Chu Bân đủ dài năm mươi ký tự nhưng nội dung chi tiết dưới 400 từ.', 'nghe nhan chu ban'),
              ('{{artRichId}}', 'co-canh-chau', 'Cố Cảnh Châu', 'published', '{{rich420Words}}', 'Nghệ nhân Cố Cảnh Châu', 'Tiểu sử nghệ nhân Cố Cảnh Châu đủ dài và đầy đủ trên bốn trăm từ chi tiết.', 'nghe nhan co canh chau');

            INSERT INTO catalog.products(id, sku_base, product_type_id, slug, name, short_description, description_html, care_html, description_word_count, primary_category_id, material_id, artisan_id, status, published_at, seo_title, seo_description, focus_keyword, robots_noindex, og_media_id, search_text) VALUES
              ('{{prodFullId}}', 'AM-RM-0001', '{{typeId}}', 'am-van-lo', 'Ấm Văn Lộ', 'Mô tả ngắn hợp lệ', '{{prodWords160}}', '<p>Tráng nước sôi trước khi pha.</p>', 170, '{{catId}}', '{{matShortId}}', '{{artShortId}}', 'active', now(), NULL, '{{sharedMetaDesc}}', 'am van lo', false, '{{pendingOgId}}', 'am van lo'),
              ('{{prodMissingId}}', 'AM-RM-0002', '{{typeId}}', 'am-thieu-thong-tin', 'Ấm Thiếu Thông Tin', 'Mô tả ngắn', '{{prodWords160Alt}}', NULL, 170, '{{catId}}', '{{matDraftId}}', NULL, 'active', now(), 'Ấm Thiếu Thông Tin Trà Hiên', 'Mô tả SEO duy nhất cho ấm thiếu hướng dẫn bảo quản, chất liệu xuất bản, nghệ nhân và từ khóa chính.', NULL, false, '{{evidenceOgId}}', 'am thieu'),
              ('{{prodNoindexDupDescId}}', 'AM-RM-0003', '{{typeId}}', 'am-noindex-dup', 'Ấm Noindex Trùng Meta', 'Mô tả ngắn', '{{prodWords160}}', '<p>Bảo quản khô ráo.</p>', 170, '{{catId}}', '{{matRichId}}', '{{artRichId}}', 'active', now(), 'Ấm Noindex Trùng Meta', '{{sharedMetaDesc}}', 'am noindex', true, NULL, 'am noindex'),
              ('{{prodDraftTargetId}}', 'AM-RM-0004', '{{typeId}}', 'am-nhap-check', 'Ấm Nháp Check', 'Mô tả ngắn', '{{prodWords160}}', '<p>Bảo quản khô ráo.</p>', 170, '{{catId}}', '{{matShortId}}', '{{artShortId}}', 'draft', NULL, NULL, 'Mô tả cho ấm nháp kiểm tra page-check với biến thể active.', 'am nhap', false, NULL, 'am nhap');

            INSERT INTO catalog.variants(id, product_id, sku, price_vnd, status, position) VALUES
              ('{{activeVarId}}', '{{prodFullId}}', 'AM-RM-0001-180', 3500000, 'active', 1),
              ('{{inactiveVarId}}', '{{prodFullId}}', 'AM-RM-0001-OLD', 3000000, 'inactive', 0),
              ('{{draftVarId}}', '{{prodDraftTargetId}}', 'AM-RM-0004-200', NULL, 'active', 1);
            INSERT INTO catalog.product_categories(product_id, category_id) VALUES ('{{prodFullId}}', '{{catId}}');

            INSERT INTO catalog.variant_attribute_values(variant_id, attribute_id, value_number) VALUES
              ('{{activeVarId}}', '{{capAttrId}}', 180),
              ('{{draftVarId}}', '{{capAttrId}}', 200);

            INSERT INTO catalog.product_media(id, product_id, variant_id, asset_id, alt_text, sort_order, is_cover) VALUES
              ('{{Guid.CreateVersion7()}}', '{{prodFullId}}', '{{inactiveVarId}}', '{{inactiveVarCoverId}}', 'Inactive Cover', 0, true),
              ('{{Guid.CreateVersion7()}}', '{{prodFullId}}', '{{activeVarId}}', '{{publicCoverId}}', 'Public Active Cover', 1, false);

            INSERT INTO content.authors(id, slug, name, job_title, bio_html, status) VALUES ('{{authorId}}', 'tac-gia-remed', 'Minh Trà', 'Biên tập', '<p>Biên tập viên trà cụ.</p>', 'published');
            INSERT INTO content.pages(id, slug, kind, title, content_json, content_html, status, seo_title, seo_description) VALUES ('{{pageId}}', 'trang-remed', 'about', 'Về chúng tôi', '{"type":"doc"}'::jsonb, '<p>Nội dung trang tĩnh.</p>', 'published', 'Về Trà Hiên', 'Trang giới thiệu thương hiệu Trà Hiên đủ dài năm mươi ký tự không cần từ khóa chính.');
            """);

        using var runRes = await app.MutateAsync(HttpMethod.Post, "/api/v1/admin/seo/audit/run", new { });
        Assert.Equal(HttpStatusCode.OK, runRes.StatusCode);
        var report = (await runRes.Content.ReadFromJsonAsync<SeoAuditReport>())!;

        // 1. Decision 3: duplicate_meta_description is Warning, fires ONLY on indexable non-empty pages (catId + prodFullId), NEVER on prodNoindexDupDescId
        Assert.Contains(report.Items, i => i.Level == SeoAuditLevels.Warning && i.Code == SeoAuditCodes.DuplicateMetaDescription && i.EntityId == prodFullId);
        Assert.Contains(report.Items, i => i.Level == SeoAuditLevels.Warning && i.Code == SeoAuditCodes.DuplicateMetaDescription && i.EntityId == catId);
        Assert.DoesNotContain(report.Items, i => i.Code == SeoAuditCodes.DuplicateMetaDescription && i.EntityId == prodNoindexDupDescId);

        // 2. content_below_recommended_words (< 400 words) on Material & Artisan: Warning ONLY, NEVER alters indexable/sitemap!
        Assert.Contains(report.Items, i => i.Level == SeoAuditLevels.Warning && i.Code == SeoAuditCodes.ContentBelowRecommendedWords && i.EntityId == matShortId && i.Detail!.EndsWith("/400 từ", StringComparison.Ordinal));
        Assert.Contains(report.Items, i => i.Level == SeoAuditLevels.Warning && i.Code == SeoAuditCodes.ContentBelowRecommendedWords && i.EntityId == artShortId && i.Detail!.EndsWith("/400 từ", StringComparison.Ordinal));
        Assert.DoesNotContain(report.Items, i => i.Code == SeoAuditCodes.ContentBelowRecommendedWords && (i.EntityId == matRichId || i.EntityId == artRichId));
        var matShortCheck = (await app.Client.GetFromJsonAsync<SeoPageCheckResult>($"/api/v1/admin/seo/page-check?type=material&id={matShortId}"))!;
        Assert.True(matShortCheck.Indexable);

        // 3. Product warnings: care guide, published material, published artisan, focus keyword
        Assert.Contains(report.Items, i => i.Level == SeoAuditLevels.Warning && i.Code == SeoAuditCodes.MissingProductCareGuide && i.EntityId == prodMissingId);
        Assert.Contains(report.Items, i => i.Level == SeoAuditLevels.Warning && i.Code == SeoAuditCodes.MissingProductMaterial && i.EntityId == prodMissingId);
        Assert.Contains(report.Items, i => i.Level == SeoAuditLevels.Warning && i.Code == SeoAuditCodes.MissingProductArtisan && i.EntityId == prodMissingId);
        Assert.Contains(report.Items, i => i.Level == SeoAuditLevels.Warning && i.Code == SeoAuditCodes.MissingFocusKeyword && i.EntityId == prodMissingId);
        Assert.DoesNotContain(report.Items, i => i.Code == SeoAuditCodes.MissingProductCareGuide && i.EntityId == prodFullId);
        Assert.DoesNotContain(report.Items, i => i.Code == SeoAuditCodes.MissingProductMaterial && i.EntityId == prodFullId);
        Assert.DoesNotContain(report.Items, i => i.Code == SeoAuditCodes.MissingProductArtisan && i.EntityId == prodFullId);
        // Author and static Page do not have focus_keyword columns -> never flagged for missing_focus_keyword
        Assert.DoesNotContain(report.Items, i => i.Code == SeoAuditCodes.MissingFocusKeyword && (i.EntityId == authorId || i.EntityId == pageId));

        // 4. Capacity fallback title parity & public-only OG/cover resolution (skips pending/evidence OG & inactive variant cover)
        var prodCheck = (await app.Client.GetFromJsonAsync<SeoPageCheckResult>($"/api/v1/admin/seo/page-check?type=product&id={prodFullId}"))!;
        Assert.Equal("Ấm Văn Lộ – Chu Nê 180ml | Trà Hiên", prodCheck.SerpPreview.Title);
        Assert.Equal("https://assets.example.test/catalog/remed/public-cover.webp", prodCheck.OgPreview.ImageUrl);

        // Evidence OG on prodMissingId with no cover -> null OG URL (never leaks private evidence URL)
        var missingCheck = (await app.Client.GetFromJsonAsync<SeoPageCheckResult>($"/api/v1/admin/seo/page-check?type=product&id={prodMissingId}"))!;
        Assert.Null(missingCheck.OgPreview.ImageUrl);

        // Draft product page-check falls back to any active variant capacity (even when price is null)
        var draftCheck = (await app.Client.GetFromJsonAsync<SeoPageCheckResult>($"/api/v1/admin/seo/page-check?type=product&id={prodDraftTargetId}"))!;
        Assert.Equal("Ấm Nháp Check – Chu Nê 200ml | Trà Hiên", draftCheck.SerpPreview.Title);
    }

    [Fact]
    public async Task GAP_P317_05_AuthorizationPolicyOr_AllowsSalesOnAuditAndPageCheck_DeniesNotFound_AllowsContentOnAll()
    {
        await using var app = await P009Harness.CreateAsync(fixture);
        await app.LoginAsync();

        var pageId = Guid.CreateVersion7();
        await app.ExecuteAsync($$"""
            INSERT INTO content.pages(id, slug, kind, title, content_json, content_html, status)
            VALUES ('{{pageId}}', 'chinh-sach-test', 'custom', 'Chính sách test', '{"type":"doc"}'::jsonb, '<p>Nội dung</p>', 'published');
            INSERT INTO content.not_found_logs(path, hits, resolved) VALUES ('/auth-check-404', 2, false);
            """);

        // Create sales staff (has catalog.read, NO content.write), content staff (has content.write), and no-role staff (neither)
        var salesPassword = await CreateReadyStaffAsync(app, "sales-seo@example.test", "Nhân viên bán hàng", ["sales"]);
        var contentPassword = await CreateReadyStaffAsync(app, "content-seo@example.test", "Nhân viên nội dung", ["content"]);
        var noPermPassword = await CreateReadyStaffAsync(app, "noperm-seo@example.test", "Nhân viên không quyền", []);

        // 1. Anonymous -> 401
        using (var anon = app.Factory.CreateClient(new() { BaseAddress = new("https://localhost"), AllowAutoRedirect = false }))
        {
            using var res = await anon.GetAsync("/api/v1/admin/seo/audit");
            Assert.Equal(HttpStatusCode.Unauthorized, res.StatusCode);
        }

        // 2. Sales (catalog.read only): CAN access audit, audit/run, page-check; DENIED (403) on not-found & resolve
        using (var salesClient = await CreateLoggedInClientAsync(app, "sales-seo@example.test", salesPassword))
        {
            using (var r1 = await salesClient.GetAsync("/api/v1/admin/seo/audit"))
                Assert.Equal(HttpStatusCode.OK, r1.StatusCode);
            using (var r2 = await MutateWithClientAsync(salesClient, HttpMethod.Post, "/api/v1/admin/seo/audit/run", new { }))
                Assert.Equal(HttpStatusCode.OK, r2.StatusCode);
            using (var r3 = await salesClient.GetAsync($"/api/v1/admin/seo/page-check?type=page&id={pageId}"))
                Assert.Equal(HttpStatusCode.OK, r3.StatusCode);
            using (var r4 = await salesClient.GetAsync("/api/v1/admin/seo/not-found?resolved=false"))
                Assert.Equal(HttpStatusCode.Forbidden, r4.StatusCode);
            using (var r5 = await MutateWithClientAsync(salesClient, HttpMethod.Post, "/api/v1/admin/seo/not-found/resolve",
                new { path = "/auth-check-404", targetPath = (string?)null }))
                Assert.Equal(HttpStatusCode.Forbidden, r5.StatusCode);
        }

        // 3. Content (content.write): CAN access all 5 endpoints
        using (var contentClient = await CreateLoggedInClientAsync(app, "content-seo@example.test", contentPassword))
        {
            using (var r1 = await contentClient.GetAsync("/api/v1/admin/seo/audit"))
                Assert.Equal(HttpStatusCode.OK, r1.StatusCode);
            using (var r2 = await contentClient.GetAsync("/api/v1/admin/seo/not-found?resolved=false"))
                Assert.Equal(HttpStatusCode.OK, r2.StatusCode);
            using (var r3 = await MutateWithClientAsync(contentClient, HttpMethod.Post, "/api/v1/admin/seo/not-found/resolve",
                new { path = "/auth-check-404", targetPath = (string?)null }))
                Assert.Equal(HttpStatusCode.OK, r3.StatusCode);
        }

        // 4. Staff with neither catalog.read nor content.write -> 403 on ALL SEO & 404 endpoints
        using (var noPermClient = await CreateLoggedInClientAsync(app, "noperm-seo@example.test", noPermPassword))
        {
            using (var r1 = await noPermClient.GetAsync("/api/v1/admin/seo/audit"))
                Assert.Equal(HttpStatusCode.Forbidden, r1.StatusCode);
            using (var r2 = await MutateWithClientAsync(noPermClient, HttpMethod.Post, "/api/v1/admin/seo/audit/run", new { }))
                Assert.Equal(HttpStatusCode.Forbidden, r2.StatusCode);
            using (var r3 = await noPermClient.GetAsync($"/api/v1/admin/seo/page-check?type=page&id={pageId}"))
                Assert.Equal(HttpStatusCode.Forbidden, r3.StatusCode);
            using (var r4 = await noPermClient.GetAsync("/api/v1/admin/seo/not-found?resolved=false"))
                Assert.Equal(HttpStatusCode.Forbidden, r4.StatusCode);
        }
    }

    [Fact]
    public async Task BR_SEO_60_SeoAuditJob_RunsNightlyAt0230Vn_AndEnqueuesZeroPiiMonday0800VnTelegramOnce()
    {
        // Sunday 2026-12-06 02:29 VN = 2026-12-05 19:29 UTC
        var clock = new FixedClock(new DateTimeOffset(2026, 12, 5, 19, 29, 0, TimeSpan.Zero));
        var timeProvider = new FixedTimeProvider(clock);

        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(
            Clock: clock,
            TimeProvider: timeProvider,
            ConfigOverrides: new Dictionary<string, string?>
            {
                ["SITE_INDEXABLE"] = "true",
                ["Notifications:TelegramBotToken"] = "123456:synthetic-test-token",
                ["Notifications:AdminBaseUrl"] = "https://admin.example.test"
            }));

        await app.ExecuteAsync("""
            INSERT INTO platform.settings(key, value)
            VALUES ('notify.telegram_chat_id', '"-1001234567890"'::jsonb)
            ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
            INSERT INTO content.redirects(source_path, target_path)
            VALUES ('/job-chain-a', '/job-chain-b'),
                   ('/job-chain-b', '/kien-thuc');
            """);

        var cache = new SeoAuditSnapshotCache();
        var media = new MediaStorageOptions { PublicBaseUrl = "https://assets.example.test" };
        var notifOptions = new NotificationOptions
        {
            TelegramBotToken = "123456:synthetic-test-token",
            AdminBaseUrl = "https://admin.example.test"
        };

        var job = new SeoAuditJob(
            app.Factory.Services.GetRequiredService<IServiceScopeFactory>(),
            app.Configuration,
            timeProvider,
            clock,
            media,
            cache,
            notifOptions,
            NullLogger<SeoAuditJob>.Instance);

        // 1. 02:29 VN -> too early, nothing runs
        Assert.True(await job.RunOnceAsync());
        Assert.Null(cache.Current);

        // 2. 02:30 VN Sunday (2026-12-05 19:30 UTC) -> nightly audit runs, NO Telegram on Sunday
        clock.UtcNow = new DateTimeOffset(2026, 12, 5, 19, 30, 0, TimeSpan.Zero);
        Assert.True(await job.RunOnceAsync());
        Assert.NotNull(cache.Current);
        Assert.True(cache.Current.Summary.TotalErrors >= 1);
        Assert.Equal(0L, await ScalarAsync(app.RuntimeConnection,
            "SELECT count(*) FROM platform.outbox_messages WHERE type = 'NotificationDelivery'"));

        // 3. Monday 2026-12-07 08:00 VN = 2026-12-07 01:00 UTC -> audit + weekly Telegram enqueued once (0 PII)
        clock.UtcNow = new DateTimeOffset(2026, 12, 7, 1, 0, 0, TimeSpan.Zero);
        Assert.True(await job.RunOnceAsync());

        var payloads = new List<string>();
        await using (var conn = new NpgsqlConnection(app.RuntimeConnection))
        {
            await conn.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT payload::text FROM platform.outbox_messages WHERE type = 'NotificationDelivery'", conn);
            await using var reader = await cmd.ExecuteReaderAsync();
            while (await reader.ReadAsync()) payloads.Add(reader.GetString(0));
        }

        var payloadJson = Assert.Single(payloads);
        Assert.True(NotificationDeliveryPayload.TryParse(payloadJson, out var delivery));
        Assert.Equal(NotificationChannels.Telegram, delivery.Channel);
        Assert.Equal(NotificationTemplateNames.SeoAuditWeeklyShop, delivery.Template);
        Assert.Equal(NotificationRefTypes.SeoAuditWeekly, delivery.RefType);
        Assert.Contains("Báo cáo SEO Audit hàng tuần (07/12/2026)", delivery.TextBody, StringComparison.Ordinal);
        Assert.Contains("https://admin.example.test/seo", delivery.TextBody, StringComparison.Ordinal);
        // Zero PII / raw paths in weekly Telegram summary
        Assert.DoesNotContain("/job-chain-a", delivery.TextBody, StringComparison.Ordinal);
        Assert.DoesNotContain("owner@example.test", delivery.TextBody, StringComparison.Ordinal);

        // 4. Re-running later on the same Monday (even with a fresh job instance simulating restart) deduplicates via outbox!
        var restartedJob = new SeoAuditJob(
            app.Factory.Services.GetRequiredService<IServiceScopeFactory>(),
            app.Configuration,
            timeProvider,
            clock,
            media,
            cache,
            notifOptions,
            NullLogger<SeoAuditJob>.Instance);
        Assert.True(await restartedJob.RunOnceAsync());
        Assert.Equal(1L, await ScalarAsync(app.RuntimeConnection,
            "SELECT count(*) FROM platform.outbox_messages WHERE type = 'NotificationDelivery'"));
    }

    private static HttpRequestMessage CreateNotFoundRequest(string jsonBody, string? secret)
    {
        var req = new HttpRequestMessage(HttpMethod.Post, "/api/v1/store/not-found")
        {
            Content = new StringContent(jsonBody, Encoding.UTF8, "application/json")
        };
        if (secret is not null)
        {
            req.Headers.Add(StoreNotFoundEndpoints.SecretHeaderName, secret);
        }
        return req;
    }

    private static async Task<string> CreateReadyStaffAsync(P009Harness app, string email, string displayName, string[] roles)
    {
        const string tempPassword = "Synthetic-Initial-P317!";
        using var createRes = await app.MutateAsync(HttpMethod.Post, "/api/v1/admin/staff", new
        {
            email,
            displayName,
            initialPassword = tempPassword,
            roles
        });
        Assert.Equal(HttpStatusCode.OK, createRes.StatusCode);

        // Complete mandatory first-password change so staff_ready = true
        const string finalPassword = "Synthetic-Ready-P317!";
        using var staffClient = app.Factory.CreateClient(new() { BaseAddress = new("https://localhost"), AllowAutoRedirect = false });
        using (var loginRes = await MutateWithClientAsync(staffClient, HttpMethod.Post, "/api/v1/admin/auth/login",
            new { email, password = tempPassword }))
            Assert.Equal(HttpStatusCode.OK, loginRes.StatusCode);
        using (var pwRes = await MutateWithClientAsync(staffClient, HttpMethod.Post, "/api/v1/admin/auth/change-password",
            new { currentPassword = tempPassword, newPassword = finalPassword }))
            Assert.Equal(HttpStatusCode.NoContent, pwRes.StatusCode);

        return finalPassword;
    }

    private static async Task<HttpClient> CreateLoggedInClientAsync(P009Harness app, string email, string password)
    {
        var client = app.Factory.CreateClient(new() { BaseAddress = new("https://localhost"), AllowAutoRedirect = false });
        using var res = await MutateWithClientAsync(client, HttpMethod.Post, "/api/v1/admin/auth/login", new { email, password });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        return client;
    }

    private static async Task<HttpResponseMessage> MutateWithClientAsync(HttpClient client, HttpMethod method, string path, object body)
    {
        using var csrf = await client.GetAsync("/api/v1/admin/auth/csrf");
        var token = (await csrf.Content.ReadFromJsonAsync<CsrfResponse>())!.Token;
        using var request = new HttpRequestMessage(method, path) { Content = JsonContent.Create(body) };
        request.Headers.Add("X-CSRF-TOKEN", token);
        request.Headers.Add("X-Correlation-ID", "3cfd2f4d-8d0b-4fc5-b39e-7c81701a221d");
        return await client.SendAsync(request);
    }

    private static async Task<object?> ScalarAsync(string connStr, string sql)
    {
        await using var conn = new NpgsqlConnection(connStr);
        await conn.OpenAsync();
        await using var cmd = new NpgsqlCommand(sql, conn);
        return await cmd.ExecuteScalarAsync();
    }

    private static async Task ExecuteAsync(string connStr, string sql)
    {
        await using var conn = new NpgsqlConnection(connStr);
        await conn.OpenAsync();
        await using var cmd = new NpgsqlCommand(sql, conn);
        await cmd.ExecuteNonQueryAsync();
    }
}
