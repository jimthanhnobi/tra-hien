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
using TeaPremium.Application.Reports;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Finance;
using TeaPremium.Domain.Orders;
using static TeaPremium.IntegrationTests.CustomersApiTests;

namespace TeaPremium.IntegrationTests;

public sealed class P402PnlReportApiTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private const string PnlUrl = "/api/v1/admin/reports/pnl";
    private const string DashboardUrl = "/api/v1/admin/dashboard";
    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    [Fact]
    public async Task TransportAndFailClosedAuthRequireBothFinanceReadAndCostsRead()
    {
        var clock = new FixedClock(new DateTimeOffset(2026, 11, 25, 3, 0, 0, TimeSpan.Zero));
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions { Clock = clock });
        await using (var db = app.OwnerContext())
            Assert.False(db.Database.HasPendingModelChanges());

        // Plain HTTP rejected with 400 https_required.
        using (var httpClient = app.Factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            BaseAddress = new("http://localhost"),
            AllowAutoRedirect = false
        }))
        {
            using var resp = await httpClient.GetAsync(PnlUrl);
            await AssertProblemAsync(resp, HttpStatusCode.BadRequest, "https_required");
        }

        // Anonymous rejected with 401 unauthenticated and Cache-Control: no-store.
        using (var anon = await app.Client.GetAsync(PnlUrl))
        {
            await AssertProblemAsync(anon, HttpStatusCode.Unauthorized, "unauthenticated");
            Assert.True(anon.Headers.CacheControl?.NoStore);
        }

        await app.LoginAsync();
        var salesEmail = await CreateStaffAsync(app, "sales");
        var contentEmail = await CreateStaffAsync(app, "content");

        // sales and content lack finance.read + costs.read -> 403 forbidden.
        foreach (var email in new[] { salesEmail, contentEmail })
        {
            using var staffClient = app.Factory.CreateClient(new WebApplicationFactoryClientOptions
            {
                BaseAddress = new("https://localhost"),
                AllowAutoRedirect = false
            });
            await LoginClientAsync(staffClient, email, StaffNewPassword);
            using var resp = await staffClient.GetAsync(PnlUrl);
            await AssertProblemAsync(resp, HttpStatusCode.Forbidden, "forbidden");
        }

        // Owner receives 200 OK with Cache-Control: no-store on empty DB and default VN month [2026-11-01, 2026-12-01).
        using (var ok = await app.Client.GetAsync(PnlUrl))
        {
            Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
            Assert.True(ok.Headers.CacheControl?.NoStore);
            var view = (await ok.Content.ReadFromJsonAsync<PnlReportView>(WebJson))!;
            Assert.Equal(new DateOnly(2026, 11, 1), view.FromDate);
            Assert.Equal(new DateOnly(2026, 12, 1), view.ToDate);
            Assert.False(view.IncludeBackfilled);
            Assert.Equal(0L, view.NetProfitVnd);
            Assert.True(view.Completeness.IsComplete);
            Assert.Null(view.Completeness.WarningMessage);
        }

        // Invalid period query strings -> 400 validation_failed.
        foreach (var badQuery in new[]
        {
            "?from=2026-11-01",
            "?to=2026-12-01",
            "?from=2026-11-01&to=2026-11-01",
            "?from=2026-12-01&to=2026-11-01",
            "?from=2026-01-01&to=2031-01-02",
            "?from=2026/11/01&to=2026/12/01"
        })
        {
            using var bad = await app.Client.GetAsync(PnlUrl + badQuery);
            await AssertProblemAsync(bad, HttpStatusCode.BadRequest, "validation_failed");
        }

        // Strict single-permission isolation (GAP-P4-07): requires BOTH finance.read AND costs.read.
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
            using var req = new HttpRequestMessage(HttpMethod.Get, PnlUrl);
            req.Headers.Add("X-Test-Permissions", insufficient);
            using var resp = await permApp.Client.SendAsync(req);
            await AssertProblemAsync(resp, HttpStatusCode.Forbidden, "forbidden");
        }

        using (var bothReq = new HttpRequestMessage(HttpMethod.Get, PnlUrl))
        {
            bothReq.Headers.Add("X-Test-Permissions", "finance.read,costs.read");
            using var resp = await permApp.Client.SendAsync(bothReq);
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
            Assert.True(resp.Headers.CacheControl?.NoStore);
        }
    }

    [Fact]
    public async Task NovemberFixtureMatchesHandComputedSpreadsheetVietnamBoundaryGapP401AndDashboardParity()
    {
        // Fixed instant: 2026-11-25 03:00:00Z == 2026-11-25 10:00:00+07:00 (VN November 2026).
        // Period [2026-11-01, 2026-12-01) VN == [2026-10-31T17:00:00Z, 2026-11-30T17:00:00Z).
        var clock = new FixedClock(new DateTimeOffset(2026, 11, 25, 3, 0, 0, TimeSpan.Zero));
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions { Clock = clock });
        await app.LoginAsync();

        await using var conn = new NpgsqlConnection(app.OwnerConnection);
        await conn.OpenAsync();

        var customerId = await InsertCustomerAsync(conn, "KH-P402-01");
        var (productId, variantA, variantB) = await InsertCatalogPairAsync(conn, "P402");

        // --- ORDERS ---
        // AC-P4-02 boundary: delivered 2026-10-31 23:30 VN (16:30Z) -> belongs to October, NOT November!
        var octBoundaryOrderId = await InsertOrderAsync(
            conn, "TP2610300001", customerId, OrderStatus.Delivered, OrderPaymentMethod.BankTransfer, OrderPaymentStatus.Paid,
            subtotalVnd: 1_500_000L, discountVnd: 100_000L, shippingFeeVnd: 40_000L, isBackfilled: false,
            placedAt: Utc(2026, 10, 30, 5, 0), shippedAt: Utc(2026, 10, 30, 6, 0), deliveredAt: Utc(2026, 10, 31, 16, 30));
        await InsertOrderLineAsync(conn, octBoundaryOrderId, variantA, productId, "SKU-P402-A", 1, 1_500_000L, 700_000L);

        // Nov Order 1: delivered EXACTLY 2026-11-01 00:00 VN (2026-10-31 17:00Z) -> IN November!
        // R1 += 3_000_000 - 200_000 = 2_800_000; S += 50_000; C1 += 2*600_000 + 1*400_000 = 1_600_000
        var novOrder1Id = await InsertOrderAsync(
            conn, "TP2610310001", customerId, OrderStatus.Delivered, OrderPaymentMethod.BankTransfer, OrderPaymentStatus.Paid,
            subtotalVnd: 3_000_000L, discountVnd: 200_000L, shippingFeeVnd: 50_000L, isBackfilled: false,
            placedAt: Utc(2026, 10, 31, 10, 0), shippedAt: Utc(2026, 10, 31, 12, 0), deliveredAt: Utc(2026, 10, 31, 17, 0));
        await InsertOrderLineAsync(conn, novOrder1Id, variantA, productId, "SKU-P402-A", 2, 1_000_000L, 600_000L);
        await InsertOrderLineAsync(conn, novOrder1Id, variantB, productId, "SKU-P402-B", 1, 1_000_000L, 400_000L);

        // Nov Order 2: COD delivered 2026-11-10 (settled in Nov).
        // R1 += 2_000_000; S += 30_000; C1 += 1*900_000 = 900_000
        var novOrder2Id = await InsertOrderAsync(
            conn, "TP2611080001", customerId, OrderStatus.Delivered, OrderPaymentMethod.Cod, OrderPaymentStatus.Paid,
            subtotalVnd: 2_000_000L, discountVnd: 0L, shippingFeeVnd: 30_000L, isBackfilled: false,
            placedAt: Utc(2026, 11, 8, 4, 0), shippedAt: Utc(2026, 11, 8, 5, 0), deliveredAt: Utc(2026, 11, 10, 4, 0));
        await InsertOrderLineAsync(conn, novOrder2Id, variantA, productId, "SKU-P402-A", 1, 2_000_000L, 900_000L);

        // Nov Order 3: Backfilled order delivered 2026-11-15 -> excluded when includeBackfilled=false, included when true!
        var novBackfillId = await InsertOrderAsync(
            conn, "TP2611150001", customerId, OrderStatus.Delivered, OrderPaymentMethod.BankTransfer, OrderPaymentStatus.Paid,
            subtotalVnd: 5_000_000L, discountVnd: 0L, shippingFeeVnd: 0L, isBackfilled: true,
            placedAt: Utc(2026, 11, 15, 1, 0), shippedAt: null, deliveredAt: Utc(2026, 11, 15, 2, 0));
        await InsertOrderLineAsync(conn, novBackfillId, variantA, productId, "SKU-P402-A", 1, 5_000_000L, 2_000_000L);

        // Dec boundary order: delivered EXACTLY 2026-12-01 00:00 VN (2026-11-30 17:00Z) -> NOT in November!
        var decBoundaryOrderId = await InsertOrderAsync(
            conn, "TP2611300001", customerId, OrderStatus.Delivered, OrderPaymentMethod.BankTransfer, OrderPaymentStatus.Paid,
            subtotalVnd: 9_000_000L, discountVnd: 0L, shippingFeeVnd: 50_000L, isBackfilled: false,
            placedAt: Utc(2026, 11, 30, 10, 0), shippedAt: Utc(2026, 11, 30, 11, 0), deliveredAt: Utc(2026, 11, 30, 17, 0));
        await InsertOrderLineAsync(conn, decBoundaryOrderId, variantA, productId, "SKU-P402-A", 1, 9_000_000L, 4_000_000L);

        // Failed order (never delivered) -> excluded from R1, S, C1, RF; its shipment cost still enters F!
        var failedOrderId = await InsertOrderAsync(
            conn, "TP2611070001", customerId, OrderStatus.DeliveryFailed, OrderPaymentMethod.BankTransfer, OrderPaymentStatus.Refunded,
            subtotalVnd: 800_000L, discountVnd: 0L, shippingFeeVnd: 30_000L, isBackfilled: false,
            placedAt: Utc(2026, 11, 7, 3, 0), shippedAt: Utc(2026, 11, 8, 3, 0), deliveredAt: null);
        await InsertOrderLineAsync(conn, failedOrderId, variantA, productId, "SKU-P402-A", 1, 800_000L, 400_000L);

        // --- REFUNDS (O3b) ---
        var returnRequestId = await InsertReturnRequestAsync(conn, "DT-261118-001", octBoundaryOrderId, "resolved", "refund", app.OwnerId);
        // Commercial return refund on Oct order, refunded in Nov: amount=450_000 (includes shipping_amount=50_000 -> NO double count!)
        await InsertRefundAsync(conn, octBoundaryOrderId, returnRequestId, RefundKind.Return, 450_000L, 50_000L, Utc(2026, 11, 18, 4, 0), app.OwnerId);
        // Commercial adjustment refund on Nov Order 1: amount=100_000 -> IN RF
        await InsertRefundAsync(conn, novOrder1Id, null, RefundKind.Adjustment, 100_000L, 0L, Utc(2026, 11, 20, 4, 0), app.OwnerId);
        // Non-commercial overpayment refund on Nov Order 1: EXCLUDED from RF!
        await InsertRefundAsync(conn, novOrder1Id, null, RefundKind.Overpayment, 250_000L, 0L, Utc(2026, 11, 12, 4, 0), app.OwnerId);
        // Non-commercial cancellation refund on never-delivered failedOrderId: EXCLUDED from RF!
        await InsertRefundAsync(conn, failedOrderId, null, RefundKind.Cancellation, 300_000L, 0L, Utc(2026, 11, 14, 4, 0), app.OwnerId);
        // Commercial adjustment on backfilled order -> excluded when includeBackfilled=false, included when true (+75_000)!
        await InsertRefundAsync(conn, novBackfillId, null, RefundKind.Adjustment, 75_000L, 0L, Utc(2026, 11, 19, 4, 0), app.OwnerId);

        // --- SHIPMENTS & COD SETTLEMENTS ---
        var repReturnId = await InsertReturnRequestAsync(conn, "DT-261112-002", novOrder1Id, "approved", "replacement", app.OwnerId);
        await InsertShipmentAsync(conn, novOrder1Id, ShipmentPurpose.Order, null, ShipmentStatus.Delivered, 35_000L, null, Utc(2026, 11, 2, 3, 0));
        await InsertShipmentAsync(conn, novOrder2Id, ShipmentPurpose.Order, null, ShipmentStatus.Delivered, 25_000L, null, Utc(2026, 11, 5, 3, 0));
        await InsertShipmentAsync(conn, failedOrderId, ShipmentPurpose.Order, null, ShipmentStatus.Returned, 30_000L, 15_000L, Utc(2026, 11, 8, 3, 0));
        // Cancelled shipment -> EXCLUDED from F and completeness!
        await InsertShipmentAsync(conn, novOrder2Id, ShipmentPurpose.Order, null, ShipmentStatus.Cancelled, 99_000L, 11_000L, Utc(2026, 11, 9, 3, 0));
        // Replacement shipment returned -> shippingCost + returnCost enter F!
        var repShipmentId = await InsertShipmentAsync(conn, novOrder1Id, ShipmentPurpose.Replacement, repReturnId, ShipmentStatus.Returned, 20_000L, 10_000L, Utc(2026, 11, 12, 3, 0));

        // COD settlements: 1 in Nov (fee=22_000), 1 in Oct (fee=99_000, Oct 31 23:59 VN = 16:59Z)
        var novSettlementId = await InsertCodSettlementAsync(conn, 2_030_000L, 22_000L, Utc(2026, 11, 15, 6, 0), app.OwnerId);
        await InsertPaymentAsync(conn, novOrder2Id, PaymentMethod.Cod, 2_030_000L, PaymentRecordStatus.Confirmed, novSettlementId, app.OwnerId);
        await InsertCodSettlementAsync(conn, 1_000_000L, 99_000L, Utc(2026, 10, 31, 16, 59), app.OwnerId);

        // --- INVENTORY MOVEMENTS (BR-FIN-02 + GAP-P4-01 + G16 + LIKE wildcard guard) ---
        // C2: return_receive_goods:* (qty +1, cost 400_000 -> C2 = +400_000)
        await InsertMovementAsync(conn, variantB, "return_restock", 1, 400_000L, "return", returnRequestId,
            ReturnInventoryMarkers.ReceiveGoods(returnRequestId), Utc(2026, 11, 18, 3, 0), app.OwnerId);
        // GAP-P4-01 F reversal: replacement_returned:* (qty +1, cost 350_000 -> NOT C2; reduces F by 350_000!)
        await InsertMovementAsync(conn, variantA, "return_restock", 1, 350_000L, "return", repReturnId,
            ReturnInventoryMarkers.ReplacementReturned(repShipmentId), Utc(2026, 11, 16, 3, 0), app.OwnerId);
        // G16 failed order shipment restock (ref_type = 'order'): EXCLUDED from BOTH C2 and F!
        await InsertMovementAsync(conn, variantA, "return_restock", 2, 500_000L, "order", failedOrderId,
            "Khách không nghe máy", Utc(2026, 11, 11, 3, 0), app.OwnerId);
        // Underscore wildcard guard: 'returnXreceiveXgoods:' MUST NOT match 'return_receive_goods:'!
        await InsertMovementAsync(conn, variantA, "return_restock", 1, 999_000L, "return", returnRequestId,
            $"returnXreceiveXgoods:{returnRequestId:D}", Utc(2026, 11, 18, 4, 0), app.OwnerId);
        // replacement_out (qty -2, cost 350_000 -> F += 700_000)
        await InsertMovementAsync(conn, variantA, "replacement_out", -2, 350_000L, "return", repReturnId,
            ReturnInventoryMarkers.ReplacementOut(repShipmentId), Utc(2026, 11, 12, 3, 5), app.OwnerId);
        // damage (qty -1, cost 180_000 -> F += 180_000)
        await InsertMovementAsync(conn, variantB, "damage", -1, 180_000L, "adjustment", null,
            "Vỡ nắp ấm trong kho", Utc(2026, 11, 13, 3, 0), app.OwnerId);
        // adjustment & stocktake (negative adds to F, positive subtracts from F: +200k - 100k + 150k - 50k = +200_000)
        await InsertMovementAsync(conn, variantA, "adjustment", -2, 100_000L, "adjustment", null, "Hao hụt kiểm kho", Utc(2026, 11, 14, 2, 0), app.OwnerId);
        await InsertMovementAsync(conn, variantA, "adjustment", 1, 100_000L, "adjustment", null, "Tìm thấy hàng dư", Utc(2026, 11, 14, 3, 0), app.OwnerId);
        await InsertMovementAsync(conn, variantB, "stocktake", -1, 150_000L, "stocktake", null, "Thiếu kiểm kê", Utc(2026, 11, 14, 4, 0), app.OwnerId);
        await InsertMovementAsync(conn, variantB, "stocktake", 1, 50_000L, "stocktake", null, "Thừa kiểm kê", Utc(2026, 11, 14, 5, 0), app.OwnerId);

        // --- EXPENSES (half-open [2026-11-01, 2026-12-01)) ---
        await InsertExpenseAsync(conn, "packaging", 80_000L, new DateOnly(2026, 11, 3), null, "Hộp gỗ", app.OwnerId);
        await InsertExpenseAsync(conn, "shipping_other", 40_000L, new DateOnly(2026, 11, 4), null, "Gửi xe ngoài", app.OwnerId);
        await InsertExpenseAsync(conn, "payment_fee", 15_000L, new DateOnly(2026, 11, 5), null, "Phí chuyển khoản", app.OwnerId);
        await InsertExpenseAsync(conn, "damage_other", 25_000L, new DateOnly(2026, 11, 6), null, "Vỡ hộp đóng gói", app.OwnerId);
        await InsertExpenseAsync(conn, "marketing", 500_000L, new DateOnly(2026, 11, 10), "facebook", "Chạy ads tháng 11", app.OwnerId);
        await InsertExpenseAsync(conn, "fixed", 1_000_000L, new DateOnly(2026, 11, 1), null, "Thuê cửa hàng", app.OwnerId);
        await InsertExpenseAsync(conn, "other", 120_000L, new DateOnly(2026, 11, 15), null, "Chi phí văn phòng", app.OwnerId);
        // Out-of-period boundary expenses: Oct 31 & Dec 01 -> EXCLUDED from Nov!
        await InsertExpenseAsync(conn, "other", 8_000_000L, new DateOnly(2026, 10, 31), null, "Chi phí tháng 10", app.OwnerId);
        await InsertExpenseAsync(conn, "fixed", 9_000_000L, new DateOnly(2026, 12, 1), null, "Chi phí tháng 12", app.OwnerId);

        // =========================================================================
        // HAND-COMPUTED NOVEMBER 2026 SPREADSHEET (AC-P4-01, includeBackfilled=false)
        //   DeliveredOrdersCount = 2 (NOV1 + NOV2)
        //   R1   = (3_000_000 - 200_000) + 2_000_000                =  4_800_000
        //   S    = 50_000 + 30_000                                   =     80_000
        //   RF   = 450_000 (return on Oct order) + 100_000 (adj)     =    550_000
        //   NR   = 4_800_000 + 80_000 - 550_000                      =  4_330_000
        //   C1   = (2*600_000 + 1*400_000) + (1*900_000)             =  2_500_000
        //   C2   = 1*400_000 (ONLY return_receive_goods:*)           =    400_000
        //   COGS = 2_500_000 - 400_000                               =  2_100_000
        //   GP   = 4_330_000 - 2_100_000                             =  2_230_000
        //   F    = 110_000 (ship) + 25_000 (ret) + 22_000 (cod fee)
        //        + (700_000 - 350_000) (rep_out - rep_returned)
        //        + 180_000 (damage) + 200_000 (adj/stocktake net)
        //        + 160_000 (packaging+ship_other+pay_fee+dmg_other)  =  1_047_000
        //   CM1  = 2_230_000 - 1_047_000                             =  1_183_000
        //   M    = 500_000                                           =    500_000
        //   CM2  = 1_183_000 - 500_000                               =    683_000
        //   X    = 1_000_000 + 120_000                               =  1_120_000
        //   NP   = 683_000 - 1_120_000                               =   -437_000
        // =========================================================================

        using (var novResp = await app.Client.GetAsync($"{PnlUrl}?from=2026-11-01&to=2026-12-01"))
        {
            Assert.Equal(HttpStatusCode.OK, novResp.StatusCode);
            var pnl = (await novResp.Content.ReadFromJsonAsync<PnlReportView>(WebJson))!;

            Assert.Equal(new DateOnly(2026, 11, 1), pnl.FromDate);
            Assert.Equal(new DateOnly(2026, 12, 1), pnl.ToDate);
            Assert.False(pnl.IncludeBackfilled);
            Assert.Equal(2L, pnl.DeliveredOrdersCount);
            Assert.Equal(4_800_000L, pnl.GrossMerchandiseVnd);
            Assert.Equal(80_000L, pnl.ShippingFeeRevenueVnd);
            Assert.Equal(550_000L, pnl.RefundsVnd);
            Assert.Equal(4_330_000L, pnl.NetRevenueVnd);
            Assert.Equal(2_500_000L, pnl.SoldCogsVnd);
            Assert.Equal(400_000L, pnl.ReturnRestockCogsVnd);
            Assert.Equal(2_100_000L, pnl.CogsVnd);
            Assert.Equal(2_230_000L, pnl.GrossProfitVnd);
            Assert.Equal(1_047_000L, pnl.OperatingCostVnd);
            Assert.Equal(1_183_000L, pnl.ContributionMargin1Vnd);
            Assert.Equal(500_000L, pnl.MarketingExpenseVnd);
            Assert.Equal(683_000L, pnl.ContributionMargin2Vnd);
            Assert.Equal(1_120_000L, pnl.FixedAndOtherExpenseVnd);
            Assert.Equal(-437_000L, pnl.NetProfitVnd);

            Assert.Equal(110_000L, pnl.OperatingCostBreakdown.ShipmentShippingCostVnd);
            Assert.Equal(25_000L, pnl.OperatingCostBreakdown.ShipmentReturnCostVnd);
            Assert.Equal(22_000L, pnl.OperatingCostBreakdown.CodSettlementFeesVnd);
            Assert.Equal(700_000L, pnl.OperatingCostBreakdown.ReplacementOutCostVnd);
            Assert.Equal(350_000L, pnl.OperatingCostBreakdown.ReplacementReturnedCostVnd);
            Assert.Equal(180_000L, pnl.OperatingCostBreakdown.DamageMovementCostVnd);
            Assert.Equal(200_000L, pnl.OperatingCostBreakdown.AdjustmentStocktakeNetCostVnd);
            Assert.Equal(160_000L, pnl.OperatingCostBreakdown.OperatingExpensesVnd);

            Assert.True(pnl.Completeness.IsComplete);
            Assert.Null(pnl.Completeness.WarningMessage);
            Assert.Empty(pnl.Completeness.Warnings);
            Assert.Equal(0L, pnl.Completeness.MissingOrderLineCostCount);
            Assert.Equal(0L, pnl.Completeness.MissingMovementCostCount);
            Assert.Equal(0L, pnl.Completeness.MissingShippingCostCount);
            Assert.Equal(0L, pnl.Completeness.UnsettledCodOrdersCount);
            Assert.Equal(0L, pnl.Completeness.StaleShippingOrdersCount);
            Assert.Equal(0L, pnl.Completeness.UnreturnedFailedShipmentsCount);
        }

        // Verify 100% BR-FIN-01 / O3b parity with GET /api/v1/admin/dashboard (P2-16) for current VN month!
        using (var defaultPnlResp = await app.Client.GetAsync(PnlUrl))
        using (var dashResp = await app.Client.GetAsync(DashboardUrl))
        {
            Assert.Equal(HttpStatusCode.OK, defaultPnlResp.StatusCode);
            Assert.Equal(HttpStatusCode.OK, dashResp.StatusCode);
            var pnl = (await defaultPnlResp.Content.ReadFromJsonAsync<PnlReportView>(WebJson))!;
            var dash = (await dashResp.Content.ReadFromJsonAsync<DashboardView>(WebJson))!;
            Assert.NotNull(dash.MonthlyRevenue);
            Assert.Equal(dash.MonthlyRevenue!.DeliveredOrdersCount, pnl.DeliveredOrdersCount);
            Assert.Equal(dash.MonthlyRevenue.GrossMerchandiseVnd, pnl.GrossMerchandiseVnd);
            Assert.Equal(dash.MonthlyRevenue.ShippingFeeVnd, pnl.ShippingFeeRevenueVnd);
            Assert.Equal(dash.MonthlyRevenue.RefundsVnd, pnl.RefundsVnd);
            Assert.Equal(dash.MonthlyRevenue.NetRevenueVnd, pnl.NetRevenueVnd);
        }

        // Verify includeBackfilled=true includes novBackfillId (+5_000_000 R1, +75_000 RF, +2_000_000 C1 -> +2_925_000 NP).
        using (var bfResp = await app.Client.GetAsync($"{PnlUrl}?from=2026-11-01&to=2026-12-01&includeBackfilled=true"))
        {
            Assert.Equal(HttpStatusCode.OK, bfResp.StatusCode);
            var pnl = (await bfResp.Content.ReadFromJsonAsync<PnlReportView>(WebJson))!;
            Assert.True(pnl.IncludeBackfilled);
            Assert.Equal(3L, pnl.DeliveredOrdersCount);
            Assert.Equal(9_800_000L, pnl.GrossMerchandiseVnd);
            Assert.Equal(625_000L, pnl.RefundsVnd);
            Assert.Equal(9_255_000L, pnl.NetRevenueVnd);
            Assert.Equal(4_500_000L, pnl.SoldCogsVnd);
            Assert.Equal(4_100_000L, pnl.CogsVnd);
            Assert.Equal(5_155_000L, pnl.GrossProfitVnd);
            Assert.Equal(2_488_000L, pnl.NetProfitVnd);
        }

        // AC-P4-02: October query [2026-10-01, 2026-11-01) captures the order delivered 31/10 23:30 VN!
        using (var octResp = await app.Client.GetAsync($"{PnlUrl}?from=2026-10-01&to=2026-11-01"))
        {
            Assert.Equal(HttpStatusCode.OK, octResp.StatusCode);
            var oct = (await octResp.Content.ReadFromJsonAsync<PnlReportView>(WebJson))!;
            Assert.Equal(1L, oct.DeliveredOrdersCount);
            Assert.Equal(1_400_000L, oct.GrossMerchandiseVnd);
            Assert.Equal(40_000L, oct.ShippingFeeRevenueVnd);
            Assert.Equal(0L, oct.RefundsVnd);
            Assert.Equal(700_000L, oct.SoldCogsVnd);
            Assert.Equal(99_000L, oct.OperatingCostVnd); // Oct COD settlement fee
            Assert.Equal(8_000_000L, oct.FixedAndOtherExpenseVnd);
        }
    }

    [Fact]
    public async Task NegativeCogsAndNegativeOperatingCostArePreservedWithoutClamping()
    {
        var clock = new FixedClock(new DateTimeOffset(2026, 12, 15, 3, 0, 0, TimeSpan.Zero));
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions { Clock = clock });
        await app.LoginAsync();

        await using var conn = new NpgsqlConnection(app.OwnerConnection);
        await conn.OpenAsync();

        var customerId = await InsertCustomerAsync(conn, "KH-P402-NEG");
        var (productId, variantId, _) = await InsertCatalogPairAsync(conn, "P402NEG");

        // Order delivered in November (prior period).
        var priorOrderId = await InsertOrderAsync(
            conn, "TP2611200001", customerId, OrderStatus.Delivered, OrderPaymentMethod.BankTransfer, OrderPaymentStatus.Paid,
            subtotalVnd: 1_000_000L, discountVnd: 0L, shippingFeeVnd: 0L, isBackfilled: false,
            placedAt: Utc(2026, 11, 20, 3, 0), shippedAt: Utc(2026, 11, 20, 4, 0), deliveredAt: Utc(2026, 11, 22, 3, 0));
        await InsertOrderLineAsync(conn, priorOrderId, variantId, productId, "SKU-P402NEG-A", 1, 1_000_000L, 600_000L);

        var retId = await InsertReturnRequestAsync(conn, "DT-261202-001", priorOrderId, "resolved", "refund", app.OwnerId);
        var repRetId = await InsertReturnRequestAsync(conn, "DT-261202-002", priorOrderId, "approved", "replacement", app.OwnerId);
        var repShipmentId = await InsertShipmentAsync(conn, priorOrderId, ShipmentPurpose.Replacement, repRetId, ShipmentStatus.Returned, 20_000L, null, Utc(2026, 12, 2, 3, 0));

        // In December (0 sales -> C1 = 0):
        //   - return_receive_goods:* restocks 600_000 -> C2 = 600_000 -> COGS = 0 - 600_000 = -600_000!
        //   - replacement_returned:* reverses 350_000 -> F = 20_000 - 350_000 = -330_000!
        await InsertMovementAsync(conn, variantId, "return_restock", 1, 600_000L, "return", retId,
            ReturnInventoryMarkers.ReceiveGoods(retId), Utc(2026, 12, 3, 3, 0), app.OwnerId);
        await InsertMovementAsync(conn, variantId, "return_restock", 1, 350_000L, "return", repRetId,
            ReturnInventoryMarkers.ReplacementReturned(repShipmentId), Utc(2026, 12, 4, 3, 0), app.OwnerId);

        using var resp = await app.Client.GetAsync($"{PnlUrl}?from=2026-12-01&to=2027-01-01");
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        var pnl = (await resp.Content.ReadFromJsonAsync<PnlReportView>(WebJson))!;

        Assert.Equal(0L, pnl.SoldCogsVnd);
        Assert.Equal(600_000L, pnl.ReturnRestockCogsVnd);
        Assert.Equal(-600_000L, pnl.CogsVnd);              // Negative COGS preserved!
        Assert.Equal(600_000L, pnl.GrossProfitVnd);        // GP = 0 - (-600_000) = +600_000
        Assert.Equal(-330_000L, pnl.OperatingCostVnd);     // Negative F preserved!
        Assert.Equal(930_000L, pnl.ContributionMargin1Vnd);// CM1 = 600_000 - (-330_000) = +930_000
        Assert.Equal(930_000L, pnl.NetProfitVnd);
    }

    [Fact]
    public async Task CompletenessFlagsEveryCoreConditionAndSupplementaryG16Warning()
    {
        var nowUtc = new DateTimeOffset(2026, 11, 25, 3, 0, 0, TimeSpan.Zero);
        var clock = new FixedClock(nowUtc);
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions { Clock = clock });
        await app.LoginAsync();

        await using var conn = new NpgsqlConnection(app.OwnerConnection);
        await conn.OpenAsync();

        var customerId = await InsertCustomerAsync(conn, "KH-P402-COMP");
        var (productId, variantId, _) = await InsertCatalogPairAsync(conn, "P402CMP");

        // 1. Supplementary G16 only: 1 failed shipment WITH shipping_cost_vnd set (not yet returned).
        var failedOrderId = await InsertOrderAsync(
            conn, "TP2611050001", customerId, OrderStatus.DeliveryFailed, OrderPaymentMethod.Cod, OrderPaymentStatus.Unpaid,
            subtotalVnd: 500_000L, discountVnd: 0L, shippingFeeVnd: 20_000L, isBackfilled: false,
            placedAt: Utc(2026, 11, 5, 3, 0), shippedAt: Utc(2026, 11, 6, 3, 0), deliveredAt: null);
        await InsertShipmentAsync(conn, failedOrderId, ShipmentPurpose.Order, null, ShipmentStatus.Failed, 30_000L, null, Utc(2026, 11, 6, 3, 0));

        // Cancelled shipment with shipping_cost_vnd = NULL MUST be excluded from missingShippingCostCount!
        await InsertShipmentAsync(conn, failedOrderId, ShipmentPurpose.Order, null, ShipmentStatus.Cancelled, null, null, Utc(2026, 11, 7, 3, 0));

        // Sale movement with unit_cost_vnd = NULL MUST NOT be counted in missingMovementCostCount!
        await InsertMovementAsync(conn, variantId, "sale", -1, null, "order", failedOrderId, null, Utc(2026, 11, 6, 3, 0), app.OwnerId);

        using (var supResp = await app.Client.GetAsync($"{PnlUrl}?from=2026-11-01&to=2026-12-01"))
        {
            Assert.Equal(HttpStatusCode.OK, supResp.StatusCode);
            var pnl = (await supResp.Content.ReadFromJsonAsync<PnlReportView>(WebJson))!;
            Assert.True(pnl.Completeness.IsComplete);
            Assert.Null(pnl.Completeness.WarningMessage);
            Assert.Equal(0L, pnl.Completeness.MissingShippingCostCount);
            Assert.Equal(0L, pnl.Completeness.MissingMovementCostCount);
            Assert.Equal(1L, pnl.Completeness.UnreturnedFailedShipmentsCount);
            Assert.Equal([PnlCalculator.UnreturnedFailedShipmentsWarning], pnl.Completeness.Warnings);
        }

        // 2. AC-P4-04: add 1 non-cancelled shipment missing shipping_cost_vnd -> isComplete = false + "Lãi chưa chính xác"!
        var deliveredCodOrderId = await InsertOrderAsync(
            conn, "TP2611100001", customerId, OrderStatus.Delivered, OrderPaymentMethod.Cod, OrderPaymentStatus.Paid,
            subtotalVnd: 1_000_000L, discountVnd: 0L, shippingFeeVnd: 30_000L, isBackfilled: false,
            placedAt: Utc(2026, 11, 10, 3, 0), shippedAt: Utc(2026, 11, 11, 3, 0), deliveredAt: Utc(2026, 11, 12, 3, 0));
        await InsertShipmentAsync(conn, deliveredCodOrderId, ShipmentPurpose.Order, null, ShipmentStatus.Delivered, null, null, Utc(2026, 11, 11, 3, 0));

        using (var acP404Resp = await app.Client.GetAsync($"{PnlUrl}?from=2026-11-01&to=2026-12-01"))
        {
            Assert.Equal(HttpStatusCode.OK, acP404Resp.StatusCode);
            var pnl = (await acP404Resp.Content.ReadFromJsonAsync<PnlReportView>(WebJson))!;
            Assert.False(pnl.Completeness.IsComplete);
            Assert.Equal("Lãi chưa chính xác", pnl.Completeness.WarningMessage);
            Assert.Contains("Lãi chưa chính xác", pnl.Completeness.Warnings);
            Assert.Equal(1L, pnl.Completeness.MissingShippingCostCount);
        }

        // 3. Trigger the remaining 4 core counts + verify exact 10-day stale shipping boundary!
        //    - Missing order_line.unit_cost_vnd (1 line)
        await InsertOrderLineAsync(conn, deliveredCodOrderId, variantId, productId, "SKU-P402CMP-A", 1, 1_000_000L, unitCostVnd: null);
        //    - Missing P&L movement unit_cost_vnd (1 damage movement)
        await InsertMovementAsync(conn, variantId, "damage", -1, null, "adjustment", null, "Thiếu giá vốn hỏng", Utc(2026, 11, 13, 3, 0), app.OwnerId);
        //    - Unsettled COD order delivered in period (1 order)
        await InsertPaymentAsync(conn, deliveredCodOrderId, PaymentMethod.Cod, 1_030_000L, PaymentRecordStatus.AwaitingSettlement, null, app.OwnerId);
        //    - Stale shipping order boundary:
        //        * shipped EXACTLY 10 days ago (nowUtc - 10d) -> NOT stale!
        await InsertOrderAsync(
            conn, "TP2611140001", customerId, OrderStatus.Shipping, OrderPaymentMethod.Cod, OrderPaymentStatus.Unpaid,
            subtotalVnd: 300_000L, discountVnd: 0L, shippingFeeVnd: 20_000L, isBackfilled: false,
            placedAt: Utc(2026, 11, 14, 3, 0), shippedAt: nowUtc.UtcDateTime.AddDays(-10), deliveredAt: null);
        //        * shipped 10 days + 1 second ago AND placed_at < toUtc -> STALE (count = 1)!
        await InsertOrderAsync(
            conn, "TP2611140002", customerId, OrderStatus.Shipping, OrderPaymentMethod.Cod, OrderPaymentStatus.Unpaid,
            subtotalVnd: 300_000L, discountVnd: 0L, shippingFeeVnd: 20_000L, isBackfilled: false,
            placedAt: Utc(2026, 11, 14, 2, 0), shippedAt: nowUtc.UtcDateTime.AddDays(-10).AddSeconds(-1), deliveredAt: null);

        using (var allResp = await app.Client.GetAsync($"{PnlUrl}?from=2026-11-01&to=2026-12-01"))
        {
            Assert.Equal(HttpStatusCode.OK, allResp.StatusCode);
            var pnl = (await allResp.Content.ReadFromJsonAsync<PnlReportView>(WebJson))!;
            Assert.False(pnl.Completeness.IsComplete);
            Assert.Equal("Lãi chưa chính xác", pnl.Completeness.WarningMessage);
            Assert.Equal(1L, pnl.Completeness.MissingOrderLineCostCount);
            Assert.Equal(1L, pnl.Completeness.MissingMovementCostCount);
            Assert.Equal(1L, pnl.Completeness.MissingShippingCostCount);
            Assert.Equal(1L, pnl.Completeness.UnsettledCodOrdersCount);
            Assert.Equal(1L, pnl.Completeness.StaleShippingOrdersCount);
            Assert.Equal(1L, pnl.Completeness.UnreturnedFailedShipmentsCount);
        }

        // Verify placed_at < toUtc excludes November stale order when querying October [2026-10-01, 2026-11-01)!
        using (var octResp = await app.Client.GetAsync($"{PnlUrl}?from=2026-10-01&to=2026-11-01"))
        {
            Assert.Equal(HttpStatusCode.OK, octResp.StatusCode);
            var oct = (await octResp.Content.ReadFromJsonAsync<PnlReportView>(WebJson))!;
            Assert.True(oct.Completeness.IsComplete);
            Assert.Equal(0L, oct.Completeness.StaleShippingOrdersCount);
        }
    }

    private static DateTime Utc(int year, int month, int day, int hour, int minute) =>
        new(year, month, day, hour, minute, 0, DateTimeKind.Utc);

    private static async Task<Guid> InsertCustomerAsync(NpgsqlConnection conn, string code)
    {
        var id = Guid.CreateVersion7();
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO crm.customers (id, code, full_name, phone_e164, customer_group, is_vip, origin, acquisition_source, contact_status, search_text)
            VALUES (@id, @code, 'Khách P4-02', '+84912345678', 'retail', false, 'admin', 'other', 'active', @search)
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
            cmd.Parameters.AddWithValue("sku", $"TRA-PNL-{Random.Shared.Next(1000, 9999)}");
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
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO sales.orders (
                id, code, origin, sales_channel, customer_id, status, payment_method, payment_status,
                contact_name, contact_phone, receiver_name, receiver_phone, province_code, province_name, ward_name, address_line,
                subtotal_vnd, discount_vnd, shipping_fee_vnd, total_vnd, acquisition_source, is_first_purchase,
                placed_at, shipped_at, delivered_at, cancelled_at, is_backfilled
            ) VALUES (
                @id, @code, 'admin', 'phone', @cid, @status, @pm, @ps,
                'Khách P4-02', '+84912345678', 'Khách P4-02', '+84912345678', '01', 'Hà Nội', 'Phúc Xá', '12 Kiểm Thử',
                @sub, @disc, @ship, @total, 'other', false,
                @placed, @shipped, @delivered, @cancelled, @backfilled
            )
            """, conn);
        cmd.Parameters.AddWithValue("id", id);
        cmd.Parameters.AddWithValue("code", code);
        cmd.Parameters.AddWithValue("cid", customerId);
        cmd.Parameters.AddWithValue("status", status);
        cmd.Parameters.AddWithValue("pm", paymentMethod);
        cmd.Parameters.AddWithValue("ps", paymentStatus);
        cmd.Parameters.AddWithValue("sub", subtotalVnd);
        cmd.Parameters.AddWithValue("disc", discountVnd);
        cmd.Parameters.AddWithValue("ship", shippingFeeVnd);
        cmd.Parameters.AddWithValue("total", totalVnd);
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
            VALUES (@id, @code, @oid, 'defective', 'Kiểm thử đổi trả P4-02', @status, @res, now(), @staff)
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
        long amountVnd,
        long shippingAmountVnd,
        DateTime refundedAt,
        Guid staffId)
    {
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO sales.refunds (id, order_id, return_request_id, kind, amount_vnd, shipping_amount_vnd, method, reason, refunded_at, created_by)
            VALUES (@id, @oid, @rrid, @kind, @amount, @shipAmount, 'bank_transfer', 'Hoàn tiền P4-02', @at, @staff)
            """, conn);
        cmd.Parameters.AddWithValue("id", Guid.CreateVersion7());
        cmd.Parameters.AddWithValue("oid", orderId);
        cmd.Parameters.AddWithValue("rrid", (object?)returnRequestId ?? DBNull.Value);
        cmd.Parameters.AddWithValue("kind", kind);
        cmd.Parameters.AddWithValue("amount", amountVnd);
        cmd.Parameters.AddWithValue("shipAmount", shippingAmountVnd);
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
        Guid? codSettlementId,
        Guid staffId)
    {
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO sales.payments (id, order_id, method, provider, amount_vnd, status, received_at, cod_settlement_id, created_by, confirmed_by, confirmed_at)
            VALUES (@id, @oid, @method, 'manual', @amount, @status, now(), @csid, @staff, @confirmedBy, @confirmedAt)
            """, conn);
        cmd.Parameters.AddWithValue("id", Guid.CreateVersion7());
        cmd.Parameters.AddWithValue("oid", orderId);
        cmd.Parameters.AddWithValue("method", method);
        cmd.Parameters.AddWithValue("amount", amountVnd);
        cmd.Parameters.AddWithValue("status", status);
        cmd.Parameters.AddWithValue("csid", (object?)codSettlementId ?? DBNull.Value);
        cmd.Parameters.AddWithValue("staff", staffId);
        cmd.Parameters.AddWithValue("confirmedBy", status == PaymentRecordStatus.Confirmed ? staffId : (object)DBNull.Value);
        cmd.Parameters.AddWithValue("confirmedAt", status == PaymentRecordStatus.Confirmed ? DateTime.UtcNow : (object)DBNull.Value);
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
        private static readonly Guid SyntheticActorId = Guid.Parse("01960000-0000-7000-8000-000000004002");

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
