using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Inventory;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.IntegrationTests;

// BR-INV-15: receipts, opening files and cost corrections priced in yuan.
public sealed partial class InventoryApiTests
{
    [Fact]
    public async Task YuanReceiptIsConvertedByTheServerAndRepricedWheneverItsRateChanges()
    {
        await using var h = await ProductHarness.Create(fixture);
        var first = Assert.Single((await h.Create()).Variants).Id;
        var second = Assert.Single((await h.Create("Second")).Variants).Id;
        object[] lines = [new { variantId = first, quantity = 2, unitCostCny = 128.55m }, new { variantId = second, quantity = 1, unitCostCny = 1.15m }];

        var draft = await SaveReceipt(h, null, new { currency = "CNY", exchangeRate = 3650.5m, lines });
        Assert.Equal(("CNY", 3650.5m), (draft.Document.Currency, draft.Document.ExchangeRate));
        Assert.Equal([(128.55m, 469_272L), (1.15m, 4_198L)], Prices(draft, first, second));

        // Only the rate is sent: every saved line follows it.
        draft = await SaveReceipt(h, draft, new { rowVersion = draft.Document.RowVersion, exchangeRate = 3700m });
        Assert.Equal([(128.55m, 475_635L), (1.15m, 4_255L)], Prices(draft, first, second));
        Assert.Equal([(128.55m, 475_635L), (1.15m, 4_255L)], Prices((await h.App.Client.GetFromJsonAsync<ReceiptView>(Receipts + "/" + draft.Document.Id))!, first, second));

        using (var posted = await PostReceipt(h, $"{Receipts}/{draft.Document.Id}/post", draft.Document.RowVersion, Guid.CreateVersion7()))
            Assert.Equal(HttpStatusCode.OK, posted.StatusCode);
        await using var db = h.App.OwnerContext();
        var movement = await db.Set<StockMovement>().SingleAsync(x => x.VariantId == first);
        Assert.Equal((475_635L, 128.55m, 3700m), (movement.UnitCostVnd, movement.UnitCostCny, movement.ExchangeRate));
        Assert.Equal(475_635L, (await db.Set<StockLevel>().SingleAsync(x => x.VariantId == first)).AvgCostVnd);

        // A posted receipt keeps its rate.
        var saved = (await h.App.Client.GetFromJsonAsync<ReceiptView>(Receipts + "/" + draft.Document.Id))!;
        using (var late = await h.App.MutateAsync(HttpMethod.Patch, Receipts + "/" + draft.Document.Id, new { rowVersion = saved.Document.RowVersion, exchangeRate = 3800m }))
            await Problem(late, HttpStatusCode.Conflict, "invalid_status_transition");
        Assert.Equal(3700m, (await h.App.Client.GetFromJsonAsync<ReceiptView>(Receipts + "/" + draft.Document.Id))!.Document.ExchangeRate);
        Assert.DoesNotContain(await db.AuditLogs.Select(x => x.Changes).ToArrayAsync(), x => x.Contains("128.55", StringComparison.Ordinal) || x.Contains("3700", StringComparison.Ordinal));
    }

    [Fact]
    public async Task AReceiptCanChangeCurrencyWhileItIsADraft()
    {
        await using var h = await ProductHarness.Create(fixture);
        var variant = Assert.Single((await h.Create()).Variants).Id;
        // What the screen sent before this rule still makes a đồng receipt.
        var draft = await NewReceipt(h, new ReceiptLineInput(variant, 2, 90_000));
        Assert.Equal(("VND", null), (draft.Document.Currency, draft.Document.ExchangeRate));

        using (var unpriced = await h.App.MutateAsync(HttpMethod.Patch, Receipts + "/" + draft.Document.Id, new { rowVersion = draft.Document.RowVersion, currency = "CNY", exchangeRate = 3650 }))
            await Problem(unpriced, HttpStatusCode.BadRequest, "validation_failed");
        draft = await SaveReceipt(h, draft, new { rowVersion = draft.Document.RowVersion, currency = "CNY", exchangeRate = 3650, lines = new[] { new { variantId = variant, quantity = 2, unitCostCny = 100 } } });
        Assert.Equal((365_000L, 100m), (draft.Lines[0].UnitCostVnd, draft.Lines[0].UnitCostCny));
        draft = await SaveReceipt(h, draft, new { rowVersion = draft.Document.RowVersion, currency = "VND", lines = new[] { new { variantId = variant, quantity = 2, unitCostVnd = 80_000 } } });
        Assert.Equal(("VND", null, 80_000L, null), (draft.Document.Currency, draft.Document.ExchangeRate, draft.Lines[0].UnitCostVnd, draft.Lines[0].UnitCostCny));
    }

    [Fact]
    public async Task ReceiptPricesThatMakeNoSenseAreRefused()
    {
        await using var h = await ProductHarness.Create(fixture);
        var variant = Assert.Single((await h.Create()).Variants).Id;
        string Line(string price) => $$"""[{"variantId":"{{variant}}","quantity":1,{{price}}}]""";
        foreach (var body in new[]
        {
            $$"""{"currency":"CNY","lines":{{Line("\"unitCostCny\":100")}}}""",
            $$"""{"currency":"USD","exchangeRate":3650,"lines":{{Line("\"unitCostCny\":100")}}}""",
            $$"""{"currency":"VND","exchangeRate":3650,"lines":{{Line("\"unitCostVnd\":100")}}}""",
            $$"""{"exchangeRate":3650,"lines":{{Line("\"unitCostVnd\":100")}}}""",
            $$"""{"currency":"CNY","exchangeRate":0,"lines":{{Line("\"unitCostCny\":100")}}}""",
            $$"""{"currency":"CNY","exchangeRate":-3650,"lines":{{Line("\"unitCostCny\":100")}}}""",
            $$"""{"currency":"CNY","exchangeRate":365,"lines":{{Line("\"unitCostCny\":100")}}}""",
            $$"""{"currency":"CNY","exchangeRate":36500,"lines":{{Line("\"unitCostCny\":100")}}}""",
            $$"""{"currency":"CNY","exchangeRate":3650.555,"lines":{{Line("\"unitCostCny\":100")}}}""",
            $$"""{"currency":"CNY","exchangeRate":"3650","lines":{{Line("\"unitCostCny\":100")}}}""",
            $$"""{"currency":"CNY","exchangeRate":3650,"lines":{{Line("\"unitCostCny\":-1")}}}""",
            $$"""{"currency":"CNY","exchangeRate":3650,"lines":{{Line("\"unitCostCny\":1.005")}}}""",
            $$"""{"currency":"CNY","exchangeRate":3650,"lines":{{Line("\"unitCostVnd\":100")}}}""",
            $$"""{"currency":"CNY","exchangeRate":3650,"lines":{{Line("\"unitCostCny\":100,\"unitCostVnd\":1")}}}""",
            $$"""{"currency":"VND","lines":{{Line("\"unitCostCny\":100")}}}"""
        })
        {
            using var refused = await PostJson(h.App.Client, Receipts, body, null);
            Assert.True(refused.StatusCode == HttpStatusCode.BadRequest, $"{body}: {refused.StatusCode}");
        }
        Assert.Equal(0L, await Scalar(h, "SELECT count(*) FROM inventory.receipts"));
    }

    [Fact]
    public async Task StaffWithoutCostsKeepTheYuanPriceTheyCannotSeeAndNeverReceiveTheRate()
    {
        await using var h = await ProductHarness.Create(fixture);
        var variant = Assert.Single((await h.Create()).Variants).Id;
        var none = (await h.App.Client.GetFromJsonAsync<LatestExchangeRate>(Receipts + "/latest-exchange-rate"))!;
        Assert.Equal(new(null, null, null), none);
        var draft = await SaveReceipt(h, null, new { currency = "CNY", exchangeRate = 3650.5m, lines = new[] { new { variantId = variant, quantity = 2, unitCostCny = 100 } } });
        var cancelled = await SaveReceipt(h, null, new { currency = "CNY", exchangeRate = 9999, lines = Array.Empty<object>() });
        using (var response = await h.App.MutateAsync(HttpMethod.Post, $"{Receipts}/{cancelled.Document.Id}/cancel", new { rowVersion = cancelled.Document.RowVersion }))
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        await NewReceipt(h, new ReceiptLineInput(variant, 1, 1));
        var latest = (await h.App.Client.GetFromJsonAsync<LatestExchangeRate>(Receipts + "/latest-exchange-rate"))!;
        Assert.Equal((3650.5m, draft.Document.Code), (latest.ExchangeRate, latest.ReceiptCode));
        // While that receipt is being edited it is not its own "last time".
        Assert.Null((await h.App.Client.GetFromJsonAsync<LatestExchangeRate>(Receipts + "/latest-exchange-rate?exceptReceiptId=" + draft.Document.Id))!.ExchangeRate);

        var sales = await ProductImportTests.CreateStaff(h, "sales", true);
        await h.App.LoginAsync(sales, P009Harness.Password + "-Changed");
        using (var forbidden = await h.App.Client.GetAsync(Receipts + "/latest-exchange-rate")) await Problem(forbidden, HttpStatusCode.Forbidden, "forbidden");
        using (var forbidden = await h.App.Client.GetAsync($"{Root}/{variant}/purchase-prices")) await Problem(forbidden, HttpStatusCode.Forbidden, "forbidden");
        var text = await h.App.Client.GetStringAsync(Receipts + "/" + draft.Document.Id);
        Assert.DoesNotContain("exchangeRate", text, StringComparison.Ordinal);
        Assert.DoesNotContain("unitCost", text, StringComparison.Ordinal);
        Assert.DoesNotContain("lastPurchase", await h.App.Client.GetStringAsync(Root), StringComparison.Ordinal);
        await SaveReceipt(h, draft, new { rowVersion = draft.Document.RowVersion, lines = new[] { new { variantId = variant, quantity = 5 } } });

        await h.App.LoginAsync();
        var line = Assert.Single((await h.App.Client.GetFromJsonAsync<ReceiptView>(Receipts + "/" + draft.Document.Id))!.Lines);
        Assert.Equal((5, 100m, 365_050L), (line.Quantity, line.UnitCostCny, line.UnitCostVnd));
    }

    [Fact]
    public async Task OpeningFileMayPriceRowsInYuanAndOldFilesStillWork()
    {
        await using var h = await ProductHarness.Create(fixture);
        var yuan = Assert.Single((await h.Create()).Variants);
        var dong = Assert.Single((await h.Create("Second")).Variants);
        const string columns = "sku,quantity,unit_cost_vnd,unit_cost_cny,exchange_rate\n";
        byte[] File(string rows) => Encoding.UTF8.GetBytes(columns + rows);

        foreach (var (row, column) in new[]
        {
            ($"{yuan.Sku},1,,100,", "exchange_rate"), ($"{yuan.Sku},1,,,3650", "unit_cost_cny"), ($"{yuan.Sku},1,,\"1,5\",3650", "unit_cost_cny"),
            ($"{yuan.Sku},1,,100,365", "exchange_rate"), ($"{yuan.Sku},1,364999,100,3650", "unit_cost_vnd"), ($"{yuan.Sku},1,,,", "unit_cost_vnd")
        })
        {
            var refused = Assert.Single((await Preview(h.App.Client, File(row))).Rows);
            Assert.Equal(column, Assert.Single(refused.Errors).Column);
        }

        var file = File($"{yuan.Sku},3,,128.55,3650.5\n{dong.Sku},2,90000,,");
        Assert.True((await Apply(h.App.Client, file, await Preview(h.App.Client, file))).Committed);
        await using var db = h.App.OwnerContext();
        var rows = await db.Set<StockMovement>().ToDictionaryAsync(x => x.VariantId);
        Assert.Equal((469_272L, 128.55m, 3650.5m), (rows[yuan.Id].UnitCostVnd, rows[yuan.Id].UnitCostCny, rows[yuan.Id].ExchangeRate));
        Assert.Equal((90_000L, null, null), (rows[dong.Id].UnitCostVnd, rows[dong.Id].UnitCostCny, rows[dong.Id].ExchangeRate));
    }

    [Fact]
    public async Task OpeningWorkbookReadsNumberCellsTheWayExcelShowsThem()
    {
        await using var h = await ProductHarness.Create(fixture);
        var first = Assert.Single((await h.Create()).Variants);
        var second = Assert.Single((await h.Create("Second")).Variants);

        // Excel writes what was typed as 1.005 or 3650.505 with 17 digits too; three decimals stay refused.
        foreach (var (cny, rate, column) in new[]
        {
            (Number("1.0049999999999999"), Number("3650"), "unit_cost_cny"), (Number("100"), Number("3650.5050000000001"), "exchange_rate"),
            (Text("128.55000000000001"), Number("3650"), "unit_cost_cny"), (Text("1.005"), Number("3650"), "unit_cost_cny")
        })
        {
            var refused = Assert.Single((await Preview(h.App.Client, Book((first.Sku, cny, rate)), "stock.xlsx")).Rows);
            Assert.Equal(column, Assert.Single(refused.Errors).Column);
        }
        var csv = Encoding.UTF8.GetBytes($"sku,quantity,unit_cost_vnd,unit_cost_cny,exchange_rate\n{first.Sku},1,,128.55000000000001,3650");
        Assert.Equal("unit_cost_cny", Assert.Single(Assert.Single((await Preview(h.App.Client, csv)).Rows).Errors).Column);

        var file = Book((first.Sku, Number("128.55000000000001"), Number("3650.5500000000002")), (second.Sku, Number("1.1499999999999999"), Text("3650.5")));
        Assert.True((await Apply(h.App.Client, file, await Preview(h.App.Client, file, "stock.xlsx"), "stock.xlsx")).Committed);
        await using var db = h.App.OwnerContext();
        var rows = await db.Set<StockMovement>().ToDictionaryAsync(x => x.VariantId);
        Assert.Equal((469_278L, 128.55m, 3650.55m), (rows[first.Id].UnitCostVnd, rows[first.Id].UnitCostCny, rows[first.Id].ExchangeRate));
        Assert.Equal((4_198L, 1.15m, 3650.5m), (rows[second.Id].UnitCostVnd, rows[second.Id].UnitCostCny, rows[second.Id].ExchangeRate));

        static string Number(string value) => $"><v>{value}</v></c>";
        static string Text(string value) => $" t=\"inlineStr\"><is><t>{value}</t></is></c>";
        static byte[] Book(params (string Sku, string Cny, string Rate)[] lines)
        {
            string[] columns = ["sku", "quantity", "unit_cost_vnd", "unit_cost_cny", "exchange_rate"];
            var header = string.Concat(columns.Select((x, i) => $"<c r=\"{(char)('A' + i)}1\"{Text(x)}"));
            var body = string.Concat(lines.Select((x, i) =>
                $"<row r=\"{i + 2}\"><c r=\"A{i + 2}\"{Text(x.Sku)}<c r=\"B{i + 2}\"{Number("1")}<c r=\"D{i + 2}\"{x.Cny}<c r=\"E{i + 2}\"{x.Rate}</row>"));
            return ProductImportTests.Workbook([], worksheetXml:
                $"<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><sheetData><row r=\"1\">{header}</row>{body}</sheetData></worksheet>");
        }
    }

    [Fact]
    public async Task PurchaseHistoryAndStockListShowTheYuanPriceIncludingItsCorrection()
    {
        await using var h = await ProductHarness.Create(fixture);
        var variant = Assert.Single((await h.Create()).Variants).Id;
        await Receive(h, variant, 5, 300_000);
        var draft = await SaveReceipt(h, null, new { currency = "CNY", exchangeRate = 3650, supplierName = "Nghi Hưng", lines = new[] { new { variantId = variant, quantity = 2, unitCostCny = 100 } } });
        using (var posted = await PostReceipt(h, $"{Receipts}/{draft.Document.Id}/post", draft.Document.RowVersion, Guid.CreateVersion7()))
            Assert.Equal(HttpStatusCode.OK, posted.StatusCode);
        Assert.Equal((365_000L, 100m, 3650m), await Last());

        var history = (await h.App.Client.GetFromJsonAsync<CatalogPage<PurchaseHistoryItem>>($"{Root}/{variant}/purchase-prices"))!;
        Assert.Equal(2, history.TotalItems);
        Assert.Equal((draft.Document.Code, "Nghi Hưng", 2, 365_000L, 100m, 3650m, null), (history.Items[0].ReceiptCode, history.Items[0].SupplierName, history.Items[0].Quantity,
            history.Items[0].UnitCostVnd, history.Items[0].UnitCostCny, history.Items[0].ExchangeRate, history.Items[0].CorrectedUnitCostVnd));
        Assert.Equal((300_000L, null, null), (history.Items[1].UnitCostVnd, history.Items[1].UnitCostCny, history.Items[1].ExchangeRate));

        var movement = history.Items[0].MovementId;
        foreach (var price in new object[] { new { movementId = movement, unitCostCny = 110 }, new { movementId = movement, unitCostCny = 110, exchangeRate = 3650, unitCostVnd = 401_500 }, new { movementId = movement, unitCostCny = 110, exchangeRate = 365 } })
        {
            using var refused = await h.App.MutateAsync(HttpMethod.Post, CorrectionPreview, price);
            await Problem(refused, HttpStatusCode.BadRequest, "validation_failed");
        }
        using (var response = await h.App.MutateAsync(HttpMethod.Post, CorrectionPreview, new { movementId = movement, unitCostCny = 110, exchangeRate = 3650 }))
            Assert.Equal(401_500, (await ReadStockResponse<CostCorrectionPreview>(response, HttpStatusCode.OK)).NewUnitCostVnd);
        using (var response = await PostCorrection(h.App.Client, new { movementId = movement, expectedUnitCostVnd = 365_000, unitCostCny = 110, exchangeRate = 3650, reason = CorrectionReason }, Guid.CreateVersion7().ToString("D")))
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        Assert.Equal((401_500L, 110m, 3650m), await Last());
        var row = (await h.App.Client.GetFromJsonAsync<CatalogPage<PurchaseHistoryItem>>($"{Root}/{variant}/purchase-prices"))!.Items[0];
        Assert.Equal((365_000L, 100m, 401_500L, 110m), (row.UnitCostVnd, row.UnitCostCny, row.CorrectedUnitCostVnd, row.CorrectedUnitCostCny));
        var correction = Assert.Single((await h.App.Client.GetFromJsonAsync<CostCorrectionView[]>(ListUri(variant)))!);
        Assert.Equal((110m, 3650m), (correction.NewUnitCostCny, correction.NewExchangeRate));

        // Corrected in đồng: the yuan price no longer explains the cost, so it is not shown with it.
        await Correct(h, movement, 401_500, 400_000);
        Assert.Equal((400_000L, null, null), await Last());

        async Task<(long, decimal?, decimal?)> Last()
        {
            var page = (await h.App.Client.GetFromJsonAsync<CatalogPage<InventoryStockView>>($"{Root}?variantId={variant}"))!;
            var last = Assert.Single(page.Items).LastPurchase!;
            return (last.UnitCostVnd, last.UnitCostCny, last.ExchangeRate);
        }
    }

    [Fact]
    public async Task ADongCostHasACeilingEverywhereItCanBeTyped()
    {
        await using var h = await ProductHarness.Create(fixture);
        var first = Assert.Single((await h.Create()).Variants);
        var second = Assert.Single((await h.Create("Second")).Variants);
        const long top = 99_999_999_900;
        const string message = "Giá vốn tối đa 99.999.999.900 đồng mỗi cái";

        var (_, movement) = await Receive(h, first.Id, 1, top);
        using (var receipt = await h.App.MutateAsync(HttpMethod.Post, Receipts, new { lines = new[] { new { variantId = first.Id, quantity = 1, unitCostVnd = top + 1 } } }))
            await Refused(receipt);
        using (var preview = await h.App.MutateAsync(HttpMethod.Post, CorrectionPreview, new { movementId = movement, unitCostVnd = top + 1 }))
            await Refused(preview);
        using (var correction = await PostCorrection(h.App.Client, movement, top, top + 1))
            await Refused(correction);
        var row = Assert.Single((await Preview(h.App.Client, Csv((second.Sku, 1, top + 1)))).Rows);
        Assert.StartsWith(message, Assert.Single(row.Errors).Message, StringComparison.Ordinal);
        Assert.Empty(Assert.Single((await Preview(h.App.Client, Csv((second.Sku, 1, top)))).Rows).Errors);

        // A draft from before the ceiling cannot be posted either.
        var draft = await NewReceipt(h, new ReceiptLineInput(second.Id, 1, 1));
        await h.App.ExecuteAsync($"UPDATE inventory.receipt_lines SET unit_cost_vnd={top + 1} WHERE receipt_id='{draft.Document.Id}'");
        using (var posted = await PostReceipt(h, $"{Receipts}/{draft.Document.Id}/post", draft.Document.RowVersion, Guid.CreateVersion7()))
            await Refused(posted);

        static async Task Refused(HttpResponseMessage response)
        {
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
            var fields = (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("errors");
            Assert.StartsWith(message, Assert.Single(fields.EnumerateObject()).Value[0].GetString(), StringComparison.Ordinal);
        }
    }

    private static async Task<ReceiptView> SaveReceipt(ProductHarness h, ReceiptView? draft, object body)
    {
        using var response = await h.App.MutateAsync(draft is null ? HttpMethod.Post : HttpMethod.Patch, draft is null ? Receipts : Receipts + "/" + draft.Document.Id, body);
        return await ReadStockResponse<ReceiptView>(response, draft is null ? HttpStatusCode.Created : HttpStatusCode.OK);
    }

    private static (decimal, long)[] Prices(ReceiptView receipt, params Guid[] variants) =>
        variants.Select(id => receipt.Lines.Single(x => x.VariantId == id)).Select(x => (x.UnitCostCny!.Value, x.UnitCostVnd!.Value)).ToArray();
}
