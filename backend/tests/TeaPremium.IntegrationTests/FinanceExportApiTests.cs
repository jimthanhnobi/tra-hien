using System.Data.Common;
using System.Globalization;
using System.IO.Compression;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Xml.Linq;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore.Diagnostics;
using TeaPremium.Application.Finance;
using TeaPremium.Application.Time;

namespace TeaPremium.IntegrationTests;

// BR-FIN-09: the finance file shows the screens' figures, read at one instant.
public sealed class FinanceExportApiTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private const string Reports = "/api/v1/admin/reports";
    private const string Export = Reports + "/finance-export";
    private static readonly DateTimeOffset Now = new(2026, 12, 25, 3, 0, 0, TimeSpan.Zero);

    [Theory]
    [InlineData("period=month&date=2026-12-10", "2026-12-01", "2027-01-01", "2026-11-01", "2026-12-01", false)]
    [InlineData("period=month&date=2026-12-10&includeBackfilled=true", "2026-12-01", "2027-01-01", "2026-11-01", "2026-12-01", true)]
    [InlineData("period=quarter&date=2026-12-10", "2026-10-01", "2027-01-01", "2026-07-01", "2026-10-01", false)]
    [InlineData("period=week&date=2026-12-02", "2026-11-30", "2026-12-07", "2026-11-23", "2026-11-30", false)]
    [InlineData("period=custom&from=2026-12-01&to=2026-12-03", "2026-12-01", "2026-12-04", "2026-11-28", "2026-12-01", false)]
    public async Task EveryFigureInTheFileIsTheFigureOnTheScreen(string query, string from, string to, string beforeFrom, string beforeTo, bool backfilled)
    {
        await using var h = await ProductHarness.Create(fixture, new TestAppScopeOptions(Clock: new Clock()));
        await SeedAsync(h);
        var sheets = await DownloadAsync(h, query);
        Assert.Equal(["Tổng quan", "Lãi lỗ", "Kênh bán", "Nguồn khách", "Dòng tiền", "Sản phẩm", "Loại sản phẩm", "Chất liệu", "Nghệ nhân", "Hàng tồn lâu", "Khách hàng", "Chi phí chi tiết"], sheets.Keys);

        var flag = "&includeBackfilled=" + (backfilled ? "true" : "false");
        Task<T> Screen<T>(string path, bool before = false, string extra = "") => Read<T>(h, $"{Reports}/{path}?from={(before ? beforeFrom : from)}&to={(before ? beforeTo : to)}{extra}");
        var pnl = await Screen<PnlReportView>("pnl", extra: flag);
        var pnlBefore = await Screen<PnlReportView>("pnl", true, flag);
        Assert.True(pnl.DeliveredOrdersCount > 0);
        foreach (var (label, read) in new (string, Func<PnlReportView, long>)[]
        {
            ("Doanh thu hàng", x => x.GrossMerchandiseVnd), ("(+) Phí vận chuyển thu khách", x => x.ShippingFeeRevenueVnd), ("(−) Hoàn tiền", x => x.RefundsVnd),
            ("(=) Doanh thu thuần", x => x.NetRevenueVnd), ("(−) Giá vốn hàng bán", x => x.SoldCogsVnd), ("(+) Giá vốn hàng trả về kho", x => x.ReturnRestockCogsVnd),
            ("Giá vốn thuần", x => x.CogsVnd), ("(=) Lãi gộp", x => x.GrossProfitVnd), ("(−) Chi phí bán hàng", x => x.OperatingCostVnd),
            ("Phí vận chuyển chiều đi", x => x.OperatingCostBreakdown.ShipmentShippingCostVnd), ("Phí vận chuyển hoàn hàng", x => x.OperatingCostBreakdown.ShipmentReturnCostVnd),
            ("Phí thu hộ (COD)", x => x.OperatingCostBreakdown.CodSettlementFeesVnd), ("Hàng gửi đổi cho khách", x => x.OperatingCostBreakdown.ReplacementOutCostVnd),
            ("Trừ hàng gửi đổi quay về kho", x => -x.OperatingCostBreakdown.ReplacementReturnedCostVnd), ("Hư hỏng trong kho", x => x.OperatingCostBreakdown.DamageMovementCostVnd),
            ("Lệch kho khi kiểm kê, điều chỉnh", x => x.OperatingCostBreakdown.AdjustmentStocktakeNetCostVnd), ("Hàng mất khi giao", x => x.OperatingCostBreakdown.LostShipmentNetCostVnd),
            ("Sửa giá vốn", x => x.OperatingCostBreakdown.CostCorrectionNetVnd), ("Đóng gói và chi phí bán hàng khác", x => x.OperatingCostBreakdown.OperatingExpensesVnd),
            ("(=) Lãi sau chi phí bán hàng", x => x.ContributionMargin1Vnd), ("(−) Chi phí marketing", x => x.MarketingExpenseVnd), ("(=) Lãi sau marketing", x => x.ContributionMargin2Vnd),
            ("(−) Chi phí cố định và khác", x => x.FixedAndOtherExpenseVnd), ("(=) Lãi ròng", x => x.NetProfitVnd)
        })
            AssertCompared(sheets["Lãi lỗ"], label, read(pnl), read(pnlBefore));
        // The ten parts add up to the line above them, also in the file.
        var parts = sheets["Lãi lỗ"].Where(x => x[0]?.StartsWith("   ", StringComparison.Ordinal) == true).Select(x => long.Parse(x[1]!, CultureInfo.InvariantCulture)).ToArray();
        Assert.Equal((10, pnl.OperatingCostVnd), (parts.Length, parts.Sum()));

        var cash = await Screen<CashflowReportView>("cashflow");
        var cashBefore = await Screen<CashflowReportView>("cashflow", true);
        foreach (var (label, read) in new (string, Func<CashflowReportView, long>)[]
        {
            ("Chuyển khoản", x => x.BankTransferInflowVnd), ("Tiền mặt", x => x.CashInflowVnd), ("Thu hộ thực nhận", x => x.CodSettlementNetReceivedVnd),
            ("Thu hộ trước khi trừ phí", x => x.CodSettlementGrossVnd), ("Phí thu hộ bị trừ", x => x.CodSettlementFeeVnd), ("(=) Tổng tiền vào", x => x.TotalCashInflowVnd),
            ("Hoàn tiền trả hàng", x => x.RefundBreakdown.ReturnVnd), ("Hoàn tiền hủy đơn", x => x.RefundBreakdown.CancellationVnd), ("Hoàn tiền trả thừa", x => x.RefundBreakdown.OverpaymentVnd),
            ("Hoàn tiền điều chỉnh", x => x.RefundBreakdown.AdjustmentVnd), ("(=) Tổng tiền hoàn", x => x.TotalCashOutflowVnd), ("Tiền vào trừ tiền hoàn", x => x.NetCashflowVnd),
            ("Thu hộ đang chờ", x => x.PendingCodAmountVnd), ("Chi phí đã nhập trong kỳ", x => x.ExpensesInPeriodVnd)
        })
            AssertCompared(sheets["Dòng tiền"], label, read(cash), read(cashBefore));

        var people = await Screen<CustomerReportView>("customers", extra: flag);
        var peopleBefore = await Screen<CustomerReportView>("customers", true, flag);
        foreach (var (label, read) in new (string, Func<CustomerReportView, long>)[]
        {
            ("Khách mua trong kỳ", x => x.ActiveCustomersCount), ("Khách mới", x => x.NewCustomersCount), ("Khách quay lại", x => x.ReturningCustomersCount),
            ("Đơn của khách mới", x => x.NewCustomerOrdersCount), ("Đơn của khách quay lại", x => x.ReturningCustomerOrdersCount),
            ("Tiền hàng từ khách mới (VND)", x => x.NewCustomerGrossMerchandiseVnd), ("Tiền hàng từ khách quay lại (VND)", x => x.ReturningCustomerGrossMerchandiseVnd),
            ("Giá trị trung bình một đơn (VND)", x => x.AverageOrderValueVnd), ("Khách từng mua", x => x.CustomersWithPurchasesCount), ("Khách mua từ hai lần", x => x.RepeatCustomersCount)
        })
            AssertCompared(sheets["Khách hàng"], label, read(people), read(peopleBefore));
        Assert.Equal(people.RepeatPurchaseRatePercent, decimal.Parse(Row(sheets["Khách hàng"], "Tỷ lệ mua lại (%)")[1]!, CultureInfo.InvariantCulture));

        foreach (var (sheet, by) in new[] { ("Kênh bán", "sales_channel"), ("Nguồn khách", "acquisition_source") })
        {
            var channel = await Screen<ChannelReportView>("channels", extra: $"&by={by}{flag}");
            var total = Row(sheets[sheet], "Tổng cộng");
            Assert.Equal(new[] { channel.Totals.DeliveredOrdersCount, channel.Totals.GrossMerchandiseVnd, channel.Totals.ShippingFeeRevenueVnd, channel.Totals.RefundsVnd, channel.Totals.NetRevenueVnd,
                channel.Totals.CogsVnd, channel.Totals.GrossProfitVnd, channel.Totals.TotalMarketingExpenseVnd, channel.Totals.ProfitAfterMarketingVnd }, Numbers(total[1..]));
            // Each column of the file adds up to its total, which is also the profit and loss figure.
            var body = sheets[sheet].Skip(4).TakeWhile(x => x[0] != "Tổng cộng").ToArray();
            for (var column = 1; column < total.Length; column++)
                Assert.Equal(long.Parse(total[column]!, CultureInfo.InvariantCulture), body.Sum(x => x.Length > column && x[column] is { } cell ? long.Parse(cell, CultureInfo.InvariantCulture) : 0));
            Assert.Equal((pnl.NetRevenueVnd, pnl.MarketingExpenseVnd), (channel.Totals.NetRevenueVnd, channel.Totals.TotalMarketingExpenseVnd));
        }

        foreach (var (sheet, by) in new[] { ("Sản phẩm", "product"), ("Loại sản phẩm", "type"), ("Chất liệu", "material"), ("Nghệ nhân", "artisan") })
        {
            var goods = await Screen<ProductReportView>("products", extra: $"&groupBy={by}&pageSize=100{flag}");
            var skip = by == "product" ? 2 : 1;
            var total = sheets[sheet].Single(x => x.ElementAtOrDefault(skip - 1) == "Tổng cộng");
            Assert.Equal(new[] { goods.Totals.DeliveredOrdersCount, goods.Totals.QuantitySold, goods.Totals.GrossLineTotalVnd, goods.Totals.AllocatedDiscountVnd,
                goods.Totals.LineNetRevenueVnd, goods.Totals.SoldCogsVnd, goods.Totals.LineGrossProfitVnd, goods.Totals.MissingCostLinesCount }, Numbers(total[skip..]));
            foreach (var item in goods.Items)
                Assert.Equal(new[] { item.OrdersCount, item.QuantitySold, item.GrossLineTotalVnd, item.AllocatedDiscountVnd, item.LineNetRevenueVnd, item.SoldCogsVnd, item.LineGrossProfitVnd, item.MissingCostLinesCount },
                    Numbers(sheets[sheet].Single(x => x.ElementAtOrDefault(skip - 1) == item.Name)[skip..]));
        }

        var slow = await Read<SlowStockReportView>(h, Reports + "/slow-stock?pageSize=100");
        Assert.Equal((slow.TotalOnHandQuantity, slow.InventoryValueVnd), (long.Parse(Row(sheets["Hàng tồn lâu"], "Tổng cộng")[6]!, CultureInfo.InvariantCulture), long.Parse(Row(sheets["Hàng tồn lâu"], "Tổng cộng")[9]!, CultureInfo.InvariantCulture)));
        var expenses = await Read<ExpensePage>(h, $"/api/v1/admin/expenses?from={from}&to={to}&page=1&pageSize=100");
        Assert.Equal(expenses.TotalAmountVnd, long.Parse(Row(sheets["Chi phí chi tiết"], "Tổng cộng")[5]!, CultureInfo.InvariantCulture));
        Assert.Equal(expenses.Items.Select(x => x.AmountVnd), sheets["Chi phí chi tiết"].Skip(4).TakeWhile(x => x[0] != "Tổng cộng").Select(x => long.Parse(x[5]!, CultureInfo.InvariantCulture)));

        AssertCompared(sheets["Tổng quan"], "Lãi ròng (VND)", pnl.NetProfitVnd, pnlBefore.NetProfitVnd);
        AssertCompared(sheets["Tổng quan"], "Tiền vào (VND)", cash.TotalCashInflowVnd, cashBefore.TotalCashInflowVnd);
        Assert.Equal(!pnl.Completeness.IsComplete, sheets["Tổng quan"].Any(x => x[0]?.StartsWith("CẢNH BÁO: lãi chưa chính xác", StringComparison.Ordinal) == true));
        if (query.StartsWith("period=month", StringComparison.Ordinal))
            Assert.Contains(sheets["Tổng quan"], x => x[0] == $"{pnl.Completeness.MissingShippingCostCount} vận đơn chưa nhập phí vận chuyển.");
    }

    [Fact]
    public async Task TheFileHoldsNoCustomerDataAndNothingExcelWouldRun()
    {
        await using var h = await ProductHarness.Create(fixture, new TestAppScopeOptions(Clock: new Clock()));
        await SeedAsync(h);
        using var response = await h.App.Client.GetAsync(Export + "?period=year&includeBackfilled=true");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(response.Headers.CacheControl!.NoStore);
        Assert.Equal("nosniff", Assert.Single(response.Headers.GetValues("X-Content-Type-Options")));
        Assert.Equal("bao-cao-tai-chinh_2026-01-01_2026-12-31.xlsx", response.Content.Headers.ContentDisposition!.FileName!.Trim('"'));
        using var zip = new ZipArchive(await response.Content.ReadAsStreamAsync(), ZipArchiveMode.Read);
        foreach (var entry in zip.Entries)
        {
            using var reader = new StreamReader(entry.Open());
            var text = await reader.ReadToEndAsync();
            Assert.DoesNotContain("<f", text.Replace("<fill", "", StringComparison.Ordinal).Replace("<font", "", StringComparison.Ordinal).Replace("<fgColor", "", StringComparison.Ordinal), StringComparison.Ordinal);
            foreach (var secret in new[] { "Khách Bí Mật", "+84900000777", "12 Phố Kín" }) Assert.DoesNotContain(secret, text, StringComparison.Ordinal);
            if (entry.FullName == "xl/worksheets/sheet12.xml") Assert.Contains("'=HYPERLINK", text, StringComparison.Ordinal);
        }
    }

    [Fact]
    public async Task EverySheetIsReadAtOneInstantEvenWhileSomeoneRecordsAnExpense()
    {
        var writer = new WriteDuringExport();
        await using var h = await ProductHarness.Create(fixture, new TestAppScopeOptions(Clock: new Clock(), DbInterceptors: [writer]));
        await SeedAsync(h);
        var before = (await Read<CashflowReportView>(h, Reports + "/cashflow?from=2026-12-01&to=2027-01-01")).ExpensesInPeriodVnd;
        writer.Action = () => h.App.ExecuteAsync($"INSERT INTO finance.expenses(id,category,amount_vnd,incurred_on,description,created_by) VALUES (gen_random_uuid(),'other',777,'2026-12-09','Trong lúc xuất','{h.App.OwnerId}')");

        var sheets = await DownloadAsync(h, "period=month");

        Assert.True(writer.Done);
        Assert.Equal(before.ToString(CultureInfo.InvariantCulture), Row(sheets["Dòng tiền"], "Chi phí đã nhập trong kỳ")[1]);
        Assert.Equal(before.ToString(CultureInfo.InvariantCulture), Row(sheets["Chi phí chi tiết"], "Tổng cộng")[5]);
        Assert.Equal((before + 777).ToString(CultureInfo.InvariantCulture), Row((await DownloadAsync(h, "period=month"))["Chi phí chi tiết"], "Tổng cộng")[5]);
    }

    [Fact]
    public async Task TheFileNeedsBothRightsAValidPeriodAndStaysUnderTheLimit()
    {
        await using var h = await ProductHarness.Create(fixture, new TestAppScopeOptions(Clock: new Clock()));
        foreach (var query in new[] { "period=decade", "date=2026-02-30", "period=custom&from=2026-01-01", "period=custom&from=2020-01-01&to=2026-01-01", "period=month&from=2026-01-01&to=2026-02-01" })
        {
            using var refused = await h.App.Client.GetAsync(Export + "?" + query);
            Assert.True(refused.StatusCode == HttpStatusCode.BadRequest, $"{query}: {refused.StatusCode}");
        }
        using (var anonymous = h.App.Factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new("https://localhost") }))
        using (var refused = await anonymous.GetAsync(Export))
            Assert.Equal(HttpStatusCode.Unauthorized, refused.StatusCode);

        var sales = await ProductImportTests.CreateStaff(h, "sales", true);
        var content = await ProductImportTests.CreateStaff(h, "content", true);
        await h.App.ExecuteAsync("""
            INSERT INTO iam.role_claims (id, role_id, claim_type, claim_value)
            SELECT (SELECT max(id) FROM iam.role_claims) + CASE WHEN name='sales' THEN 1000 ELSE 1001 END, id, 'permission', CASE WHEN name='sales' THEN 'finance.read' ELSE 'costs.read' END
            FROM iam.roles WHERE name IN ('sales','content')
            """);
        foreach (var staff in new[] { sales, content })
        {
            await h.App.LoginAsync(staff, P009Harness.Password + "-Changed");
            using var refused = await h.App.Client.GetAsync(Export);
            Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
        }

        await using var small = await ProductHarness.Create(fixture, services => Microsoft.Extensions.DependencyInjection.Extensions.ServiceCollectionDescriptorExtensions.Replace(services,
            Microsoft.Extensions.DependencyInjection.ServiceDescriptor.Singleton(new RevenueExportLimits(3, 32 * 1024 * 1024))));
        using var tooLarge = await small.App.Client.GetAsync(Export);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, tooLarge.StatusCode);
        Assert.Contains("export_limit_exceeded", await tooLarge.Content.ReadAsStringAsync(), StringComparison.Ordinal);
    }

    private static async Task SeedAsync(ProductHarness h)
    {
        var pot = await h.Create("Ấm Tây Thi");
        var cup = await h.Create("Chén nhỏ", new { name = "Chén nhỏ", productTypeId = h.OtherType });
        var (potVariant, cupVariant) = (pot.Variants.Single(), cup.Variants.Single());
        var customer = Guid.CreateVersion7();
        await h.App.ExecuteAsync($"""
INSERT INTO crm.customers(id,code,full_name,phone_e164,origin) VALUES ('{customer}','KH777777','Khách Bí Mật','+84900000777','admin');
INSERT INTO sales.cod_settlements(id,carrier_name,settled_at,gross_cod_vnd,fee_vnd,net_received_vnd,created_by) VALUES (gen_random_uuid(),'GHN','2026-12-04T03:00:00Z',500000,12345,487655,'{h.App.OwnerId}');
INSERT INTO finance.expenses(id,category,amount_vnd,incurred_on,channel,description,created_by) VALUES
 (gen_random_uuid(),'marketing',150000,'2026-12-01','facebook','Quảng cáo','{h.App.OwnerId}'),
 (gen_random_uuid(),'marketing',70000,'2026-12-02','sms','Marketing chung','{h.App.OwnerId}'),
 (gen_random_uuid(),'packaging',33333,'2026-12-02',NULL,'=HYPERLINK("http://evil","x")','{h.App.OwnerId}'),
 (gen_random_uuid(),'fixed',2000000,'2026-12-01',NULL,'Mặt bằng','{h.App.OwnerId}'),
 (gen_random_uuid(),'other',90000,'2026-11-29',NULL,'Khoản tháng 11','{h.App.OwnerId}');
INSERT INTO inventory.stock_movements(id,variant_id,movement_type,quantity,unit_cost_vnd,on_hand_after,reason,actor_type,occurred_at) VALUES
 (gen_random_uuid(),'{potVariant.Id}','receipt',20,300001,20,NULL,'system','2026-08-01T03:00:00Z'),
 (gen_random_uuid(),'{potVariant.Id}','damage',-1,300001,19,'Fixture','system','2026-12-02T03:00:00Z'),
 (gen_random_uuid(),'{potVariant.Id}','adjustment',2,300001,21,'Fixture','system','2026-12-02T04:00:00Z');
INSERT INTO inventory.stock_levels(variant_id,on_hand,avg_cost_vnd) VALUES ('{potVariant.Id}',21,300001);
""");
        await Order("TP2611290001", "2026-11-29T03:00:00Z", "facebook", "direct", 1, 0, 0, false, 40_000);
        await Order("TP2612010001", "2026-12-01T03:00:00Z", "facebook", "facebook", 2, 3, 77_777, false, 41_000);
        await Order("TP2612020001", "2026-12-02T03:00:00Z", "phone", "legacy", 1, 1, 10_001, false, null);
        await Order("TP2612030001", "2026-12-03T03:00:00Z", "web", "direct", 3, 0, 0, true, 30_000);

        async Task Order(string code, string at, string channel, string source, int pots, int cups, long discount, bool backfilled, long? shipping)
        {
            var id = Guid.CreateVersion7();
            var subtotal = pots * 900_000L + cups * 55_000L;
            await h.App.ExecuteAsync($"""
INSERT INTO sales.orders(id,code,origin,sales_channel,customer_id,status,payment_method,payment_status,contact_name,contact_phone,receiver_name,receiver_phone,
 province_code,province_name,ward_name,address_line,subtotal_vnd,discount_vnd,shipping_fee_vnd,total_vnd,acquisition_source,is_first_purchase,placed_at,shipped_at,delivered_at,is_backfilled)
VALUES ('{id}','{code}','admin','{channel}','{customer}','delivered','bank_transfer','paid','Khách Bí Mật','+84900000777','Khách Bí Mật','+84900000777',
 '01','Hà Nội','Phúc Xá','12 Phố Kín',{subtotal},{discount},30000,{subtotal - discount + 30_000},'{source}',false,'{at}','{at}','{at}',{(backfilled ? "true" : "false")});
INSERT INTO sales.order_lines(id,order_id,variant_id,product_id,sku,product_name,quantity,list_price_vnd,unit_price_vnd,price_source,line_total_vnd,unit_cost_vnd)
VALUES (gen_random_uuid(),'{id}','{potVariant.Id}','{pot.Id}','{potVariant.Sku}','Ấm Tây Thi',{pots},900000,900000,'list',{pots * 900_000L},300001);
INSERT INTO sales.payments(id,order_id,method,provider,amount_vnd,status,received_at,created_by,confirmed_by,confirmed_at)
VALUES (gen_random_uuid(),'{id}','bank_transfer','manual',{subtotal - discount + 30_000},'confirmed','{at}','{h.App.OwnerId}','{h.App.OwnerId}','{at}');
INSERT INTO sales.refunds(id,order_id,kind,amount_vnd,shipping_amount_vnd,method,reason,refunded_at,created_by)
VALUES (gen_random_uuid(),'{id}','adjustment',{10_000 + pots},0,'bank_transfer','Fixture','{at}','{h.App.OwnerId}');
INSERT INTO sales.shipments(id,order_id,purpose,provider,carrier_name,status,cod_amount_vnd,shipping_cost_vnd,created_at)
VALUES (gen_random_uuid(),'{id}','order','manual','GHN','delivered',0,{(shipping is { } cost ? cost.ToString(CultureInfo.InvariantCulture) : "NULL")},'{at}');
""");
            if (cups > 0)
                await h.App.ExecuteAsync($"""
INSERT INTO sales.order_lines(id,order_id,variant_id,product_id,sku,product_name,quantity,list_price_vnd,unit_price_vnd,price_source,line_total_vnd,unit_cost_vnd)
VALUES (gen_random_uuid(),'{id}','{cupVariant.Id}','{cup.Id}','{cupVariant.Sku}','Chén nhỏ',{cups},55000,55000,'list',{cups * 55_000L},{(cups == 1 ? "NULL" : "21000")});
""");
        }
    }

    private static async Task<T> Read<T>(ProductHarness h, string path)
    {
        using var response = await h.App.Client.GetAsync(path);
        Assert.True(response.StatusCode == HttpStatusCode.OK, path + await response.Content.ReadAsStringAsync());
        return (await response.Content.ReadFromJsonAsync<T>(new JsonSerializerOptions(JsonSerializerDefaults.Web)))!;
    }

    private static async Task<Dictionary<string, string?[][]>> DownloadAsync(ProductHarness h, string query)
    {
        using var response = await h.App.Client.GetAsync(Export + "?" + query);
        Assert.True(response.StatusCode == HttpStatusCode.OK, await response.Content.ReadAsStringAsync());
        using var zip = new ZipArchive(await response.Content.ReadAsStreamAsync(), ZipArchiveMode.Read);
        XDocument Part(string name) { using var stream = zip.GetEntry(name)!.Open(); return XDocument.Load(stream); }
        return Part("xl/workbook.xml").Descendants().Where(x => x.Name.LocalName == "sheet")
            .ToDictionary(x => x.Attribute("name")!.Value, x => Part($"xl/worksheets/sheet{x.Attribute("sheetId")!.Value}.xml").Descendants().Where(r => r.Name.LocalName == "row").Select(Cells).Where(r => r.Length > 0).ToArray());
    }

    private static string?[] Cells(XElement row)
    {
        var cells = row.Elements().ToDictionary(x => Regex.Match(x.Attribute("r")!.Value, "^[A-Z]+").Value.Aggregate(0, (sum, letter) => sum * 26 + letter - 'A' + 1) - 1, x => x.Value);
        return Enumerable.Range(0, cells.Count == 0 ? 0 : cells.Keys.Max() + 1).Select(cells.GetValueOrDefault).ToArray();
    }

    private static string?[] Row(string?[][] sheet, string label) => sheet.Single(x => x[0]?.Trim() == label);

    private static long[] Numbers(IEnumerable<string?> cells) => cells.Select(x => long.Parse(x!, CultureInfo.InvariantCulture)).ToArray();

    private static void AssertCompared(string?[][] sheet, string label, long now, long before) =>
        Assert.Equal((label, now, before, now - before), (label, Numbers(Row(sheet, label)[1..4]) is var x ? x[0] : 0, x[1], x[2]));

    private sealed class Clock : IClock
    {
        public DateTimeOffset UtcNow => Now;
    }

    // Commits a new expense right after the export has read its first figures.
    private sealed class WriteDuringExport : DbCommandInterceptor
    {
        public Func<Task>? Action { get; set; }
        public bool Done { get; private set; }

        public override async ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(DbCommand command, CommandEventData eventData,
            InterceptionResult<DbDataReader> result, CancellationToken cancellationToken = default)
        {
            if (Action is { } write && command.CommandText.Contains("finance.expenses", StringComparison.Ordinal))
            {
                Action = null;
                await write();
                Done = true;
            }
            return result;
        }
    }
}
