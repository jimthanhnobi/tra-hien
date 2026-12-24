using System.Net;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Inventory;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.IntegrationTests;

// BR-INV-10 with several people at work. The approval tests hold the first request on its row locks, so the
// second one really waits for it; the first two tests only send their requests at the same time.
public sealed partial class InventoryApiTests
{
    [Fact]
    public async Task StocktakesCreatedTogetherEachGetTheirOwnCode()
    {
        await using var h = await ProductHarness.Create(fixture);
        var created = await Task.WhenAll(Enumerable.Range(0, 6).Select(_ => NewStocktake(h)));
        var codes = created.Select(x => x.Document.Code).Order(StringComparer.Ordinal).ToArray();
        Assert.Equal(["001", "002", "003", "004", "005", "006"], codes.Select(x => x[^3..]));
        Assert.Single(codes.Select(x => x[..^3]).Distinct());
        Assert.Equal(6L, await Scalar(h, "SELECT count(*) FROM inventory.stocktakes"));
    }

    [Fact]
    public async Task TwoPeopleCountingInOneStocktakeNeverOverwriteEachOther()
    {
        await using var h = await ProductHarness.Create(fixture);
        var (a, b) = await TwoStockedVariants(h, 6);
        var draft = await NewStocktake(h);
        var path = Stocktakes + "/" + draft.Document.Id;
        Task<HttpResponseMessage> Save(Guid variant, int countedQty, string rowVersion) =>
            h.App.MutateAsync(HttpMethod.Put, path + "/lines/" + variant, new { rowVersion, countedQty });

        var results = await Task.WhenAll(Save(a, 5, draft.Document.RowVersion), Save(b, 4, draft.Document.RowVersion));
        try
        {
            Assert.Single(results, x => x.StatusCode == HttpStatusCode.OK);
            await Problem(Assert.Single(results, x => x.StatusCode != HttpStatusCode.OK), HttpStatusCode.Conflict, "concurrency_conflict");
            var saved = (await h.App.Client.GetFromJsonAsync<StocktakeView>(path))!;
            Assert.Single(saved.Lines);
            var firstWon = results[0].StatusCode == HttpStatusCode.OK;
            // The person who was refused reloads and saves again; the other count is still there.
            using var again = await (firstWon ? Save(b, 4, saved.Document.RowVersion) : Save(a, 5, saved.Document.RowVersion));
            var both = await ReadStockResponse<StocktakeView>(again, HttpStatusCode.OK);
            Assert.Equal(5, Assert.Single(both.Lines, x => x.VariantId == a).CountedQty);
            Assert.Equal(4, Assert.Single(both.Lines, x => x.VariantId == b).CountedQty);
        }
        finally { foreach (var response in results) response.Dispose(); }
    }

    [Fact]
    public async Task TwoStocktakesOfTheSameGoodsApprovedTogetherCorrectTheStockOnce()
    {
        var gate = new ParentGate();
        await using var h = await ProductHarness.Create(fixture, new TestAppScopeOptions(DbInterceptors: [gate]));
        var (a, b) = await TwoStockedVariants(h, 6);
        var one = await NewStocktake(h);
        var two = await NewStocktake(h);
        // Counted in opposite order, so an approval that locked in line order could deadlock.
        one = await Transition(h, await Count(h, await Count(h, one, a, 5), b, 5), "submit");
        two = await Transition(h, await Count(h, await Count(h, two, b, 5), a, 5), "submit");
        Task<HttpResponseMessage> Approve(StocktakeView view) =>
            h.App.MutateAsync(HttpMethod.Post, Stocktakes + "/" + view.Document.Id + "/approve", new { view.Document.RowVersion });

        gate.Enable();
        var first = Approve(one);
        Task<HttpResponseMessage>? second = null;
        try
        {
            await gate.Entered.Task.WaitAsync(TimeSpan.FromSeconds(20));
            second = Approve(two);
            await WaitForParentLock(h.App.RuntimeConnection);
            Assert.False(second.IsCompleted);
        }
        finally { gate.Release.TrySetResult(); }
        using var approved = await first.WaitAsync(TimeSpan.FromSeconds(20));
        using var refused = await second!.WaitAsync(TimeSpan.FromSeconds(20));
        await ReadStockResponse<StocktakeView>(approved, HttpStatusCode.OK);
        await Problem(refused, HttpStatusCode.Conflict, "stocktake_lines_invalid");
        Assert.Contains("stocktake_count_stale", await refused.Content.ReadAsStringAsync(), StringComparison.Ordinal);
        await AssertStock(h, 5, a, b);
        Assert.Equal(2L, await Scalar(h, "SELECT count(*) FROM inventory.stock_movements WHERE movement_type='stocktake'"));
    }

    [Fact]
    public async Task StockThatChangesWhileAStocktakeIsApprovedKeepsBothChanges()
    {
        var gate = new ParentGate();
        await using var h = await ProductHarness.Create(fixture, new TestAppScopeOptions(DbInterceptors: [gate]));
        var (a, b) = await TwoStockedVariants(h, 6);
        var count = await Transition(h, await Count(h, await NewStocktake(h), a, 5), "submit");

        gate.Enable();
        var approving = Transition(h, count, "approve");
        Task<HttpResponseMessage>? damaging = null;
        try
        {
            await gate.Entered.Task.WaitAsync(TimeSpan.FromSeconds(20));
            damaging = h.App.MutateAsync(HttpMethod.Post, Adjustments,
                new { variantId = a, quantityDelta = -2, type = "damage", reason = "Broken during the approval" });
            await WaitForParentLock(h.App.RuntimeConnection);
            Assert.False(damaging.IsCompleted);
        }
        finally { gate.Release.TrySetResult(); }
        Assert.Equal("approved", (await approving.WaitAsync(TimeSpan.FromSeconds(20))).Document.Status);
        using var damaged = await damaging!.WaitAsync(TimeSpan.FromSeconds(20));
        Assert.Equal(3, (await ReadStockResponse<AdjustmentView>(damaged, HttpStatusCode.OK)).OnHandAfter);
        await AssertStock(h, 3, a);
        await AssertStock(h, 6, b);
    }

    private static async Task<(Guid First, Guid Second)> TwoStockedVariants(ProductHarness h, int quantity)
    {
        var a = Assert.Single((await h.Create()).Variants);
        var b = Assert.Single((await h.Create("Second counted item")).Variants);
        var opening = Csv((a.Sku, quantity, 0), (b.Sku, quantity, 0));
        Assert.True((await Apply(h.App.Client, opening, await Preview(h.App.Client, opening))).Committed);
        return (a.Id, b.Id);
    }

    // The balance and the ledger must agree, whoever came first.
    private static async Task AssertStock(ProductHarness h, int expected, params Guid[] variants)
    {
        await using var db = h.App.OwnerContext();
        foreach (var variant in variants)
        {
            Assert.Equal(expected, (await db.Set<StockLevel>().SingleAsync(x => x.VariantId == variant)).OnHand);
            Assert.Equal(expected, await db.Set<StockMovement>().Where(x => x.VariantId == variant).SumAsync(x => x.Quantity));
        }
    }
}
