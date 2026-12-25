using System.Diagnostics;
using System.IO.Compression;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Inventory;
using TeaPremium.Domain.Inventory;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.IntegrationTests;

// BR-INV-16
public sealed partial class InventoryApiTests
{
    private const string Report = Root + "/report";

    [Fact]
    public async Task StockReportMatchesTheStockTheLedgerAndItsOwnLinesAcrossPeriods()
    {
        var clock = new CorrectionClock { UtcNow = new(2026, 11, 10, 3, 0, 0, TimeSpan.Zero) };
        await using var h = await ProductHarness.Create(fixture, new TestAppScopeOptions(Clock: clock));
        var pot = await h.Create("Ấm Tây Thi");
        var potId = Assert.Single(pot.Variants).Id;
        var cup = await h.Create("Chén =SUM(1)", new { name = "Chén =SUM(1)", productTypeId = h.OtherType });
        var cupId = Assert.Single(cup.Variants).Id;
        await h.App.ExecuteAsync($"UPDATE catalog.products SET primary_category_id='{h.Category}' WHERE id='{pot.Id}'; UPDATE catalog.variants SET price_vnd=1000000 WHERE id='{potId}'");

        var (_, movement) = await Receive(h, potId, 10, 300_000);
        clock.UtcNow = new(2026, 12, 2, 3, 0, 0, TimeSpan.Zero);
        await h.App.LoginAsync();
        var draft = await SaveReceipt(h, null, new { currency = "CNY", exchangeRate = 3650.5m, supplierName = "+Nghi Hưng", lines = new object[] { new { variantId = potId, quantity = 5, unitCostCny = 100 }, new { variantId = cupId, quantity = 6, unitCostCny = 20.5m } } });
        using (var posted = await PostReceipt(h, $"{Receipts}/{draft.Document.Id}/post", draft.Document.RowVersion, Guid.CreateVersion7()))
            Assert.Equal(HttpStatusCode.OK, posted.StatusCode);
        clock.UtcNow = clock.UtcNow.AddDays(1);
        await h.App.LoginAsync();
        var order = await InsertDeliveredOrder(h, pot.Id, potId, "TP2612030001", 4, 1, clock.UtcNow.UtcDateTime);
        await Sell(h, potId, 4, order);
        using (var broken = await PostAdjustment(h, new { variantId = cupId, quantityDelta = -1, type = "damage", reason = "Vỡ khi xếp kệ" }, Guid.CreateVersion7())) Assert.Equal(HttpStatusCode.OK, broken.StatusCode);
        using (var lost = await PostAdjustment(h, new { variantId = cupId, quantityDelta = -2, type = "adjustment", reason = "=Mất hai chén" }, Guid.CreateVersion7())) Assert.Equal(HttpStatusCode.OK, lost.StatusCode);
        clock.UtcNow = clock.UtcNow.AddDays(1);
        await h.App.LoginAsync();

        var december = await Read("period=month&date=2026-12-20");
        Assert.Equal((new DateOnly(2026, 12, 1), new DateOnly(2027, 1, 1), new DateOnly(2026, 11, 1), true), (december.From, december.To, december.PreviousFrom, december.IsOpen));
        var x = december.Current;
        Assert.Equal((10L, 11L, 4L, 1L, 2L, 14L, 623m), (x.OpeningQuantity, x.ReceivedQuantity, x.SoldQuantity, x.DamagedQuantity, x.ShortageQuantity, x.ClosingQuantity, x.ReceivedCny));
        Assert.Equal(5 * 365_050L + 6 * 74_835L, x.ReceivedVnd);
        await using var db = h.App.OwnerContext();
        Assert.Equal(await db.Set<StockLevel>().SumAsync(l => (long)l.OnHand), x.ClosingQuantity);
        Assert.Equal(await db.Set<StockLevel>().SumAsync(l => l.OnHand * l.AvgCostVnd!.Value), x.ClosingValueVnd);
        Assert.Equal(0, december.MismatchTotal);
        Assert.Equal((10L, 3_000_000L), (december.Previous.ClosingQuantity, december.Previous.ClosingValueVnd));
        Assert.Equal(31, december.Steps.Count);
        Assert.Null(december.Steps[^1].ClosingValueVnd);
        Assert.Equal((11L, 4L), (december.Steps.Sum(s => s.ReceivedQuantity), december.Steps.Sum(s => s.SoldQuantity)));

        // A later correction moves December, not November.
        var november = await Read("period=month&date=2026-11-01");
        await Correct(h, movement, 300_000, 330_000);
        Assert.Equal(JsonSerializer.Serialize(november.Current), JsonSerializer.Serialize((await Read("period=month&date=2026-11-01")).Current));
        x = (await Read("period=month&date=2026-12-20")).Current;
        Assert.Equal(await db.Set<StockLevel>().SumAsync(l => l.OnHand * l.AvgCostVnd!.Value), x.ClosingValueVnd);
        Assert.Equal(x.ClosingValueVnd, x.OpeningValueVnd + x.ReceivedVnd + x.ReturnedVnd + x.SurplusVnd - x.SoldCostVnd - x.DamagedVnd - x.ShortageVnd + x.RevaluationVnd);
        Assert.True(x.RevaluationVnd > 0);

        // Views, filters, paging.
        var types = await Read("period=year&date=2026-01-01&view=type&sort=name&descending=false");
        Assert.Equal(["Ấm tử sa", "Chén"], types.Items.Items.Select(i => i.Name));
        var categories = await Read("period=year&view=category&sort=closing");
        Assert.Equal([("Trà cụ", (Guid?)h.Category), (StockReportOptions.Uncategorized, null)], categories.Items.Items.Select(i => (i.Name, i.Id)));
        Assert.Equal("Ấm Tây Thi", Assert.Single((await Read($"period=year&categoryId={h.Category}")).Items.Items).Name);
        Assert.Equal(cupId, Assert.Single((await Read("period=year&uncategorized=true")).Items.Items).Id);
        Assert.Equal(cupId, Assert.Single((await Read($"period=year&typeId={h.OtherType}")).Items.Items).Id);
        Assert.Equal(potId, Assert.Single((await Read("period=year&q=tay%20thi")).Items.Items).Id);
        Assert.Equal(cupId, Assert.Single((await Read("period=month&show=discrepancy")).Items.Items).Id);
        var paged = await Read("period=year&pageSize=1&page=2&sort=value");
        Assert.Equal((2L, cupId), (paged.Items.TotalItems, Assert.Single(paged.Items.Items).Id!.Value));
        var line = Assert.Single((await Read("period=year&q=tay%20thi")).Items.Items);
        Assert.Equal((1_000_000L, 1_000_000 - line.AvgCostVnd, 100m, 3650.5m), (line.PriceVnd, line.MarginVnd, line.LastPurchaseCny, line.LastPurchaseRate));

        var differences = (await h.App.Client.GetFromJsonAsync<CatalogPage<StockDiscrepancy>>(Report + "/discrepancies?period=month"))!;
        var difference = Assert.Single(differences.Items);
        Assert.Equal((5, 3, -2, -2 * 74_835L, "=Mất hai chén"), (difference.SystemQuantity, difference.CountedQuantity, difference.Delta, difference.ValueVnd, difference.Reason));
        Assert.False(string.IsNullOrEmpty(difference.ActorName));

        // The file carries the same figures and nothing that Excel would run.
        using var response = await h.App.Client.GetAsync(Report + "/export?period=month&date=2026-12-01");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(response.Headers.CacheControl!.NoStore);
        Assert.Equal("bao-cao-kho_2026-12-01_2026-12-31.xlsx", response.Content.Headers.ContentDisposition!.FileName!.Trim('"'));
        var bytes = await response.Content.ReadAsByteArrayAsync();
        var sheets = Sheets(bytes);
        Assert.Equal(["Tổng quan", "Theo sản phẩm", "Theo loại", "Theo danh mục", "Tồn lệch", "Phiếu nhập trong kỳ"], sheets.Keys);
        Assert.All(sheets.Values, s => Assert.DoesNotContain("<f", s, StringComparison.Ordinal));
        Assert.Contains($"<v>{x.ClosingValueVnd}</v>", sheets["Tổng quan"], StringComparison.Ordinal);
        foreach (var name in new[] { "Theo sản phẩm", "Theo loại", "Theo danh mục" }) Assert.Contains($"<v>{x.ClosingValueVnd}</v>", sheets[name], StringComparison.Ordinal);
        Assert.Contains("'=Mất hai chén", sheets["Tồn lệch"], StringComparison.Ordinal);
        Assert.Contains("'+Nghi Hưng", sheets["Phiếu nhập trong kỳ"], StringComparison.Ordinal);
        Assert.Contains("<v>3650.50</v>", sheets["Phiếu nhập trong kỳ"], StringComparison.Ordinal);
        Assert.Contains("<v>20.50</v>", sheets["Phiếu nhập trong kỳ"], StringComparison.Ordinal);
        Assert.Contains($"<v>{5 * 365_050L + 6 * 74_835L}</v>", sheets["Phiếu nhập trong kỳ"], StringComparison.Ordinal);

        // A stock figure changed outside the ledger is called out.
        await h.App.ExecuteAsync($"UPDATE inventory.stock_levels SET on_hand=on_hand+1 WHERE variant_id='{cupId}'");
        var mismatch = Assert.Single((await Read("period=month")).Mismatches);
        Assert.Equal((cupId, "quantity", 4, 3L), (mismatch.VariantId, mismatch.Kind, mismatch.OnHand, mismatch.LedgerQuantity));

        async Task<StockReportView> Read(string query)
        {
            using var answer = await h.App.Client.GetAsync(Report + "?" + query);
            Assert.True(answer.StatusCode == HttpStatusCode.OK, await answer.Content.ReadAsStringAsync());
            Assert.True(answer.Headers.CacheControl!.NoStore);
            return (await answer.Content.ReadFromJsonAsync<StockReportView>())!;
        }
    }

    [Fact]
    public async Task CategoryFilterIncludesTheCategoriesBelowAndShowNarrowsEveryListAlike()
    {
        await using var h = await ProductHarness.Create(fixture);
        var (child, grandchild) = (Guid.CreateVersion7(), Guid.CreateVersion7());
        await h.App.ExecuteAsync($"""
INSERT INTO catalog.categories(id,slug,name,status,parent_id) VALUES ('{child}','con','Con','hidden','{h.Category}');
INSERT INTO catalog.categories(id,slug,name,status,parent_id) VALUES ('{grandchild}','chau','Cháu','hidden','{child}');
""");
        var ids = new Dictionary<string, Guid>();
        foreach (var (name, category) in new[] { ("Cha", (Guid?)h.Category), ("Con", child), ("Cháu", grandchild), ("Ngoài", null) })
        {
            var product = await h.Create("Ấm " + name);
            ids[name] = Assert.Single(product.Variants).Id;
            if (category is { } id) await h.App.ExecuteAsync($"UPDATE catalog.products SET primary_category_id='{id}' WHERE id='{product.Id}'");
            await Receive(h, ids[name], 2, 100_000);
        }
        // One piece lost from "Con"; "Cháu" is lost entirely.
        foreach (var (name, delta) in new[] { ("Con", -1), ("Cháu", -2) })
            using (var lost = await PostAdjustment(h, new { variantId = ids[name], quantityDelta = delta, type = "adjustment", reason = "Mất " + name }, Guid.CreateVersion7()))
                Assert.Equal(HttpStatusCode.OK, lost.StatusCode);

        Assert.Equal(["Ấm Cha", "Ấm Cháu", "Ấm Con"], await Names($"categoryId={h.Category}"));
        Assert.Equal(["Ấm Cháu", "Ấm Con"], await Names($"categoryId={child}"));
        Assert.Equal(["Ấm Cha"], await Names($"categoryId={h.Category}&categoryOnly=true"));
        // Grouping still counts each product once, under its own main category.
        var groups = (await h.App.Client.GetFromJsonAsync<StockReportView>($"{Report}?view=category&sort=name&descending=false&categoryId={h.Category}"))!;
        Assert.Equal([("Trà cụ", 2L), ("Trà cụ › Con", 1L), ("Trà cụ › Con › Cháu", 0L)], groups.Items.Items.Select(x => (x.Name, x.Figures.ClosingQuantity)));
        Assert.Equal(groups.Current.ClosingQuantity, groups.Items.Items.Sum(x => x.Figures.ClosingQuantity));

        foreach (var (show, reasons) in new[] { ("all", new[] { "Mất Cháu", "Mất Con" }), ("in_stock", ["Mất Con"]), ("out_of_stock", ["Mất Cháu"]) })
        {
            var page = (await h.App.Client.GetFromJsonAsync<CatalogPage<StockDiscrepancy>>($"{Report}/discrepancies?show={show}"))!;
            Assert.Equal(reasons, page.Items.Select(x => x.Reason!).Order(StringComparer.Ordinal).OrderBy(x => x.Length == 8 ? 0 : 1));
            var file = Sheets(await h.App.Client.GetByteArrayAsync($"{Report}/export?show={show}"));
            foreach (var reason in new[] { "Mất Cháu", "Mất Con" })
                Assert.Equal(reasons.Contains(reason), file["Tồn lệch"].Contains(reason, StringComparison.Ordinal));
            Assert.Equal(show != "in_stock", file["Theo sản phẩm"].Contains("Ấm Cháu", StringComparison.Ordinal));
        }

        async Task<string[]> Names(string query) =>
            (await h.App.Client.GetFromJsonAsync<StockReportView>($"{Report}?sort=name&descending=false&{query}"))!.Items.Items.Select(x => x.Name).ToArray();
    }

    [Fact]
    public async Task FiguresTooLargeToAddUpGiveAMessageNotAServerError()
    {
        await using var h = await ProductHarness.Create(fixture);
        var variant = Assert.Single((await h.Create()).Variants).Id;
        await h.App.ExecuteAsync($"""
INSERT INTO inventory.stock_movements(id,variant_id,movement_type,quantity,unit_cost_vnd,on_hand_after,reason,actor_type,occurred_at)
VALUES (gen_random_uuid(),'{variant}','receipt',2000000000,99999999900,2000000000,NULL,'system',now()-interval '1 minute'),
 (gen_random_uuid(),'{variant}','adjustment',-2000000000,99999999900,0,'Gõ nhầm số lượng','system',now());
INSERT INTO inventory.stock_levels(variant_id,on_hand,avg_cost_vnd) VALUES ('{variant}',0,99999999900);
""");
        foreach (var path in new[] { "", "/discrepancies", "/export" })
        {
            using var response = await h.App.Client.GetAsync(Report + path + "?period=year");
            await Problem(response, HttpStatusCode.UnprocessableEntity, "report_total_too_large");
        }
    }

    [Fact]
    public async Task StockReportNeedsBothRightsAndRefusesBadQuestions()
    {
        await using var h = await ProductHarness.Create(fixture);
        foreach (var query in new[] { "period=decade", "period=month&date=2026-13-01", "period=custom", "period=custom&from=2026-02-01&to=2026-01-01", "view=artisan", "sort=color",
            "show=some", "page=0", "pageSize=101", "typeId=00000000-0000-0000-0000-000000000000", $"categoryId={h.Category}&uncategorized=true", "q=%00" })
        {
            using var refused = await h.App.Client.GetAsync(Report + "?" + query);
            Assert.True(refused.StatusCode == HttpStatusCode.BadRequest, $"{query}: {refused.StatusCode}");
        }
        using (var anonymous = h.App.Factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new("https://localhost") }))
            foreach (var path in Paths())
            {
                using var refused = await anonymous.GetAsync(path);
                await Problem(refused, HttpStatusCode.Unauthorized, "unauthenticated");
            }

        // Sales staff read stock but not costs; the second role gets costs without stock.
        var sales = await ProductImportTests.CreateStaff(h, "sales", true);
        var content = await ProductImportTests.CreateStaff(h, "content", true);
        await h.App.ExecuteAsync("""
            DELETE FROM iam.role_claims WHERE claim_value='inventory.read' AND role_id=(SELECT id FROM iam.roles WHERE name='content');
            INSERT INTO iam.role_claims (id, role_id, claim_type, claim_value)
            SELECT (SELECT max(id) + 1000 FROM iam.role_claims), id, 'permission', 'costs.read' FROM iam.roles WHERE name='content'
            """);
        foreach (var staff in new[] { sales, content })
        {
            await h.App.LoginAsync(staff, P009Harness.Password + "-Changed");
            foreach (var path in Paths())
            {
                using var refused = await h.App.Client.GetAsync(path);
                await Problem(refused, HttpStatusCode.Forbidden, "forbidden");
            }
        }

        static string[] Paths() => [Report, Report + "/discrepancies", Report + "/export"];
    }

    // 3,000 variants and 50,000 movements. The limit is wide so a busy machine does not fail the run.
    [Fact]
    public async Task StockReportStaysFastOnAFullShop()
    {
        await using var h = await ProductHarness.Create(fixture);
        await h.App.ExecuteAsync($"""
INSERT INTO catalog.products(id,product_type_id,primary_category_id,sku_base,slug,name)
SELECT ('00000000-0000-0000-0001-'||lpad(i::text,12,'0'))::uuid, CASE WHEN i%2=0 THEN '{h.Type}'::uuid ELSE '{h.OtherType}'::uuid END,
 CASE WHEN i%3=0 THEN NULL ELSE '{h.Category}'::uuid END, 'BIG-'||i, 'big-'||i, 'Ấm số '||i FROM generate_series(1,3000) i;
INSERT INTO catalog.variants(id,product_id,sku,price_vnd)
SELECT ('00000000-0000-0000-0002-'||lpad(i::text,12,'0'))::uuid, ('00000000-0000-0000-0001-'||lpad(i::text,12,'0'))::uuid, 'BIG-'||i, 900000 FROM generate_series(1,3000) i;
INSERT INTO inventory.stock_movements(id,variant_id,movement_type,quantity,unit_cost_vnd,unit_cost_cny,exchange_rate,on_hand_after,actor_type,occurred_at)
SELECT gen_random_uuid(), ('00000000-0000-0000-0002-'||lpad(((n-1)%3000+1)::text,12,'0'))::uuid, CASE WHEN n<=3000 THEN 'receipt' ELSE 'sale' END,
 CASE WHEN n<=3000 THEN 100 ELSE -1 END, 365000, CASE WHEN n<=3000 THEN 100 END, CASE WHEN n<=3000 THEN 3650 END, 100-(n-1)/3000, 'system',
 now() - interval '400 days' + ((n-1)/3000) * interval '22 days' FROM generate_series(1,50000) n;
INSERT INTO inventory.stock_levels(variant_id,on_hand,avg_cost_vnd) SELECT variant_id, min(on_hand_after), 365000 FROM inventory.stock_movements GROUP BY variant_id;
ANALYZE;
""");
        foreach (var path in new[] { "?period=month", "?period=month", "?period=year", "?period=year&view=type", "?period=quarter&view=category", "?period=day", "?period=month&page=100", "/discrepancies?period=year", "/export?period=year" })
        {
            var watch = Stopwatch.StartNew();
            using var response = await h.App.Client.GetAsync(Report + path);
            var body = await response.Content.ReadAsByteArrayAsync();
            Assert.True(response.StatusCode == HttpStatusCode.OK, path + System.Text.Encoding.UTF8.GetString(body));
            Assert.True(watch.Elapsed < TimeSpan.FromSeconds(10), $"{path} took {watch.ElapsedMilliseconds} ms");
        }
        var report = (await h.App.Client.GetFromJsonAsync<StockReportView>(Report + "?period=year"))!;
        Assert.Equal((3000L, 0, await Scalar(h, "SELECT sum(on_hand) FROM inventory.stock_levels")), (report.Items.TotalItems, report.MismatchTotal, report.Current.ClosingQuantity));
    }

    private static Dictionary<string, string> Sheets(byte[] file)
    {
        using var zip = new ZipArchive(new MemoryStream(file), ZipArchiveMode.Read);
        string Text(string name) { using var reader = new StreamReader(zip.GetEntry(name)!.Open()); return reader.ReadToEnd(); }
        return Regex.Matches(Text("xl/workbook.xml"), "<sheet name=\"([^\"]+)\" sheetId=\"(\\d+)\"").ToDictionary(x => x.Groups[1].Value, x => Text($"xl/worksheets/sheet{x.Groups[2].Value}.xml"));
    }
}
