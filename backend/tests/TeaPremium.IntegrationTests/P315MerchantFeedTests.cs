#pragma warning disable CA1707 // Spec identifiers in test names (BR-SEO-80/81, AC-P3-11, GAP-P315-*).
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Inventory;
using TeaPremium.Application.Outbox;
using TeaPremium.Application.Settings;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Inventory;
using TeaPremium.Infrastructure.Catalog;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.IntegrationTests;

public sealed class P315MerchantFeedTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private static readonly DateTimeOffset BaseTime = new(2026, 12, 6, 10, 0, 0, TimeSpan.Zero);
    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    private sealed class MutableClock(DateTimeOffset initial) : IClock
    {
        public DateTimeOffset UtcNow { get; set; } = initial;
    }

    [Fact]
    public async Task BR_SEO_80_81_AC_P3_11_FeedMatchesStoreProductDetailAcrossSingleMultiSaleOutOfStockAndOptionalFields()
    {
        var clock = new MutableClock(BaseTime);
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock));
        await app.LoginAsync();
        app.Configuration["SITE_INDEXABLE"] = "true";
        app.Configuration["MediaStorage:PublicBaseUrl"] = "https://assets.example.test";

        // Configure deterministic settings for brand and BR-SHP-01 shipping.
        await app.ExecuteAsync("""
            INSERT INTO platform.settings(key, value) VALUES
              ('seo.brand_name', '"Trà Hiên"'),
              ('site.name', '"Trà Hiên Shop"'),
              ('shipping.flat_fee_vnd', '35000'),
              ('shipping.free_threshold_vnd', '2000000')
            ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
            """);

        var teapotTypeId = Guid.CreateVersion7();
        var noGpcTypeId = Guid.CreateVersion7();
        var rootCatId = Guid.CreateVersion7();
        var childCatId = Guid.CreateVersion7();
        var matId = Guid.CreateVersion7();
        var capacityAttrId = Guid.CreateVersion7();

        var assetCover1 = Guid.CreateVersion7();
        var assetExtra1 = Guid.CreateVersion7();
        var assetVar2 = Guid.CreateVersion7();
        var assetSingle = Guid.CreateVersion7();

        var multiProdId = Guid.CreateVersion7();
        var multiVar1Id = Guid.CreateVersion7();
        var multiVar2Id = Guid.CreateVersion7();
        var multiVarInactiveId = Guid.CreateVersion7();
        var multiVarNullPriceId = Guid.CreateVersion7();

        var singleProdId = Guid.CreateVersion7();
        var singleVarId = Guid.CreateVersion7();

        var noGpcProdId = Guid.CreateVersion7();
        var noGpcVarId = Guid.CreateVersion7();

        var thinProdId = Guid.CreateVersion7();
        var noindexProdId = Guid.CreateVersion7();
        var draftProdId = Guid.CreateVersion7();
        var archivedProdId = Guid.CreateVersion7();

        var saleStart = BaseTime.AddHours(-2).UtcDateTime;
        var saleEnd = BaseTime.AddDays(5).UtcDateTime;

        await app.ExecuteAsync($"""
            INSERT INTO media.assets(id,storage_key,mime_type,byte_size,purpose,default_alt) VALUES
              ('{assetCover1}','catalog/am-van-lo/cover.webp','image/webp',1200,'catalog','Cover'),
              ('{assetExtra1}','catalog/am-van-lo/extra.webp','image/webp',1200,'catalog','Extra'),
              ('{assetVar2}','catalog/am-van-lo/v2.webp','image/webp',1200,'catalog','Variant 2'),
              ('{assetSingle}','catalog/chen-khai/cover.webp','image/webp',1200,'catalog','Chen cover');
            INSERT INTO catalog.product_types(id,code,name,sku_prefix,google_product_category) VALUES
              ('{teapotTypeId}','teapot','Ấm','AM','Home & Garden > Kitchen & Dining > Tableware > Coffee & Tea Serveware > Teapots'),
              ('{noGpcTypeId}','custom_no_gpc','Khác','KH',NULL);
            INSERT INTO catalog.attribute_definitions(id,product_type_id,code,name,data_type,unit,scope,is_variant_axis,is_visible) VALUES
              ('{capacityAttrId}','{teapotTypeId}','capacity_ml','Dung tích','number','ml','variant',true,true);
            INSERT INTO catalog.categories(id,parent_id,slug,name,status,robots_noindex,first_published_at) VALUES
              ('{rootCatId}',NULL,'tra-cu','Trà cụ','visible',false,now()),
              ('{childCatId}','{rootCatId}','am-tu-sa','Ấm tử sa','visible',false,now());
            INSERT INTO catalog.materials(id,slug,name,kind,sku_code,status,robots_noindex,first_published_at) VALUES
              ('{matId}','chu-ne','Chu Nê','clay','CN','published',false,now());

            INSERT INTO catalog.products(id,product_type_id,sku_base,slug,name,short_description,description_html,status,published_at,first_published_at,description_word_count,robots_noindex,primary_category_id,material_id,search_text) VALUES
              ('{multiProdId}','{teapotTypeId}','AM-CN-0001','am-van-lo-chu-ne','Ấm Văn Lộ Chu Nê','Ấm tử sa chu nê nguyên khoáng.','<p>Ấm Văn Lộ chế tác thủ công từ đất chu nê nguyên khoáng Nghi Hưng.</p>','active',now(),now(),180,false,'{childCatId}','{matId}','am van lo chu ne'),
              ('{singleProdId}','{teapotTypeId}','AM-CN-0002','chen-khai-tu-ne','Chén Khải Tử Nê','Chén khải 120ml.','<p>Chén khải pha trà hương thơm rõ nét.</p>','active',now(),now(),165,false,'{rootCatId}','{matId}','chen khai tu ne'),
              ('{noGpcProdId}','{noGpcTypeId}','KH-XX-0003','phu-kien-khong-gpc','Phụ Kiện Không GPC','Phụ kiện tùy chọn không có GPC và weight.','<p>Phụ kiện vẫn xuất hiện trong feed dù thiếu trường optional.</p>','active',now(),now(),160,false,'{rootCatId}',NULL,'phu kien khong gpc'),
              ('{thinProdId}','{teapotTypeId}','AM-CN-0004','am-mong-149','Ấm Mỏng','Mô tả mỏng.','<p>Ngắn.</p>','active',now(),now(),149,false,'{childCatId}','{matId}','am mong'),
              ('{noindexProdId}','{teapotTypeId}','AM-CN-0005','am-manual-noindex','Ấm Manual Noindex','Manual noindex.','<p>Manual noindex.</p>','active',now(),now(),180,true,'{childCatId}','{matId}','am noindex'),
              ('{draftProdId}','{teapotTypeId}','AM-CN-0006','am-nhap','Ấm Nháp','Nháp.','<p>Nháp.</p>','draft',NULL,NULL,180,false,'{childCatId}','{matId}','am nhap'),
              ('{archivedProdId}','{teapotTypeId}','AM-CN-0007','am-luu-tru','Ấm Lưu Trữ','Lưu trữ.','<p>Lưu trữ.</p>','archived',now(),now(),180,false,'{childCatId}','{matId}','am luu tru');

            INSERT INTO catalog.variants(id,product_id,sku,name,price_vnd,weight_g,status,position) VALUES
              ('{multiVar1Id}','{multiProdId}','AM-CN-0001-180','180ml',3800000,320,'active',1),
              ('{multiVar2Id}','{multiProdId}','AM-CN-0001-245','245ml',4200000,NULL,'active',2),
              ('{multiVarInactiveId}','{multiProdId}','AM-CN-0001-OLD','300ml',4500000,400,'inactive',3),
              ('{multiVarNullPriceId}','{multiProdId}','AM-CN-0001-NULL','NullPrice',NULL,400,'inactive',4),
              ('{singleVarId}','{singleProdId}','AM-CN-0002',NULL,950000,150,'active',1),
              ('{noGpcVarId}','{noGpcProdId}','KH-XX-0003',NULL,450000,NULL,'active',1),
              ('{Guid.CreateVersion7()}','{thinProdId}','AM-CN-0004','180ml',2000000,250,'active',1),
              ('{Guid.CreateVersion7()}','{noindexProdId}','AM-CN-0005','180ml',2000000,250,'active',1),
              ('{Guid.CreateVersion7()}','{draftProdId}','AM-CN-0006','180ml',2000000,250,'active',1),
              ('{Guid.CreateVersion7()}','{archivedProdId}','AM-CN-0007','180ml',2000000,250,'active',1);

            INSERT INTO catalog.variant_attribute_values(variant_id,attribute_id,value_number) VALUES
              ('{multiVar1Id}','{capacityAttrId}',180),
              ('{multiVar2Id}','{capacityAttrId}',245);

            INSERT INTO pricing.sale_prices(id,variant_id,sale_price_vnd,starts_at,ends_at,created_by) VALUES
              ('{Guid.CreateVersion7()}','{multiVar1Id}',3500000,'{saleStart:O}','{saleEnd:O}','{app.OwnerId}');

            INSERT INTO inventory.stock_levels(variant_id,on_hand,reserved,avg_cost_vnd) VALUES
              ('{multiVar1Id}',4,0,1800000),
              ('{multiVar2Id}',0,0,2100000),
              ('{singleVarId}',5,0,400000),
              ('{noGpcVarId}',2,0,150000);

            INSERT INTO catalog.product_categories(product_id,category_id) VALUES
              ('{multiProdId}','{childCatId}'),
              ('{singleProdId}','{rootCatId}'),
              ('{noGpcProdId}','{rootCatId}');

            INSERT INTO catalog.product_media(id,product_id,variant_id,asset_id,alt_text,is_cover,sort_order) VALUES
              ('{Guid.CreateVersion7()}','{multiProdId}',NULL,'{assetCover1}','Ấm Văn Lộ chính',true,0),
              ('{Guid.CreateVersion7()}','{multiProdId}',NULL,'{assetExtra1}','Ấm Văn Lộ phụ',false,1),
              ('{Guid.CreateVersion7()}','{multiProdId}','{multiVar2Id}','{assetVar2}','Ấm Văn Lộ 245ml',false,2),
              ('{Guid.CreateVersion7()}','{singleProdId}',NULL,'{assetSingle}','Chén Khải chính',true,0);
            """);

        using var rawResp = await app.Client.GetAsync("/api/v1/store/feeds/google-merchant");
        Assert.Equal(HttpStatusCode.OK, rawResp.StatusCode);
        Assert.Contains("no-store", rawResp.Headers.CacheControl?.ToString() ?? "", StringComparison.OrdinalIgnoreCase);
        var rawJson = await rawResp.Content.ReadAsStringAsync();

        // Zero internal/cost/stock leaks
        foreach (var forbidden in new[] { "avgCostVnd", "1800000", "2100000", "onHand", "reserved", "lowStockThreshold", "soldOutAt" })
            Assert.DoesNotContain(forbidden, rawJson, StringComparison.OrdinalIgnoreCase);

        var feed = JsonSerializer.Deserialize<StoreMerchantFeed>(rawJson, WebJson)!;
        Assert.True(feed.SiteIndexable);
        Assert.Equal("Trà Hiên", feed.BrandName);
        Assert.Equal(35_000, feed.ShippingFlatFeeVnd);
        Assert.Equal(2_000_000, feed.ShippingFreeThresholdVnd);

        // Only 4 eligible variants across 3 eligible products (thin/noindex/draft/archived/inactive/null-price excluded).
        Assert.Equal(
            ["AM-CN-0001-180", "AM-CN-0001-245", "AM-CN-0002", "KH-XX-0003"],
            feed.Items.Select(x => x.Id).OrderBy(x => x, StringComparer.Ordinal).ToArray());

        // Parity comparison against GET /api/v1/store/products/{slug} for every product in feed (BR-SEO-81, AC-P3-11).
        foreach (var group in feed.Items.GroupBy(i => i.ProductSlug))
        {
            var detail = (await app.Client.GetFromJsonAsync<StoreProductDetail>($"/api/v1/store/products/{group.Key}"))!;
            Assert.True(detail.Seo.Indexable);
            Assert.Equal(detail.Variants.Length, group.Count());

            foreach (var item in group)
            {
                var variant = Assert.Single(detail.Variants, v => v.Sku == item.Id);
                var expectedListPrice = variant.Price.OriginalPriceVnd ?? variant.Price.EffectivePriceVnd;
                var expectedSalePrice = variant.Price.OriginalPriceVnd is not null ? variant.Price.EffectivePriceVnd : (long?)null;
                var expectedAvailability = variant.Availability == "in_stock" ? "in_stock" : "out_of_stock";
                var expectedShipping = variant.Price.EffectivePriceVnd >= 2_000_000 ? 0L : 35_000L;

                Assert.Equal(expectedListPrice, item.PriceVnd);
                Assert.Equal(expectedSalePrice, item.SalePriceVnd);
                Assert.Equal(variant.SaleEndsAt, item.SalePriceEndsAt);
                Assert.Equal(expectedAvailability, item.Availability);
                Assert.Equal(expectedShipping, item.ShippingFeeVnd);
                Assert.Equal("new", item.Condition);
                Assert.Equal("Trà Hiên", item.Brand);
                Assert.False(item.IdentifierExists);
                Assert.Equal(detail.Material?.Name, item.Material);
                Assert.Equal(
                    detail.CategoryBreadcrumb.Length > 0 ? string.Join(" > ", detail.CategoryBreadcrumb.Select(c => c.Name)) : null,
                    item.ProductType);
            }
        }

        // Verify detailed multi-variant + sale + variant-image + optional fields
        var v1 = Assert.Single(feed.Items, x => x.Id == "AM-CN-0001-180");
        Assert.Equal(multiProdId, v1.ItemGroupId);
        Assert.Equal("Ấm Văn Lộ Chu Nê – 180ml", v1.Title);
        Assert.Equal("/san-pham/am-van-lo-chu-ne?bien-the=AM-CN-0001-180", v1.Path);
        Assert.Equal("https://assets.example.test/catalog/am-van-lo/cover.webp", v1.ImageLink);
        Assert.Equal(["https://assets.example.test/catalog/am-van-lo/extra.webp"], v1.AdditionalImageLinks);
        Assert.Equal(3_800_000, v1.PriceVnd);
        Assert.Equal(3_500_000, v1.SalePriceVnd);
        Assert.Equal(saleStart, v1.SalePriceStartsAt);
        Assert.Equal(saleEnd, v1.SalePriceEndsAt);
        Assert.Equal(0, v1.ShippingFeeVnd);
        Assert.Equal(320, v1.WeightG);
        Assert.Equal("180ml", v1.Size);
        Assert.Equal("Trà cụ > Ấm tử sa", v1.ProductType);
        Assert.Equal("Home & Garden > Kitchen & Dining > Tableware > Coffee & Tea Serveware > Teapots", v1.GoogleProductCategory);

        var v2 = Assert.Single(feed.Items, x => x.Id == "AM-CN-0001-245");
        Assert.Equal(multiProdId, v2.ItemGroupId);
        Assert.Equal("https://assets.example.test/catalog/am-van-lo/v2.webp", v2.ImageLink);
        Assert.Equal(
            ["https://assets.example.test/catalog/am-van-lo/cover.webp", "https://assets.example.test/catalog/am-van-lo/extra.webp"],
            v2.AdditionalImageLinks);
        Assert.Equal("out_of_stock", v2.Availability);
        Assert.Null(v2.SalePriceVnd);
        Assert.Null(v2.WeightG); // GAP-P315-01: null weight kept in feed
        Assert.Equal("245ml", v2.Size);

        // Single-variant item: ItemGroupId == null, clean path without ?bien-the=
        var single = Assert.Single(feed.Items, x => x.Id == "AM-CN-0002");
        Assert.Null(single.ItemGroupId);
        Assert.Equal("Chén Khải Tử Nê", single.Title);
        Assert.Equal("/san-pham/chen-khai-tu-ne", single.Path);
        Assert.Equal(35_000, single.ShippingFeeVnd);
        Assert.Equal(150, single.WeightG);

        // GAP-P315-01: product with null GoogleProductCategory & null WeightG stays in feed
        var noGpc = Assert.Single(feed.Items, x => x.Id == "KH-XX-0003");
        Assert.Null(noGpc.ItemGroupId);
        Assert.Null(noGpc.GoogleProductCategory);
        Assert.Null(noGpc.WeightG);
        Assert.Null(noGpc.Material);

        // GAP-P315-02: blank seo.brand_name falls back to site.name
        await app.ExecuteAsync("UPDATE platform.settings SET value = '\"   \"' WHERE key = 'seo.brand_name';");
        var fallbackBrandFeed = (await app.Client.GetFromJsonAsync<StoreMerchantFeed>("/api/v1/store/feeds/google-merchant"))!;
        Assert.Equal("Trà Hiên Shop", fallbackBrandFeed.BrandName);
        Assert.All(fallbackBrandFeed.Items, item => Assert.Equal("Trà Hiên Shop", item.Brand));

        // AC-P3-09: SITE_INDEXABLE=false -> empty items
        app.Configuration["SITE_INDEXABLE"] = "false";
        var blockedFeed = (await app.Client.GetFromJsonAsync<StoreMerchantFeed>("/api/v1/store/feeds/google-merchant"))!;
        Assert.False(blockedFeed.SiteIndexable);
        Assert.Empty(blockedFeed.Items);
    }

    [Fact]
    public async Task BR_SEO_80_SoldUniquePieceWindowUsesSoldOutAtAndBatchedStockMovementsFallback()
    {
        var clock = new MutableClock(BaseTime);
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock));
        app.Configuration["SITE_INDEXABLE"] = "true";

        var typeId = Guid.CreateVersion7();
        var catId = Guid.CreateVersion7();

        // 1. Sold unique with sold_out_at = now - 29d 23h -> INCLUDED (out_of_stock)
        var pWithin30 = Guid.CreateVersion7();
        var vWithin30 = Guid.CreateVersion7();
        // 2. Sold unique with sold_out_at = now - 30d exact -> EXCLUDED
        var pExact30 = Guid.CreateVersion7();
        var vExact30 = Guid.CreateVersion7();
        // 3. Sold unique with sold_out_at = now - 31d -> EXCLUDED
        var pOver30 = Guid.CreateVersion7();
        var vOver30 = Guid.CreateVersion7();
        // 4. Sold unique with sold_out_at = NULL, fallback MAX(created_at) = now - 10d -> INCLUDED
        var pFallbackRecent = Guid.CreateVersion7();
        var vFallbackRecent = Guid.CreateVersion7();
        // 5. Sold unique with sold_out_at = NULL, fallback MAX(created_at) = now - 35d -> EXCLUDED
        var pFallbackExpired = Guid.CreateVersion7();
        var vFallbackExpired = Guid.CreateVersion7();
        // 6. Sold unique with sold_out_at = NULL, sold 45d ago, restocked, sold again 5d ago -> MAX = 5d ago -> INCLUDED
        var pFallbackResold = Guid.CreateVersion7();
        var vFallbackResold = Guid.CreateVersion7();
        // 7. Unique piece available=0 with NO sale (warehouse damage) -> out_of_stock (NOT sold) -> INCLUDED
        var pDamagedUnique = Guid.CreateVersion7();
        var vDamagedUnique = Guid.CreateVersion7();
        // 8. Multi-variant product: 1 sold unique >=30d (excluded) + 1 active in_stock (kept -> ItemGroupId == null!)
        var pMixed = Guid.CreateVersion7();
        var vMixedSoldOld = Guid.CreateVersion7();
        var vMixedActive = Guid.CreateVersion7();

        var now = BaseTime.UtcDateTime;
        var within30 = now.AddDays(-29).AddHours(-23);
        var exact30 = now.AddDays(-30);
        var over30 = now.AddDays(-31);
        var days10Ago = now.AddDays(-10);
        var days35Ago = now.AddDays(-35);
        var days45Ago = now.AddDays(-45);
        var days5Ago = now.AddDays(-5);

        await app.ExecuteAsync($"""
            INSERT INTO catalog.product_types(id,code,name,sku_prefix) VALUES ('{typeId}','teapot','Ấm','AM');
            INSERT INTO catalog.categories(id,slug,name,status,first_published_at) VALUES ('{catId}','am-doc-ban','Ấm độc bản','visible',now());

            INSERT INTO catalog.products(id,product_type_id,sku_base,slug,name,status,published_at,first_published_at,description_word_count,robots_noindex,primary_category_id,sold_out_at,search_text) VALUES
              ('{pWithin30}','{typeId}','AM-XX-0101','doc-ban-29d','Độc bản 29d','active',now(),now(),180,false,'{catId}','{within30:O}','doc ban 29d'),
              ('{pExact30}','{typeId}','AM-XX-0102','doc-ban-30d','Độc bản 30d','active',now(),now(),180,false,'{catId}','{exact30:O}','doc ban 30d'),
              ('{pOver30}','{typeId}','AM-XX-0103','doc-ban-31d','Độc bản 31d','active',now(),now(),180,false,'{catId}','{over30:O}','doc ban 31d'),
              ('{pFallbackRecent}','{typeId}','AM-XX-0104','fallback-10d','Fallback 10d','active',now(),now(),180,false,'{catId}',NULL,'fallback 10d'),
              ('{pFallbackExpired}','{typeId}','AM-XX-0105','fallback-35d','Fallback 35d','active',now(),now(),180,false,'{catId}',NULL,'fallback 35d'),
              ('{pFallbackResold}','{typeId}','AM-XX-0106','fallback-resold-5d','Fallback Resold 5d','active',now(),now(),180,false,'{catId}',NULL,'fallback resold'),
              ('{pDamagedUnique}','{typeId}','AM-XX-0107','damaged-unique','Damaged Unique','active',now(),now(),180,false,'{catId}',NULL,'damaged unique'),
              ('{pMixed}','{typeId}','AM-XX-0108','mixed-unique','Mixed Unique','active',now(),now(),180,false,'{catId}',NULL,'mixed unique');

            INSERT INTO catalog.variants(id,product_id,sku,name,price_vnd,is_unique_piece,status,position) VALUES
              ('{vWithin30}','{pWithin30}','AM-XX-0101','Độc bản',5000000,true,'active',1),
              ('{vExact30}','{pExact30}','AM-XX-0102','Độc bản',5100000,true,'active',1),
              ('{vOver30}','{pOver30}','AM-XX-0103','Độc bản',5200000,true,'active',1),
              ('{vFallbackRecent}','{pFallbackRecent}','AM-XX-0104','Độc bản',5300000,true,'active',1),
              ('{vFallbackExpired}','{pFallbackExpired}','AM-XX-0105','Độc bản',5400000,true,'active',1),
              ('{vFallbackResold}','{pFallbackResold}','AM-XX-0106','Độc bản',5500000,true,'active',1),
              ('{vDamagedUnique}','{pDamagedUnique}','AM-XX-0107','Độc bản',5600000,true,'active',1),
              ('{vMixedSoldOld}','{pMixed}','AM-XX-0108-A','Bản cũ',5700000,true,'active',1),
              ('{vMixedActive}','{pMixed}','AM-XX-0108-B','Bản mới',5800000,false,'active',2);

            INSERT INTO inventory.stock_levels(variant_id,on_hand,reserved,avg_cost_vnd) VALUES
              ('{vWithin30}',0,0,2000000),
              ('{vExact30}',0,0,2000000),
              ('{vOver30}',0,0,2000000),
              ('{vFallbackRecent}',0,0,2000000),
              ('{vFallbackExpired}',0,0,2000000),
              ('{vFallbackResold}',0,0,2000000),
              ('{vDamagedUnique}',0,0,2000000),
              ('{vMixedSoldOld}',0,0,2000000),
              ('{vMixedActive}',3,0,2000000);

            INSERT INTO inventory.stock_movements(id,variant_id,movement_type,quantity,on_hand_after,ref_type,ref_id,reason,actor_type,occurred_at,created_at) VALUES
              ('{Guid.CreateVersion7()}','{vWithin30}','sale',-1,0,'order','{Guid.CreateVersion7()}',NULL,'system','{within30:O}','{within30:O}'),
              ('{Guid.CreateVersion7()}','{vExact30}','sale',-1,0,'order','{Guid.CreateVersion7()}',NULL,'system','{exact30:O}','{exact30:O}'),
              ('{Guid.CreateVersion7()}','{vOver30}','sale',-1,0,'order','{Guid.CreateVersion7()}',NULL,'system','{over30:O}','{over30:O}'),
              ('{Guid.CreateVersion7()}','{vFallbackRecent}','sale',-1,0,'order','{Guid.CreateVersion7()}',NULL,'system','{days10Ago:O}','{days10Ago:O}'),
              ('{Guid.CreateVersion7()}','{vFallbackExpired}','sale',-1,0,'order','{Guid.CreateVersion7()}',NULL,'system','{days35Ago:O}','{days35Ago:O}'),
              ('{Guid.CreateVersion7()}','{vFallbackResold}','sale',-1,0,'order','{Guid.CreateVersion7()}',NULL,'system','{days45Ago:O}','{days45Ago:O}'),
              ('{Guid.CreateVersion7()}','{vFallbackResold}','return_restock',1,1,'order','{Guid.CreateVersion7()}',NULL,'system','{days10Ago:O}','{days10Ago:O}'),
              ('{Guid.CreateVersion7()}','{vFallbackResold}','sale',-1,0,'order','{Guid.CreateVersion7()}',NULL,'system','{days5Ago:O}','{days5Ago:O}'),
              ('{Guid.CreateVersion7()}','{vDamagedUnique}','damage',-1,0,'adjustment',NULL,'vo trong kho','system','{days45Ago:O}','{days45Ago:O}'),
              ('{Guid.CreateVersion7()}','{vMixedSoldOld}','sale',-1,0,'order','{Guid.CreateVersion7()}',NULL,'system','{days35Ago:O}','{days35Ago:O}');
            """);

        var feed = (await app.Client.GetFromJsonAsync<StoreMerchantFeed>("/api/v1/store/feeds/google-merchant"))!;
        var skus = feed.Items.Select(x => x.Id).OrderBy(x => x, StringComparer.Ordinal).ToArray();

        Assert.Equal(
            ["AM-XX-0101", "AM-XX-0104", "AM-XX-0106", "AM-XX-0107", "AM-XX-0108-B"],
            skus);

        // Verify parity: store/products/{slug} reports "sold", feed maps "sold" -> "out_of_stock"
        var detailWithin30 = (await app.Client.GetFromJsonAsync<StoreProductDetail>("/api/v1/store/products/doc-ban-29d"))!;
        Assert.Equal("sold", Assert.Single(detailWithin30.Variants).Availability);
        Assert.Equal("out_of_stock", Assert.Single(feed.Items, x => x.Id == "AM-XX-0101").Availability);

        // Fallback recent & resold are out_of_stock
        Assert.Equal("out_of_stock", Assert.Single(feed.Items, x => x.Id == "AM-XX-0104").Availability);
        Assert.Equal("out_of_stock", Assert.Single(feed.Items, x => x.Id == "AM-XX-0106").Availability);
        Assert.Equal("out_of_stock", Assert.Single(feed.Items, x => x.Id == "AM-XX-0107").Availability);

        // Mixed product: only 1 variant remains in feed -> ItemGroupId == null, while Path preserves ?bien-the= for multi-variant PDP
        var mixedItem = Assert.Single(feed.Items, x => x.Id == "AM-XX-0108-B");
        Assert.Equal("in_stock", mixedItem.Availability);
        Assert.Null(mixedItem.ItemGroupId);
        Assert.Equal("/san-pham/mixed-unique?bien-the=AM-XX-0108-B", mixedItem.Path);
    }

    [Fact]
    public async Task GAP_P315_01_IdempotentSeedPopulatesDefaultGoogleProductCategoriesAndPreservesAdminEdits()
    {
        await using var app = await P009Harness.CreateAsync(fixture);
        await app.LoginAsync();

        // 1. Fresh seed populates all 9 ProductTypes with non-empty default google_product_category.
        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var first = await scope.ServiceProvider.GetRequiredService<ICatalogReferenceSeed>().SeedAsync(default);
            Assert.True(first.IsSuccess);
            Assert.Equal(new CatalogSeedOutcome(9, 23, 14, 13), first.Value);
        }

        await using (var db = app.OwnerContext())
        {
            var seededTypes = await db.Set<ProductType>().OrderBy(x => x.Id).ToArrayAsync();
            Assert.Equal(9, seededTypes.Length);
            Assert.All(seededTypes, t => Assert.False(string.IsNullOrWhiteSpace(t.GoogleProductCategory)));
        }

        // 2. Admin edits teapot google_product_category and clears cup google_product_category to null.
        var teapotId = CatalogReferenceDefaults.Id(1);
        var cupId = CatalogReferenceDefaults.Id(2);
        var teapot = (await app.Client.GetFromJsonAsync<ProductTypeView>($"/api/v1/admin/product-types/{teapotId}"))!;
        var cup = (await app.Client.GetFromJsonAsync<ProductTypeView>($"/api/v1/admin/product-types/{cupId}"))!;

        using var editTeapot = await app.MutateAsync(HttpMethod.Patch, $"/api/v1/admin/product-types/{teapotId}", new
        {
            rowVersion = teapot.RowVersion,
            googleProductCategory = "Custom Admin > Teapots"
        });
        Assert.Equal(HttpStatusCode.OK, editTeapot.StatusCode);

        using var clearCup = await app.MutateAsync(HttpMethod.Patch, $"/api/v1/admin/product-types/{cupId}", new
        {
            rowVersion = cup.RowVersion,
            googleProductCategory = (string?)null
        });
        Assert.Equal(HttpStatusCode.OK, clearCup.StatusCode);

        // 3. Repeat seed: preserves Admin's edit on teapot, fills missing default back on cup.
        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var second = await scope.ServiceProvider.GetRequiredService<ICatalogReferenceSeed>().SeedAsync(default);
            Assert.True(second.IsSuccess);
            Assert.Equal(new CatalogSeedOutcome(0, 0, 0, 0), second.Value);
        }

        await using (var db = app.OwnerContext())
        {
            var teapotAfter = await db.Set<ProductType>().SingleAsync(x => x.Id == teapotId);
            var cupAfter = await db.Set<ProductType>().SingleAsync(x => x.Id == cupId);
            Assert.Equal("Custom Admin > Teapots", teapotAfter.GoogleProductCategory);
            Assert.Equal(
                CatalogReferenceDefaults.Types().Single(x => x.Id == cupId).GoogleProductCategory,
                cupAfter.GoogleProductCategory);
        }
    }

    [Fact]
    public async Task GAP_P315_04_AllFiveMutationPointsEmitFeedTagWithin200TagBatchLimit()
    {
        await using var h = await ProductHarness.Create(fixture);

        async Task ClearOutboxAsync() =>
            await h.App.ExecuteAsync("DELETE FROM platform.outbox_messages WHERE type = 'StorefrontInvalidate';");

        async Task<StorefrontInvalidate[]> ReadInvalidationsAsync()
        {
            await using var db = h.App.OwnerContext();
            var payloads = await db.OutboxMessages
                .Where(x => x.Type == StorefrontInvalidate.Message)
                .OrderBy(x => x.Id)
                .Select(x => x.Payload)
                .ToArrayAsync();
            return payloads.Select(p => JsonSerializer.Deserialize<StorefrontInvalidate>(p)!).ToArray();
        }

        // Point 1: InventoryMutation (HTTP adjustment + large 250-product batching <= 200 tags)
        var product = await h.Create("Ấm kiểm feed tag");
        var variantId = product.Variants[0].Id;
        await ClearOutboxAsync();

        using var adj = await h.App.MutateAsync(HttpMethod.Post, "/api/v1/admin/inventory/adjustments", new
        {
            variantId,
            quantityDelta = 2,
            type = "adjustment",
            reason = "nhap kiem feed tag"
        });
        Assert.Equal(HttpStatusCode.OK, adj.StatusCode);
        var invMsgs = await ReadInvalidationsAsync();
        var invBatch = Assert.Single(invMsgs);
        Assert.InRange(invBatch.Tags.Length, 1, 200);
        Assert.Contains("feed", invBatch.Tags);
        Assert.Contains("stock", invBatch.Tags);
        Assert.DoesNotContain("catalog", invBatch.Tags);
        Assert.Contains("product:" + product.Slug, invBatch.Tags);

        // Verify InventoryMutation chunks 250 product slugs into batches <= 200 tags each with "stock" & "feed".
        var recordingOutbox = new RecordingOutboxWriter();
        var batchMutation = new InventoryMutation(new NoopStockStore(), recordingOutbox, new MutableClock(BaseTime));
        var postings = Enumerable.Range(0, 250).Select(i =>
        {
            var iv = new InventoryVariant(Guid.CreateVersion7(), Guid.CreateVersion7(), $"SKU-{i:0000}", $"slug-{i:0000}", false);
            var pos = new InventoryPosition(iv, new StockBalance(0, 0, null), false);
            Assert.Null(InventoryMutation.Plan(pos, new("receipt", 5, 100_000L, "receipt", null, null, "system", null), out var posting));
            return posting!;
        }).ToArray();
        batchMutation.Stage(postings);
        var stagedBatches = recordingOutbox.Messages
            .Where(m => m.Type == StorefrontInvalidate.Message)
            .Select(m => JsonSerializer.Deserialize<StorefrontInvalidate>(m.Payload)!)
            .ToArray();
        Assert.Equal(2, stagedBatches.Length);
        Assert.All(stagedBatches, b =>
        {
            Assert.InRange(b.Tags.Length, 1, 200);
            Assert.Contains("stock", b.Tags);
            Assert.Contains("feed", b.Tags);
        });
        Assert.Equal(250, stagedBatches.SelectMany(b => b.Tags).Count(t => t.StartsWith("product:", StringComparison.Ordinal)));

        // Point 2: EfInventoryReservationService (Reserve + Release crossing 0 <-> positive boundary)
        // Publish product first so IsSellable is true for reservation.
        var ready = await ProductPublicationTests.Ready(h, product, 160);
        ready = await h.Change(ready, "/publish", new { });
        await ClearOutboxAsync();

        var customerId = Guid.CreateVersion7();
        var orderId = Guid.CreateVersion7();
        var orderLineId = Guid.CreateVersion7();
        await h.App.ExecuteAsync($"""
            INSERT INTO crm.customers(id,code,full_name,phone_e164,origin,acquisition_source) VALUES
              ('{customerId}','KH-P315-1','Khách Test','+84988001122','web','direct');
            INSERT INTO sales.orders(id,code,customer_id,origin,sales_channel,acquisition_source,is_first_purchase,status,payment_method,payment_status,subtotal_vnd,discount_vnd,shipping_fee_vnd,total_vnd,contact_name,contact_phone,receiver_name,receiver_phone,province_code,province_name,ward_code,ward_name,address_line,placed_at) VALUES
              ('{orderId}','TP2612069901','{customerId}','web','web','direct',true,'pending','cod','unpaid',2000000,0,0,2000000,'Khách Test','+84988001122','Khách Test','+84988001122','01','Hà Nội','00001','Phường 1','123 Test',now());
            INSERT INTO sales.order_lines(id,order_id,product_id,variant_id,sku,product_name,quantity,list_price_vnd,unit_price_vnd,price_source,line_total_vnd) VALUES
              ('{orderLineId}','{orderId}','{ready.Id}','{variantId}','{ready.Variants[0].Sku}','{ready.Name}',2,1000000,1000000,'list',2000000);
            """);

        await using (var scope = h.App.Factory.Services.CreateAsyncScope())
        {
            var uow = scope.ServiceProvider.GetRequiredService<TeaPremium.Application.UseCases.IUnitOfWork>();
            var reservationSvc = scope.ServiceProvider.GetRequiredService<IInventoryReservationService>();
            var reserveResult = await uow.ExecuteAsync(async ct =>
            {
                var r = await reservationSvc.ReserveForOrderAsync([new(orderLineId, variantId, ready.Id, ready.Variants[0].Sku, 2)], ct);
                return TeaPremium.Application.Results.Result.Success(r);
            }, default);
            Assert.True(reserveResult.IsSuccess);
            Assert.True(reserveResult.Value.IsSuccess);
        }
        var resMsgs = await ReadInvalidationsAsync();
        var resBatch = Assert.Single(resMsgs);
        Assert.InRange(resBatch.Tags.Length, 1, 200);
        Assert.Contains("feed", resBatch.Tags);
        Assert.Contains("stock", resBatch.Tags);
        Assert.DoesNotContain("catalog", resBatch.Tags);
        Assert.Contains("product:" + ready.Slug, resBatch.Tags);

        // Point 3: Taxonomy (CatalogHandlers — publish material + save visible category)
        await ClearOutboxAsync();
        using var createCat = await h.App.MutateAsync(HttpMethod.Post, "/api/v1/admin/categories", new
        {
            name = "Danh mục feed",
            slug = "danh-muc-feed",
            status = "visible"
        });
        Assert.Equal(HttpStatusCode.Created, createCat.StatusCode);
        var taxMsgs = await ReadInvalidationsAsync();
        var taxBatch = Assert.Single(taxMsgs);
        Assert.InRange(taxBatch.Tags.Length, 1, 200);
        Assert.Contains("feed", taxBatch.Tags);
        Assert.Contains("category:danh-muc-feed", taxBatch.Tags);

        // Point 4: Settings (SettingsContracts — PUT seo / shipping)
        await ClearOutboxAsync();
        var seoGroup = (await h.App.Client.GetFromJsonAsync<SettingsGroup>("/api/v1/admin/settings/seo"))!;
        using var putSeo = await h.App.MutateAsync(HttpMethod.Put, "/api/v1/admin/settings/seo", new
        {
            version = seoGroup.Version,
            values = new Dictionary<string, object?> { ["seo.brand_name"] = "Trà Hiên Merchant" }
        });
        Assert.Equal(HttpStatusCode.OK, putSeo.StatusCode);
        var setMsgs = await ReadInvalidationsAsync();
        var setBatch = Assert.Single(setMsgs);
        Assert.Equal(["settings", "catalog", "sitemap", "feed"], setBatch.Tags);

        // Point 5: PatchTypeAsync (EfCatalogReference — googleProductCategory change emits ["feed"]; unrelated change does not)
        await ClearOutboxAsync();
        var typePath = "/api/v1/admin/product-types/" + h.Type;
        var typeBefore = (await h.App.Client.GetFromJsonAsync<ProductTypeView>(typePath))!;
        using var patchGpc = await h.App.MutateAsync(HttpMethod.Patch, typePath, new
        {
            rowVersion = typeBefore.RowVersion,
            googleProductCategory = "Home & Garden > Kitchen & Dining > Tableware > Teapots"
        });
        Assert.Equal(HttpStatusCode.OK, patchGpc.StatusCode);
        var gpcMsgs = await ReadInvalidationsAsync();
        var gpcBatch = Assert.Single(gpcMsgs);
        Assert.Equal(["feed"], gpcBatch.Tags);

        // Unrelated field patch (sortOrder) with unchanged googleProductCategory -> no extra StorefrontInvalidate
        await ClearOutboxAsync();
        var typeAfter = (await patchGpc.Content.ReadFromJsonAsync<ProductTypeView>())!;
        using var patchSort = await h.App.MutateAsync(HttpMethod.Patch, typePath, new
        {
            rowVersion = typeAfter.RowVersion,
            sortOrder = typeAfter.SortOrder + 1
        });
        Assert.Equal(HttpStatusCode.OK, patchSort.StatusCode);
        Assert.Empty(await ReadInvalidationsAsync());
    }

    private sealed class NoopStockStore : IInventoryStockStore
    {
        public Task<IReadOnlyDictionary<string, InventoryPosition>> PreviewAsync(string[] skus, CancellationToken ct) =>
            throw new NotSupportedException();
        public Task<IReadOnlyDictionary<Guid, InventoryPosition>> LockAsync(Guid[] variantIds, CancellationToken ct) =>
            throw new NotSupportedException();
        public void Stage(StockPosting posting, DateTime now) { }
    }

    private sealed class RecordingOutboxWriter : IOutboxWriter
    {
        public List<(string Type, string Payload)> Messages { get; } = [];
        public void Enqueue(string type, string payload, DateTimeOffset? availableAt = null) => Messages.Add((type, payload));
        public void Enqueue(string type, string payload, string deduplicationKey, DateTimeOffset? availableAt = null) => Messages.Add((type, payload));
        public void ClearDeduplicated(string deduplicationKey) { }
    }
}
