using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Npgsql;
using TeaPremium.Api.Iam;
using TeaPremium.Application.Finance;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Finance;
using TeaPremium.Domain.Orders;
using static TeaPremium.IntegrationTests.CustomersApiTests;

namespace TeaPremium.IntegrationTests;

public sealed class P403ChannelsAndCashflowApiTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private const string PnlUrl = "/api/v1/admin/reports/pnl";
    private const string ChannelsUrl = "/api/v1/admin/reports/channels";
    private const string CashflowUrl = "/api/v1/admin/reports/cashflow";
    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    [Fact]
    public async Task TransportFailClosedAuthAndQueryValidationEnforceGapP407AndByContract()
    {
        var clock = new FixedClock(new DateTimeOffset(2026, 11, 25, 3, 0, 0, TimeSpan.Zero));
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions { Clock = clock });
        await using (var db = app.OwnerContext())
            Assert.False(db.Database.HasPendingModelChanges());

        // Plain HTTP rejected with 400 https_required on both endpoints.
        using (var httpClient = app.Factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            BaseAddress = new("http://localhost"),
            AllowAutoRedirect = false
        }))
        {
            using var chResp = await httpClient.GetAsync($"{ChannelsUrl}?by=sales_channel");
            await AssertProblemAsync(chResp, HttpStatusCode.BadRequest, "https_required");
            using var cfResp = await httpClient.GetAsync(CashflowUrl);
            await AssertProblemAsync(cfResp, HttpStatusCode.BadRequest, "https_required");
        }

        // Anonymous rejected with 401 unauthenticated and Cache-Control: no-store.
        foreach (var url in new[] { $"{ChannelsUrl}?by=sales_channel", CashflowUrl })
        {
            using var anon = await app.Client.GetAsync(url);
            await AssertProblemAsync(anon, HttpStatusCode.Unauthorized, "unauthenticated");
            Assert.True(anon.Headers.CacheControl?.NoStore);
        }

        await app.LoginAsync();
        var salesEmail = await CreateStaffAsync(app, "sales");
        var contentEmail = await CreateStaffAsync(app, "content");

        // sales and content lack finance.read -> 403 forbidden on both endpoints.
        foreach (var email in new[] { salesEmail, contentEmail })
        {
            using var staffClient = app.Factory.CreateClient(new WebApplicationFactoryClientOptions
            {
                BaseAddress = new("https://localhost"),
                AllowAutoRedirect = false
            });
            await LoginClientAsync(staffClient, email, StaffNewPassword);
            foreach (var url in new[] { $"{ChannelsUrl}?by=sales_channel", CashflowUrl })
            {
                using var resp = await staffClient.GetAsync(url);
                await AssertProblemAsync(resp, HttpStatusCode.Forbidden, "forbidden");
            }
        }

        // Owner receives 200 OK + Cache-Control: no-store on empty DB with default VN month [2026-11-01, 2026-12-01).
        using (var chOk = await app.Client.GetAsync($"{ChannelsUrl}?by=sales_channel"))
        {
            Assert.Equal(HttpStatusCode.OK, chOk.StatusCode);
            Assert.True(chOk.Headers.CacheControl?.NoStore);
            var view = (await chOk.Content.ReadFromJsonAsync<ChannelReportView>(WebJson))!;
            Assert.Equal(new DateOnly(2026, 11, 1), view.FromDate);
            Assert.Equal(new DateOnly(2026, 12, 1), view.ToDate);
            Assert.Equal("sales_channel", view.By);
            Assert.False(view.IncludeBackfilled);
            Assert.Empty(view.Items);
            Assert.Equal(0L, view.UnmappedMarketingVnd);
            Assert.True(view.Completeness.IsComplete);
        }

        using (var cfOk = await app.Client.GetAsync(CashflowUrl))
        {
            Assert.Equal(HttpStatusCode.OK, cfOk.StatusCode);
            Assert.True(cfOk.Headers.CacheControl?.NoStore);
            var view = (await cfOk.Content.ReadFromJsonAsync<CashflowReportView>(WebJson))!;
            Assert.Equal(new DateOnly(2026, 11, 1), view.FromDate);
            Assert.Equal(new DateOnly(2026, 12, 1), view.ToDate);
            Assert.Equal(0L, view.NetCashflowVnd);
            Assert.Equal(0L, view.PendingCodAmountVnd);
            Assert.Equal(0L, view.ExpensesInPeriodVnd);
        }

        // Strict 'by' validation on /channels -> 400 validation_failed.
        foreach (var badChannelQuery in new[]
        {
            "",
            "?by=",
            "?by=%20",
            "?by=SALES_CHANNEL",
            "?by=both",
            "?by=campaign",
            "?by=sales_channel&from=2026-11-01",
            "?by=sales_channel&from=2026-12-01&to=2026-11-01",
            "?by=acquisition_source&from=2026-01-01&to=2031-01-02"
        })
        {
            using var bad = await app.Client.GetAsync(ChannelsUrl + badChannelQuery);
            await AssertProblemAsync(bad, HttpStatusCode.BadRequest, "validation_failed");
        }

        // Strict period validation on /cashflow -> 400 validation_failed.
        foreach (var badCashflowQuery in new[]
        {
            "?from=2026-11-01",
            "?to=2026-12-01",
            "?from=2026-11-01&to=2026-11-01",
            "?from=2026-01-01&to=2031-01-02"
        })
        {
            using var bad = await app.Client.GetAsync(CashflowUrl + badCashflowQuery);
            await AssertProblemAsync(bad, HttpStatusCode.BadRequest, "validation_failed");
        }

        // Strict single-permission isolation (GAP-P4-07):
        // - /channels requires BOTH finance.read AND costs.read (fail-closed)
        // - /cashflow requires ONLY finance.read (MUST succeed WITHOUT costs.read!)
        await using var permApp = await P009Harness.CreateAsync(fixture, services =>
        {
            services.RemoveAll<IClock>();
            services.AddSingleton<IClock>(clock);
            services.AddTransient<HeaderPermissionAuthHandler>();
            services.PostConfigure<AuthenticationOptions>(options =>
            {
                foreach (var builder in options.Schemes)
                {
                    if (builder.Name == AdminSecurity.Scheme)
                        builder.HandlerType = typeof(HeaderPermissionAuthHandler);
                }
                if (options.SchemeMap.TryGetValue(AdminSecurity.Scheme, out var scheme))
                    scheme.HandlerType = typeof(HeaderPermissionAuthHandler);
            });
        });

        foreach (var insufficient in new[] { "NONE", "finance.read", "costs.read", "finance.write,orders.read" })
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, $"{ChannelsUrl}?by=sales_channel");
            req.Headers.Add("X-Test-Permissions", insufficient);
            using var resp = await permApp.Client.SendAsync(req);
            await AssertProblemAsync(resp, HttpStatusCode.Forbidden, "forbidden");
        }

        using (var channelsBoth = new HttpRequestMessage(HttpMethod.Get, $"{ChannelsUrl}?by=acquisition_source"))
        {
            channelsBoth.Headers.Add("X-Test-Permissions", "finance.read,costs.read");
            using var resp = await permApp.Client.SendAsync(channelsBoth);
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
            Assert.True(resp.Headers.CacheControl?.NoStore);
        }

        foreach (var insufficient in new[] { "NONE", "costs.read", "finance.write,payments.write" })
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, CashflowUrl);
            req.Headers.Add("X-Test-Permissions", insufficient);
            using var resp = await permApp.Client.SendAsync(req);
            await AssertProblemAsync(resp, HttpStatusCode.Forbidden, "forbidden");
        }

        // finance.read ALONE (without costs.read) MUST succeed on /cashflow!
        using (var cashflowFinanceOnly = new HttpRequestMessage(HttpMethod.Get, CashflowUrl))
        {
            cashflowFinanceOnly.Headers.Add("X-Test-Permissions", "finance.read");
            using var resp = await permApp.Client.SendAsync(cashflowFinanceOnly);
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
            Assert.True(resp.Headers.CacheControl?.NoStore);
        }
    }

    [Fact]
    public async Task BrFin05AcP403ChannelsReconcile100PercentWithPnlAcrossBothDimensionsAndUnmappedMarketing()
    {
        var clock = new FixedClock(new DateTimeOffset(2026, 11, 25, 3, 0, 0, TimeSpan.Zero));
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions { Clock = clock });
        await app.LoginAsync();

        await using var conn = new NpgsqlConnection(app.OwnerConnection);
        await conn.OpenAsync();

        var customerId = await InsertCustomerAsync(conn, "KH-P403-CH");
        var (productId, variantA, variantB) = await InsertCatalogPairAsync(conn, "P403CH");

        // --- ORDERS ---
        // Prior-period Oct boundary order (delivered 2026-10-31 23:30 VN = 16:30Z): NOT in Nov R1/S/C1,
        // but refunded + restocked in Nov -> tests negative NR/COGS row creation on sales_channel='phone' & acquisition_source='referral'!
        var octOrderId = await InsertOrderAsync(
            conn, "TP2610300010", customerId, origin: "admin", salesChannel: "phone", acquisitionSource: "referral",
            status: OrderStatus.Delivered, paymentMethod: OrderPaymentMethod.BankTransfer, paymentStatus: OrderPaymentStatus.Paid,
            subtotalVnd: 1_500_000L, discountVnd: 100_000L, shippingFeeVnd: 40_000L, isBackfilled: false,
            placedAt: Utc(2026, 10, 30, 5, 0), shippedAt: Utc(2026, 10, 30, 6, 0), deliveredAt: Utc(2026, 10, 31, 16, 30));
        await InsertOrderLineAsync(conn, octOrderId, variantA, productId, "SKU-P403CH-A", 1, 1_500_000L, 700_000L);

        // Nov Order 1: web + google_ads, delivered EXACTLY 2026-11-01 00:00 VN (2026-10-31 17:00Z).
        // R1 = 2_800_000, S = 50_000, C1 = 1_600_000
        var novWebOrderId = await InsertOrderAsync(
            conn, "TP2610310010", customerId, origin: "web", salesChannel: "web", acquisitionSource: "google_ads",
            status: OrderStatus.Delivered, paymentMethod: OrderPaymentMethod.Cod, paymentStatus: OrderPaymentStatus.Paid,
            subtotalVnd: 3_000_000L, discountVnd: 200_000L, shippingFeeVnd: 50_000L, isBackfilled: false,
            placedAt: Utc(2026, 10, 31, 10, 0), shippedAt: Utc(2026, 10, 31, 12, 0), deliveredAt: Utc(2026, 10, 31, 17, 0));
        await InsertOrderLineAsync(conn, novWebOrderId, variantA, productId, "SKU-P403CH-A", 2, 1_000_000L, 600_000L);
        await InsertOrderLineAsync(conn, novWebOrderId, variantB, productId, "SKU-P403CH-B", 1, 1_000_000L, 400_000L);

        // Nov Order 2: zalo_personal + blank acquisition_source ("") -> grouped into "unknown"!
        // R1 = 2_000_000, S = 30_000, C1 = 900_000
        var novZaloOrderId = await InsertOrderAsync(
            conn, "TP2611080010", customerId, origin: "admin", salesChannel: "zalo_personal", acquisitionSource: "",
            status: OrderStatus.Delivered, paymentMethod: OrderPaymentMethod.BankTransfer, paymentStatus: OrderPaymentStatus.Paid,
            subtotalVnd: 2_000_000L, discountVnd: 0L, shippingFeeVnd: 30_000L, isBackfilled: false,
            placedAt: Utc(2026, 11, 8, 4, 0), shippedAt: Utc(2026, 11, 8, 5, 0), deliveredAt: Utc(2026, 11, 10, 4, 0));
        await InsertOrderLineAsync(conn, novZaloOrderId, variantA, productId, "SKU-P403CH-A", 1, 2_000_000L, 900_000L);

        // Nov Order 3: Backfilled order (in_person + legacy) -> excluded when includeBackfilled=false, included when true.
        var novBackfillOrderId = await InsertOrderAsync(
            conn, "TP2611150010", customerId, origin: "admin", salesChannel: "in_person", acquisitionSource: "legacy",
            status: OrderStatus.Delivered, paymentMethod: OrderPaymentMethod.BankTransfer, paymentStatus: OrderPaymentStatus.Paid,
            subtotalVnd: 4_000_000L, discountVnd: 0L, shippingFeeVnd: 0L, isBackfilled: true,
            placedAt: Utc(2026, 11, 15, 1, 0), shippedAt: null, deliveredAt: Utc(2026, 11, 15, 2, 0));
        await InsertOrderLineAsync(conn, novBackfillOrderId, variantA, productId, "SKU-P403CH-A", 1, 4_000_000L, 1_500_000L);

        // Dec boundary order (2026-12-01 00:00 VN = 2026-11-30 17:00Z) -> EXCLUDED from Nov!
        var decOrderId = await InsertOrderAsync(
            conn, "TP2611300010", customerId, origin: "web", salesChannel: "web", acquisitionSource: "direct",
            status: OrderStatus.Delivered, paymentMethod: OrderPaymentMethod.Cod, paymentStatus: OrderPaymentStatus.Paid,
            subtotalVnd: 9_000_000L, discountVnd: 0L, shippingFeeVnd: 50_000L, isBackfilled: false,
            placedAt: Utc(2026, 11, 30, 10, 0), shippedAt: Utc(2026, 11, 30, 11, 0), deliveredAt: Utc(2026, 11, 30, 17, 0));
        await InsertOrderLineAsync(conn, decOrderId, variantA, productId, "SKU-P403CH-A", 1, 9_000_000L, 4_000_000L);

        // --- REFUNDS (O3b) ---
        var octReturnId = await InsertReturnRequestAsync(conn, "DT-261118-010", octOrderId, "resolved", "refund", app.OwnerId);
        // Commercial return refund on Oct order (phone / referral) in Nov: 450_000 (incl 50_000 shipping)
        await InsertRefundAsync(conn, octOrderId, octReturnId, RefundKind.Return, RefundMethod.BankTransfer, 450_000L, 50_000L, Utc(2026, 11, 18, 4, 0), app.OwnerId);
        // Commercial adjustment on Nov web order: 100_000
        await InsertRefundAsync(conn, novWebOrderId, null, RefundKind.Adjustment, RefundMethod.Cash, 100_000L, 0L, Utc(2026, 11, 20, 4, 0), app.OwnerId);
        // Non-commercial overpayment on Nov web order: EXCLUDED from RF!
        await InsertRefundAsync(conn, novWebOrderId, null, RefundKind.Overpayment, RefundMethod.BankTransfer, 250_000L, 0L, Utc(2026, 11, 12, 4, 0), app.OwnerId);

        // --- RETURN RESTOCK MOVEMENTS (GAP-P4-01 & G16) ---
        // C2 for octOrderId (phone / referral): return_receive_goods:* -> +400_000 reduces COGS!
        await InsertMovementAsync(conn, variantB, "return_restock", 1, 400_000L, "return", octReturnId,
            ReturnInventoryMarkers.ReceiveGoods(octReturnId), Utc(2026, 11, 18, 3, 0), app.OwnerId);
        // GAP-P4-01 replacement_returned:* -> MUST NOT enter C2!
        var repReturnId = await InsertReturnRequestAsync(conn, "DT-261112-011", novWebOrderId, "approved", "replacement", app.OwnerId);
        var repShipId = await InsertShipmentAsync(conn, novWebOrderId, ShipmentPurpose.Replacement, repReturnId, ShipmentStatus.Returned, 20_000L, 10_000L, Utc(2026, 11, 12, 3, 0));
        await InsertMovementAsync(conn, variantA, "return_restock", 1, 350_000L, "return", repReturnId,
            ReturnInventoryMarkers.ReplacementReturned(repShipId), Utc(2026, 11, 16, 3, 0), app.OwnerId);
        // G16 failed order restock (ref_type='order') -> MUST NOT enter C2!
        await InsertMovementAsync(conn, variantA, "return_restock", 1, 500_000L, "order", novWebOrderId,
            "Khách từ chối nhận", Utc(2026, 11, 11, 3, 0), app.OwnerId);

        // Shipment missing shipping_cost_vnd -> triggers BR-FIN-03 completeness warning ("Lãi chưa chính xác")!
        await InsertShipmentAsync(conn, novWebOrderId, ShipmentPurpose.Order, null, ShipmentStatus.Delivered, shippingCostVnd: null, returnCostVnd: null, Utc(2026, 11, 2, 3, 0));

        // --- MARKETING EXPENSES (GAP-P4-05) ---
        // web: mapped in sales_channel ONLY; unmapped in acquisition_source
        await InsertExpenseAsync(conn, "marketing", 200_000L, new DateOnly(2026, 11, 3), "web", "SEO web tháng 11", app.OwnerId);
        // facebook: mapped in BOTH (0 orders -> marketing-only row with negative profitAfterMarketingVnd!)
        await InsertExpenseAsync(conn, "marketing", 350_000L, new DateOnly(2026, 11, 5), "facebook", "Ads FB tháng 11", app.OwnerId);
        // google_ads: unmapped in sales_channel; mapped in acquisition_source
        await InsertExpenseAsync(conn, "marketing", 450_000L, new DateOnly(2026, 11, 6), "google_ads", "Ads Google tháng 11", app.OwnerId);
        // offline: unmapped in sales_channel; mapped in acquisition_source (0 orders -> marketing-only row!)
        await InsertExpenseAsync(conn, "marketing", 120_000L, new DateOnly(2026, 11, 7), "offline", "Tờ rơi hội chợ", app.OwnerId);
        // sms + email: unmapped in BOTH
        await InsertExpenseAsync(conn, "marketing", 80_000L, new DateOnly(2026, 11, 8), "sms", "SMS chăm sóc", app.OwnerId);
        await InsertExpenseAsync(conn, "marketing", 60_000L, new DateOnly(2026, 11, 9), "email", "Email bản tin", app.OwnerId);
        // Non-marketing expense (fixed) -> MUST NOT enter marketing in channels!
        await InsertExpenseAsync(conn, "fixed", 1_000_000L, new DateOnly(2026, 11, 1), null, "Thuê mặt bằng", app.OwnerId);
        // Out-of-period marketing expense (Dec 1) -> EXCLUDED!
        await InsertExpenseAsync(conn, "marketing", 9_000_000L, new DateOnly(2026, 12, 1), "facebook", "Ads tháng 12", app.OwnerId);

        // Fetch P&L, channels(by=sales_channel), and channels(by=acquisition_source) for [2026-11-01, 2026-12-01).
        using var pnlResp = await app.Client.GetAsync($"{PnlUrl}?from=2026-11-01&to=2026-12-01");
        using var salesResp = await app.Client.GetAsync($"{ChannelsUrl}?from=2026-11-01&to=2026-12-01&by=sales_channel");
        using var sourceResp = await app.Client.GetAsync($"{ChannelsUrl}?from=2026-11-01&to=2026-12-01&by=acquisition_source");

        Assert.Equal(HttpStatusCode.OK, pnlResp.StatusCode);
        Assert.Equal(HttpStatusCode.OK, salesResp.StatusCode);
        Assert.Equal(HttpStatusCode.OK, sourceResp.StatusCode);

        var pnl = (await pnlResp.Content.ReadFromJsonAsync<PnlReportView>(WebJson))!;
        var sales = (await salesResp.Content.ReadFromJsonAsync<ChannelReportView>(WebJson))!;
        var source = (await sourceResp.Content.ReadFromJsonAsync<ChannelReportView>(WebJson))!;

        // AC-P4-03: 100% parity with P&L for BOTH dimensions (never summing the two tables together).
        foreach (var report in new[] { sales, source })
        {
            Assert.Equal(pnl.DeliveredOrdersCount, report.Totals.DeliveredOrdersCount);
            Assert.Equal(pnl.GrossMerchandiseVnd, report.Totals.GrossMerchandiseVnd);
            Assert.Equal(pnl.ShippingFeeRevenueVnd, report.Totals.ShippingFeeRevenueVnd);
            Assert.Equal(pnl.RefundsVnd, report.Totals.RefundsVnd);
            Assert.Equal(pnl.NetRevenueVnd, report.Totals.NetRevenueVnd);
            Assert.Equal(pnl.SoldCogsVnd, report.Totals.SoldCogsVnd);
            Assert.Equal(pnl.ReturnRestockCogsVnd, report.Totals.ReturnRestockCogsVnd);
            Assert.Equal(pnl.CogsVnd, report.Totals.CogsVnd);
            Assert.Equal(pnl.GrossProfitVnd, report.Totals.GrossProfitVnd);
            Assert.Equal(pnl.MarketingExpenseVnd, report.Totals.TotalMarketingExpenseVnd);
            Assert.Equal(report.Totals.NetRevenueVnd, report.Items.Sum(x => x.NetRevenueVnd));
            Assert.Equal(report.Totals.TotalMarketingExpenseVnd, report.Items.Sum(x => x.MarketingExpenseVnd) + report.UnmappedMarketingVnd);
            Assert.Equal(report.UnmappedMarketingVnd, report.UnmappedMarketingBreakdown.Sum(x => x.MarketingExpenseVnd));

            // BR-FIN-03 completeness block matches P&L and flags missing shipping cost!
            Assert.False(report.Completeness.IsComplete);
            Assert.Equal("Lãi chưa chính xác", report.Completeness.WarningMessage);
            Assert.Equal(pnl.Completeness.MissingShippingCostCount, report.Completeness.MissingShippingCostCount);
        }

        // Exact P&L / channel figures:
        // Total M = 200k + 350k + 450k + 120k + 80k + 60k = 1_260_000
        Assert.Equal(4_330_000L, pnl.NetRevenueVnd);
        Assert.Equal(2_100_000L, pnl.CogsVnd);
        Assert.Equal(2_230_000L, pnl.GrossProfitVnd);
        Assert.Equal(1_260_000L, pnl.MarketingExpenseVnd);

        // Verify sales_channel specific mapping:
        // Mapped M = web (200k) + facebook (350k) = 550_000
        // Unmapped M = google_ads (450k) + offline (120k) + sms (80k) + email (60k) = 710_000
        Assert.Equal(550_000L, sales.Totals.MappedMarketingExpenseVnd);
        Assert.Equal(710_000L, sales.UnmappedMarketingVnd);
        var salesWeb = Assert.Single(sales.Items, x => x.Key == "web");
        Assert.Equal(1L, salesWeb.DeliveredOrdersCount);
        Assert.Equal(2_750_000L, salesWeb.NetRevenueVnd); // 2_800_000 + 50_000 - 100_000
        Assert.Equal(1_600_000L, salesWeb.CogsVnd);
        Assert.Equal(1_150_000L, salesWeb.GrossProfitVnd);
        Assert.Equal(200_000L, salesWeb.MarketingExpenseVnd);
        Assert.Equal(950_000L, salesWeb.ProfitAfterMarketingVnd); // GP - M (excludes F and X!)

        var salesPhone = Assert.Single(sales.Items, x => x.Key == "phone");
        Assert.Equal(0L, salesPhone.DeliveredOrdersCount);
        Assert.Equal(-450_000L, salesPhone.NetRevenueVnd); // Prior-period refund preserved!
        Assert.Equal(-400_000L, salesPhone.CogsVnd);       // Prior-period C2 preserved!
        Assert.Equal(-50_000L, salesPhone.GrossProfitVnd);
        Assert.Equal(-50_000L, salesPhone.ProfitAfterMarketingVnd);

        var salesFacebook = Assert.Single(sales.Items, x => x.Key == "facebook");
        Assert.Equal(0L, salesFacebook.DeliveredOrdersCount);
        Assert.Equal(350_000L, salesFacebook.MarketingExpenseVnd);
        Assert.Equal(-350_000L, salesFacebook.ProfitAfterMarketingVnd);

        // Verify acquisition_source specific mapping + blank key grouped into "unknown":
        // Mapped M = google_ads (450k) + facebook (350k) + offline (120k) = 920_000
        // Unmapped M = web (200k) + sms (80k) + email (60k) = 340_000
        Assert.Equal(920_000L, source.Totals.MappedMarketingExpenseVnd);
        Assert.Equal(340_000L, source.UnmappedMarketingVnd);

        var srcUnknown = Assert.Single(source.Items, x => x.Key == "unknown");
        Assert.Equal(1L, srcUnknown.DeliveredOrdersCount);
        Assert.Equal(2_030_000L, srcUnknown.NetRevenueVnd);
        Assert.Equal(900_000L, srcUnknown.CogsVnd);
        Assert.Equal(1_130_000L, srcUnknown.GrossProfitVnd);

        var srcGoogleAds = Assert.Single(source.Items, x => x.Key == "google_ads");
        Assert.Equal(2_750_000L, srcGoogleAds.NetRevenueVnd);
        Assert.Equal(1_150_000L, srcGoogleAds.GrossProfitVnd);
        Assert.Equal(450_000L, srcGoogleAds.MarketingExpenseVnd);
        Assert.Equal(700_000L, srcGoogleAds.ProfitAfterMarketingVnd);

        // Verify includeBackfilled=true also reconciles 100% with P&L!
        using var pnlBfResp = await app.Client.GetAsync($"{PnlUrl}?from=2026-11-01&to=2026-12-01&includeBackfilled=true");
        using var salesBfResp = await app.Client.GetAsync($"{ChannelsUrl}?from=2026-11-01&to=2026-12-01&by=sales_channel&includeBackfilled=true");
        var pnlBf = (await pnlBfResp.Content.ReadFromJsonAsync<PnlReportView>(WebJson))!;
        var salesBf = (await salesBfResp.Content.ReadFromJsonAsync<ChannelReportView>(WebJson))!;
        Assert.Equal(pnlBf.NetRevenueVnd, salesBf.Totals.NetRevenueVnd);
        Assert.Equal(pnlBf.CogsVnd, salesBf.Totals.CogsVnd);
        Assert.Equal(3L, salesBf.Totals.DeliveredOrdersCount);
        var inPersonRow = Assert.Single(salesBf.Items, x => x.Key == "in_person");
        Assert.Equal(4_000_000L, inPersonRow.NetRevenueVnd);
    }

    [Fact]
    public async Task BrFin04GapP411CashflowPreventsCodDoubleCountIncludesAllRefundKindsAndSeparatesExpenses()
    {
        var clock = new FixedClock(new DateTimeOffset(2026, 11, 25, 3, 0, 0, TimeSpan.Zero));
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions { Clock = clock });
        await app.LoginAsync();

        await using var conn = new NpgsqlConnection(app.OwnerConnection);
        await conn.OpenAsync();

        var customerId = await InsertCustomerAsync(conn, "KH-P403-CF");

        var btOrderId = await InsertOrderAsync(
            conn, "TP2611010020", customerId, "web", "web", "direct",
            OrderStatus.Delivered, OrderPaymentMethod.BankTransfer, OrderPaymentStatus.Paid,
            3_000_000L, 0L, 50_000L, false,
            Utc(2026, 11, 1, 1, 0), Utc(2026, 11, 1, 2, 0), Utc(2026, 11, 2, 2, 0));

        var codSettledOrderId = await InsertOrderAsync(
            conn, "TP2611030020", customerId, "web", "web", "facebook",
            OrderStatus.Delivered, OrderPaymentMethod.Cod, OrderPaymentStatus.Paid,
            2_000_000L, 0L, 30_000L, false,
            Utc(2026, 11, 3, 1, 0), Utc(2026, 11, 3, 2, 0), Utc(2026, 11, 5, 2, 0));

        var codPendingOrderId = await InsertOrderAsync(
            conn, "TP2611100020", customerId, "admin", "zalo_personal", "zalo_personal",
            OrderStatus.Delivered, OrderPaymentMethod.Cod, OrderPaymentStatus.Unpaid,
            1_200_000L, 0L, 30_000L, false,
            Utc(2026, 11, 10, 1, 0), Utc(2026, 11, 10, 2, 0), Utc(2026, 11, 12, 2, 0));

        var cancelledOrderId = await InsertOrderAsync(
            conn, "TP2611060020", customerId, "web", "web", "direct",
            OrderStatus.Cancelled, OrderPaymentMethod.BankTransfer, OrderPaymentStatus.Refunded,
            600_000L, 0L, 20_000L, false,
            Utc(2026, 11, 6, 1, 0), null, null);

        // --- INFLOWS ---
        // 1. Confirmed bank_transfer at exact Nov VN start (2026-11-01 00:00 VN = 2026-10-31 17:00Z): IN (+3_050_000)
        await InsertPaymentAsync(conn, btOrderId, PaymentMethod.BankTransfer, 3_050_000L, PaymentRecordStatus.Confirmed,
            receivedAt: Utc(2026, 10, 31, 17, 0), codSettlementId: null, staffId: app.OwnerId);
        // 2. Confirmed cash in Nov: IN (+450_000)
        await InsertPaymentAsync(conn, btOrderId, PaymentMethod.Cash, 450_000L, PaymentRecordStatus.Confirmed,
            receivedAt: Utc(2026, 11, 5, 4, 0), codSettlementId: null, staffId: app.OwnerId);
        // 3. Voided bank_transfer with received_at IN Nov -> MUST BE EXCLUDED!
        await InsertPaymentAsync(conn, btOrderId, PaymentMethod.BankTransfer, 999_000L, PaymentRecordStatus.Voided,
            receivedAt: Utc(2026, 11, 6, 4, 0), codSettlementId: null, staffId: app.OwnerId);
        // 4. Out-of-period bank_transfer (Oct 31 23:30 VN = 16:30Z & Dec 01 00:00 VN = Nov 30 17:00Z) -> EXCLUDED!
        await InsertPaymentAsync(conn, btOrderId, PaymentMethod.BankTransfer, 777_000L, PaymentRecordStatus.Confirmed,
            receivedAt: Utc(2026, 10, 31, 16, 30), codSettlementId: null, staffId: app.OwnerId);
        await InsertPaymentAsync(conn, btOrderId, PaymentMethod.BankTransfer, 888_000L, PaymentRecordStatus.Confirmed,
            receivedAt: Utc(2026, 11, 30, 17, 0), codSettlementId: null, staffId: app.OwnerId);

        // 5. ANTI-DOUBLE-COUNT COD (BR-FIN-04 / GAP-P4-11):
        //    BOTH cod_settlements (gross=2_030_000, fee=22_000, net=2_008_000, settled_at IN Nov)
        //    AND confirmed sales.payments (method='cod', amount=2_030_000, received_at IN Nov) exist!
        //    ONLY cod_settlements.net_received_vnd (2_008_000) MUST enter cash inflow — ZERO double count!
        var novSettlementId = await InsertCodSettlementAsync(conn, 2_030_000L, 22_000L, Utc(2026, 11, 15, 6, 0), app.OwnerId);
        await InsertPaymentAsync(conn, codSettledOrderId, PaymentMethod.Cod, 2_030_000L, PaymentRecordStatus.Confirmed,
            receivedAt: Utc(2026, 11, 15, 6, 0), codSettlementId: novSettlementId, staffId: app.OwnerId);
        // Out-of-period COD settlement (Oct 31 23:59 VN = 16:59Z) -> EXCLUDED from Nov!
        await InsertCodSettlementAsync(conn, 1_000_000L, 15_000L, Utc(2026, 10, 31, 16, 59), app.OwnerId);

        // 6. Pending COD (live awaiting_settlement balance across periods): +1_230_000 (1 payment)
        await InsertPaymentAsync(conn, codPendingOrderId, PaymentMethod.Cod, 1_230_000L, PaymentRecordStatus.AwaitingSettlement,
            receivedAt: null, codSettlementId: null, staffId: app.OwnerId);

        // --- OUTFLOWS: ALL 4 O3b refund kinds ---
        var returnReqId = await InsertReturnRequestAsync(conn, "DT-261116-020", btOrderId, "resolved", "refund", app.OwnerId);
        await InsertRefundAsync(conn, btOrderId, null, RefundKind.Overpayment, RefundMethod.BankTransfer, 200_000L, 0L, Utc(2026, 11, 11, 4, 0), app.OwnerId);
        await InsertRefundAsync(conn, btOrderId, returnReqId, RefundKind.Return, RefundMethod.BankTransfer, 450_000L, 50_000L, Utc(2026, 11, 16, 4, 0), app.OwnerId);
        await InsertRefundAsync(conn, cancelledOrderId, null, RefundKind.Cancellation, RefundMethod.BankTransfer, 300_000L, 0L, Utc(2026, 11, 17, 4, 0), app.OwnerId);
        await InsertRefundAsync(conn, btOrderId, null, RefundKind.Adjustment, RefundMethod.Cash, 150_000L, 0L, Utc(2026, 11, 18, 4, 0), app.OwnerId);
        // Out-of-period refund (Dec 1 00:00 VN = Nov 30 17:00Z) -> EXCLUDED from Nov, included in Dec (negative net cashflow test)!
        await InsertRefundAsync(conn, btOrderId, null, RefundKind.Adjustment, RefundMethod.BankTransfer, 500_000L, 0L, Utc(2026, 11, 30, 17, 0), app.OwnerId);

        // --- EXPENSES (reference-only ExpensesInPeriodVnd, NEVER subtracted from NetCashflowVnd!) ---
        await InsertExpenseAsync(conn, "fixed", 1_000_000L, new DateOnly(2026, 11, 1), null, "Mặt bằng tháng 11", app.OwnerId);
        await InsertExpenseAsync(conn, "marketing", 600_000L, new DateOnly(2026, 11, 10), "facebook", "Ads tháng 11", app.OwnerId);
        await InsertExpenseAsync(conn, "fixed", 9_000_000L, new DateOnly(2026, 12, 1), null, "Mặt bằng tháng 12", app.OwnerId);

        // Query November [2026-11-01, 2026-12-01):
        //   BankTransferInflowVnd       = 3_050_000 (1)
        //   CashInflowVnd               =   450_000 (1)
        //   CodSettlementNetReceivedVnd = 2_008_000 (gross=2_030_000, fee=22_000, count=1; payments.method='cod' NOT counted!)
        //   TotalCashInflowVnd          = 5_508_000
        //   TotalCashOutflowVnd         = 200k + 450k + 300k + 150k = 1_100_000 (bt=950k, cash=150k, count=4)
        //   NetCashflowVnd              = 5_508_000 - 1_100_000 = 4_408_000 (NOT reduced by 1_600_000 expenses!)
        //   PendingCodAmountVnd         = 1_230_000 (1)
        //   ExpensesInPeriodVnd         = 1_600_000
        using (var novResp = await app.Client.GetAsync($"{CashflowUrl}?from=2026-11-01&to=2026-12-01"))
        {
            Assert.Equal(HttpStatusCode.OK, novResp.StatusCode);
            Assert.True(novResp.Headers.CacheControl?.NoStore);
            var cf = (await novResp.Content.ReadFromJsonAsync<CashflowReportView>(WebJson))!;

            Assert.Equal(3_050_000L, cf.BankTransferInflowVnd);
            Assert.Equal(1L, cf.BankTransferPaymentsCount);
            Assert.Equal(450_000L, cf.CashInflowVnd);
            Assert.Equal(1L, cf.CashPaymentsCount);
            Assert.Equal(2_030_000L, cf.CodSettlementGrossVnd);
            Assert.Equal(22_000L, cf.CodSettlementFeeVnd);
            Assert.Equal(2_008_000L, cf.CodSettlementNetReceivedVnd);
            Assert.Equal(1L, cf.CodSettlementsCount);
            Assert.Equal(5_508_000L, cf.TotalCashInflowVnd);
            Assert.Equal(1_100_000L, cf.TotalCashOutflowVnd);
            Assert.Equal(4_408_000L, cf.NetCashflowVnd);
            Assert.Equal(1_230_000L, cf.PendingCodAmountVnd);
            Assert.Equal(1L, cf.PendingCodPaymentsCount);
            Assert.Equal(1_600_000L, cf.ExpensesInPeriodVnd);

            Assert.Equal(950_000L, cf.RefundBreakdown.BankTransferVnd);
            Assert.Equal(150_000L, cf.RefundBreakdown.CashVnd);
            Assert.Equal(200_000L, cf.RefundBreakdown.OverpaymentVnd);
            Assert.Equal(450_000L, cf.RefundBreakdown.ReturnVnd);
            Assert.Equal(300_000L, cf.RefundBreakdown.CancellationVnd);
            Assert.Equal(150_000L, cf.RefundBreakdown.AdjustmentVnd);
            Assert.Equal(4L, cf.RefundBreakdown.RefundsCount);
        }

        // Verify October captures the 31/10 23:30 VN payment & 31/10 23:59 VN COD settlement!
        using (var octResp = await app.Client.GetAsync($"{CashflowUrl}?from=2026-10-01&to=2026-11-01"))
        {
            Assert.Equal(HttpStatusCode.OK, octResp.StatusCode);
            var oct = (await octResp.Content.ReadFromJsonAsync<CashflowReportView>(WebJson))!;
            Assert.Equal(777_000L, oct.BankTransferInflowVnd);
            Assert.Equal(985_000L, oct.CodSettlementNetReceivedVnd);
            Assert.Equal(1_762_000L, oct.TotalCashInflowVnd);
            Assert.Equal(0L, oct.TotalCashOutflowVnd);
            Assert.Equal(1_762_000L, oct.NetCashflowVnd);
            Assert.Equal(1_230_000L, oct.PendingCodAmountVnd); // Live pending COD balance
        }

        // Verify December captures the Dec 01 00:00 VN payment (888k) and refund (500k) -> +388k,
        // and January with an extra refund proves negative NetCashflowVnd is preserved without clamping!
        await InsertRefundAsync(conn, btOrderId, null, RefundKind.Adjustment, RefundMethod.BankTransfer, 400_000L, 0L, Utc(2027, 1, 5, 4, 0), app.OwnerId);
        using (var janResp = await app.Client.GetAsync($"{CashflowUrl}?from=2027-01-01&to=2027-02-01"))
        {
            Assert.Equal(HttpStatusCode.OK, janResp.StatusCode);
            var jan = (await janResp.Content.ReadFromJsonAsync<CashflowReportView>(WebJson))!;
            Assert.Equal(0L, jan.TotalCashInflowVnd);
            Assert.Equal(400_000L, jan.TotalCashOutflowVnd);
            Assert.Equal(-400_000L, jan.NetCashflowVnd); // Negative net cashflow preserved!
        }
    }

    private static DateTime Utc(int year, int month, int day, int hour, int minute) =>
        new(year, month, day, hour, minute, 0, DateTimeKind.Utc);

    private static async Task<Guid> InsertCustomerAsync(NpgsqlConnection conn, string code)
    {
        var id = Guid.CreateVersion7();
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO crm.customers (id, code, full_name, phone_e164, customer_group, is_vip, origin, acquisition_source, contact_status, search_text)
            VALUES (@id, @code, 'Khách P4-03', '+84912345679', 'retail', false, 'admin', 'other', 'active', @search)
            """, conn);
        cmd.Parameters.AddWithValue("id", id);
        cmd.Parameters.AddWithValue("code", code);
        cmd.Parameters.AddWithValue("search", code.ToLowerInvariant());
        await cmd.ExecuteNonQueryAsync();
        return id;
    }

    private static async Task<(Guid ProductId, Guid VariantA, Guid VariantB)> InsertCatalogPairAsync(NpgsqlConnection conn, string prefix)
    {
        var typeId = Guid.CreateVersion7();
        await using (var cmd = new NpgsqlCommand("""
            INSERT INTO catalog.product_types (id, code, name, sort_order, is_active)
            VALUES (@id, @code, @name, 1, true)
            """, conn))
        {
            cmd.Parameters.AddWithValue("id", typeId);
            cmd.Parameters.AddWithValue("code", $"type_{prefix.ToLowerInvariant()}");
            cmd.Parameters.AddWithValue("name", $"Loại {prefix}");
            await cmd.ExecuteNonQueryAsync();
        }

        var productId = Guid.CreateVersion7();
        await using (var cmd = new NpgsqlCommand("""
            INSERT INTO catalog.products (id, sku_base, product_type_id, slug, name, status, published_at, search_text)
            VALUES (@id, @sku, @tid, @slug, @name, 'active', now(), @slug)
            """, conn))
        {
            cmd.Parameters.AddWithValue("id", productId);
            cmd.Parameters.AddWithValue("sku", $"TRA-CHF-{Random.Shared.Next(1000, 9999)}");
            cmd.Parameters.AddWithValue("tid", typeId);
            cmd.Parameters.AddWithValue("slug", $"prod-{prefix.ToLowerInvariant()}");
            cmd.Parameters.AddWithValue("name", $"Ấm {prefix}");
            await cmd.ExecuteNonQueryAsync();
        }

        var variantA = await InsertVariantAsync(conn, productId, $"SKU-{prefix}-A", 1);
        var variantB = await InsertVariantAsync(conn, productId, $"SKU-{prefix}-B", 2);
        return (productId, variantA, variantB);
    }

    private static async Task<Guid> InsertVariantAsync(NpgsqlConnection conn, Guid productId, string sku, int position)
    {
        var id = Guid.CreateVersion7();
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO catalog.variants (id, product_id, sku, position, price_vnd, is_unique_piece, low_stock_threshold, status)
            VALUES (@id, @pid, @sku, @pos, 1000000, false, 0, 'active')
            """, conn);
        cmd.Parameters.AddWithValue("id", id);
        cmd.Parameters.AddWithValue("pid", productId);
        cmd.Parameters.AddWithValue("sku", sku);
        cmd.Parameters.AddWithValue("pos", position);
        await cmd.ExecuteNonQueryAsync();
        return id;
    }

    private static async Task<Guid> InsertOrderAsync(
        NpgsqlConnection conn,
        string code,
        Guid customerId,
        string origin,
        string salesChannel,
        string acquisitionSource,
        string status,
        string paymentMethod,
        string paymentStatus,
        long subtotalVnd,
        long discountVnd,
        long shippingFeeVnd,
        bool isBackfilled,
        DateTime placedAt,
        DateTime? shippedAt,
        DateTime? deliveredAt)
    {
        var id = Guid.CreateVersion7();
        var totalVnd = subtotalVnd - discountVnd + shippingFeeVnd;
        DateTime? paymentDueAt = origin == "web" && paymentMethod == OrderPaymentMethod.BankTransfer
            ? placedAt.AddHours(24)
            : null;
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO sales.orders (
                id, code, origin, sales_channel, customer_id, status, payment_method, payment_status, payment_due_at,
                contact_name, contact_phone, receiver_name, receiver_phone, province_code, province_name, ward_name, address_line,
                subtotal_vnd, discount_vnd, shipping_fee_vnd, total_vnd, acquisition_source, is_first_purchase,
                placed_at, shipped_at, delivered_at, cancelled_at, is_backfilled
            ) VALUES (
                @id, @code, @origin, @channel, @cid, @status, @pm, @ps, @dueAt,
                'Khách P4-03', '+84912345679', 'Khách P4-03', '+84912345679', '01', 'Hà Nội', 'Phúc Xá', '12 Kiểm Thử',
                @sub, @disc, @ship, @total, @source, false,
                @placed, @shipped, @delivered, @cancelled, @backfilled
            )
            """, conn);
        cmd.Parameters.AddWithValue("id", id);
        cmd.Parameters.AddWithValue("code", code);
        cmd.Parameters.AddWithValue("origin", origin);
        cmd.Parameters.AddWithValue("channel", salesChannel);
        cmd.Parameters.AddWithValue("cid", customerId);
        cmd.Parameters.AddWithValue("status", status);
        cmd.Parameters.AddWithValue("pm", paymentMethod);
        cmd.Parameters.AddWithValue("ps", paymentStatus);
        cmd.Parameters.AddWithValue("dueAt", (object?)paymentDueAt ?? DBNull.Value);
        cmd.Parameters.AddWithValue("sub", subtotalVnd);
        cmd.Parameters.AddWithValue("disc", discountVnd);
        cmd.Parameters.AddWithValue("ship", shippingFeeVnd);
        cmd.Parameters.AddWithValue("total", totalVnd);
        cmd.Parameters.AddWithValue("source", acquisitionSource);
        cmd.Parameters.AddWithValue("placed", placedAt);
        cmd.Parameters.AddWithValue("shipped", (object?)shippedAt ?? DBNull.Value);
        cmd.Parameters.AddWithValue("delivered", (object?)deliveredAt ?? DBNull.Value);
        cmd.Parameters.AddWithValue("cancelled", status == OrderStatus.Cancelled ? placedAt.AddHours(1) : (object)DBNull.Value);
        cmd.Parameters.AddWithValue("backfilled", isBackfilled);
        await cmd.ExecuteNonQueryAsync();
        return id;
    }

    private static async Task InsertOrderLineAsync(
        NpgsqlConnection conn,
        Guid orderId,
        Guid variantId,
        Guid productId,
        string sku,
        int quantity,
        long unitPriceVnd,
        long? unitCostVnd)
    {
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO sales.order_lines (
                id, order_id, variant_id, product_id, sku, product_name, quantity,
                list_price_vnd, unit_price_vnd, price_source, line_total_vnd, unit_cost_vnd
            ) VALUES (
                @id, @oid, @vid, @pid, @sku, 'Ấm Tử Sa', @qty,
                @price, @price, 'list', @total, @cost
            )
            """, conn);
        cmd.Parameters.AddWithValue("id", Guid.CreateVersion7());
        cmd.Parameters.AddWithValue("oid", orderId);
        cmd.Parameters.AddWithValue("vid", variantId);
        cmd.Parameters.AddWithValue("pid", productId);
        cmd.Parameters.AddWithValue("sku", sku);
        cmd.Parameters.AddWithValue("qty", quantity);
        cmd.Parameters.AddWithValue("price", unitPriceVnd);
        cmd.Parameters.AddWithValue("total", (long)quantity * unitPriceVnd);
        cmd.Parameters.AddWithValue("cost", (object?)unitCostVnd ?? DBNull.Value);
        await cmd.ExecuteNonQueryAsync();
    }

    private static async Task<Guid> InsertReturnRequestAsync(
        NpgsqlConnection conn,
        string code,
        Guid orderId,
        string status,
        string resolution,
        Guid staffId)
    {
        var id = Guid.CreateVersion7();
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO sales.return_requests (id, code, order_id, reason, description, status, resolution, requested_at, created_by)
            VALUES (@id, @code, @oid, 'defective', 'Kiểm thử đổi trả P4-03', @status, @res, now(), @staff)
            """, conn);
        cmd.Parameters.AddWithValue("id", id);
        cmd.Parameters.AddWithValue("code", code);
        cmd.Parameters.AddWithValue("oid", orderId);
        cmd.Parameters.AddWithValue("status", status);
        cmd.Parameters.AddWithValue("res", resolution);
        cmd.Parameters.AddWithValue("staff", staffId);
        await cmd.ExecuteNonQueryAsync();
        return id;
    }

    private static async Task InsertRefundAsync(
        NpgsqlConnection conn,
        Guid orderId,
        Guid? returnRequestId,
        string kind,
        string method,
        long amountVnd,
        long shippingAmountVnd,
        DateTime refundedAt,
        Guid staffId)
    {
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO sales.refunds (id, order_id, return_request_id, kind, amount_vnd, shipping_amount_vnd, method, reason, refunded_at, created_by)
            VALUES (@id, @oid, @rrid, @kind, @amount, @shipAmount, @method, 'Hoàn tiền P4-03', @at, @staff)
            """, conn);
        cmd.Parameters.AddWithValue("id", Guid.CreateVersion7());
        cmd.Parameters.AddWithValue("oid", orderId);
        cmd.Parameters.AddWithValue("rrid", (object?)returnRequestId ?? DBNull.Value);
        cmd.Parameters.AddWithValue("kind", kind);
        cmd.Parameters.AddWithValue("amount", amountVnd);
        cmd.Parameters.AddWithValue("shipAmount", shippingAmountVnd);
        cmd.Parameters.AddWithValue("method", method);
        cmd.Parameters.AddWithValue("at", refundedAt);
        cmd.Parameters.AddWithValue("staff", staffId);
        await cmd.ExecuteNonQueryAsync();
    }

    private static async Task<Guid> InsertShipmentAsync(
        NpgsqlConnection conn,
        Guid orderId,
        string purpose,
        Guid? returnRequestId,
        string status,
        long? shippingCostVnd,
        long? returnCostVnd,
        DateTime createdAt)
    {
        var id = Guid.CreateVersion7();
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO sales.shipments (
                id, order_id, purpose, return_request_id, provider, carrier_name, status,
                cod_amount_vnd, shipping_cost_vnd, return_cost_vnd, created_at
            ) VALUES (
                @id, @oid, @purpose, @rrid, 'manual', 'GHN', @status,
                0, @shipCost, @retCost, @createdAt
            )
            """, conn);
        cmd.Parameters.AddWithValue("id", id);
        cmd.Parameters.AddWithValue("oid", orderId);
        cmd.Parameters.AddWithValue("purpose", purpose);
        cmd.Parameters.AddWithValue("rrid", (object?)returnRequestId ?? DBNull.Value);
        cmd.Parameters.AddWithValue("status", status);
        cmd.Parameters.AddWithValue("shipCost", (object?)shippingCostVnd ?? DBNull.Value);
        cmd.Parameters.AddWithValue("retCost", (object?)returnCostVnd ?? DBNull.Value);
        cmd.Parameters.AddWithValue("createdAt", createdAt);
        await cmd.ExecuteNonQueryAsync();
        return id;
    }

    private static async Task<Guid> InsertCodSettlementAsync(
        NpgsqlConnection conn,
        long grossVnd,
        long feeVnd,
        DateTime settledAt,
        Guid staffId)
    {
        var id = Guid.CreateVersion7();
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO sales.cod_settlements (id, carrier_name, settled_at, gross_cod_vnd, fee_vnd, net_received_vnd, created_by)
            VALUES (@id, 'GHN', @settledAt, @gross, @fee, @net, @staff)
            """, conn);
        cmd.Parameters.AddWithValue("id", id);
        cmd.Parameters.AddWithValue("settledAt", settledAt);
        cmd.Parameters.AddWithValue("gross", grossVnd);
        cmd.Parameters.AddWithValue("fee", feeVnd);
        cmd.Parameters.AddWithValue("net", grossVnd - feeVnd);
        cmd.Parameters.AddWithValue("staff", staffId);
        await cmd.ExecuteNonQueryAsync();
        return id;
    }

    private static async Task InsertPaymentAsync(
        NpgsqlConnection conn,
        Guid orderId,
        string method,
        long amountVnd,
        string status,
        DateTime? receivedAt,
        Guid? codSettlementId,
        Guid staffId)
    {
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO sales.payments (id, order_id, method, provider, amount_vnd, status, received_at, cod_settlement_id, void_reason, created_by, confirmed_by, confirmed_at)
            VALUES (@id, @oid, @method, 'manual', @amount, @status, @receivedAt, @csid, @voidReason, @staff, @confirmedBy, @confirmedAt)
            """, conn);
        cmd.Parameters.AddWithValue("id", Guid.CreateVersion7());
        cmd.Parameters.AddWithValue("oid", orderId);
        cmd.Parameters.AddWithValue("method", method);
        cmd.Parameters.AddWithValue("amount", amountVnd);
        cmd.Parameters.AddWithValue("status", status);
        cmd.Parameters.AddWithValue("receivedAt", (object?)receivedAt ?? DBNull.Value);
        cmd.Parameters.AddWithValue("csid", (object?)codSettlementId ?? DBNull.Value);
        cmd.Parameters.AddWithValue("voidReason", status == PaymentRecordStatus.Voided ? "Hủy kiểm thử P4-03" : (object)DBNull.Value);
        cmd.Parameters.AddWithValue("staff", staffId);
        cmd.Parameters.AddWithValue("confirmedBy", status == PaymentRecordStatus.Confirmed ? staffId : (object)DBNull.Value);
        cmd.Parameters.AddWithValue("confirmedAt", status == PaymentRecordStatus.Confirmed ? (receivedAt ?? DateTime.UtcNow) : (object)DBNull.Value);
        await cmd.ExecuteNonQueryAsync();
    }

    private static async Task InsertMovementAsync(
        NpgsqlConnection conn,
        Guid variantId,
        string movementType,
        int quantity,
        long? unitCostVnd,
        string? refType,
        Guid? refId,
        string? reason,
        DateTime occurredAt,
        Guid staffId)
    {
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO inventory.stock_movements (
                id, variant_id, movement_type, quantity, unit_cost_vnd, on_hand_after,
                ref_type, ref_id, reason, actor_type, actor_id, occurred_at
            ) VALUES (
                @id, @vid, @type, @qty, @cost, 10,
                @refType, @refId, @reason, 'staff', @staff, @at
            )
            """, conn);
        cmd.Parameters.AddWithValue("id", Guid.CreateVersion7());
        cmd.Parameters.AddWithValue("vid", variantId);
        cmd.Parameters.AddWithValue("type", movementType);
        cmd.Parameters.AddWithValue("qty", quantity);
        cmd.Parameters.AddWithValue("cost", (object?)unitCostVnd ?? DBNull.Value);
        cmd.Parameters.AddWithValue("refType", (object?)refType ?? DBNull.Value);
        cmd.Parameters.AddWithValue("refId", (object?)refId ?? DBNull.Value);
        cmd.Parameters.AddWithValue("reason", (object?)reason ?? DBNull.Value);
        cmd.Parameters.AddWithValue("staff", staffId);
        cmd.Parameters.AddWithValue("at", occurredAt);
        await cmd.ExecuteNonQueryAsync();
    }

    private static async Task InsertExpenseAsync(
        NpgsqlConnection conn,
        string category,
        long amountVnd,
        DateOnly incurredOn,
        string? channel,
        string description,
        Guid staffId)
    {
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO finance.expenses (id, category, amount_vnd, incurred_on, channel, description, created_by)
            VALUES (@id, @cat, @amount, @incurredOn, @channel, @desc, @staff)
            """, conn);
        cmd.Parameters.AddWithValue("id", Guid.CreateVersion7());
        cmd.Parameters.AddWithValue("cat", category);
        cmd.Parameters.AddWithValue("amount", amountVnd);
        cmd.Parameters.AddWithValue("incurredOn", incurredOn);
        cmd.Parameters.AddWithValue("channel", (object?)channel ?? DBNull.Value);
        cmd.Parameters.AddWithValue("desc", description);
        cmd.Parameters.AddWithValue("staff", staffId);
        await cmd.ExecuteNonQueryAsync();
    }

    private sealed class FixedClock(DateTimeOffset utcNow) : IClock
    {
        public DateTimeOffset UtcNow => utcNow;
    }

    private sealed class HeaderPermissionAuthHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder) : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        private static readonly Guid SyntheticActorId = Guid.Parse("01960000-0000-7000-8000-000000004003");

        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            if (!Request.Headers.TryGetValue("X-Test-Permissions", out var headerValues))
                return Task.FromResult(AuthenticateResult.NoResult());

            var claims = new List<Claim>
            {
                new(ClaimTypes.NameIdentifier, SyntheticActorId.ToString("D")),
                new("staff_ready", "true")
            };

            var raw = headerValues.ToString();
            if (!string.IsNullOrWhiteSpace(raw) && !string.Equals(raw, "NONE", StringComparison.Ordinal))
            {
                foreach (var perm in raw.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
                    claims.Add(new Claim("permission", perm));
            }

            var principal = new ClaimsPrincipal(new ClaimsIdentity(claims, AdminSecurity.Scheme));
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(principal, AdminSecurity.Scheme)));
        }
    }
}
