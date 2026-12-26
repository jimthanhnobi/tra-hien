using System.Net;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Inventory;

namespace TeaPremium.IntegrationTests;

// Screens used to look names up in the first 500 variants only; every line now carries its own.
public sealed partial class InventoryApiTests
{
    [Fact]
    public async Task ReceiptLinesCarrySkuAndNamesInEveryAnswer()
    {
        await using var h = await ProductHarness.Create(fixture);
        var plain = await h.Create("Ấm một mã");
        var named = await h.Create("Ấm nhiều cỡ");
        await h.App.ExecuteAsync($"UPDATE catalog.variants SET name='180ml' WHERE id='{named.Variants[0].Id}'");
        void Check(ReceiptView view)
        {
            Assert.Equal(2, view.Lines.Count);
            var one = view.Lines.Single(x => x.VariantId == plain.Variants[0].Id);
            Assert.Equal((plain.SkuBase, "Ấm một mã", null), (one.Sku, one.ProductName, one.VariantName));
            var other = view.Lines.Single(x => x.VariantId == named.Variants[0].Id);
            Assert.Equal((named.SkuBase, "Ấm nhiều cỡ", "180ml"), (other.Sku, other.ProductName, other.VariantName));
        }

        var created = await NewReceipt(h, new ReceiptLineInput(plain.Variants[0].Id, 1, 1000), new ReceiptLineInput(named.Variants[0].Id, 2, 2000));
        Check(created);
        var path = Receipts + "/" + created.Document.Id;
        Check((await h.App.Client.GetFromJsonAsync<ReceiptView>(path))!);
        using var edited = await h.App.MutateAsync(HttpMethod.Patch, path, new { created.Document.RowVersion, note = "Kệ A" });
        var saved = await ReadStockResponse<ReceiptView>(edited, HttpStatusCode.OK);
        Check(saved);
        using var cancelled = await h.App.MutateAsync(HttpMethod.Post, path + "/cancel", new { saved.Document.RowVersion });
        Check(await ReadStockResponse<ReceiptView>(cancelled, HttpStatusCode.OK));
    }

    [Fact]
    public async Task StocktakeLinesCarrySkuAndNamesAndTheAuditKeepsOnlyCounts()
    {
        await using var h = await ProductHarness.Create(fixture);
        var first = await h.Create("Chén thứ nhất");
        var second = await h.Create("Chén thứ hai");
        var view = await NewStocktake(h);
        view = await Count(h, view, first.Variants[0].Id, 3);
        view = await Count(h, view, second.Variants[0].Id, 4);
        void Check(StocktakeView current) => Assert.Equal(
            new[] { (first.SkuBase, "Chén thứ nhất"), (second.SkuBase, "Chén thứ hai") }.Order(),
            current.Lines.Select(x => (x.Sku!, x.ProductName!)).Order());
        Check(view);
        Check((await h.App.Client.GetFromJsonAsync<StocktakeView>(Stocktakes + "/" + view.Document.Id))!);
        Check(await Transition(h, view, "submit"));

        await using var db = h.App.OwnerContext();
        var changes = await db.AuditLogs.Where(x => x.EntityType == "inventory.stocktakes" && x.EntityId == view.Document.Id).Select(x => x.Changes).ToArrayAsync();
        Assert.Contains(changes, x => x!.Contains("CountedQty", StringComparison.OrdinalIgnoreCase));
        Assert.DoesNotContain(changes, x => x!.Contains("ProductName", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public async Task LedgerRowsCarryNamesAndTheStockListFindsOneVariantById()
    {
        await using var h = await ProductHarness.Create(fixture);
        var product = await h.Create("Ấm trong sổ kho");
        await h.Create("Ấm khác");
        var variant = product.Variants[0].Id;
        using (var change = await PostAdjustment(h, new { variantId = variant, quantityDelta = 5, type = "adjustment", reason = "Found physical items" }, Guid.CreateVersion7()))
            Assert.True(change.IsSuccessStatusCode, await change.Content.ReadAsStringAsync());

        var ledger = (await h.App.Client.GetFromJsonAsync<CatalogPage<InventoryMovementView>>(Root + "/" + variant + "/movements"))!;
        var row = Assert.Single(ledger.Items);
        Assert.Equal((product.SkuBase, "Ấm trong sổ kho", null), (row.Sku, row.ProductName, row.VariantName));

        var found = (await h.App.Client.GetFromJsonAsync<CatalogPage<InventoryStockView>>(Root + "?variantId=" + variant))!;
        Assert.Equal((1L, variant, product.SkuBase), (found.TotalItems, Assert.Single(found.Items).VariantId, found.Items[0].Sku));
        using var invalid = await h.App.Client.GetAsync(Root + "?variantId=" + Guid.Empty);
        Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);
    }
}
