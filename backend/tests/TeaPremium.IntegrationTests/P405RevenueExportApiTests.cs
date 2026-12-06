using System.Globalization;
using System.IO.Compression;
using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Xml.Linq;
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
using TeaPremium.Application.Time;
using TeaPremium.Domain.Finance;
using TeaPremium.Domain.Orders;
using static TeaPremium.IntegrationTests.CustomersApiTests;

namespace TeaPremium.IntegrationTests;

public sealed class P405RevenueExportApiTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private const string ExportUrl = "/api/v1/admin/reports/revenue-export";
    private const string PnlUrl = "/api/v1/admin/reports/pnl";
    private static readonly XNamespace SheetNs = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    [Fact]
    public async Task BrFin08TransportFailClosedAuthFinanceReadOnlyQueryValidationAndZeroAuditLog()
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
            using var resp = await httpClient.GetAsync($"{ExportUrl}?year=2026&month=11");
            await AssertProblemAsync(resp, HttpStatusCode.BadRequest, "https_required");
        }

        // Anonymous rejected with 401 unauthenticated + Cache-Control: no-store.
        using (var anon = await app.Client.GetAsync($"{ExportUrl}?year=2026&month=11"))
        {
            await AssertProblemAsync(anon, HttpStatusCode.Unauthorized, "unauthenticated");
            Assert.True(anon.Headers.CacheControl?.NoStore);
        }

        await app.LoginAsync();
        var salesEmail = await CreateStaffAsync(app, "sales");
        var contentEmail = await CreateStaffAsync(app, "content");

        // sales and content lack finance.read -> 403 forbidden.
        foreach (var email in new[] { salesEmail, contentEmail })
        {
            using var staffClient = app.Factory.CreateClient(new WebApplicationFactoryClientOptions
            {
                BaseAddress = new("https://localhost"),
                AllowAutoRedirect = false
            });
            await LoginClientAsync(staffClient, email, StaffNewPassword);
            using var resp = await staffClient.GetAsync($"{ExportUrl}?year=2026&month=11");
            await AssertProblemAsync(resp, HttpStatusCode.Forbidden, "forbidden");
        }

        // Strict query validation -> 400 validation_failed.
        foreach (var badQuery in new[]
        {
            "",
            "?month=11",
            "?year=",
            "?year=abc",
            "?year=1999",
            "?year=2101",
            "?year=-2026",
            "?year=2026&year=2026",
            "?year=2026&month=",
            "?year=2026&month=0",
            "?year=2026&month=13",
            "?year=2026&month=abc",
            "?year=2026&month=1&month=2",
            "?year=2026&includeBackfilled=",
            "?year=2026&includeBackfilled=yes",
            "?year=2026&includeBackfilled=true&includeBackfilled=false"
        })
        {
            using var bad = await app.Client.GetAsync(ExportUrl + badQuery);
            await AssertProblemAsync(bad, HttpStatusCode.BadRequest, "validation_failed");
        }

        // Count audit_logs before export, call export as owner, verify 0 new audit_logs rows (B01).
        long auditCountBefore;
        await using (var conn = await OpenOwnerConnectionAsync(app))
        {
            await using var cmd = new NpgsqlCommand("SELECT COUNT(*) FROM platform.audit_logs", conn);
            auditCountBefore = (long)(await cmd.ExecuteScalarAsync())!;
        }

        using (var okMonthly = await app.Client.GetAsync($"{ExportUrl}?year=2026&month=11"))
        {
            Assert.Equal(HttpStatusCode.OK, okMonthly.StatusCode);
            AssertExportHeaders(okMonthly, "doanh-thu-2026-11.xlsx");
            var bytes = await okMonthly.Content.ReadAsByteArrayAsync();
            AssertValidOoxmlStructure(bytes);
        }

        using (var okAnnual = await app.Client.GetAsync($"{ExportUrl}?year=2026"))
        {
            Assert.Equal(HttpStatusCode.OK, okAnnual.StatusCode);
            AssertExportHeaders(okAnnual, "doanh-thu-2026.xlsx");
            var bytes = await okAnnual.Content.ReadAsByteArrayAsync();
            AssertValidOoxmlStructure(bytes);
        }

        await using (var conn = await OpenOwnerConnectionAsync(app))
        {
            await using var cmd = new NpgsqlCommand("SELECT COUNT(*) FROM platform.audit_logs", conn);
            var auditCountAfter = (long)(await cmd.ExecuteScalarAsync())!;
            Assert.Equal(auditCountBefore, auditCountAfter);
        }

        // Strict single-permission isolation (GAP-P4-07):
        // revenue-export requires ONLY finance.read and MUST succeed WITHOUT costs.read!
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

        foreach (var insufficient in new[] { "NONE", "costs.read", "finance.write,orders.read" })
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, $"{ExportUrl}?year=2026&month=11");
            req.Headers.Add("X-Test-Permissions", insufficient);
            using var resp = await permApp.Client.SendAsync(req);
            await AssertProblemAsync(resp, HttpStatusCode.Forbidden, "forbidden");
        }

        using (var financeOnly = new HttpRequestMessage(HttpMethod.Get, $"{ExportUrl}?year=2026&month=11"))
        {
            financeOnly.Headers.Add("X-Test-Permissions", "finance.read");
            using var resp = await permApp.Client.SendAsync(financeOnly);
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
            AssertExportHeaders(resp, "doanh-thu-2026-11.xlsx");
        }
    }

    [Fact]
    public async Task BrFin08Reconciles100PercentWithPnlMonthlyAndAnnualWithQ6PaymentDatePriorRefundsFormulaSafetyAndZeroPii()
    {
        var clock = new FixedClock(new DateTimeOffset(2026, 12, 10, 4, 0, 0, TimeSpan.Zero));
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions { Clock = clock });
        await app.LoginAsync();

        Guid staffId;
        await using (var conn = await OpenOwnerConnectionAsync(app))
        {
            await using var staffCmd = new NpgsqlCommand("SELECT id FROM iam.staff_users LIMIT 1", conn);
            staffId = (Guid)(await staffCmd.ExecuteScalarAsync())!;

            await EnsureProvinceAsync(conn, "01", "Hà Nội");
            var customerId = await InsertCustomerAsync(conn, "KH-P405-001", "Nguyễn Văn Bí Mật", "+84987654321", "secret.customer@example.com");

            // 1. Order delivered on 2026-10-31 23:30 VN (= 2026-10-31 16:30 UTC) -> belongs to Oct 2026 (NOT Nov).
            var octBoundaryOrder = await InsertOrderAsync(
                conn,
                code: "TP261031OCT1",
                customerId: customerId,
                status: "delivered",
                paymentMethod: PaymentMethod.BankTransfer,
                subtotalVnd: 1_000_000,
                discountVnd: 100_000,
                shippingFeeVnd: 30_000,
                isBackfilled: false,
                placedAt: new DateTime(2026, 10, 30, 5, 0, 0, DateTimeKind.Utc),
                deliveredAt: new DateTime(2026, 10, 31, 16, 30, 0, DateTimeKind.Utc),
                invoiceNumber: "  +INV-OCT-01");
            // Confirmed payment on 2026-10-31 23:45 VN (= 16:45 UTC).
            await InsertPaymentAsync(conn, octBoundaryOrder, PaymentMethod.BankTransfer, 930_000, PaymentRecordStatus.Confirmed, new DateTime(2026, 10, 31, 16, 45, 0, DateTimeKind.Utc), staffId);
            // Commercial refund in Nov 2026 (2026-11-05 09:00 VN = 02:00 UTC) for this Oct order -> prior-period refund for Nov!
            await InsertRefundAsync(conn, octBoundaryOrder, null, RefundKind.Adjustment, 200_000, 30_000, RefundMethod.BankTransfer, "Hoàn tiền cho khách Nguyễn Văn Bí Mật 0987654321", new DateTime(2026, 11, 5, 2, 0, 0, DateTimeKind.Utc), staffId);

            // 2. Order delivered on 2026-11-01 00:00 VN (= 2026-10-31 17:00 UTC) -> belongs to Nov 2026.
            // Multiple confirmed payments (earlier + later) + 1 voided payment later -> Q6 must take MAX(confirmed) = 2026-11-03 VN!
            // Also carries formula-injection payload in invoice_number.
            var novOrder1 = await InsertOrderAsync(
                conn,
                code: "TP261101NOV1",
                customerId: customerId,
                status: "delivered",
                paymentMethod: PaymentMethod.BankTransfer,
                subtotalVnd: 2_000_000,
                discountVnd: 200_000,
                shippingFeeVnd: 0,
                isBackfilled: false,
                placedAt: new DateTime(2026, 10, 31, 10, 0, 0, DateTimeKind.Utc),
                deliveredAt: new DateTime(2026, 10, 31, 17, 0, 0, DateTimeKind.Utc),
                invoiceNumber: "=HYPERLINK(\"http://evil.test\",\"pwn\")");
            await InsertPaymentAsync(conn, novOrder1, PaymentMethod.BankTransfer, 1_000_000, PaymentRecordStatus.Confirmed, new DateTime(2026, 11, 1, 10, 0, 0, DateTimeKind.Utc), staffId);
            // 2026-11-03 00:15 VN (= 2026-11-02 17:15 UTC)
            await InsertPaymentAsync(conn, novOrder1, PaymentMethod.BankTransfer, 900_000, PaymentRecordStatus.Confirmed, new DateTime(2026, 11, 2, 17, 15, 0, DateTimeKind.Utc), staffId);
            // Voided payment on 2026-11-10 MUST be ignored by MAX(received_at).
            await InsertPaymentAsync(conn, novOrder1, PaymentMethod.BankTransfer, 100_000, PaymentRecordStatus.Voided, new DateTime(2026, 11, 10, 10, 0, 0, DateTimeKind.Utc), staffId);
            // Overpayment refund in Nov MUST be excluded from BR-FIN-08 / P&L.RF (O3b).
            await InsertRefundAsync(conn, novOrder1, null, RefundKind.Overpayment, 100_000, 0, RefundMethod.BankTransfer, "Hoàn thu thừa", new DateTime(2026, 11, 4, 3, 0, 0, DateTimeKind.Utc), staffId);
            // Commercial return/adjustment refund in Nov for novOrder1 -> deducted on novOrder1 row (amount_vnd=350k already includes 30k ship -> 0 double count).
            await InsertRefundAsync(conn, novOrder1, null, RefundKind.Adjustment, 350_000, 30_000, RefundMethod.BankTransfer, "Giảm giá hàng lỗi", new DateTime(2026, 11, 12, 5, 0, 0, DateTimeKind.Utc), staffId);

            // 3. COD order delivered on 2026-11-30 23:59 VN (= 2026-11-30 16:59 UTC), awaiting_settlement -> Q6 payment date MUST be empty!
            var novOrder2 = await InsertOrderAsync(
                conn,
                code: "TP261130NOV2",
                customerId: customerId,
                status: "delivered",
                paymentMethod: PaymentMethod.Cod,
                subtotalVnd: 500_000,
                discountVnd: 0,
                shippingFeeVnd: 30_000,
                isBackfilled: false,
                placedAt: new DateTime(2026, 11, 28, 3, 0, 0, DateTimeKind.Utc),
                deliveredAt: new DateTime(2026, 11, 30, 16, 59, 0, DateTimeKind.Utc),
                invoiceNumber: null);
            await InsertPaymentAsync(conn, novOrder2, PaymentMethod.Cod, 530_000, PaymentRecordStatus.AwaitingSettlement, null, staffId);

            // 4. Cancelled order with cancellation refund in Nov -> MUST be completely excluded (O3b).
            var cancelledOrder = await InsertOrderAsync(
                conn,
                code: "TP261115CANC",
                customerId: customerId,
                status: "cancelled",
                paymentMethod: PaymentMethod.BankTransfer,
                subtotalVnd: 800_000,
                discountVnd: 0,
                shippingFeeVnd: 0,
                isBackfilled: false,
                placedAt: new DateTime(2026, 11, 15, 2, 0, 0, DateTimeKind.Utc),
                deliveredAt: null,
                invoiceNumber: null,
                cancelledAt: new DateTime(2026, 11, 15, 4, 0, 0, DateTimeKind.Utc));
            await InsertRefundAsync(conn, cancelledOrder, null, RefundKind.Cancellation, 800_000, 0, RefundMethod.BankTransfer, "Hủy đơn", new DateTime(2026, 11, 15, 5, 0, 0, DateTimeKind.Utc), staffId);

            // 5. Backfilled order delivered in Nov -> excluded when includeBackfilled=false, included when includeBackfilled=true.
            await InsertOrderAsync(
                conn,
                code: "TP261120BKF1",
                customerId: customerId,
                status: "delivered",
                paymentMethod: PaymentMethod.BankTransfer,
                subtotalVnd: 600_000,
                discountVnd: 0,
                shippingFeeVnd: 0,
                isBackfilled: true,
                placedAt: new DateTime(2026, 11, 20, 2, 0, 0, DateTimeKind.Utc),
                deliveredAt: new DateTime(2026, 11, 20, 4, 0, 0, DateTimeKind.Utc),
                invoiceNumber: "BKF-001");

            // 6. Order delivered on 2026-12-01 00:00 VN (= 2026-11-30 17:00 UTC) -> belongs to Dec 2026 (NOT Nov).
            var decOrder = await InsertOrderAsync(
                conn,
                code: "TP261201DEC1",
                customerId: customerId,
                status: "delivered",
                paymentMethod: PaymentMethod.Cod,
                subtotalVnd: 400_000,
                discountVnd: 50_000,
                shippingFeeVnd: 20_000,
                isBackfilled: false,
                placedAt: new DateTime(2026, 11, 29, 2, 0, 0, DateTimeKind.Utc),
                deliveredAt: new DateTime(2026, 11, 30, 17, 0, 0, DateTimeKind.Utc),
                invoiceNumber: null);
            // Settled COD on 2026-12-05 14:00 VN (= 07:00 UTC) -> Q6 payment date = 2026-12-05.
            await InsertPaymentAsync(conn, decOrder, PaymentMethod.Cod, 370_000, PaymentRecordStatus.Confirmed, new DateTime(2026, 12, 5, 7, 0, 0, DateTimeKind.Utc), staffId);

            // 7. Prior-year order (delivered Dec 2025) refunded in Jan 2026 -> prior-period refund even in full-year 2026 export!
            var priorYearOrder = await InsertOrderAsync(
                conn,
                code: "TP251228OLD1",
                customerId: customerId,
                status: "delivered",
                paymentMethod: PaymentMethod.BankTransfer,
                subtotalVnd: 300_000,
                discountVnd: 0,
                shippingFeeVnd: 0,
                isBackfilled: false,
                placedAt: new DateTime(2025, 12, 27, 2, 0, 0, DateTimeKind.Utc),
                deliveredAt: new DateTime(2025, 12, 28, 4, 0, 0, DateTimeKind.Utc),
                invoiceNumber: "@OLD-2025");
            await InsertRefundAsync(conn, priorYearOrder, null, RefundKind.Adjustment, 120_000, 0, RefundMethod.Cash, "Hoàn năm cũ", new DateTime(2026, 1, 5, 3, 0, 0, DateTimeKind.Utc), staffId);
        }

        // === A. Verify MONTHLY export (Nov 2026, includeBackfilled=false) reconciles 100% with P&L ===
        var novPnl = await GetPnlAsync(app.Client, "2026-11-01", "2026-12-01", includeBackfilled: false);
        Assert.Equal(2L, novPnl.DeliveredOrdersCount);
        Assert.Equal(2_300_000L, novPnl.GrossMerchandiseVnd); // (2M-200k) + 500k
        Assert.Equal(30_000L, novPnl.ShippingFeeRevenueVnd);
        Assert.Equal(550_000L, novPnl.RefundsVnd); // 350k (in-period) + 200k (prior-period Oct order)
        Assert.Equal(1_780_000L, novPnl.NetRevenueVnd); // 2,330,000 - 550,000

        using (var resp = await app.Client.GetAsync($"{ExportUrl}?year=2026&month=11"))
        {
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
            AssertExportHeaders(resp, "doanh-thu-2026-11.xlsx");
            var bytes = await resp.Content.ReadAsByteArrayAsync();
            AssertValidOoxmlStructure(bytes);
            AssertZeroPiiAndZeroCostLeak(bytes);

            var wb = ParseWorkbook(bytes);
            // Sheet 1 summary row for 2026-11 + reconciliation total == P&L.NR
            var summaryRow = wb.SummaryRows.Single(r => r[0] == "2026-11");
            Assert.Equal(novPnl.DeliveredOrdersCount, long.Parse(summaryRow[1], CultureInfo.InvariantCulture));
            Assert.Equal(novPnl.GrossMerchandiseVnd, long.Parse(summaryRow[4], CultureInfo.InvariantCulture));
            Assert.Equal(novPnl.ShippingFeeRevenueVnd, long.Parse(summaryRow[5], CultureInfo.InvariantCulture));
            Assert.Equal(novPnl.RefundsVnd, long.Parse(summaryRow[7], CultureInfo.InvariantCulture));
            Assert.Equal(novPnl.NetRevenueVnd, long.Parse(summaryRow[8], CultureInfo.InvariantCulture));
            Assert.Equal(novPnl.NetRevenueVnd, wb.ReconciledNetRevenueVnd);

            // Sheet 2 orders: strictly 2 Nov orders (excludes Oct boundary, Dec boundary, cancelled, backfilled)
            Assert.Equal(2, wb.OrderRows.Count);
            var row1 = wb.OrderRows.Single(r => r[0] == "TP261101NOV1");
            Assert.Equal("2026-11-01", row1[1]); // VN date
            Assert.Equal("2026-11-03", row1[2]); // Q6 MAX(confirmed received_at) VN date (voided ignored!)
            Assert.Equal("1800000", row1[6]); // TotalVnd = 2M - 200k + 0
            Assert.Equal("350000", row1[7]); // In-period commercial refund (overpayment excluded!)
            Assert.Equal("1450000", row1[8]); // NetRevenueVnd
            Assert.Equal("Chuyển khoản", row1[9]);
            Assert.Equal("'=HYPERLINK(\"http://evil.test\",\"pwn\")", row1[10]); // Formula injection neutralized

            var row2 = wb.OrderRows.Single(r => r[0] == "TP261130NOV2");
            Assert.Equal("2026-11-30", row2[1]); // VN date
            Assert.Equal("", row2[2]); // Q6 awaiting_settlement -> empty!
            Assert.Equal("530000", row2[6]);
            Assert.Equal("0", row2[7]);
            Assert.Equal("530000", row2[8]);
            Assert.Equal("COD", row2[9]);
            Assert.Equal("", row2[10]);

            // Sheet 3 prior-period refunds: Oct order refunded in Nov
            Assert.Single(wb.PriorRefundRows);
            var priorRow = wb.PriorRefundRows[0];
            Assert.Equal("TP261031OCT1", priorRow[0]);
            Assert.Equal("2026-10-31", priorRow[1]);
            Assert.Equal("2026-11-05", priorRow[2]);
            Assert.Equal("Điều chỉnh", priorRow[3]);
            Assert.Equal("Chuyển khoản", priorRow[4]);
            Assert.Equal("200000", priorRow[5]);
            Assert.Equal("'  +INV-OCT-01", priorRow[6]); // Whitespace-prefixed formula injection neutralized

            // Exact identity: Sheet2 Total Net - Sheet3 Total Prior Refunds == P&L.NR
            Assert.Equal(novPnl.NetRevenueVnd, wb.OrdersSheetTotalNetVnd - wb.PriorSheetTotalRefundVnd);
        }

        // === B. Verify MONTHLY export with includeBackfilled=true reconciles 100% with P&L ===
        var novPnlBackfilled = await GetPnlAsync(app.Client, "2026-11-01", "2026-12-01", includeBackfilled: true);
        using (var resp = await app.Client.GetAsync($"{ExportUrl}?year=2026&month=11&includeBackfilled=true"))
        {
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
            var wb = ParseWorkbook(await resp.Content.ReadAsByteArrayAsync());
            Assert.Equal(3, wb.OrderRows.Count);
            Assert.Contains(wb.OrderRows, r => r[0] == "TP261120BKF1");
            Assert.Equal(novPnlBackfilled.NetRevenueVnd, wb.ReconciledNetRevenueVnd);
            Assert.Equal(novPnlBackfilled.NetRevenueVnd, wb.OrdersSheetTotalNetVnd - wb.PriorSheetTotalRefundVnd);
        }

        // === C. Verify ANNUAL export (year=2026, month omitted) reconciles 100% with annual & monthly P&L ===
        var annualPnl = await GetPnlAsync(app.Client, "2026-01-01", "2027-01-01", includeBackfilled: false);
        using (var resp = await app.Client.GetAsync($"{ExportUrl}?year=2026"))
        {
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
            AssertExportHeaders(resp, "doanh-thu-2026.xlsx");
            var bytes = await resp.Content.ReadAsByteArrayAsync();
            AssertValidOoxmlStructure(bytes);
            AssertZeroPiiAndZeroCostLeak(bytes);

            var wb = ParseWorkbook(bytes);
            Assert.Equal(12, wb.SummaryRows.Count);
            Assert.Equal(4, wb.OrderRows.Count); // Oct, Nov1, Nov2, Dec
            Assert.Single(wb.PriorRefundRows); // Only the Dec 2025 order refunded in Jan 2026!
            Assert.Equal("TP251228OLD1", wb.PriorRefundRows[0][0]);
            Assert.Equal("'@OLD-2025", wb.PriorRefundRows[0][6]);

            // Settled COD in Dec shows VN received date 2026-12-05
            var decRow = wb.OrderRows.Single(r => r[0] == "TP261201DEC1");
            Assert.Equal("2026-12-01", decRow[1]);
            Assert.Equal("2026-12-05", decRow[2]);

            // Annual total reconciles 100% with P&L(2026) and sum of 12 monthly rows
            Assert.Equal(annualPnl.NetRevenueVnd, wb.ReconciledNetRevenueVnd);
            Assert.Equal(annualPnl.NetRevenueVnd, wb.OrdersSheetTotalNetVnd - wb.PriorSheetTotalRefundVnd);
            Assert.Equal(annualPnl.NetRevenueVnd, wb.SummaryRows.Sum(r => long.Parse(r[8], CultureInfo.InvariantCulture)));

            // Nov row inside annual export also matches Nov P&L 100%
            var novSummary = wb.SummaryRows.Single(r => r[0] == "2026-11");
            Assert.Equal(novPnl.NetRevenueVnd, long.Parse(novSummary[8], CultureInfo.InvariantCulture));
        }
    }

    [Fact]
    public async Task BrFin08EnforcesRowAndByteCapsReturning422ProblemDetailsWithoutOom()
    {
        var clock = new FixedClock(new DateTimeOffset(2026, 11, 25, 3, 0, 0, TimeSpan.Zero));

        // 1. Row cap test: configure MaxDataRows = 1, insert 2 orders -> 422 export_limit_exceeded.
        await using (var rowCapApp = await P009Harness.CreateAsync(fixture, services =>
        {
            services.RemoveAll<IClock>();
            services.AddSingleton<IClock>(clock);
            services.RemoveAll<RevenueExportLimits>();
            services.AddSingleton(new RevenueExportLimits(MaxDataRows: 1, MaxBytes: RevenueExportConstants.DefaultMaxBytes));
        }))
        {
            await rowCapApp.LoginAsync();
            await using (var conn = await OpenOwnerConnectionAsync(rowCapApp))
            {
                await EnsureProvinceAsync(conn, "01", "Hà Nội");
                var cid = await InsertCustomerAsync(conn, "KH-CAP-001", "Khách Cap", "+84911112222", null);
                await InsertOrderAsync(conn, "TP261101CAP1", cid, "delivered", PaymentMethod.BankTransfer, 100_000, 0, 0, false,
                    new DateTime(2026, 11, 1, 2, 0, 0, DateTimeKind.Utc), new DateTime(2026, 11, 2, 2, 0, 0, DateTimeKind.Utc), null);
                await InsertOrderAsync(conn, "TP261102CAP2", cid, "delivered", PaymentMethod.BankTransfer, 100_000, 0, 0, false,
                    new DateTime(2026, 11, 2, 2, 0, 0, DateTimeKind.Utc), new DateTime(2026, 11, 3, 2, 0, 0, DateTimeKind.Utc), null);
            }

            using var resp = await rowCapApp.Client.GetAsync($"{ExportUrl}?year=2026&month=11");
            await AssertProblemAsync(resp, HttpStatusCode.UnprocessableEntity, "export_limit_exceeded");
        }

        // 2. Byte cap test: configure MaxBytes = 1024 -> 422 export_limit_exceeded.
        await using (var byteCapApp = await P009Harness.CreateAsync(fixture, services =>
        {
            services.RemoveAll<IClock>();
            services.AddSingleton<IClock>(clock);
            services.RemoveAll<RevenueExportLimits>();
            services.AddSingleton(new RevenueExportLimits(MaxDataRows: RevenueExportConstants.DefaultMaxDataRows, MaxBytes: 1024));
        }))
        {
            await byteCapApp.LoginAsync();
            using var resp = await byteCapApp.Client.GetAsync($"{ExportUrl}?year=2026&month=11");
            await AssertProblemAsync(resp, HttpStatusCode.UnprocessableEntity, "export_limit_exceeded");
        }
    }

    private static async Task<PnlReportView> GetPnlAsync(HttpClient client, string from, string to, bool includeBackfilled)
    {
        using var resp = await client.GetAsync($"{PnlUrl}?from={from}&to={to}&includeBackfilled={(includeBackfilled ? "true" : "false")}");
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        return (await resp.Content.ReadFromJsonAsync<PnlReportView>(WebJson))!;
    }

    private static void AssertExportHeaders(HttpResponseMessage response, string expectedAsciiFilename)
    {
        Assert.Equal(RevenueExportConstants.XlsxContentType, response.Content.Headers.ContentType?.MediaType);
        Assert.True(response.Headers.CacheControl?.NoStore);
        Assert.True(response.Headers.TryGetValues("X-Content-Type-Options", out var nosniff));
        Assert.Equal("nosniff", Assert.Single(nosniff));
        Assert.Equal($"attachment; filename=\"{expectedAsciiFilename}\"", response.Content.Headers.ContentDisposition?.ToString());
    }

    private static void AssertValidOoxmlStructure(byte[] bytes)
    {
        using var ms = new MemoryStream(bytes);
        using var zip = new ZipArchive(ms, ZipArchiveMode.Read);

        var styles = ReadXml(zip, "xl/styles.xml");
        Assert.Contains(styles.Descendants(SheetNs + "numFmt"), nf => nf.Attribute("formatCode")?.Value == "#,##0");

        foreach (var path in new[] { "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml", "xl/worksheets/sheet3.xml" })
        {
            var doc = ReadXml(zip, path);
            Assert.Empty(doc.Descendants(SheetNs + "f"));
            Assert.All(doc.Descendants(SheetNs + "c"), c =>
            {
                var t = c.Attribute("t")?.Value;
                Assert.True(t is "inlineStr" or "n");
            });
            Assert.Contains(doc.Descendants(SheetNs + "t").Select(x => x.Value),
                text => text.Contains(RevenueExportConstants.AccountingNote, StringComparison.Ordinal));
        }
    }

    private static void AssertZeroPiiAndZeroCostLeak(byte[] bytes)
    {
        using var ms = new MemoryStream(bytes);
        using var zip = new ZipArchive(ms, ZipArchiveMode.Read);
        foreach (var entry in zip.Entries)
        {
            using var reader = new StreamReader(entry.Open());
            var xml = reader.ReadToEnd();
            foreach (var forbidden in new[]
            {
                "Nguyễn Văn Bí Mật",
                "987654321",
                "secret.customer@example.com",
                "123 Đường Riêng Tư",
                "Hoàn tiền cho khách",
                "unit_cost",
                "avg_cost",
                "grossProfit",
                "netProfit"
            })
            {
                Assert.DoesNotContain(forbidden, xml, StringComparison.OrdinalIgnoreCase);
            }
        }
    }

    private sealed record ParsedWorkbook(
        List<string[]> SummaryRows,
        long ReconciledNetRevenueVnd,
        List<string[]> OrderRows,
        long OrdersSheetTotalNetVnd,
        List<string[]> PriorRefundRows,
        long PriorSheetTotalRefundVnd);

    private static ParsedWorkbook ParseWorkbook(byte[] bytes)
    {
        using var ms = new MemoryStream(bytes);
        using var zip = new ZipArchive(ms, ZipArchiveMode.Read);

        var s1 = ReadSheetRows(zip, "xl/worksheets/sheet1.xml");
        var summaryRows = s1.Where(r => r.Length >= 9 && r[0].Length == 7 && r[0][4] == '-').ToList();
        var reconciledRow = s1.Single(r => r.Length >= 2 && r[0].Contains("Tổng Doanh thu thuần đối soát", StringComparison.Ordinal));
        var reconciledNet = long.Parse(reconciledRow[1], CultureInfo.InvariantCulture);

        var s2 = ReadSheetRows(zip, "xl/worksheets/sheet2.xml");
        var orderHeaderIndex = s2.FindIndex(r => r.Length > 0 && r[0] == "Mã đơn");
        var orderTotalIndex = s2.FindIndex(orderHeaderIndex + 1, r => r.Length > 0 && r[0] == "Tổng cộng");
        var orderRows = s2.GetRange(orderHeaderIndex + 1, orderTotalIndex - orderHeaderIndex - 1);
        var ordersTotalNet = long.Parse(s2[orderTotalIndex][8], CultureInfo.InvariantCulture);

        var s3 = ReadSheetRows(zip, "xl/worksheets/sheet3.xml");
        Assert.Contains(s3, r => r.Length > 0 && r[0] == RevenueExportConstants.PriorPeriodRefundsTitle);
        var priorHeaderIndex = s3.FindIndex(r => r.Length > 0 && r[0] == "Mã đơn");
        var priorTotalIndex = s3.FindIndex(priorHeaderIndex + 1, r => r.Length > 0 && r[0] == "Tổng cộng");
        var priorRows = s3.GetRange(priorHeaderIndex + 1, priorTotalIndex - priorHeaderIndex - 1);
        var priorTotalRefund = long.Parse(s3[priorTotalIndex][5], CultureInfo.InvariantCulture);

        return new ParsedWorkbook(summaryRows, reconciledNet, orderRows, ordersTotalNet, priorRows, priorTotalRefund);
    }

    private static List<string[]> ReadSheetRows(ZipArchive zip, string path)
    {
        var doc = ReadXml(zip, path);
        var rows = new List<string[]>();
        foreach (var row in doc.Descendants(SheetNs + "row"))
        {
            var values = new List<string>();
            foreach (var cell in row.Elements(SheetNs + "c"))
            {
                var type = cell.Attribute("t")?.Value;
                if (type == "inlineStr")
                    values.Add(cell.Element(SheetNs + "is")?.Element(SheetNs + "t")?.Value ?? "");
                else
                    values.Add(cell.Element(SheetNs + "v")?.Value ?? "");
            }
            rows.Add(values.ToArray());
        }
        return rows;
    }

    private static XDocument ReadXml(ZipArchive zip, string entryName)
    {
        var entry = zip.GetEntry(entryName);
        Assert.NotNull(entry);
        using var stream = entry!.Open();
        return XDocument.Load(stream);
    }

    private static async Task<NpgsqlConnection> OpenOwnerConnectionAsync(P009Harness app)
    {
        var conn = new NpgsqlConnection(app.OwnerConnection);
        await conn.OpenAsync();
        return conn;
    }

    private static async Task EnsureProvinceAsync(NpgsqlConnection conn, string code, string name)
    {
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO platform.provinces (code, name)
            VALUES (@code, @name)
            ON CONFLICT (code) DO NOTHING
            """, conn);
        cmd.Parameters.AddWithValue("code", code);
        cmd.Parameters.AddWithValue("name", name);
        await cmd.ExecuteNonQueryAsync();
    }

    private static async Task<Guid> InsertCustomerAsync(NpgsqlConnection conn, string code, string fullName, string phone, string? email)
    {
        var id = Guid.CreateVersion7();
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO crm.customers (id, code, full_name, phone_e164, email, origin, acquisition_source, contact_status, search_text)
            VALUES (@id, @code, @name, @phone, @email, 'web', 'direct', 'active', '')
            """, conn);
        cmd.Parameters.AddWithValue("id", id);
        cmd.Parameters.AddWithValue("code", code);
        cmd.Parameters.AddWithValue("name", fullName);
        cmd.Parameters.AddWithValue("phone", phone);
        cmd.Parameters.AddWithValue("email", (object?)email ?? DBNull.Value);
        await cmd.ExecuteNonQueryAsync();
        return id;
    }

    private static async Task<Guid> InsertOrderAsync(
        NpgsqlConnection conn,
        string code,
        Guid customerId,
        string status,
        string paymentMethod,
        long subtotalVnd,
        long discountVnd,
        long shippingFeeVnd,
        bool isBackfilled,
        DateTime placedAt,
        DateTime? deliveredAt,
        string? invoiceNumber,
        DateTime? cancelledAt = null)
    {
        var id = Guid.CreateVersion7();
        var totalVnd = subtotalVnd - discountVnd + shippingFeeVnd;
        var origin = isBackfilled ? "admin" : "web";
        var salesChannel = isBackfilled ? "in_person" : "web";
        DateTime? paymentDueAt = !isBackfilled && paymentMethod == PaymentMethod.BankTransfer ? placedAt.AddHours(24) : null;

        await using var cmd = new NpgsqlCommand("""
            INSERT INTO sales.orders (
                id, code, origin, sales_channel, customer_id, status, payment_method, payment_status, payment_due_at,
                contact_name, contact_phone, contact_email, receiver_name, receiver_phone, province_code, province_name, ward_name, address_line,
                subtotal_vnd, discount_vnd, shipping_fee_vnd, total_vnd, acquisition_source, is_first_purchase,
                placed_at, delivered_at, cancelled_at, invoice_number, is_backfilled
            ) VALUES (
                @id, @code, @origin, @salesChannel, @cid, @status, @payMethod, 'paid', @dueAt,
                'Nguyễn Văn Bí Mật', '+84987654321', 'secret.customer@example.com', 'Nguyễn Văn Bí Mật', '+84987654321', '01', 'Hà Nội', 'Ba Đình', '123 Đường Riêng Tư',
                @subtotal, @discount, @shipFee, @total, 'direct', false,
                @placed, @delivered, @cancelled, @invoice, @backfilled
            )
            """, conn);
        cmd.Parameters.AddWithValue("id", id);
        cmd.Parameters.AddWithValue("code", code);
        cmd.Parameters.AddWithValue("origin", origin);
        cmd.Parameters.AddWithValue("salesChannel", salesChannel);
        cmd.Parameters.AddWithValue("cid", customerId);
        cmd.Parameters.AddWithValue("status", status);
        cmd.Parameters.AddWithValue("payMethod", paymentMethod);
        cmd.Parameters.AddWithValue("dueAt", (object?)paymentDueAt ?? DBNull.Value);
        cmd.Parameters.AddWithValue("subtotal", subtotalVnd);
        cmd.Parameters.AddWithValue("discount", discountVnd);
        cmd.Parameters.AddWithValue("shipFee", shippingFeeVnd);
        cmd.Parameters.AddWithValue("total", totalVnd);
        cmd.Parameters.AddWithValue("placed", placedAt);
        cmd.Parameters.AddWithValue("delivered", (object?)deliveredAt ?? DBNull.Value);
        cmd.Parameters.AddWithValue("cancelled", (object?)cancelledAt ?? DBNull.Value);
        cmd.Parameters.AddWithValue("invoice", (object?)invoiceNumber ?? DBNull.Value);
        cmd.Parameters.AddWithValue("backfilled", isBackfilled);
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
        Guid staffId)
    {
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO sales.payments (id, order_id, method, provider, amount_vnd, status, received_at, created_by, confirmed_by, confirmed_at, void_reason)
            VALUES (@id, @oid, @method, 'manual', @amount, @status, @receivedAt, @staff, @confirmedBy, @confirmedAt, @voidReason)
            """, conn);
        cmd.Parameters.AddWithValue("id", Guid.CreateVersion7());
        cmd.Parameters.AddWithValue("oid", orderId);
        cmd.Parameters.AddWithValue("method", method);
        cmd.Parameters.AddWithValue("amount", amountVnd);
        cmd.Parameters.AddWithValue("status", status);
        cmd.Parameters.AddWithValue("receivedAt", (object?)receivedAt ?? DBNull.Value);
        cmd.Parameters.AddWithValue("staff", staffId);
        cmd.Parameters.AddWithValue("confirmedBy", status == PaymentRecordStatus.Confirmed ? staffId : DBNull.Value);
        cmd.Parameters.AddWithValue("confirmedAt", status == PaymentRecordStatus.Confirmed ? (object?)receivedAt ?? DBNull.Value : DBNull.Value);
        cmd.Parameters.AddWithValue("voidReason", status == PaymentRecordStatus.Voided ? "Hủy thử nghiệm" : DBNull.Value);
        await cmd.ExecuteNonQueryAsync();
    }

    private static async Task InsertRefundAsync(
        NpgsqlConnection conn,
        Guid orderId,
        Guid? returnRequestId,
        string kind,
        long amountVnd,
        long shippingAmountVnd,
        string method,
        string reason,
        DateTime refundedAt,
        Guid staffId)
    {
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO sales.refunds (id, order_id, return_request_id, kind, amount_vnd, shipping_amount_vnd, method, reason, refunded_at, created_by)
            VALUES (@id, @oid, @rrid, @kind, @amount, @shipAmount, @method, @reason, @at, @staff)
            """, conn);
        cmd.Parameters.AddWithValue("id", Guid.CreateVersion7());
        cmd.Parameters.AddWithValue("oid", orderId);
        cmd.Parameters.AddWithValue("rrid", (object?)returnRequestId ?? DBNull.Value);
        cmd.Parameters.AddWithValue("kind", kind);
        cmd.Parameters.AddWithValue("amount", amountVnd);
        cmd.Parameters.AddWithValue("shipAmount", shippingAmountVnd);
        cmd.Parameters.AddWithValue("method", method);
        cmd.Parameters.AddWithValue("reason", reason);
        cmd.Parameters.AddWithValue("at", refundedAt);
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
        private static readonly Guid SyntheticActorId = Guid.Parse("01960000-0000-7000-8000-000000004005");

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
