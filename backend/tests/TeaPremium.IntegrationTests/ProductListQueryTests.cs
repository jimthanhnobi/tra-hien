using System.Data.Common;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore.Diagnostics;
using TeaPremium.Application.Catalog;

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
