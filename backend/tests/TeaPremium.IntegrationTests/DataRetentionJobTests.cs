using System.Collections.Concurrent;
using System.Globalization;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using TeaPremium.Application.Retention;
using TeaPremium.Application.Time;
using TeaPremium.Infrastructure.Jobs;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.IntegrationTests;

[System.Diagnostics.CodeAnalysis.SuppressMessage("Naming", "CA1707", Justification = "Preserve required BR-* identifiers in test names.")]
public sealed class DataRetentionJobTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private sealed class MutableClock(DateTimeOffset now) : IClock
    {
        public DateTimeOffset UtcNow { get; set; } = now;
    }

    private sealed class StaticOptionsMonitor(DataRetentionOptions value) : IOptionsMonitor<DataRetentionOptions>
    {
        public DataRetentionOptions CurrentValue { get; set; } = value;
        public DataRetentionOptions Get(string? name) => CurrentValue;
        public IDisposable? OnChange(Action<DataRetentionOptions, string?> listener) => null;
    }

    private sealed class CapturingLogger : ILogger<DataRetentionJob>
    {
        private readonly ConcurrentQueue<string> _entries = new();
        public string[] Entries => _entries.ToArray();
        public string Text => string.Join('\n', _entries);
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;
        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
            => _entries.Enqueue(formatter(state, exception));
    }

    [Fact]
    public async Task BR_CRM_12_DryRunDefaultIsFailClosedZeroDeletesZeroPiiAndRespects0300VnWindow()
    {
        // 02:59:00 Asia/Ho_Chi_Minh = 19:59:00 UTC previous day -> NOT due yet.
        var before0300Vn = new DateTimeOffset(2026, 12, 5, 19, 59, 0, TimeSpan.Zero);
        var clock = new MutableClock(before0300Vn);
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock));

        var secretTokenHash = "deadbeef0123456789abcdef0123456789abcdef0123456789abcdef01234567";
        var secretRecipientHash = "cafebabe0123456789abcdef0123456789abcdef0123456789abcdef01234567";
        var secretStorageKey = "pending/secret-upload-object-key-do-not-log.jpg";
        var linkId = Guid.CreateVersion7();

        await app.ExecuteAsync($"""
            INSERT INTO sales.carts(id,token_hash,created_at,updated_at,expires_at)
            VALUES ('{Guid.CreateVersion7()}','{secretTokenHash}','2026-10-01T00:00:00Z','2026-10-01T00:00:00Z','2026-11-01T00:00:00Z'),
                   ('{Guid.CreateVersion7()}','active-cart-hash','2026-12-05T00:00:00Z','2026-12-05T00:00:00Z','2027-01-05T00:00:00Z');
            INSERT INTO platform.notification_logs(id,channel,template,recipient_hash,status,created_at)
            VALUES ('{Guid.CreateVersion7()}','email','order_placed_customer','{secretRecipientHash}','sent','2026-01-01T00:00:00Z'),
                   ('{Guid.CreateVersion7()}','email','order_placed_customer','fresh-recipient-hash','sent','2026-12-01T00:00:00Z');
            INSERT INTO media.upload_sessions(id,storage_key,original_name,mime_type,expected_bytes,purpose,status,created_at,expires_at)
            VALUES ('{Guid.CreateVersion7()}','{secretStorageKey}','secret-name.jpg','image/jpeg',1024,'catalog','expired','2026-12-01T00:00:00Z','2026-12-01T00:10:00Z'),
                   ('{Guid.CreateVersion7()}','pending/keep-pending.jpg','keep.jpg','image/jpeg',1024,'catalog','pending','2026-12-01T00:00:00Z','2026-12-01T00:10:00Z');
            INSERT INTO platform.web_vitals_samples(recorded_at,page_type,metric,value,device)
            VALUES ('2026-10-01T00:00:00Z','product','LCP',1850.5,'mobile'),
                   ('2026-12-01T00:00:00Z','home','CLS',0.02,'desktop');
            INSERT INTO marketing.tracking_links(id,code,target_path)
            VALUES ('{linkId}','RetLk001','/');
            INSERT INTO marketing.link_clicks(id,link_id,visitor_id,clicked_at,is_bot)
            VALUES ('{Guid.CreateVersion7()}','{linkId}','{Guid.NewGuid()}','2025-10-01T00:00:00Z',false),
                   ('{Guid.CreateVersion7()}','{linkId}','{Guid.NewGuid()}','2026-11-01T00:00:00Z',false);
            """);

        var logger = new CapturingLogger();
        var options = new StaticOptionsMonitor(new DataRetentionOptions()); // default DeletionEnabled = false
        Assert.False(options.CurrentValue.DeletionEnabled);

        using var job = CreateJob(app, clock, options, logger);

        // 1. Before 03:00 VN -> no-op.
        Assert.True(await job.RunOnceAsync());
        Assert.Null(job.LastCommittedSummary);
        Assert.Empty(logger.Entries);

        // 2. At 03:00:00 VN (20:00:00 UTC Dec 5) -> dry-run counts exact expired rows, performs 0 DELETE.
        clock.UtcNow = new DateTimeOffset(2026, 12, 5, 20, 0, 0, TimeSpan.Zero);
        Assert.True(await job.RunOnceAsync());

        var summary = job.LastCommittedSummary;
        Assert.NotNull(summary);
        Assert.Equal(new DateOnly(2026, 12, 6), summary.VietnamDate);
        Assert.False(summary.DeletionEnabled);
        Assert.Equal(1, summary.EligibleCarts);
        Assert.Equal(1, summary.EligibleNotificationLogs);
        Assert.Equal(1, summary.EligibleExpiredUploadSessions);
        Assert.Equal(1, summary.EligibleWebVitalsSamples);
        Assert.Equal(30, summary.WebVitalsDays);
        Assert.Equal(1, summary.EligibleLinkClicks);
        Assert.Equal(400, summary.LinkClicksDays);
        Assert.Equal(0, summary.DeletedCarts);
        Assert.Equal(0, summary.DeletedNotificationLogs);
        Assert.Equal(0, summary.DeletedExpiredUploadSessions);
        Assert.Equal(0, summary.DeletedWebVitalsSamples);
        Assert.Equal(0, summary.DeletedLinkClicks);

        // Verify 0 deletes actually occurred in DB, and dry-run completion marker was recorded.
        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            Assert.Equal(2, await db.Set<Cart>().CountAsync());
            Assert.Equal(2, await db.NotificationLogs.CountAsync());
            Assert.Equal(2, await db.Set<UploadSession>().CountAsync());
            Assert.Equal(2, await db.WebVitalsSamples.CountAsync());
            Assert.Equal(2, await db.Set<LinkClick>().CountAsync());
            Assert.Equal(1, await db.OutboxMessages.CountAsync(x => x.Type == DataRetentionJob.DryRunCompletionMessageType && x.Status == "processed"));
        }

        // Verify zero PII / hashes / storage keys / filenames leaked into logs.
        Assert.Single(logger.Entries);
        Assert.Contains("mode=dry_run", logger.Text, StringComparison.Ordinal);
        Assert.DoesNotContain(secretTokenHash, logger.Text, StringComparison.Ordinal);
        Assert.DoesNotContain(secretRecipientHash, logger.Text, StringComparison.Ordinal);
        Assert.DoesNotContain(secretStorageKey, logger.Text, StringComparison.Ordinal);
        Assert.DoesNotContain("secret-name.jpg", logger.Text, StringComparison.Ordinal);

        // 3. Second run on the SAME Vietnam date -> skipped by completion marker (no duplicate log).
        clock.UtcNow = new DateTimeOffset(2026, 12, 6, 5, 0, 0, TimeSpan.Zero);
        Assert.True(await job.RunOnceAsync());
        Assert.Single(logger.Entries);
    }

    [Fact]
    public async Task BR_CRM_12_DeletionEnabledDeletesOver500BatchesCascadesItemsHonorsSettingsAndPreservesActiveRows()
    {
        // 03:15:00 VN on 2026-12-06 = 20:15:00 UTC on 2026-12-05
        var at0315Vn = new DateTimeOffset(2026, 12, 5, 20, 15, 0, TimeSpan.Zero);
        var clock = new MutableClock(at0315Vn);
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock));

        // Override retention settings to prove DataRetentionJob reads platform.settings dynamically.
        await app.ExecuteAsync("""
            UPDATE platform.settings SET value = '15' WHERE key = 'retention.carts_days';
            UPDATE platform.settings SET value = '90' WHERE key = 'retention.notification_logs_days';
            UPDATE platform.settings SET value = '12' WHERE key = 'retention.abandoned_upload_hours';
            UPDATE platform.settings SET value = '14' WHERE key = 'retention.web_vitals_days';
            UPDATE platform.settings SET value = '100' WHERE key = 'retention.link_clicks_days';
            """);

        // Seed 1 sellable variant so expired carts can hold cart_items (verifying ON DELETE CASCADE).
        var typeId = Guid.CreateVersion7();
        var catId = Guid.CreateVersion7();
        var productId = Guid.CreateVersion7();
        var variantId = Guid.CreateVersion7();
        await app.ExecuteAsync($"""
            INSERT INTO catalog.product_types(id,code,sku_prefix,name) VALUES ('{typeId}','teapot','AM','Ấm');
            INSERT INTO catalog.categories(id,slug,name,status,sort_order) VALUES ('{catId}','am','Ấm','visible',1);
            INSERT INTO catalog.products(id,product_type_id,primary_category_id,slug,sku_base,name,short_description,description_html,status,published_at)
            VALUES ('{productId}','{typeId}','{catId}','am-ret','AM-XX-9001','Ấm Ret','S','<p>D</p>','active','2026-12-01T00:00:00Z');
            INSERT INTO catalog.variants(id,product_id,sku,name,price_vnd,is_unique_piece,status,position)
            VALUES ('{variantId}','{productId}','AM-XX-9001','V1',100000,false,'active',1);
            """);

        // Seed > 500 rows per table (520 expired carts + items, 510 old notification_logs, 505 aged expired upload_sessions)
        // plus rows that MUST NOT be deleted.
        var sql = new StringBuilder();
        var expiredCartId1 = Guid.CreateVersion7();
        var activeCartId = Guid.CreateVersion7();

        // 519 expired carts by expires_at + 1 cart aged beyond overridden retention.carts_days (15d) even with future expires_at.
        sql.AppendLine("INSERT INTO sales.carts(id,token_hash,created_at,updated_at,expires_at) VALUES");
        for (var i = 0; i < 519; i++)
        {
            var id = i == 0 ? expiredCartId1 : Guid.CreateVersion7();
            sql.AppendLine(CultureInfo.InvariantCulture, $"('{id}','exp-cart-{i:0000}','2026-10-01T00:00:00Z','2026-10-01T00:00:00Z','2026-11-01T00:00:00Z'),");
        }
        sql.AppendLine(CultureInfo.InvariantCulture, $"('{Guid.CreateVersion7()}','aged-by-setting-cart','2026-11-01T00:00:00Z','2026-11-10T00:00:00Z','2027-01-01T00:00:00Z'),");
        sql.AppendLine(CultureInfo.InvariantCulture, $"('{activeCartId}','keep-active-cart','2026-12-01T00:00:00Z','2026-12-01T00:00:00Z','2027-01-01T00:00:00Z');");

        sql.AppendLine(CultureInfo.InvariantCulture, $"""
            INSERT INTO sales.cart_items(cart_id,variant_id,quantity,added_at)
            VALUES ('{expiredCartId1}','{variantId}',2,'2026-10-01T00:00:00Z'),
                   ('{activeCartId}','{variantId}',1,'2026-12-01T00:00:00Z');
            """);

        sql.AppendLine("INSERT INTO platform.notification_logs(id,channel,template,recipient_hash,status,created_at) VALUES");
        for (var i = 0; i < 510; i++)
        {
            sql.AppendLine(CultureInfo.InvariantCulture, $"('{Guid.CreateVersion7()}','email','order_placed_customer','old-rec-{i:0000}','sent','2026-08-01T00:00:00Z'),");
        }
        sql.AppendLine(CultureInfo.InvariantCulture, $"('{Guid.CreateVersion7()}','email','order_placed_customer','keep-rec-fresh','sent','2026-11-01T00:00:00Z');");

        sql.AppendLine("INSERT INTO media.upload_sessions(id,storage_key,original_name,mime_type,expected_bytes,purpose,status,created_at,expires_at) VALUES");
        for (var i = 0; i < 505; i++)
        {
            sql.AppendLine(CultureInfo.InvariantCulture, $"('{Guid.CreateVersion7()}','pending/exp-{i:0000}.jpg','e.jpg','image/jpeg',1024,'catalog','expired','2026-12-04T00:00:00Z','2026-12-04T00:10:00Z'),");
        }
        // Must preserve: recent expired (< 12h), old pending, old failed, old completed.
        sql.AppendLine(CultureInfo.InvariantCulture, $"('{Guid.CreateVersion7()}','pending/recent-exp.jpg','r.jpg','image/jpeg',1024,'catalog','expired','2026-12-05T15:00:00Z','2026-12-05T15:10:00Z'),");
        sql.AppendLine(CultureInfo.InvariantCulture, $"('{Guid.CreateVersion7()}','pending/old-pending.jpg','p.jpg','image/jpeg',1024,'catalog','pending','2026-12-01T00:00:00Z','2026-12-01T00:10:00Z'),");
        sql.AppendLine(CultureInfo.InvariantCulture, $"('{Guid.CreateVersion7()}','pending/old-failed.jpg','f.jpg','image/jpeg',1024,'catalog','failed','2026-12-01T00:00:00Z','2026-12-01T00:10:00Z'),");
        sql.AppendLine(CultureInfo.InvariantCulture, $"('{Guid.CreateVersion7()}','catalog/old-completed.jpg','c.jpg','image/jpeg',1024,'catalog','completed','2026-12-01T00:00:00Z','2026-12-01T00:10:00Z');");

        sql.AppendLine("INSERT INTO platform.web_vitals_samples(recorded_at,page_type,metric,value,device) VALUES");
        for (var i = 0; i < 512; i++)
        {
            sql.AppendLine(CultureInfo.InvariantCulture, $"('2026-11-10T00:00:00Z','product','LCP',{1200 + i},'mobile'),");
        }
        sql.AppendLine("('2026-12-01T00:00:00Z','home','INP',85.5,'desktop');");

        var clickLinkId = Guid.CreateVersion7();
        var freshClickId = Guid.CreateVersion7();
        sql.AppendLine(CultureInfo.InvariantCulture, $"INSERT INTO marketing.tracking_links(id,code,target_path) VALUES ('{clickLinkId}','RetLk002','/');");
        sql.AppendLine("INSERT INTO marketing.link_clicks(id,link_id,visitor_id,clicked_at,is_bot) VALUES");
        for (var i = 0; i < 508; i++)
        {
            sql.AppendLine(CultureInfo.InvariantCulture, $"('{Guid.CreateVersion7()}','{clickLinkId}','{Guid.NewGuid()}','2026-08-01T00:00:00Z',false),");
        }
        sql.AppendLine(CultureInfo.InvariantCulture, $"('{freshClickId}','{clickLinkId}','{Guid.NewGuid()}','2026-11-15T00:00:00Z',false);");

        // Finished messages older than the 90 day window go. Unfinished ones, dead ones nobody handled yet,
        // recent ones and the memory of ActivateScheduledPrices stay.
        sql.AppendLine("INSERT INTO platform.outbox_messages(id,type,payload,occurred_at,available_at,attempts,status,processed_at) VALUES");
        for (var i = 0; i < 503; i++)
        {
            sql.AppendLine(CultureInfo.InvariantCulture, $"('{Guid.CreateVersion7()}','OrderPlaced','{{}}','2026-08-01T00:00:00Z','2026-08-01T00:00:00Z',1,'processed','2026-08-01T00:01:00Z'),");
        }
        sql.AppendLine(CultureInfo.InvariantCulture, $"""
            ('{Guid.CreateVersion7()}','NotificationDelivery','{"{}"}','2026-08-01T00:00:00Z','2026-08-01T00:00:00Z',10,'dead',NULL),
            ('{Guid.CreateVersion7()}','KeepDead','{"{}"}','2026-08-01T00:00:00Z','2026-08-01T00:00:00Z',10,'dead',NULL),
            ('{Guid.CreateVersion7()}','KeepPending','{"{}"}','2026-08-01T00:00:00Z','2026-08-01T00:00:00Z',0,'pending',NULL),
            ('{Guid.CreateVersion7()}','KeepRecent','{"{}"}','2026-11-01T00:00:00Z','2026-11-01T00:00:00Z',1,'processed','2026-11-01T00:01:00Z'),
            ('{Guid.CreateVersion7()}','{ActivateScheduledPricesJob.CheckpointMessageType}','{"{}"}','2026-08-01T00:00:00Z','2026-08-01T00:00:00Z',0,'processed','2026-08-01T00:00:00Z');
            """);

        await app.ExecuteAsync(sql.ToString());

        var logger = new CapturingLogger();
        var options = new StaticOptionsMonitor(new DataRetentionOptions { DeletionEnabled = false });
        using var job = CreateJob(app, clock, options, logger);

        // Step 1: Run dry-run first on Dec 6 VN -> 0 deletes.
        Assert.True(await job.RunOnceAsync());
        Assert.Equal(0, job.LastCommittedSummary!.DeletedCarts);
        Assert.Equal(0, job.LastCommittedSummary.DeletedWebVitalsSamples);
        Assert.Equal(520, job.LastCommittedSummary.EligibleCarts);
        Assert.Equal(510, job.LastCommittedSummary.EligibleNotificationLogs);
        Assert.Equal(505, job.LastCommittedSummary.EligibleExpiredUploadSessions);
        Assert.Equal(512, job.LastCommittedSummary.EligibleWebVitalsSamples);
        Assert.Equal(508, job.LastCommittedSummary.EligibleLinkClicks);
        Assert.Equal(0, job.LastCommittedSummary.DeletedLinkClicks);
        Assert.Equal(504, job.LastCommittedSummary.EligibleOutboxMessages);
        Assert.Equal(0, job.LastCommittedSummary.DeletedOutboxMessages);

        // Step 2: Enable DeletionEnabled on the SAME VN date -> runs full batched delete (> 500 per table)!
        options.CurrentValue = new DataRetentionOptions { DeletionEnabled = true };
        Assert.True(await job.RunOnceAsync());

        var summary = job.LastCommittedSummary!;
        Assert.True(summary.DeletionEnabled);
        Assert.Equal(15, summary.CartsDays);
        Assert.Equal(90, summary.NotificationLogsDays);
        Assert.Equal(12, summary.AbandonedUploadHours);
        Assert.Equal(14, summary.WebVitalsDays);
        Assert.Equal(100, summary.LinkClicksDays);
        Assert.Equal(520, summary.DeletedCarts);
        Assert.Equal(510, summary.DeletedNotificationLogs);
        Assert.Equal(505, summary.DeletedExpiredUploadSessions);
        Assert.Equal(512, summary.DeletedWebVitalsSamples);
        Assert.Equal(508, summary.DeletedLinkClicks);
        Assert.Equal(504, summary.DeletedOutboxMessages);
        Assert.Contains("mode=delete", logger.Text, StringComparison.Ordinal);

        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var remainingCart = await db.Set<Cart>().SingleAsync();
            Assert.Equal(activeCartId, remainingCart.Id);
            var remainingItem = await db.Set<CartItem>().SingleAsync();
            Assert.Equal(activeCartId, remainingItem.CartId);

            var remainingLog = await db.NotificationLogs.SingleAsync();
            Assert.Equal("keep-rec-fresh", remainingLog.RecipientHash);

            var remainingUploads = await db.Set<UploadSession>().OrderBy(u => u.Status).Select(u => u.Status).ToArrayAsync();
            Assert.Equal(["completed", "expired", "failed", "pending"], (IEnumerable<string>)remainingUploads);

            var remainingVital = await db.WebVitalsSamples.SingleAsync();
            Assert.Equal("home", remainingVital.PageType);
            Assert.Equal("INP", remainingVital.Metric);

            var remainingClick = await db.Set<LinkClick>().SingleAsync();
            Assert.Equal(freshClickId, remainingClick.Id);

            var keptTypes = await db.OutboxMessages.Where(x => !x.Type.StartsWith("DataRetention")).Select(x => x.Type).ToArrayAsync();
            Assert.Equal([ActivateScheduledPricesJob.CheckpointMessageType, "KeepDead", "KeepPending", "KeepRecent"], keptTypes.Order(StringComparer.Ordinal));

            Assert.Equal(1, await db.OutboxMessages.CountAsync(x => x.Type == DataRetentionJob.DeletionCompletionMessageType && x.Status == "processed"));
        }

        // Step 3: Running again on the same VN date is skipped (completion marker prevents duplicate execution).
        var entriesBefore = logger.Entries.Length;
        Assert.True(await job.RunOnceAsync());
        Assert.Equal(entriesBefore, logger.Entries.Length);

        // Step 4: Next Vietnam calendar day at 03:00 VN runs again cleanly with 0 eligible rows.
        clock.UtcNow = at0315Vn.AddDays(1);
        Assert.True(await job.RunOnceAsync());
        Assert.Equal(entriesBefore + 1, logger.Entries.Length);
        Assert.Equal(new DateOnly(2026, 12, 7), job.LastCommittedSummary!.VietnamDate);
        Assert.Equal(0, job.LastCommittedSummary.DeletedCarts);
    }

    private static DataRetentionJob CreateJob(
        P009Harness app,
        IClock clock,
        IOptionsMonitor<DataRetentionOptions> options,
        ILogger<DataRetentionJob> logger)
    {
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["ConnectionStrings:Default"] = app.RuntimeConnection })
            .Build();
        return new DataRetentionJob(
            app.Factory.Services.GetRequiredService<IServiceScopeFactory>(),
            config,
            TimeProvider.System,
            clock,
            options,
            logger);
    }
}
