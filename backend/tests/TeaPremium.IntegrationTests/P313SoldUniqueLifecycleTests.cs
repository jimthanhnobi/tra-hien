using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Npgsql;
using NpgsqlTypes;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Inventory;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Outbox;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Orders;
using TeaPremium.Infrastructure.Content;
using TeaPremium.Infrastructure.Jobs;
using TeaPremium.Infrastructure.Persistence;
using static TeaPremium.IntegrationTests.OrderConcurrencyTests;

namespace TeaPremium.IntegrationTests;

// P3-13: BR-SEO-20..23, AC-P3-12, AC-P3-13.
public sealed class P313SoldUniqueLifecycleTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private static readonly DateTimeOffset BaseTime = new(2026, 6, 1, 8, 0, 0, TimeSpan.Zero);
    private static readonly OrderContactSnapshot Contact = new(
        "Buyer P313", "+84900000313", "p313@example.invalid",
        "Receiver P313", "+84900000314", "79", "TP Ho Chi Minh", "79001", "Phuong 1", "18 Duong Tra");
    private static readonly OrderAttributionSnapshot Attribution = new(OrderAcquisitionSource.Direct, true);

    private sealed class MutableClock(DateTimeOffset initial) : IClock
    {
        public DateTimeOffset UtcNow { get; set; } = initial;
    }

    private static ArchiveSoldUniqueProductsJob CreateJob(P009Harness app, IClock clock)
    {
        var jobConfig = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["ConnectionStrings:Default"] = app.RuntimeConnection })
            .Build();
        return new ArchiveSoldUniqueProductsJob(
            app.Factory.Services.GetRequiredService<IServiceScopeFactory>(),
            jobConfig,
            TimeProvider.System,
            clock,
            NullLogger<ArchiveSoldUniqueProductsJob>.Instance);
    }

    [Fact]
    public async Task AcP312SoldUniqueLifecycleArchivesAfter180DaysHonorsKeepFlagAndFlattensRedirectChains()
    {
        var clock = new MutableClock(BaseTime);
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock));

        // Seed published artisan, published material, visible category, and 2 sold unique products:
        // one regular (seo_keep_after_sold=false), one preserved (seo_keep_after_sold=true).
        var typeId = Guid.CreateVersion7();
        var artisanId = Guid.CreateVersion7();
        var materialId = Guid.CreateVersion7();
        var catId = Guid.CreateVersion7();
        var customerId = Guid.CreateVersion7();
        var archiveProductId = Guid.CreateVersion7();
        var archiveVariantId = Guid.CreateVersion7();
        var keepProductId = Guid.CreateVersion7();
        var keepVariantId = Guid.CreateVersion7();

        await app.ExecuteAsync($"""
            INSERT INTO catalog.product_types(id,code,name,sku_prefix) VALUES ('{typeId}','teapot','Ấm tử sa','AM');
            INSERT INTO catalog.artisans(id,slug,name,status,first_published_at) VALUES ('{artisanId}','chu-ban','Chu Bân','published',now());
            INSERT INTO catalog.materials(id,slug,name,kind,status,first_published_at) VALUES ('{materialId}','chu-ne','Chu Nê','clay','published',now());
            INSERT INTO catalog.categories(id,slug,name,status,first_published_at) VALUES ('{catId}','am-tu-sa','Ấm tử sa','visible',now());
            INSERT INTO crm.customers(id,code,full_name,phone_e164,origin,acquisition_source,created_by)
            VALUES ('{customerId}','KH-P313-01','Khách P313','+84900000313','web','direct','{app.OwnerId}');

            INSERT INTO catalog.products(id,product_type_id,sku_base,slug,name,status,published_at,first_published_at,primary_category_id,material_id,artisan_id,seo_keep_after_sold,description_word_count,search_text)
            VALUES
              ('{archiveProductId}','{typeId}','AM-CN-3131','am-doc-ban-313','Ấm Độc Bản 313','active',now(),now(),'{catId}','{materialId}','{artisanId}',false,180,'am doc ban 313'),
              ('{keepProductId}','{typeId}','AM-CN-3132','am-doc-ban-keep','Ấm Độc Bản Giữ Lại','active',now(),now(),'{catId}','{materialId}','{artisanId}',true,180,'am doc ban keep');

            INSERT INTO catalog.product_categories(product_id,category_id) VALUES
              ('{archiveProductId}','{catId}'),
              ('{keepProductId}','{catId}');

            INSERT INTO catalog.variants(id,product_id,sku,status,price_vnd,position,is_unique_piece)
            VALUES
              ('{archiveVariantId}','{archiveProductId}','AM-CN-3131','active',8500000,0,true),
              ('{keepVariantId}','{keepProductId}','AM-CN-3132','active',9500000,0,true);

            INSERT INTO inventory.stock_levels(variant_id,on_hand,reserved,avg_cost_vnd) VALUES
              ('{archiveVariantId}',1,0,4000000),
              ('{keepVariantId}',1,0,4500000);

            INSERT INTO inventory.stock_movements(id,variant_id,movement_type,quantity,unit_cost_vnd,on_hand_after,ref_type,actor_type,occurred_at) VALUES
              ('{Guid.CreateVersion7()}','{archiveVariantId}','opening',1,4000000,1,'import','system',now()),
              ('{Guid.CreateVersion7()}','{keepVariantId}','opening',1,4500000,1,'import','system',now());

            INSERT INTO content.redirects(source_path,target_path) VALUES
              ('/san-pham/am-doc-ban-313-cu','/san-pham/am-doc-ban-313');
            """);

        // Sell and ship both unique pieces at BaseTime -> both get sold_out_at = BaseTime and Store API returns "sold".
        foreach (var variantId in new[] { archiveVariantId, keepVariantId })
        {
            OrderSummary order;
            await using (var scope = app.Factory.Services.CreateAsyncScope())
            {
                order = (await scope.ServiceProvider.GetRequiredService<ICommandHandler<CreateAdminOrder, OrderSummary>>()
                    .Handle(new CreateAdminOrder(SalesChannel.Phone, customerId, app.OwnerId, true, OrderPaymentMethod.Cod, Contact,
                        [new(variantId, 1)], null, null, null, null, null, Attribution, null, null, ConfirmNow: true, CodCallConfirmed: true, ConfirmNote: "OK"), CancellationToken.None)).Value;
            }
            await app.ExecuteAsync($"""
                INSERT INTO sales.shipments(id,order_id,purpose,provider,carrier_name,status,cod_amount_vnd,created_by)
                VALUES ('{Guid.CreateVersion7()}','{order.Id}','order','manual','GHN','created',{order.TotalVnd},'{app.OwnerId}');
                """);
            await using (var scope = app.Factory.Services.CreateAsyncScope())
            {
                var shipped = await scope.ServiceProvider.GetRequiredService<ICommandHandler<MarkOrderShipping, OrderSummary>>()
                    .Handle(new MarkOrderShipping(order.Id, order.Version, app.OwnerId), CancellationToken.None);
                Assert.True(shipped.IsSuccess);
            }
        }

        // Before 180 days: Store product returns 200 with availability="sold"; job does not archive either product.
        var soldDetail = await app.Client.GetFromJsonAsync<StoreProductDetail>("/api/v1/store/products/am-doc-ban-313");
        Assert.NotNull(soldDetail);
        Assert.Equal("sold", Assert.Single(soldDetail.Variants).Availability);

        using var job = CreateJob(app, clock);
        clock.UtcNow = BaseTime.AddDays(179).AddHours(23);
        Assert.True(await job.RunOnceAsync());
        Assert.Equal(0, job.LastCommittedSummary!.CandidateCount);
        Assert.Equal("active", await ScalarAsync<string>(app, $"SELECT status FROM catalog.products WHERE id='{archiveProductId}'"));

        // Clear outbox before the 180-day archive run.
        await app.ExecuteAsync("DELETE FROM platform.outbox_messages;");

        // Advance to exact 180 days -> archives archiveProductId (301 -> /nghe-nhan/chu-ban), skips seo_keep_after_sold=true!
        clock.UtcNow = BaseTime.AddDays(180);
        Assert.True(await job.RunOnceAsync());
        Assert.Equal(180, job.LastCommittedSummary!.KeepDays);
        Assert.Equal(1, job.LastCommittedSummary.CandidateCount);
        Assert.Equal(1, job.LastCommittedSummary.ArchivedCount);
        Assert.Equal(0, job.LastCommittedSummary.FailedCount);

        // Verify archived product state & preserved product state
        Assert.Equal("archived", await ScalarAsync<string>(app, $"SELECT status FROM catalog.products WHERE id='{archiveProductId}'"));
        Assert.Equal("/nghe-nhan/chu-ban", await ScalarAsync<string>(app, $"SELECT archived_redirect_path FROM catalog.products WHERE id='{archiveProductId}'"));
        Assert.Equal("active", await ScalarAsync<string>(app, $"SELECT status FROM catalog.products WHERE id='{keepProductId}'"));

        // Verify Store API: product is now 404; both current and old slugs resolve directly to /nghe-nhan/chu-ban (flattened chain, 0 chains/cycles!)
        using (var archivedRes = await app.Client.GetAsync("/api/v1/store/products/am-doc-ban-313"))
            Assert.Equal(HttpStatusCode.NotFound, archivedRes.StatusCode);

        var currentRedirect = await app.Client.GetFromJsonAsync<RedirectLocation>("/api/v1/store/redirects?path=%2Fsan-pham%2Fam-doc-ban-313");
        Assert.Equal("/nghe-nhan/chu-ban", currentRedirect!.TargetPath);
        var flattenedOldRedirect = await app.Client.GetFromJsonAsync<RedirectLocation>("/api/v1/store/redirects?path=%2Fsan-pham%2Fam-doc-ban-313-cu");
        Assert.Equal("/nghe-nhan/chu-ban", flattenedOldRedirect!.TargetPath);

        await using (var db = app.OwnerContext())
        {
            var graph = await db.Set<Redirect>().AsNoTracking().ToDictionaryAsync(x => x.SourcePath, x => x.TargetPath);
            Assert.All(graph, pair => Assert.False(graph.ContainsKey(pair.Value)));
            Assert.All(graph, pair => Assert.NotEqual(pair.Key, pair.Value));

            // System audit log recorded
            var audit = await db.AuditLogs.AsNoTracking()
                .SingleAsync(a => a.EntityType == "catalog.products" && a.EntityId == archiveProductId && a.Action == "state_change");
            Assert.Equal("system", audit.ActorType);
            Assert.Null(audit.ActorId);
            Assert.Contains("archive_sold_unique_job", audit.Changes, StringComparison.Ordinal);
            Assert.Contains("/nghe-nhan/chu-ban", audit.Changes, StringComparison.Ordinal);

            // StorefrontInvalidate includes redirects, product, catalog, sitemap, feed, category, artisan, material
            var msg = await db.OutboxMessages.AsNoTracking().SingleAsync(x => x.Type == StorefrontInvalidate.Message);
            var tags = JsonSerializer.Deserialize<StorefrontInvalidate>(msg.Payload)!.Tags;
            Assert.Contains("redirects", tags);
            Assert.Contains("product:am-doc-ban-313", tags);
            Assert.Contains("catalog", tags);
            Assert.Contains("sitemap", tags);
            Assert.Contains("feed", tags);
            Assert.Contains("category:am-tu-sa", tags);
            Assert.Contains("artisan:chu-ban", tags);
            Assert.Contains("material:chu-ne", tags);
        }

        // Re-running job is idempotent (0 candidates).
        Assert.True(await job.RunOnceAsync());
        Assert.Equal(0, job.LastCommittedSummary!.CandidateCount);
    }

    [Fact]
    public async Task JobFallbackPriorityCoversMaterialCategoryHiddenAncestorAndHomeAndIsolatesPerProductErrors()
    {
        var clock = new MutableClock(BaseTime.AddDays(30));
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock));

        var typeId = Guid.CreateVersion7();
        var draftArtisanId = Guid.CreateVersion7();
        var pubMaterialId = Guid.CreateVersion7();
        var draftMaterialId = Guid.CreateVersion7();
        var visCatId = Guid.CreateVersion7();
        var hiddenParentCatId = Guid.CreateVersion7();
        var childOfHiddenCatId = Guid.CreateVersion7();

        var pMaterial = Guid.CreateVersion7();
        var pCategory = Guid.CreateVersion7();
        var pHomeHiddenParent = Guid.CreateVersion7();
        var pFailing = Guid.CreateVersion7();
        var soldAt = BaseTime.AddMinutes(-1);

        await app.ExecuteAsync($"""
            INSERT INTO platform.settings(key,value) VALUES ('seo.sold_unique_keep_days','30')
            ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

            INSERT INTO catalog.product_types(id,code,name,sku_prefix) VALUES ('{typeId}','teapot','Ấm','AM');
            INSERT INTO catalog.artisans(id,slug,name,status) VALUES ('{draftArtisanId}','art-draft','Draft Artisan','draft');
            INSERT INTO catalog.materials(id,slug,name,kind,status,first_published_at) VALUES
              ('{pubMaterialId}','tu-ne','Tử Nê','clay','published',now()),
              ('{draftMaterialId}','clay-draft','Draft Clay','clay','draft',NULL);
            INSERT INTO catalog.categories(id,parent_id,slug,name,status,first_published_at) VALUES
              ('{visCatId}',NULL,'am-tra','Ấm trà','visible',now()),
              ('{hiddenParentCatId}',NULL,'cha-an','Cha ẩn','hidden',NULL),
              ('{childOfHiddenCatId}','{hiddenParentCatId}','con-bi-an','Con bị ẩn cha','visible',now());

            INSERT INTO catalog.products(id,product_type_id,sku_base,slug,name,status,published_at,first_published_at,sold_out_at,primary_category_id,material_id,artisan_id,seo_keep_after_sold,description_word_count,search_text)
            VALUES
              ('{pMaterial}','{typeId}','AM-TN-0101','sp-fallback-mat','SP Material','active',now(),now(),'{soldAt:O}','{visCatId}','{pubMaterialId}','{draftArtisanId}',false,160,'sp'),
              ('{pCategory}','{typeId}','AM-TN-0102','sp-fallback-cat','SP Category','active',now(),now(),'{soldAt.AddSeconds(1):O}','{visCatId}','{draftMaterialId}','{draftArtisanId}',false,160,'sp'),
              ('{pHomeHiddenParent}','{typeId}','AM-TN-0103','sp-fallback-home','SP Home','active',now(),now(),'{soldAt.AddSeconds(2):O}','{childOfHiddenCatId}','{draftMaterialId}',NULL,false,160,'sp'),
              ('{pFailing}','{typeId}','AM-TN-0104','sp-failing-isolated','SP Failing','active',now(),now(),'{soldAt.AddSeconds(-5):O}','{visCatId}','{pubMaterialId}',NULL,false,160,'sp');

            -- Force only pFailing to fail during UPDATE to prove per-product IUnitOfWork isolation!
            CREATE FUNCTION catalog.fail_single_p313_product() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
              IF NEW.id = '{pFailing}'::uuid AND NEW.status = 'archived' THEN
                RAISE EXCEPTION 'simulated single product failure';
              END IF;
              RETURN NEW;
            END $$;
            CREATE TRIGGER trg_fail_single_p313 BEFORE UPDATE ON catalog.products
              FOR EACH ROW EXECUTE FUNCTION catalog.fail_single_p313_product();
            """);

        // Verify PeriodicJob skips when advisory lock is held externally.
        using var job = CreateJob(app, clock);
        await using (var locker = new NpgsqlConnection(app.RuntimeConnection))
        {
            await locker.OpenAsync();
            await using var lockCmd = new NpgsqlCommand("SELECT pg_try_advisory_lock(@key)", locker);
            lockCmd.Parameters.Add("key", NpgsqlDbType.Bigint).Value = PeriodicJob.AdvisoryLockKey(ArchiveSoldUniqueProductsJob.JobName);
            Assert.True((bool)(await lockCmd.ExecuteScalarAsync())!);

            Assert.False(await job.RunOnceAsync());

            await using var unlockCmd = new NpgsqlCommand("SELECT pg_advisory_unlock(@key)", locker);
            unlockCmd.Parameters.Add("key", NpgsqlDbType.Bigint).Value = PeriodicJob.AdvisoryLockKey(ArchiveSoldUniqueProductsJob.JobName);
            Assert.True((bool)(await unlockCmd.ExecuteScalarAsync())!);
        }

        // Now run without external lock: pFailing fails & rolls back, while the other 3 succeed in independent UoWs!
        Assert.True(await job.RunOnceAsync());
        Assert.Equal(30, job.LastCommittedSummary!.KeepDays);
        Assert.Equal(4, job.LastCommittedSummary.CandidateCount);
        Assert.Equal(3, job.LastCommittedSummary.ArchivedCount);
        Assert.Equal(1, job.LastCommittedSummary.FailedCount);

        Assert.Equal("active", await ScalarAsync<string>(app, $"SELECT status FROM catalog.products WHERE id='{pFailing}'"));
        Assert.Equal("archived", await ScalarAsync<string>(app, $"SELECT status FROM catalog.products WHERE id='{pMaterial}'"));
        Assert.Equal("/chat-lieu/tu-ne", await ScalarAsync<string>(app, $"SELECT archived_redirect_path FROM catalog.products WHERE id='{pMaterial}'"));
        Assert.Equal("archived", await ScalarAsync<string>(app, $"SELECT status FROM catalog.products WHERE id='{pCategory}'"));
        Assert.Equal("/danh-muc/am-tra", await ScalarAsync<string>(app, $"SELECT archived_redirect_path FROM catalog.products WHERE id='{pCategory}'"));
        Assert.Equal("archived", await ScalarAsync<string>(app, $"SELECT status FROM catalog.products WHERE id='{pHomeHiddenParent}'"));
        Assert.Equal("/", await ScalarAsync<string>(app, $"SELECT archived_redirect_path FROM catalog.products WHERE id='{pHomeHiddenParent}'"));

        // Verify Store redirect lookup returns 200 for all 3 (including "/"!) and 404 for the rolled-back failing product.
        Assert.Equal("/chat-lieu/tu-ne", (await app.Client.GetFromJsonAsync<RedirectLocation>("/api/v1/store/redirects?path=%2Fsan-pham%2Fsp-fallback-mat"))!.TargetPath);
        Assert.Equal("/danh-muc/am-tra", (await app.Client.GetFromJsonAsync<RedirectLocation>("/api/v1/store/redirects?path=%2Fsan-pham%2Fsp-fallback-cat"))!.TargetPath);
        Assert.Equal("/", (await app.Client.GetFromJsonAsync<RedirectLocation>("/api/v1/store/redirects?path=%2Fsan-pham%2Fsp-fallback-home"))!.TargetPath);
        using var failingRedirect = await app.Client.GetAsync("/api/v1/store/redirects?path=%2Fsan-pham%2Fsp-failing-isolated");
        Assert.Equal(HttpStatusCode.NotFound, failingRedirect.StatusCode);
    }

    [Fact]
    public async Task BrSeo21SoldOutAtSyncsAcrossReceiptAdjustmentStocktakeAndVariantMutations()
    {
        await using var h = await ProductHarness.Create(fixture);
        var p = await ProductPublicationTests.Ready(h, await h.Create("Ấm Độc Bản Đồng Bộ"), 160);
        var v1 = p.Variants[0];
        p = await h.Change(p, "/variants/" + v1.Id, new { isUniquePiece = true }, HttpMethod.Patch, v1.RowVersion);
        p = await h.Change(p, "/publish", new { });
        v1 = p.Variants[0];

        // Seed opening stock = 1 and sell it via order + shipment -> sold_out_at IS NOT NULL.
        var customerId = Guid.CreateVersion7();
        await h.App.ExecuteAsync($"""
            INSERT INTO crm.customers(id,code,full_name,phone_e164,origin,acquisition_source,created_by)
            VALUES ('{customerId}','KH-SYNC-01','Khách Sync','+84900000315','web','direct','{h.App.OwnerId}');
            INSERT INTO inventory.stock_levels(variant_id,on_hand,reserved,avg_cost_vnd) VALUES ('{v1.Id}',1,0,1000000);
            INSERT INTO inventory.stock_movements(id,variant_id,movement_type,quantity,unit_cost_vnd,on_hand_after,ref_type,actor_type,occurred_at)
            VALUES ('{Guid.CreateVersion7()}','{v1.Id}','opening',1,1000000,1,'import','system',now());
            """);

        OrderSummary order;
        await using (var scope = h.App.Factory.Services.CreateAsyncScope())
        {
            order = (await scope.ServiceProvider.GetRequiredService<ICommandHandler<CreateAdminOrder, OrderSummary>>()
                .Handle(new CreateAdminOrder(SalesChannel.Phone, customerId, h.App.OwnerId, true, OrderPaymentMethod.Cod, Contact,
                    [new(v1.Id, 1)], null, null, null, null, null, Attribution, null, null, ConfirmNow: true, CodCallConfirmed: true, ConfirmNote: "OK"), CancellationToken.None)).Value;
        }
        await h.App.ExecuteAsync($"""
            INSERT INTO sales.shipments(id,order_id,purpose,provider,carrier_name,status,cod_amount_vnd,created_by)
            VALUES ('{Guid.CreateVersion7()}','{order.Id}','order','manual','GHN','created',{order.TotalVnd},'{h.App.OwnerId}');
            """);
        await using (var scope = h.App.Factory.Services.CreateAsyncScope())
        {
            Assert.True((await scope.ServiceProvider.GetRequiredService<ICommandHandler<MarkOrderShipping, OrderSummary>>()
                .Handle(new MarkOrderShipping(order.Id, order.Version, h.App.OwnerId), CancellationToken.None)).IsSuccess);
        }
        Assert.True(await ScalarAsync<bool>(h.App, $"SELECT sold_out_at IS NOT NULL FROM catalog.products WHERE id='{p.Id}'"));

        // 1. Positive inventory adjustment (+1) clears sold_out_at; negative adjustment (-1) restores sold_out_at!
        await using (var scope = h.App.Factory.Services.CreateAsyncScope())
        {
            var docs = scope.ServiceProvider.GetRequiredService<InventoryDocuments>();
            Assert.True((await docs.AdjustAsync(v1.Id, +1, "adjustment", "Nhập kiểm tra lại", h.App.OwnerId, approve: true, CancellationToken.None)).IsSuccess);
        }
        Assert.True(await ScalarAsync<bool>(h.App, $"SELECT sold_out_at IS NULL FROM catalog.products WHERE id='{p.Id}'"));

        await using (var scope = h.App.Factory.Services.CreateAsyncScope())
        {
            var docs = scope.ServiceProvider.GetRequiredService<InventoryDocuments>();
            Assert.True((await docs.AdjustAsync(v1.Id, -1, "adjustment", "Điều chỉnh về 0", h.App.OwnerId, approve: true, CancellationToken.None)).IsSuccess);
        }
        Assert.True(await ScalarAsync<bool>(h.App, $"SELECT sold_out_at IS NOT NULL FROM catalog.products WHERE id='{p.Id}'"));

        // 2. Posting a receipt (+1) clears sold_out_at; stocktake recount back to 0 sets sold_out_at again!
        await using (var scope = h.App.Factory.Services.CreateAsyncScope())
        {
            var docs = scope.ServiceProvider.GetRequiredService<InventoryDocuments>();
            var created = await docs.CreateReceiptAsync(
                new ReceiptDraft("NCC Test", "Nhập lại", DateTime.UtcNow, [new ReceiptLineInput(v1.Id, 1, 1_000_000L)]),
                h.App.OwnerId, costs: true, CancellationToken.None);
            Assert.True(created.IsSuccess);
            var posted = await docs.PostReceiptAsync(created.Value.Document.Id, created.Value.Document.RowVersion, h.App.OwnerId, CancellationToken.None);
            Assert.True(posted.IsSuccess);
        }
        Assert.True(await ScalarAsync<bool>(h.App, $"SELECT sold_out_at IS NULL FROM catalog.products WHERE id='{p.Id}'"));

        await using (var scope = h.App.Factory.Services.CreateAsyncScope())
        {
            var docs = scope.ServiceProvider.GetRequiredService<InventoryDocuments>();
            var st = (await docs.CreateStocktakeAsync("Kiểm kê về 0", h.App.OwnerId, CancellationToken.None)).Value;
            st = (await docs.CountAsync(st.Document.Id, st.Document.RowVersion, v1.Id, 0, h.App.OwnerId, CancellationToken.None)).Value;
            st = (await docs.TransitionStocktakeAsync(st.Document.Id, st.Document.RowVersion, "submit", h.App.OwnerId, CancellationToken.None)).Value;
            var approved = await docs.TransitionStocktakeAsync(st.Document.Id, st.Document.RowVersion, "approve", h.App.OwnerId, CancellationToken.None);
            Assert.True(approved.IsSuccess);
        }
        Assert.True(await ScalarAsync<bool>(h.App, $"SELECT sold_out_at IS NOT NULL FROM catalog.products WHERE id='{p.Id}'"));

        // 3. Variant CRUD mutations: adding a 2nd active variant clears sold_out_at; deactivating it sets sold_out_at again;
        //    toggling isUniquePiece=false clears sold_out_at!
        p = await h.Get(p.Id);
        p = await h.Change(p, "/variants", new { priceVnd = 2_000_000L, isUniquePiece = false, attributes = new[] { new ProductValue(h.VariantAttribute, ValueNumber: 245) } });
        Assert.Null(p.SoldOutAt);

        var v2 = p.Variants.Single(x => x.Id != v1.Id);
        p = await h.Change(p, "/variants/" + v2.Id, new { status = "inactive" }, HttpMethod.Patch, v2.RowVersion);
        Assert.NotNull(p.SoldOutAt);

        v1 = p.Variants.Single(x => x.Id == v1.Id);
        p = await h.Change(p, "/variants/" + v1.Id, new { isUniquePiece = false }, HttpMethod.Patch, v1.RowVersion);
        Assert.Null(p.SoldOutAt);
    }

    [Fact]
    public async Task AcP313ManualArchiveEmitsRedirectsInvalidationAndNeverPublishedReturns404()
    {
        await using var h = await ProductHarness.Create(fixture);
        var artisanId = await ProductFinalBlockerTests.Destination(h, "artisan", "published", "nghe-nhan-p313", "Nghệ Nhân P313");
        var published = await ProductFinalBlockerTests.Published(h);
        published = await h.Patch(published, new { artisanId });

        await h.App.ExecuteAsync("DELETE FROM platform.outbox_messages;");
        published = await h.Change(published, "/archive", new { });
        Assert.Equal("archived", published.Status);
        Assert.Equal("/nghe-nhan/nghe-nhan-p313", published.ArchivedRedirectPath);

        // Store API: archived product is 404, redirect resolves to /nghe-nhan/nghe-nhan-p313, and StorefrontInvalidate includes "redirects"
        using (var storeProd = await h.App.Client.GetAsync("/api/v1/store/products/" + published.Slug))
            Assert.Equal(HttpStatusCode.NotFound, storeProd.StatusCode);
        var redirect = await h.App.Client.GetFromJsonAsync<RedirectLocation>("/api/v1/store/redirects?path=" + Uri.EscapeDataString("/san-pham/" + published.Slug));
        Assert.Equal("/nghe-nhan/nghe-nhan-p313", redirect!.TargetPath);

        await using (var db = h.App.OwnerContext())
        {
            var payloads = await db.OutboxMessages.AsNoTracking()
                .Where(x => x.Type == StorefrontInvalidate.Message)
                .Select(x => x.Payload)
                .ToArrayAsync();
            var allTags = payloads.SelectMany(x => JsonSerializer.Deserialize<StorefrontInvalidate>(x)!.Tags).ToArray();
            Assert.Contains("redirects", allTags);
            Assert.Contains("product:" + published.Slug, allTags);
            Assert.Contains("artisan:nghe-nhan-p313", allTags);
        }

        // Never-published product archived -> no redirect, Store product and Store redirect both 404.
        var draft = await h.Create("Sản phẩm nháp P313");
        draft = await h.Change(draft, "/archive", new { });
        Assert.Equal("archived", draft.Status);
        Assert.Null(draft.ArchivedRedirectPath);
        using (var draftProd = await h.App.Client.GetAsync("/api/v1/store/products/" + draft.Slug))
            Assert.Equal(HttpStatusCode.NotFound, draftProd.StatusCode);
        using (var draftRedirect = await h.App.Client.GetAsync("/api/v1/store/redirects?path=" + Uri.EscapeDataString("/san-pham/" + draft.Slug)))
            Assert.Equal(HttpStatusCode.NotFound, draftRedirect.StatusCode);
    }

    [Fact]
    public async Task BrSeo23ArticleRobotsNoindexRequiresProtectedAuditReasonWithoutBreakingExistingEdits()
    {
        await using var app = await P009Harness.CreateAsync(fixture);
        await app.LoginAsync();
        await app.ExecuteAsync(CatalogInventoryFixture.Seed);

        var authorRes = await app.MutateAsync(HttpMethod.Post, "/api/v1/admin/authors", new { name = "Tác giả P313", slug = "tac-gia-p313" });
        Assert.Equal(HttpStatusCode.Created, authorRes.StatusCode);
        var author = (await authorRes.Content.ReadFromJsonAsync<NamedContent>())!;

        var body = JsonSerializer.SerializeToElement(new
        {
            type = "doc",
            content = new[] { new { type = "paragraph", content = new[] { new { type = "text", text = "Nội dung kiểm thử BR-SEO-23" } } } }
        });

        // 1. POST article with robotsNoindex=true and missing/blank noindexReason -> 400 validation_failed (noindexReason)
        using (var missingCreate = await app.MutateAsync(HttpMethod.Post, "/api/v1/admin/articles",
            new ArticleRequest("bai-noindex-loi", "Bài noindex lỗi", body, author.Id, RobotsNoindex: true)))
        {
            await ProductG4FindingTests.Problem(missingCreate, HttpStatusCode.BadRequest, "validation_failed");
            Assert.Contains("noindexReason", await missingCreate.Content.ReadAsStringAsync(), StringComparison.Ordinal);
        }

        // 2. POST normal article (robotsNoindex=false) succeeds without noindexReason (backward compatible)
        using var createdRes = await app.MutateAsync(HttpMethod.Post, "/api/v1/admin/articles",
            new ArticleRequest("bai-noindex-p313", "Bài noindex P313", body, author.Id, RobotsNoindex: false));
        Assert.Equal(HttpStatusCode.Created, createdRes.StatusCode);
        var article = (await createdRes.Content.ReadFromJsonAsync<AdminArticle>())!;

        // 3. PATCH enabling robotsNoindex=true without noindexReason -> 400 validation_failed
        using (var missingPatch = await app.MutateAsync(HttpMethod.Patch, "/api/v1/admin/articles/" + article.Article.Id,
            new { article.Article.RowVersion, robotsNoindex = true, noindexReason = "   " }))
        {
            await ProductG4FindingTests.Problem(missingPatch, HttpStatusCode.BadRequest, "validation_failed");
            Assert.Contains("noindexReason", await missingPatch.Content.ReadAsStringAsync(), StringComparison.Ordinal);
        }

        // 4. PATCH enabling robotsNoindex=true WITH reason -> 200 OK + protected audit log (no plaintext PII!)
        var sensitiveReason = "Tạm ẩn theo yêu cầu contact@private-p313.invalid";
        using var enabledRes = await app.MutateAsync(HttpMethod.Patch, "/api/v1/admin/articles/" + article.Article.Id,
            new { article.Article.RowVersion, robotsNoindex = true, noindexReason = sensitiveReason });
        Assert.Equal(HttpStatusCode.OK, enabledRes.StatusCode);
        var updated = (await enabledRes.Content.ReadFromJsonAsync<AdminArticle>())!;
        Assert.True(updated.RobotsNoindex);

        // 5. Subsequent edit keeping robotsNoindex=true without re-sending noindexReason succeeds
        using var keepNoindexRes = await app.MutateAsync(HttpMethod.Patch, "/api/v1/admin/articles/" + updated.Article.Id,
            new { updated.Article.RowVersion, title = "Bài noindex P313 cập nhật" });
        Assert.Equal(HttpStatusCode.OK, keepNoindexRes.StatusCode);

        await using var db = app.OwnerContext();
        var logs = await db.AuditLogs.AsNoTracking()
            .Where(x => x.EntityType == "content.articles" && x.EntityId == article.Article.Id)
            .ToArrayAsync();
        Assert.Contains(logs, x => x.Action == "state_change"
            && x.Changes.Contains("data_protection_v1", StringComparison.Ordinal)
            && x.Changes.Contains("robots_noindex", StringComparison.Ordinal));
        Assert.All(logs, x => Assert.DoesNotContain("contact@private-p313.invalid", x.Changes, StringComparison.Ordinal));
    }
}
