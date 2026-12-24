using System.Data.Common;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Inventory;
using TeaPremium.Infrastructure.Content;

namespace TeaPremium.IntegrationTests;

public sealed class ProductListQueryTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    [Fact]
    public async Task ListReadsAPageInAFixedNumberOfQueriesAndMatchesEachProduct()
    {
        var counter = new CommandCounter();
        await using var h = await ProductHarness.Create(fixture, new TestAppScopeOptions { DbInterceptors = [counter] });
        var first = await h.Create("Ấm danh sách 0");
        await h.App.ExecuteAsync($"UPDATE catalog.products SET created_at=created_at-interval '1 day' WHERE id='{first.Id}'");
        first = await h.Get(first.Id);
        var full = await h.Patch(first, new
        {
            attributes = new[] { new ProductValue(h.ProductAttribute, ValueNumber: 1998) },
            categoryIds = new[] { h.Category },
            primaryCategoryId = h.Category
        });
        full = await h.Change(full, "/variants", new { name = "Bản lớn", priceVnd = 250000, attributes = new[] { new ProductValue(h.VariantAttribute, ValueNumber: 250) } }, HttpMethod.Post);
        var one = await CountAsync(h, counter, 1);

        for (var i = 1; i <= 9; i++)
        {
            var next = await h.Create("Ấm danh sách " + i);
            await h.Patch(next, new { relatedProductIds = new[] { first.Id }, attributes = new[] { new ProductValue(h.ProductAttribute, ValueNumber: 2000 + i) } });
        }
        var ten = await CountAsync(h, counter, 10);
        Assert.Equal(one.Queries, ten.Queries);

        // The list and the single read share one mapping, so every row must stay identical to its own page.
        foreach (var item in ten.Items)
        {
            var single = await h.App.Client.GetFromJsonAsync<JsonElement>(ProductApiTests.Root + "/" + item.GetProperty("id").GetGuid());
            Assert.Equal(single.GetRawText(), item.GetRawText());
        }
        var last = ten.Items[^1];
        Assert.Equal(first.Id, last.GetProperty("id").GetGuid());
        Assert.Equal(2, last.GetProperty("variants").GetArrayLength());
        Assert.Equal(1998, last.GetProperty("attributes")[0].GetProperty("valueNumber").GetDecimal());
        Assert.Equal(h.Category, last.GetProperty("categoryIds")[0].GetGuid());
    }

    [Fact]
    public async Task ListFilteredByCategoryIncludesProductsOfItsDescendants()
    {
        await using var h = await ProductHarness.Create(fixture);
        var (child, grandchild, other) = (Guid.CreateVersion7(), Guid.CreateVersion7(), Guid.CreateVersion7());
        await h.App.ExecuteAsync($"""
INSERT INTO catalog.categories(id,parent_id,slug,name,status) VALUES
 ('{child}','{h.Category}','p105-chen','Chén','visible'),
 ('{grandchild}','{child}','p105-chen-an','Chén ẩn','hidden'),
 ('{other}',NULL,'p105-khac','Khác','visible');
""");
        async Task<Guid> InAsync(string name, params Guid[] categories)
        {
            var product = await h.Create(name);
            await h.Patch(product, new { categoryIds = categories, primaryCategoryId = categories[0] });
            return product.Id;
        }
        var direct = await InAsync("Ấm trực tiếp", h.Category, child);
        var inChild = await InAsync("Chén con", child);
        var inGrandchild = await InAsync("Chén cháu", grandchild);
        await InAsync("Ấm khác", other);

        async Task AssertFilterAsync(Guid category, params Guid[] expected)
        {
            var page = await h.App.Client.GetFromJsonAsync<JsonElement>(ProductApiTests.Root + "?pageSize=100&category=" + category);
            Assert.Equal(expected.Order(), page.GetProperty("items").EnumerateArray().Select(x => x.GetProperty("id").GetGuid()).Order());
            Assert.Equal(expected.Length, page.GetProperty("totalItems").GetInt32());
        }
        await AssertFilterAsync(h.Category, direct, inChild, inGrandchild);
        await AssertFilterAsync(child, direct, inChild, inGrandchild);
        await AssertFilterAsync(grandchild, inGrandchild);
    }

    [Fact]
    public async Task InsightsTellTheStockOfTheAskedProductsWhateverTheCatalogSize()
    {
        await using var h = await ProductHarness.Create(fixture);
        var product = await h.Create("Ấm ngoài 500 mã đầu");
        await h.App.ExecuteAsync($"""
INSERT INTO inventory.stock_levels(variant_id,on_hand,reserved) VALUES ('{product.Variants[0].Id}',7,2)
 ON CONFLICT (variant_id) DO UPDATE SET on_hand=7,reserved=2;
INSERT INTO catalog.variants(id,product_id,sku,position) SELECT gen_random_uuid(),'{(await h.Create("Ấm nhiều mã")).Id}','AA-'||n,n FROM generate_series(1,600) n;
""");
        var page = (await h.App.Client.GetFromJsonAsync<ProductInsightPage>(ProductApiTests.Root + "/insights?ids=" + product.Id))!;
        var stock = Assert.Single(page.Items).Stock!;
        Assert.Equal(("in", 5, 7, 2), (stock.Level, stock.Available!.Value, stock.OnHand!.Value, stock.Reserved!.Value));
    }

    [Fact]
    public async Task InsightsAnswerStockWithoutStartingTheSeoAudit()
    {
        // An app of its own: the audit snapshot is one per process.
        await using var h = await ProductHarness.Create(fixture, _ => { });
        var cache = h.App.Factory.Services.GetRequiredService<SeoAuditSnapshotCache>();
        var product = await h.Create("Ấm chưa chấm SEO");
        await h.App.ExecuteAsync($"""
UPDATE catalog.products SET status='active',published_at=now(),first_published_at=now() WHERE id='{product.Id}';
INSERT INTO inventory.stock_levels(variant_id,on_hand,reserved) VALUES ('{product.Variants[0].Id}',7,2)
 ON CONFLICT (variant_id) DO UPDATE SET on_hand=7,reserved=2;
""");
        var url = ProductApiTests.Root + "/insights?ids=" + product.Id;

        var before = (await h.App.Client.GetFromJsonAsync<ProductInsightPage>(url))!;
        Assert.Null(cache.Current);
        Assert.Null(before.Seo);
        Assert.Null(Assert.Single(before.Items).Seo);
        Assert.Equal(5, before.Items[0].Stock!.Available);

        using var run = await h.App.MutateAsync(HttpMethod.Post, "/api/v1/admin/seo/audit/run", new { });
        Assert.Equal(HttpStatusCode.OK, run.StatusCode);
        var after = (await h.App.Client.GetFromJsonAsync<ProductInsightPage>(url))!;
        Assert.Equal(1, after.Seo!.Scored);
        Assert.NotNull(Assert.Single(after.Items).Seo);
        Assert.Equal(5, after.Items[0].Stock!.Available);
    }

    [Theory]
    [InlineData(100, 0, 0, 5, "low")] // BR-INV-11 is per variant: plenty of one does not hide the other
    [InlineData(100, 0, 6, 5, "in")]
    [InlineData(100, 0, 0, 0, "in")] // no limit set
    [InlineData(0, 0, 0, 5, "out")]
    public async Task InsightsWarnWhenAnyVariantIsLow(int firstStock, int firstLimit, int secondStock, int secondLimit, string expected)
    {
        await using var h = await ProductHarness.Create(fixture);
        var product = await h.Create("Ấm hai cỡ");
        product = await h.Change(product, "/variants", new { name = "Bản lớn", priceVnd = 250000, attributes = new[] { new ProductValue(h.VariantAttribute, ValueNumber: 250) } }, HttpMethod.Post);
        Assert.Equal(2, product.Variants.Count);
        await h.App.ExecuteAsync($"""
UPDATE catalog.variants SET low_stock_threshold={firstLimit} WHERE id='{product.Variants[0].Id}';
UPDATE catalog.variants SET low_stock_threshold={secondLimit} WHERE id='{product.Variants[1].Id}';
INSERT INTO inventory.stock_levels(variant_id,on_hand,reserved) VALUES ('{product.Variants[0].Id}',{firstStock},0),('{product.Variants[1].Id}',{secondStock},0)
 ON CONFLICT (variant_id) DO UPDATE SET on_hand=excluded.on_hand,reserved=0;
""");
        var page = (await h.App.Client.GetFromJsonAsync<ProductInsightPage>(ProductApiTests.Root + "/insights?ids=" + product.Id))!;
        Assert.Equal(expected, Assert.Single(page.Items).Stock!.Level);
    }

    [Fact]
    public async Task StockFilterFollowsTheStockColumnAndSplitsTheCatalogInTwo()
    {
        await using var h = await ProductHarness.Create(fixture);
        // name, stock and limit of the first variant, stock and limit of the second, is the second one active
        (string Name, int Stock, int Limit, int Stock2, int Limit2, bool Active2)[] cases =
        [
            ("Còn cỡ nhỏ", 5, 0, 0, 0, true), ("Cỡ lớn ngừng bán", 5, 0, 0, 3, false), ("Chỉ còn cỡ ngừng bán", 0, 0, 9, 0, false),
            ("Hết có ngưỡng", 0, 2, 0, 0, true), ("Hết không ngưỡng", 0, 0, 0, 0, true), ("Sắp hết", 2, 2, 9, 0, true)
        ];
        var names = new Dictionary<Guid, string>();
        foreach (var item in cases)
        {
            var product = await h.Create(item.Name);
            product = await h.Change(product, "/variants", new { name = "Bản lớn", priceVnd = 250000, attributes = new[] { new ProductValue(h.VariantAttribute, ValueNumber: 250) } }, HttpMethod.Post);
            names[product.Id] = item.Name;
            await h.App.ExecuteAsync($"""
UPDATE catalog.variants SET low_stock_threshold={item.Limit} WHERE id='{product.Variants[0].Id}';
UPDATE catalog.variants SET low_stock_threshold={item.Limit2},status='{(item.Active2 ? "active" : "inactive")}' WHERE id='{product.Variants[1].Id}';
INSERT INTO inventory.stock_levels(variant_id,on_hand,reserved) VALUES ('{product.Variants[0].Id}',{item.Stock},0),('{product.Variants[1].Id}',{item.Stock2},0)
 ON CONFLICT (variant_id) DO UPDATE SET on_hand=excluded.on_hand,reserved=0;
""");
        }
        // No stock row at all, everything held for orders, and nothing left to sell.
        var untouched = await h.Create("Chưa nhập kho"); names[untouched.Id] = "Chưa nhập kho";
        await h.App.ExecuteAsync($"DELETE FROM inventory.stock_levels WHERE variant_id='{untouched.Variants[0].Id}'; UPDATE catalog.variants SET low_stock_threshold=1 WHERE id='{untouched.Variants[0].Id}'");
        var held = await h.Create("Đã giữ hết"); names[held.Id] = "Đã giữ hết";
        var stopped = await h.Create("Ngừng bán mọi cỡ"); names[stopped.Id] = "Ngừng bán mọi cỡ";
        await h.App.ExecuteAsync($"""
INSERT INTO inventory.stock_levels(variant_id,on_hand,reserved) VALUES ('{held.Variants[0].Id}',3,3),('{stopped.Variants[0].Id}',4,0)
 ON CONFLICT (variant_id) DO UPDATE SET on_hand=excluded.on_hand,reserved=excluded.reserved;
UPDATE catalog.variants SET status='inactive' WHERE id='{stopped.Variants[0].Id}';
""");

        async Task<string[]> FilterAsync(string stock) =>
            [.. (await h.App.Client.GetFromJsonAsync<CatalogPage<ProductData>>(ProductApiTests.Root + "?pageSize=100&stock=" + stock))!.Items.Select(x => names[x.Id]).Order(StringComparer.Ordinal)];
        static string[] Sorted(params string[] values) => [.. values.Order(StringComparer.Ordinal)];
        var (inStock, soldOut, low) = (await FilterAsync("in"), await FilterAsync("out"), await FilterAsync("low"));
        Assert.Equal(Sorted("Còn cỡ nhỏ", "Cỡ lớn ngừng bán", "Sắp hết"), inStock);
        // The overview bar shows "all minus in stock", so the two lists must share nothing and miss nothing.
        Assert.Equal(Sorted([.. names.Values.Except(inStock)]), soldOut);
        // BR-INV-11: zero is low too, as on the stock page. Without a limit there is no warning.
        Assert.Equal(Sorted("Hết có ngưỡng", "Sắp hết", "Chưa nhập kho"), low);

        var insights = (await h.App.Client.GetFromJsonAsync<ProductInsightPage>(ProductApiTests.Root + "/insights?" + string.Join('&', names.Keys.Select(id => "ids=" + id))))!;
        foreach (var item in insights.Items)
        {
            if (item.Stock is null) { Assert.Equal("Ngừng bán mọi cỡ", names[item.ProductId]); continue; }
            Assert.Equal(item.Stock.Level == "out", soldOut.Contains(names[item.ProductId]));
            Assert.Equal(item.Stock.Level == "low", low.Contains(names[item.ProductId]) && !soldOut.Contains(names[item.ProductId]));
        }
    }

    [Fact]
    public async Task StockListFindsEveryVariantOfAProductWhoseCodeWasTypedByHand()
    {
        await using var h = await ProductHarness.Create(fixture);
        var product = await h.Create("Ấm mã nhập tay");
        await h.Create("Ấm khác");
        product = await h.Change(product, "/variants/" + product.Variants[0].Id, new { sku = "MANUAL-01" }, HttpMethod.Patch, product.Variants[0].RowVersion);
        await h.App.ExecuteAsync($"""
INSERT INTO inventory.stock_levels(variant_id,on_hand,reserved) VALUES ('{product.Variants[0].Id}',5,0)
 ON CONFLICT (variant_id) DO UPDATE SET on_hand=5;
""");
        const string root = "/api/v1/admin/inventory";
        var byCode = (await h.App.Client.GetFromJsonAsync<CatalogPage<InventoryStockView>>(root + "?q=" + product.SkuBase))!;
        Assert.Empty(byCode.Items);
        var byId = (await h.App.Client.GetFromJsonAsync<CatalogPage<InventoryStockView>>(root + "?productId=" + product.Id))!;
        Assert.Equal(("MANUAL-01", 5), (Assert.Single(byId.Items).Sku, byId.Items[0].OnHand!.Value));
        using var invalid = await h.App.Client.GetAsync(root + "?productId=" + Guid.Empty);
        Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);
    }

    private static async Task<(int Queries, JsonElement[] Items)> CountAsync(ProductHarness h, CommandCounter counter, int expected)
    {
        counter.Reset();
        using var response = await h.App.Client.GetAsync(ProductApiTests.Root + "?pageSize=100");
        var queries = counter.ProductQueries;
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        var items = body.GetProperty("items").EnumerateArray().ToArray();
        Assert.Equal(expected, items.Length);
        Assert.InRange(queries, 1, 10);
        return (queries, items);
    }

    private sealed class CommandCounter : DbCommandInterceptor
    {
        private int count;
        public int ProductQueries => Volatile.Read(ref count);
        public void Reset() => Volatile.Write(ref count, 0);
        public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(DbCommand command, CommandEventData eventData, InterceptionResult<DbDataReader> result, CancellationToken cancellationToken = default)
        {
            // Only the catalog reads: the sign-in check adds its own queries to every request.
            if (command.CommandText.Contains("catalog.", StringComparison.Ordinal) || command.CommandText.Contains("media.", StringComparison.Ordinal))
                Interlocked.Increment(ref count);
            return ValueTask.FromResult(result);
        }
    }
}
