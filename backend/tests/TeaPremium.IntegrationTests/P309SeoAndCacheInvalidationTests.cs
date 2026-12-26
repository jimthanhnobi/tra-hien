using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Inventory;
using TeaPremium.Application.Outbox;
using TeaPremium.Application.Settings;
using TeaPremium.Application.Time;
using TeaPremium.Infrastructure.Content;
using TeaPremium.Infrastructure.Jobs;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.IntegrationTests;

public sealed class P309SeoAndCacheInvalidationTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private static readonly DateTimeOffset BaseTime = new(2026, 12, 1, 8, 0, 0, TimeSpan.Zero);
    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    private sealed class MutableClock(DateTimeOffset initial) : IClock
    {
        public DateTimeOffset UtcNow { get; set; } = initial;
    }

    [Fact]
    public async Task SitemapDataCoversAllNineTypesFiltersNonIndexableAndReturnsEmptyWhenSiteNotIndexable()
    {
        await using var app = await P009Harness.CreateAsync(fixture);
        app.Configuration["SITE_INDEXABLE"] = "true";
        app.Configuration["MediaStorage:PublicBaseUrl"] = "https://assets.example.test";

        var typeId = Guid.CreateVersion7();
        var rootCatId = Guid.CreateVersion7();
        var childCatId = Guid.CreateVersion7();
        var hiddenCatId = Guid.CreateVersion7();
        var noindexCatId = Guid.CreateVersion7();
        var colId = Guid.CreateVersion7();
        var matId = Guid.CreateVersion7();
        var artId = Guid.CreateVersion7();
        var authorId = Guid.CreateVersion7();
        var coverId = Guid.CreateVersion7();
        var landingId = Guid.CreateVersion7();

        var p1 = Guid.CreateVersion7();
        var p2 = Guid.CreateVersion7();
        var p3 = Guid.CreateVersion7();
        var p4 = Guid.CreateVersion7();
        var thinProd = Guid.CreateVersion7();
        var manualNoindexProd = Guid.CreateVersion7();

        var emptyDocJson = "{\"type\":\"doc\",\"content\":[]}";
        var landingFilterJson = $"{{\"categoryIds\":[\"{childCatId}\"],\"materialIds\":[\"{matId}\"]}}";
        await app.ExecuteAsync($"""
            INSERT INTO media.assets(id,storage_key,mime_type,byte_size,purpose,default_alt) VALUES
              ('{coverId}','catalog/am-chu-ne/cover.webp','image/webp',1234,'catalog','Ấm Chu Nê');
            INSERT INTO catalog.product_types(id,code,name,sku_prefix) VALUES
              ('{typeId}','teapot','Ấm tử sa','AM');
            INSERT INTO catalog.categories(id,parent_id,slug,name,status,robots_noindex,first_published_at) VALUES
              ('{rootCatId}',NULL,'tra-cu','Trà cụ','visible',false,now()),
              ('{childCatId}','{rootCatId}','am-tu-sa','Ấm tử sa','visible',false,now()),
              ('{hiddenCatId}',NULL,'an-cat','Ẩn','hidden',false,NULL),
              ('{noindexCatId}',NULL,'khong-index','Noindex','visible',true,now()),
              ('{Guid.CreateVersion7()}','{rootCatId}','danh-muc-trong','Danh mục trống','visible',false,now());
            INSERT INTO catalog.collections(id,slug,name,status,robots_noindex,first_published_at) VALUES
              ('{colId}','qua-tang','Quà tặng','visible',false,now());
            INSERT INTO catalog.materials(id,slug,name,kind,sku_code,status,robots_noindex,first_published_at) VALUES
              ('{matId}','chu-ne','Chu Nê','clay','CN','published',false,now());
            INSERT INTO catalog.artisans(id,slug,name,status,robots_noindex,first_published_at) VALUES
              ('{artId}','chu-ban','Chu Bân','published',false,now());
            INSERT INTO catalog.products(id,product_type_id,sku_base,slug,name,status,published_at,first_published_at,description_word_count,robots_noindex,primary_category_id,material_id,artisan_id,search_text) VALUES
              ('{p1}','{typeId}','AM-CN-0001','am-mot','Ấm Một','active',now(),now(),160,false,'{childCatId}','{matId}','{artId}','am mot'),
              ('{p2}','{typeId}','AM-CN-0002','am-hai','Ấm Hai','active',now(),now(),160,false,'{childCatId}','{matId}','{artId}','am hai'),
              ('{p3}','{typeId}','AM-CN-0003','am-ba','Ấm Ba','active',now(),now(),160,false,'{childCatId}','{matId}','{artId}','am ba'),
              ('{thinProd}','{typeId}','AM-CN-0004','am-mong','Ấm Mỏng','active',now(),now(),149,false,'{childCatId}','{matId}','{artId}','am mong'),
              ('{manualNoindexProd}','{typeId}','AM-CN-0005','am-noindex','Ấm Noindex','active',now(),now(),180,true,'{childCatId}','{matId}','{artId}','am noindex');
            INSERT INTO catalog.variants(id,product_id,sku,price_vnd,status,position) VALUES
              ('{Guid.CreateVersion7()}','{p1}','AM-CN-0001',1000000,'active',1),
              ('{Guid.CreateVersion7()}','{p2}','AM-CN-0002',1100000,'active',1),
              ('{Guid.CreateVersion7()}','{p3}','AM-CN-0003',1200000,'active',1),
              ('{Guid.CreateVersion7()}','{thinProd}','AM-CN-0004',1300000,'active',1),
              ('{Guid.CreateVersion7()}','{manualNoindexProd}','AM-CN-0005',1400000,'active',1);
            INSERT INTO catalog.product_categories(product_id,category_id) VALUES
              ('{p1}','{childCatId}'),('{p2}','{childCatId}'),('{p3}','{childCatId}');
            INSERT INTO catalog.product_media(id,product_id,asset_id,alt_text,is_cover,sort_order) VALUES
              ('{Guid.CreateVersion7()}','{p1}','{coverId}','Ấm Một góc chính',true,0);
            INSERT INTO content.authors(id,slug,name,status) VALUES
              ('{authorId}','minh-tra','Minh Trà','published');
            INSERT INTO content.articles(id,slug,title,content_json,content_html,author_id,created_by_staff_id,status,published_at,robots_noindex,search_text) VALUES
              ('{Guid.CreateVersion7()}','bai-index','Bài Index','{emptyDocJson}','<p>ok</p>','{authorId}','{app.OwnerId}','published',now(),false,'bai index'),
              ('{Guid.CreateVersion7()}','bai-noindex','Bài Noindex','{emptyDocJson}','<p>ok</p>','{authorId}','{app.OwnerId}','published',now(),true,'bai noindex');
            INSERT INTO content.pages(id,slug,kind,title,content_json,content_html,status) VALUES
              ('{Guid.CreateVersion7()}','gioi-thieu','about','Giới thiệu','{emptyDocJson}','<p>ok</p>','published');
            INSERT INTO content.landing_pages(id,slug,title,h1,intro_json,intro_html,filter,status,published_at,robots_noindex) VALUES
              ('{landingId}','am-chu-ne','Ấm Chu Nê','Ấm Chu Nê','{emptyDocJson}','<p>intro</p>','{landingFilterJson}','published',now(),false);
            """);

        // Invalid & missing type -> 400
        Assert.Equal(HttpStatusCode.BadRequest, (await app.Client.GetAsync("/api/v1/store/sitemap-data")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await app.Client.GetAsync("/api/v1/store/sitemap-data?type=unknown")).StatusCode);

        // Products: excludes thin (<150 words) and manual noindex; includes images
        var products = (await app.Client.GetFromJsonAsync<StoreSitemapEntry[]>("/api/v1/store/sitemap-data?type=products"))!;
        Assert.Equal(["/san-pham/am-ba", "/san-pham/am-hai", "/san-pham/am-mot"], products.Select(x => x.Path).ToArray());
        var amMot = products.Single(x => x.Path == "/san-pham/am-mot");
        var img = Assert.Single(amMot.Images);
        Assert.Equal("https://assets.example.test/catalog/am-chu-ne/cover.webp", img.Url);
        Assert.Equal("Ấm Một góc chính", img.Title);

        // Categories: visible, not noindex, and listing at least one product (descendants count for the parent)
        var categories = (await app.Client.GetFromJsonAsync<StoreSitemapEntry[]>("/api/v1/store/sitemap-data?type=categories"))!;
        Assert.Equal(["/danh-muc/am-tu-sa", "/danh-muc/tra-cu"], categories.Select(x => x.Path).ToArray());
        foreach (var (slug, indexable) in new[] { ("am-tu-sa", true), ("tra-cu", true), ("danh-muc-trong", false), ("khong-index", false) })
            Assert.Equal(indexable, (await app.Client.GetFromJsonAsync<StoreTaxonomyDetail>("/api/v1/store/categories/" + slug))!.Seo.Indexable);

        // The moment a priced, active product lands in the empty category it becomes eligible; an unpriced one does not count.
        await app.ExecuteAsync($"""
            INSERT INTO catalog.product_categories(product_id,category_id)
              SELECT '{p1}', id FROM catalog.categories WHERE slug='danh-muc-trong';
            """);
        Assert.Contains("/danh-muc/danh-muc-trong", (await app.Client.GetFromJsonAsync<StoreSitemapEntry[]>("/api/v1/store/sitemap-data?type=categories"))!.Select(x => x.Path));
        await app.ExecuteAsync($"UPDATE catalog.variants SET price_vnd=NULL WHERE product_id='{p1}'");
        Assert.DoesNotContain("/danh-muc/danh-muc-trong", (await app.Client.GetFromJsonAsync<StoreSitemapEntry[]>("/api/v1/store/sitemap-data?type=categories"))!.Select(x => x.Path));
        await app.ExecuteAsync($"UPDATE catalog.variants SET price_vnd=1000000 WHERE product_id='{p1}'; DELETE FROM catalog.product_categories pc USING catalog.categories c WHERE c.id=pc.category_id AND c.slug='danh-muc-trong'");

        // Collections, Materials, Artisans, Articles, Authors, Pages
        Assert.Equal(["/bo-suu-tap/qua-tang"], (await app.Client.GetFromJsonAsync<StoreSitemapEntry[]>("/api/v1/store/sitemap-data?type=collections"))!.Select(x => x.Path));
        Assert.Equal(["/chat-lieu/chu-ne"], (await app.Client.GetFromJsonAsync<StoreSitemapEntry[]>("/api/v1/store/sitemap-data?type=materials"))!.Select(x => x.Path));
        Assert.Equal(["/nghe-nhan/chu-ban"], (await app.Client.GetFromJsonAsync<StoreSitemapEntry[]>("/api/v1/store/sitemap-data?type=artisans"))!.Select(x => x.Path));
        Assert.Equal(["/kien-thuc/bai-index"], (await app.Client.GetFromJsonAsync<StoreSitemapEntry[]>("/api/v1/store/sitemap-data?type=articles"))!.Select(x => x.Path));
        Assert.Equal(["/tac-gia/minh-tra"], (await app.Client.GetFromJsonAsync<StoreSitemapEntry[]>("/api/v1/store/sitemap-data?type=authors"))!.Select(x => x.Path));
        Assert.Equal(["/trang/gioi-thieu"], (await app.Client.GetFromJsonAsync<StoreSitemapEntry[]>("/api/v1/store/sitemap-data?type=pages"))!.Select(x => x.Path));

        // AC-P3-14: Landing page has 3 matching products -> NOT in sitemap; add 4th -> IN sitemap!
        var landingBefore = (await app.Client.GetFromJsonAsync<StoreSitemapEntry[]>("/api/v1/store/sitemap-data?type=landing"))!;
        Assert.Empty(landingBefore);

        await app.ExecuteAsync($"""
            INSERT INTO catalog.products(id,product_type_id,sku_base,slug,name,status,published_at,first_published_at,description_word_count,robots_noindex,primary_category_id,material_id,artisan_id,search_text) VALUES
              ('{p4}','{typeId}','AM-CN-0006','am-bon','Ấm Bốn','active',now(),now(),160,false,'{childCatId}','{matId}','{artId}','am bon');
            INSERT INTO catalog.variants(id,product_id,sku,price_vnd,status,position) VALUES
              ('{Guid.CreateVersion7()}','{p4}','AM-CN-0006',1500000,'active',1);
            INSERT INTO catalog.product_categories(product_id,category_id) VALUES ('{p4}','{childCatId}');
            """);
        var landingAfter = (await app.Client.GetFromJsonAsync<StoreSitemapEntry[]>("/api/v1/store/sitemap-data?type=landing"))!;
        Assert.Equal(["/chu-de/am-chu-ne"], landingAfter.Select(x => x.Path).ToArray());

        // AC-P3-09: SITE_INDEXABLE=false -> ALL 9 sitemap types return []
        app.Configuration["SITE_INDEXABLE"] = "false";
        foreach (var type in StoreSitemapTypes.All)
        {
            var empty = (await app.Client.GetFromJsonAsync<StoreSitemapEntry[]>($"/api/v1/store/sitemap-data?type={type}"))!;
            Assert.Empty(empty);
        }
    }

    [Fact]
    public async Task AdditiveStoreDtosExposeSeoMetadataAncestorsSaleEndsAtAndSafeArticleProductCards()
    {
        var clock = new MutableClock(BaseTime);
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock));
        app.Configuration["SITE_INDEXABLE"] = "true";
        app.Configuration["MediaStorage:PublicBaseUrl"] = "https://assets.example.test";

        var typeId = Guid.CreateVersion7();
        var rootCatId = Guid.CreateVersion7();
        var midCatId = Guid.CreateVersion7();
        var leafCatId = Guid.CreateVersion7();
        var colId = Guid.CreateVersion7();
        var attrAxisId = Guid.CreateVersion7();
        var activeProdId = Guid.CreateVersion7();
        var archivedProdId = Guid.CreateVersion7();
        var activeVarId = Guid.CreateVersion7();
        var archivedVarId = Guid.CreateVersion7();
        var coverId = Guid.CreateVersion7();
        var authorId = Guid.CreateVersion7();
        var saleEndsAt = BaseTime.AddHours(6).UtcDateTime;

        var articleDocJson = JsonSerializer.Serialize(new
        {
            type = "doc",
            content = new object[]
            {
                new { type = "paragraph", content = new object[] { new { type = "text", text = "Intro" } } },
                new { type = "productCard", attrs = new { productId = activeProdId } },
                new { type = "productCard", attrs = new { productId = archivedProdId } }
            }
        });
        await app.ExecuteAsync($"""
            INSERT INTO media.assets(id,storage_key,mime_type,byte_size,purpose) VALUES
              ('{coverId}','catalog/p309/cover.webp','image/webp',500,'catalog');
            INSERT INTO catalog.product_types(id,code,name,sku_prefix) VALUES ('{typeId}','teapot','Ấm','AM');
            INSERT INTO catalog.attribute_definitions(id,product_type_id,code,name,data_type,unit,scope,is_variant_axis,is_visible) VALUES
              ('{attrAxisId}','{typeId}','capacity_ml','Dung tích','number','ml','variant',true,true);
            INSERT INTO catalog.categories(id,parent_id,slug,name,status,first_published_at) VALUES
              ('{rootCatId}',NULL,'tra-cu','Trà cụ','visible',now()),
              ('{midCatId}','{rootCatId}','am-tra','Ấm trà','visible',now()),
              ('{leafCatId}','{midCatId}','am-tu-sa','Ấm tử sa','visible',now());
            INSERT INTO catalog.collections(id,slug,name,status,first_published_at) VALUES
              ('{colId}','tuyen-chon','Tuyển chọn','visible',now());
            INSERT INTO catalog.products(id,product_type_id,sku_base,slug,name,status,published_at,first_published_at,description_word_count,primary_category_id,canonical_url,search_text) VALUES
              ('{activeProdId}','{typeId}','AM-XX-0001','am-active','Ấm Active','active',now(),now(),180,'{leafCatId}','/san-pham/am-active','am active'),
              ('{archivedProdId}','{typeId}','AM-XX-0002','am-archived','Ấm Archived','archived',now(),now(),180,'{leafCatId}',NULL,'am archived');
            INSERT INTO catalog.variants(id,product_id,sku,name,price_vnd,status,position) VALUES
              ('{activeVarId}','{activeProdId}','AM-XX-0001','180ml',3800000,'active',1),
              ('{archivedVarId}','{archivedProdId}','AM-XX-0002','180ml',2000000,'active',1);
            INSERT INTO catalog.variant_attribute_values(variant_id,attribute_id,value_number) VALUES
              ('{activeVarId}','{attrAxisId}',180);
            INSERT INTO pricing.sale_prices(id,variant_id,sale_price_vnd,starts_at,ends_at,created_by) VALUES
              ('{Guid.CreateVersion7()}','{activeVarId}',3500000,'{BaseTime.AddHours(-1):O}','{saleEndsAt:O}','{app.OwnerId}');
            INSERT INTO inventory.stock_levels(variant_id,on_hand,reserved,avg_cost_vnd) VALUES
              ('{activeVarId}',2,0,1500000);
            INSERT INTO catalog.product_categories(product_id,category_id) VALUES ('{activeProdId}','{leafCatId}');
            INSERT INTO catalog.collection_products(collection_id,product_id,sort_order) VALUES ('{colId}','{activeProdId}',0);
            INSERT INTO catalog.product_media(id,product_id,asset_id,alt_text,is_cover,sort_order) VALUES
              ('{Guid.CreateVersion7()}','{activeProdId}','{coverId}','Cover',true,0);
            INSERT INTO content.authors(id,slug,name,status) VALUES ('{authorId}','bien-tap','Biên tập','published');
            INSERT INTO content.articles(id,slug,title,content_json,content_html,author_id,created_by_staff_id,status,published_at,robots_noindex,search_text) VALUES
              ('{Guid.CreateVersion7()}','bai-co-sp','Bài có SP','{articleDocJson}','<p>Intro</p><!--product-card--><!--product-card-->','{authorId}','{app.OwnerId}','published',now(),false,'bai co sp');
            """);

        // StoreProductDetail additive fields
        var product = (await app.Client.GetFromJsonAsync<StoreProductDetail>("/api/v1/store/products/am-active"))!;
        Assert.Equal(["tra-cu", "am-tra", "am-tu-sa"], product.CategoryBreadcrumb.Select(x => x.Slug).ToArray());
        Assert.Equal(["tuyen-chon"], product.Collections.Select(x => x.Slug).ToArray());
        Assert.NotNull(product.RelatedArticles);
        Assert.Empty(product.RelatedArticles);
        Assert.Equal("/san-pham/am-active", product.Seo.CanonicalUrl);
        var variant = Assert.Single(product.Variants);
        Assert.Equal(3500000, variant.Price.EffectivePriceVnd);
        Assert.Equal(3800000, variant.Price.OriginalPriceVnd);
        Assert.Equal(saleEndsAt, variant.SaleEndsAt);
        Assert.True(Assert.Single(variant.Attributes).IsVariantAxis);

        // StoreTaxonomyDetail ancestors & relatedArticles
        var leafCategory = (await app.Client.GetFromJsonAsync<StoreTaxonomyDetail>("/api/v1/store/categories/am-tu-sa"))!;
        Assert.Equal(["tra-cu", "am-tra"], leafCategory.Ancestors.Select(x => x.Slug).ToArray());
        Assert.NotNull(leafCategory.RelatedArticles);
        Assert.Empty(leafCategory.RelatedArticles);
        var rootCategory = (await app.Client.GetFromJsonAsync<StoreTaxonomyDetail>("/api/v1/store/categories/tra-cu"))!;
        Assert.Empty(rootCategory.Ancestors);
        Assert.Empty(rootCategory.RelatedArticles);

        // StoreArticle: indexable + safe embedded product cards (active included, archived hidden, no cost/stock leaked)
        using var articleResp = await app.Client.GetAsync("/api/v1/store/articles/bai-co-sp");
        Assert.Equal(HttpStatusCode.OK, articleResp.StatusCode);
        var rawArticle = await articleResp.Content.ReadAsStringAsync();
        Assert.DoesNotContain("avgCostVnd", rawArticle, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("1500000", rawArticle, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("onHand", rawArticle, StringComparison.OrdinalIgnoreCase);
        var article = JsonSerializer.Deserialize<StoreArticle>(rawArticle, WebJson)!;
        Assert.True(article.Indexable);
        var card = Assert.Single(article.EmbeddedProducts);
        Assert.Equal(activeProdId, card.ProductId);
        Assert.Equal("am-active", card.Slug);
        Assert.Equal(3500000, card.Price.EffectivePriceVnd);
        Assert.Equal("in_stock", card.Availability);
        Assert.True(card.LowStock);
    }

    [Fact]
    public async Task SitemapLastModifiedMovesWhenAScheduledSaleStartsAndEnds()
    {
        var clock = new MutableClock(BaseTime);
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock));
        app.Configuration["SITE_INDEXABLE"] = "true";
        var (typeId, productId, variantId) = (Guid.CreateVersion7(), Guid.CreateVersion7(), Guid.CreateVersion7());
        var (edited, startsAt, endsAt) = (BaseTime.AddDays(-9), BaseTime.AddMinutes(3), BaseTime.AddMinutes(13));
        await app.ExecuteAsync($"""
            INSERT INTO catalog.product_types(id,code,name,sku_prefix) VALUES ('{typeId}','teapot','Ấm','AM');
            INSERT INTO catalog.products(id,product_type_id,sku_base,slug,name,status,published_at,first_published_at,description_word_count,search_text,updated_at) VALUES
              ('{productId}','{typeId}','AM-XX-0001','am-promo','Ấm Promo','active',now(),now(),180,'am promo','{edited:O}');
            INSERT INTO catalog.variants(id,product_id,sku,price_vnd,status,position,updated_at) VALUES
              ('{variantId}','{productId}','AM-XX-0001',2000000,'active',1,'{edited:O}');
            INSERT INTO pricing.sale_prices(id,variant_id,sale_price_vnd,starts_at,ends_at,created_by,created_at) VALUES
              ('{Guid.CreateVersion7()}','{variantId}',1600000,'{startsAt:O}','{endsAt:O}','{app.OwnerId}','{edited:O}');
            """);
        async Task<DateTime> LastModifiedAsync(DateTimeOffset now)
        {
            clock.UtcNow = now;
            return Assert.Single((await app.Client.GetFromJsonAsync<StoreSitemapEntry[]>("/api/v1/store/sitemap-data?type=products"))!).LastModified;
        }
        Assert.Equal(edited.UtcDateTime, await LastModifiedAsync(BaseTime));
        Assert.Equal(startsAt.UtcDateTime, await LastModifiedAsync(BaseTime.AddMinutes(5)));
        Assert.Equal(endsAt.UtcDateTime, await LastModifiedAsync(BaseTime.AddMinutes(15)));
    }

    [Fact]
    public async Task ActivateScheduledPricesJobInvalidatesCacheAcrossStartAndEndBoundariesUnderJobGuard()
    {
        var clock = new MutableClock(BaseTime);
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock));

        var typeId = Guid.CreateVersion7();
        var catId = Guid.CreateVersion7();
        var productId = Guid.CreateVersion7();
        var variantId = Guid.CreateVersion7();
        var startsAt = BaseTime.AddMinutes(3);
        var endsAt = BaseTime.AddMinutes(13);

        await app.ExecuteAsync($"""
            INSERT INTO catalog.product_types(id,code,name,sku_prefix) VALUES ('{typeId}','teapot','Ấm','AM');
            INSERT INTO catalog.categories(id,slug,name,status,first_published_at) VALUES ('{catId}','am-tu-sa','Ấm tử sa','visible',now());
            INSERT INTO catalog.products(id,product_type_id,sku_base,slug,name,status,published_at,first_published_at,description_word_count,search_text) VALUES
              ('{productId}','{typeId}','AM-XX-0001','am-promo','Ấm Promo','active',now(),now(),180,'am promo');
            INSERT INTO catalog.variants(id,product_id,sku,price_vnd,status,position) VALUES
              ('{variantId}','{productId}','AM-XX-0001',2000000,'active',1);
            INSERT INTO catalog.product_categories(product_id,category_id) VALUES ('{productId}','{catId}');
            INSERT INTO pricing.sale_prices(id,variant_id,sale_price_vnd,starts_at,ends_at,created_by) VALUES
              ('{Guid.CreateVersion7()}','{variantId}',1600000,'{startsAt:O}','{endsAt:O}','{app.OwnerId}');
            """);

        var jobConfig = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["ConnectionStrings:Default"] = app.RuntimeConnection })
            .Build();
        using var job = new ActivateScheduledPricesJob(
            app.Factory.Services.GetRequiredService<IServiceScopeFactory>(),
            jobConfig,
            TimeProvider.System,
            clock,
            NullLogger<ActivateScheduledPricesJob>.Instance);

        // 1. Before starts_at -> establishes checkpoint, emits 0 invalidations
        Assert.True(await job.RunOnceAsync());
        Assert.Equal(0, job.LastCommittedSummary!.CrossedSalePriceCount);
        await using (var db = app.OwnerContext())
            Assert.Equal(0, await db.OutboxMessages.CountAsync(x => x.Type == StorefrontInvalidate.Message));

        // 2. Advance past starts_at -> emits StorefrontInvalidate for product + category + catalog/sitemap/feed
        clock.UtcNow = BaseTime.AddMinutes(5);
        Assert.True(await job.RunOnceAsync());
        Assert.Equal(1, job.LastCommittedSummary!.CrossedSalePriceCount);
        Assert.Equal(1, job.LastCommittedSummary.InvalidatedProductCount);
        Assert.Equal(1, job.LastCommittedSummary.EnqueuedBatchCount);
        await using (var db = app.OwnerContext())
        {
            var msg = await db.OutboxMessages.SingleAsync(x => x.Type == StorefrontInvalidate.Message);
            var tags = JsonSerializer.Deserialize<StorefrontInvalidate>(msg.Payload)!.Tags;
            Assert.Contains("product:am-promo", tags);
            Assert.Contains("category:am-tu-sa", tags);
            Assert.Contains("catalog", tags);
            Assert.Contains("sitemap", tags);
            Assert.Contains("feed", tags);
        }

        // 3. Re-run at same instant -> idempotent (no duplicate invalidation)
        Assert.True(await job.RunOnceAsync());
        Assert.Equal(0, job.LastCommittedSummary!.CrossedSalePriceCount);
        await using (var db = app.OwnerContext())
            Assert.Equal(1, await db.OutboxMessages.CountAsync(x => x.Type == StorefrontInvalidate.Message));

        // 4. Advance past ends_at -> emits second StorefrontInvalidate
        clock.UtcNow = BaseTime.AddMinutes(15);
        Assert.True(await job.RunOnceAsync());
        Assert.Equal(1, job.LastCommittedSummary!.CrossedSalePriceCount);
        await using (var db = app.OwnerContext())
            Assert.Equal(2, await db.OutboxMessages.CountAsync(x => x.Type == StorefrontInvalidate.Message));
    }

    [Fact]
    public async Task SettingsTaxonomyAndStockBoundariesEmitStorefrontInvalidate()
    {
        await using var h = await ProductHarness.Create(fixture);

        // 1. Settings update emits StorefrontInvalidate (noop does not)
        var seoGroup = (await h.App.Client.GetFromJsonAsync<SettingsGroup>("/api/v1/admin/settings/seo"))!;
        using var putSeo = await h.App.MutateAsync(HttpMethod.Put, "/api/v1/admin/settings/seo", new
        {
            version = seoGroup.Version,
            values = new Dictionary<string, object?> { ["seo.brand_name"] = "Trà Hiên" }
        });
        Assert.Equal(HttpStatusCode.OK, putSeo.StatusCode);
        await using (var db = h.App.OwnerContext())
        {
            var settingsMsgs = await db.OutboxMessages.Where(x => x.Type == StorefrontInvalidate.Message).Select(x => x.Payload).ToArrayAsync();
            Assert.Contains(settingsMsgs, p => JsonSerializer.Deserialize<StorefrontInvalidate>(p)!.Tags.Contains("settings"));
        }

        // 2. Taxonomy publish emits StorefrontInvalidate
        using var createMat = await h.App.MutateAsync(HttpMethod.Post, "/api/v1/admin/materials", new
        {
            name = "Đoạn Nê",
            slug = "doan-ne",
            kind = "clay",
            skuCode = "DN"
        });
        Assert.Equal(HttpStatusCode.Created, createMat.StatusCode);
        var createdMat = (await createMat.Content.ReadFromJsonAsync<CatalogView>())!;
        using var publishMat = await h.App.MutateAsync(HttpMethod.Post, $"/api/v1/admin/materials/{createdMat.Id}/publish", new
        {
            rowVersion = createdMat.RowVersion
        });
        Assert.Equal(HttpStatusCode.OK, publishMat.StatusCode);
        await using (var db = h.App.OwnerContext())
        {
            var matMsgs = await db.OutboxMessages.Where(x => x.Type == StorefrontInvalidate.Message).Select(x => x.Payload).ToArrayAsync();
            Assert.Contains(matMsgs, p => JsonSerializer.Deserialize<StorefrontInvalidate>(p)!.Tags.Contains("material:doan-ne"));
        }

        // 3. Stock boundaries: 0 -> 5 (invalidates), 5 -> 4 (no), 4 -> 3 (lowStock boundary -> invalidates!), 3 -> 2 (no), 2 -> 4 (lowStock -> invalidates!), 4 -> 0 (invalidates!)
        var product = await h.Create("Ấm kiểm biên tồn");
        var variantId = product.Variants[0].Id;

        async Task<int> CountProductStockInvalidationsAsync()
        {
            await using var db = h.App.OwnerContext();
            var payloads = await db.OutboxMessages.Where(x => x.Type == StorefrontInvalidate.Message).Select(x => x.Payload).ToArrayAsync();
            return payloads.Count(p =>
            {
                var tags = JsonSerializer.Deserialize<StorefrontInvalidate>(p)!.Tags;
                return tags.Length == 3 && tags.Contains("product:" + product.Slug) && tags.Contains("stock") && tags.Contains("feed");
            });
        }

        async Task AdjustAsync(int delta, string reason)
        {
            using var res = await h.App.MutateAsync(HttpMethod.Post, "/api/v1/admin/inventory/adjustments", new
            {
                variantId,
                quantityDelta = delta,
                type = "adjustment",
                reason
            });
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        }

        var count0 = await CountProductStockInvalidationsAsync();
        await AdjustAsync(5, "0 to 5");
        Assert.Equal(count0 + 1, await CountProductStockInvalidationsAsync());

        await AdjustAsync(-1, "5 to 4 (stays above lowStock)");
        Assert.Equal(count0 + 1, await CountProductStockInvalidationsAsync());

        await AdjustAsync(-1, "4 to 3 (crosses lowStock boundary!)");
        Assert.Equal(count0 + 2, await CountProductStockInvalidationsAsync());

        await AdjustAsync(-1, "3 to 2 (stays in lowStock)");
        Assert.Equal(count0 + 2, await CountProductStockInvalidationsAsync());

        await AdjustAsync(2, "2 to 4 (leaves lowStock boundary!)");
        Assert.Equal(count0 + 3, await CountProductStockInvalidationsAsync());

        await AdjustAsync(-4, "4 to 0 (becomes out of stock!)");
        Assert.Equal(count0 + 4, await CountProductStockInvalidationsAsync());
    }
}
