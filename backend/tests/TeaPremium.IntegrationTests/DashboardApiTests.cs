using System.Net;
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
using TeaPremium.Application.Time;
using TeaPremium.Domain.Orders;
using TeaPremium.Infrastructure.Persistence;
using static TeaPremium.IntegrationTests.CustomersApiTests;

namespace TeaPremium.IntegrationTests;

public sealed class DashboardApiTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private const string DashboardUrl = "/api/v1/admin/dashboard";
    // Fixed instant: 2026-11-15 03:00:00Z == 2026-11-15 10:00:00+07:00 (Vietnam November 2026).
    private static readonly DateTimeOffset FixedNowUtc = new(2026, 11, 15, 3, 0, 0, TimeSpan.Zero);

    [Fact]
    public async Task TransportAuthenticationOnboardingAndCacheControlEnforced()
    {
        await using var app = await P009Harness.CreateAsync(fixture);

        // 1. Plain HTTP rejected with 400 https_required.
        using (var httpClient = app.Factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            BaseAddress = new("http://localhost"),
            AllowAutoRedirect = false
        }))
        {
            using var resp = await httpClient.GetAsync(DashboardUrl);
            await AssertProblemAsync(resp, HttpStatusCode.BadRequest, "https_required");
        }

        // 2. Anonymous HTTPS rejected with 401 unauthenticated.
        using (var anon = await app.Client.GetAsync(DashboardUrl))
        {
            await AssertProblemAsync(anon, HttpStatusCode.Unauthorized, "unauthenticated");
            Assert.True(anon.Headers.CacheControl?.NoStore);
        }

        // 3. Incomplete onboarding (must_change_password = true) rejected with 403 forbidden.
        await app.LoginAsync();
        var pendingStaffEmail = await CreateStaffAsync(app, "sales", ready: false);
        using var pendingClient = app.Factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            BaseAddress = new("https://localhost"),
            AllowAutoRedirect = false
        });
        await LoginClientAsync(pendingClient, pendingStaffEmail, StaffInitialPassword);
        using (var notReady = await pendingClient.GetAsync(DashboardUrl))
        {
            await AssertProblemAsync(notReady, HttpStatusCode.Forbidden, "forbidden");
            Assert.True(notReady.Headers.CacheControl?.NoStore);
        }

        // 4. Ready owner receives 200 OK with Cache-Control: no-store and 0 counts (not null) on empty database.
        using var ok = await app.Client.GetAsync(DashboardUrl);
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        Assert.True(ok.Headers.CacheControl?.NoStore);
        using var doc = JsonDocument.Parse(await ok.Content.ReadAsStringAsync());
        var root = doc.RootElement;
        Assert.Equal(0L, root.GetProperty("orders").GetProperty("pendingConfirmationOrders").GetInt64());
        Assert.Equal(0L, root.GetProperty("orders").GetProperty("confirmedOrders").GetInt64());
        Assert.Equal(0L, root.GetProperty("orders").GetProperty("awaitingBankTransferOrders").GetInt64());
        Assert.Equal(0L, root.GetProperty("orders").GetProperty("needsRefundOrders").GetInt64());
        Assert.Equal(0L, root.GetProperty("payments").GetProperty("unsettledCodCount").GetInt64());
        Assert.Equal(0L, root.GetProperty("payments").GetProperty("unsettledCodAmountVnd").GetInt64());
        Assert.Equal(0L, root.GetProperty("payments").GetProperty("awaitingBankTransferAmountVnd").GetInt64());
        Assert.Equal(0L, root.GetProperty("inventory").GetProperty("lowStockCount").GetInt64());
        Assert.Equal(0L, root.GetProperty("inventory").GetProperty("inventoryMismatchCount").GetInt64());
        Assert.Equal(0L, root.GetProperty("customerCare").GetProperty("followUpsDueTodayCount").GetInt64());
        Assert.Equal(0L, root.GetProperty("monthlyRevenue").GetProperty("deliveredOrdersCount").GetInt64());
        Assert.Equal(0L, root.GetProperty("monthlyRevenue").GetProperty("netRevenueVnd").GetInt64());
        Assert.Equal(0L, root.GetProperty("operations").GetProperty("deadOutboxCount").GetInt64());
    }

    [Fact]
    public async Task RoleBasedNullGatingMetricsAndVietnamMonthRevenueRulesMatchSpec()
    {
        await using var app = await P009Harness.CreateAsync(fixture, services =>
        {
            services.RemoveAll<IClock>();
            services.AddSingleton<IClock>(new FixedClock(FixedNowUtc));
        });

        await app.LoginAsync();
        var salesEmail = await CreateStaffAsync(app, "sales");
        var contentEmail = await CreateStaffAsync(app, "content");
        await SeedDashboardScenarioAsync(app);

        // --- 1. OWNER: all 6 sections populated with exact counts and VND totals, zero PII/cost fields ---
        using (var ownerResp = await app.Client.GetAsync(DashboardUrl))
        {
            Assert.Equal(HttpStatusCode.OK, ownerResp.StatusCode);
            Assert.True(ownerResp.Headers.CacheControl?.NoStore);
            var rawJson = await ownerResp.Content.ReadAsStringAsync();
            AssertNoPiiOrCosts(rawJson);

            using var doc = JsonDocument.Parse(rawJson);
            var root = doc.RootElement;
            Assert.Equal("2026-11-15", root.GetProperty("vietnamDate").GetString());

            var orders = root.GetProperty("orders");
            Assert.Equal(1L, orders.GetProperty("pendingConfirmationOrders").GetInt64());
            Assert.Equal(1L, orders.GetProperty("confirmedOrders").GetInt64());
            Assert.Equal(2L, orders.GetProperty("awaitingBankTransferOrders").GetInt64());
            Assert.Equal(2L, orders.GetProperty("needsRefundOrders").GetInt64());

            var payments = root.GetProperty("payments");
            Assert.Equal(2L, payments.GetProperty("unsettledCodCount").GetInt64());
            Assert.Equal(750_000L, payments.GetProperty("unsettledCodAmountVnd").GetInt64());
            // Awaiting bank transfer remaining:
            //   Order BT-1 (pending, total 600_000, unpaid) -> 600_000
            //   Order BT-2 (confirmed, total 500_000, paid 200_000) -> 300_000
            //   Total remaining = 900_000.
            Assert.Equal(900_000L, payments.GetProperty("awaitingBankTransferAmountVnd").GetInt64());

            var inventory = root.GetProperty("inventory");
            Assert.Equal(1L, inventory.GetProperty("lowStockCount").GetInt64());
            Assert.Equal(1L, inventory.GetProperty("inventoryMismatchCount").GetInt64());

            var care = root.GetProperty("customerCare");
            Assert.Equal(2L, care.GetProperty("followUpsDueTodayCount").GetInt64());

            // Monthly revenue (BR-FIN-01 / BR-FIN-02) for Vietnam November 2026 [2026-10-31T17:00:00Z, 2026-11-30T17:00:00Z):
            //   Included delivered orders:
            //     DEL-1 (delivered 2026-10-31T17:30:00Z = 01/11 00:30 VN): subtotal 1_000_000, discount 100_000, ship 30_000 => R1=900_000, S=30_000
            //     DEL-2 (delivered 2026-11-10T05:00:00Z): subtotal 400_000, discount 0, ship 20_000 => R1=400_000, S=20_000
            //   Excluded delivered orders:
            //     PREV-MONTH (delivered 2026-10-31T16:30:00Z = 31/10 23:30 VN) -> prior month
            //     BACKFILL (delivered 2026-11-05T05:00:00Z, is_backfilled=true) -> excluded
            //   Commercial refunds (RF) in November 2026:
            //     Included: return refund 150_000 on DEL-1 + adjustment refund 50_000 on PREV-MONTH (delivered_at != null, !is_backfilled) => RF = 200_000
            //     Excluded: overpayment 25_000 on DEL-2, cancellation 120_000 on CANCELLED-PAID, adjustment 80_000 on BACKFILL
            //   NR = (900_000 + 400_000) + (30_000 + 20_000) - 200_000 = 1_300_000 + 50_000 - 200_000 = 1_150_000.
            var rev = root.GetProperty("monthlyRevenue");
            Assert.Equal("2026-11", rev.GetProperty("month").GetString());
            Assert.Equal("2026-11-01", rev.GetProperty("fromDateVn").GetString());
            Assert.Equal("2026-11-30", rev.GetProperty("toDateVn").GetString());
            Assert.Equal(2L, rev.GetProperty("deliveredOrdersCount").GetInt64());
            Assert.Equal(1_300_000L, rev.GetProperty("grossMerchandiseVnd").GetInt64());
            Assert.Equal(50_000L, rev.GetProperty("shippingFeeVnd").GetInt64());
            Assert.Equal(200_000L, rev.GetProperty("refundsVnd").GetInt64());
            Assert.Equal(1_150_000L, rev.GetProperty("netRevenueVnd").GetInt64());

            var ops = root.GetProperty("operations");
            Assert.Equal(1L, ops.GetProperty("deadOutboxCount").GetInt64());
        }

        // --- 2. SALES: has orders.read, payments.write, customers.read, inventory.read+write; NO finance.read, NO staff.manage ---
        await app.LoginAsync(salesEmail, StaffNewPassword);
        using (var salesResp = await app.Client.GetAsync(DashboardUrl))
        {
            Assert.Equal(HttpStatusCode.OK, salesResp.StatusCode);
            var rawJson = await salesResp.Content.ReadAsStringAsync();
            AssertNoPiiOrCosts(rawJson);

            using var doc = JsonDocument.Parse(rawJson);
            var root = doc.RootElement;
            Assert.Equal(1L, root.GetProperty("orders").GetProperty("pendingConfirmationOrders").GetInt64());
            Assert.Equal(2L, root.GetProperty("orders").GetProperty("awaitingBankTransferOrders").GetInt64());
            Assert.Equal(2L, root.GetProperty("orders").GetProperty("needsRefundOrders").GetInt64());

            var payments = root.GetProperty("payments");
            Assert.Equal(2L, payments.GetProperty("unsettledCodCount").GetInt64());
            Assert.Equal(JsonValueKind.Null, payments.GetProperty("unsettledCodAmountVnd").ValueKind);
            Assert.Equal(JsonValueKind.Null, payments.GetProperty("awaitingBankTransferAmountVnd").ValueKind);

            Assert.Equal(1L, root.GetProperty("inventory").GetProperty("lowStockCount").GetInt64());
            Assert.Equal(1L, root.GetProperty("inventory").GetProperty("inventoryMismatchCount").GetInt64());
            Assert.Equal(2L, root.GetProperty("customerCare").GetProperty("followUpsDueTodayCount").GetInt64());

            // Missing finance.read & staff.manage MUST be explicit JSON null, never 0!
            Assert.Equal(JsonValueKind.Null, root.GetProperty("monthlyRevenue").ValueKind);
            Assert.Equal(JsonValueKind.Null, root.GetProperty("operations").ValueKind);
        }

        // --- 3. CONTENT: has inventory.read ONLY (without inventory.write) -> ALL 6 sections MUST be JSON null ---
        await app.LoginAsync(contentEmail, StaffNewPassword);
        using (var contentResp = await app.Client.GetAsync(DashboardUrl))
        {
            Assert.Equal(HttpStatusCode.OK, contentResp.StatusCode);
            var rawJson = await contentResp.Content.ReadAsStringAsync();
            AssertNoPiiOrCosts(rawJson);

            using var doc = JsonDocument.Parse(rawJson);
            var root = doc.RootElement;
            Assert.Equal(JsonValueKind.Null, root.GetProperty("orders").ValueKind);
            Assert.Equal(JsonValueKind.Null, root.GetProperty("payments").ValueKind);
            Assert.Equal(JsonValueKind.Null, root.GetProperty("inventory").ValueKind);
            Assert.Equal(JsonValueKind.Null, root.GetProperty("customerCare").ValueKind);
            Assert.Equal(JsonValueKind.Null, root.GetProperty("monthlyRevenue").ValueKind);
            Assert.Equal(JsonValueKind.Null, root.GetProperty("operations").ValueKind);
        }
    }

    [Fact]
    public async Task SinglePermissionLeastPrivilegeMatrixReturnsStrictNullGating()
    {
        await using var app = await P009Harness.CreateAsync(fixture, services =>
        {
            services.RemoveAll<IClock>();
            services.AddSingleton<IClock>(new FixedClock(FixedNowUtc));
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

        await SeedDashboardScenarioAsync(app);

        async Task<JsonDocument> FetchWithPermissionsAsync(params string[] permissions)
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, DashboardUrl);
            req.Headers.Add("X-Test-Permissions", permissions.Length == 0 ? "NONE" : string.Join(",", permissions));
            using var resp = await app.Client.SendAsync(req);
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
            Assert.True(resp.Headers.CacheControl?.NoStore);
            var body = await resp.Content.ReadAsStringAsync();
            AssertNoPiiOrCosts(body);
            return JsonDocument.Parse(body);
        }

        // 0 permissions -> all 6 sections null.
        using (var doc = await FetchWithPermissionsAsync())
        {
            foreach (var section in new[] { "orders", "payments", "inventory", "customerCare", "monthlyRevenue", "operations" })
                Assert.Equal(JsonValueKind.Null, doc.RootElement.GetProperty(section).ValueKind);
        }

        // inventory.read alone -> inventory MUST be null (requires inventory.read + inventory.write).
        using (var doc = await FetchWithPermissionsAsync("inventory.read"))
        {
            Assert.Equal(JsonValueKind.Null, doc.RootElement.GetProperty("inventory").ValueKind);
        }

        // inventory.write alone -> inventory MUST be null (requires BOTH inventory.read + inventory.write).
        using (var doc = await FetchWithPermissionsAsync("inventory.write"))
        {
            Assert.Equal(JsonValueKind.Null, doc.RootElement.GetProperty("inventory").ValueKind);
        }

        // inventory.read + inventory.write -> inventory non-null, all others null.
        using (var doc = await FetchWithPermissionsAsync("inventory.read", "inventory.write"))
        {
            Assert.Equal(1L, doc.RootElement.GetProperty("inventory").GetProperty("lowStockCount").GetInt64());
            Assert.Equal(1L, doc.RootElement.GetProperty("inventory").GetProperty("inventoryMismatchCount").GetInt64());
            foreach (var section in new[] { "orders", "payments", "customerCare", "monthlyRevenue", "operations" })
                Assert.Equal(JsonValueKind.Null, doc.RootElement.GetProperty(section).ValueKind);
        }

        // orders.read only -> orders + payments.unsettledCodCount non-null, ALL *Vnd MUST be null.
        using (var doc = await FetchWithPermissionsAsync("orders.read"))
        {
            Assert.Equal(1L, doc.RootElement.GetProperty("orders").GetProperty("pendingConfirmationOrders").GetInt64());
            Assert.Equal(2L, doc.RootElement.GetProperty("payments").GetProperty("unsettledCodCount").GetInt64());
            Assert.Equal(JsonValueKind.Null, doc.RootElement.GetProperty("payments").GetProperty("unsettledCodAmountVnd").ValueKind);
            Assert.Equal(JsonValueKind.Null, doc.RootElement.GetProperty("payments").GetProperty("awaitingBankTransferAmountVnd").ValueKind);
            foreach (var section in new[] { "inventory", "customerCare", "monthlyRevenue", "operations" })
                Assert.Equal(JsonValueKind.Null, doc.RootElement.GetProperty(section).ValueKind);
        }

        // payments.write only -> orders null, payments.unsettledCodCount non-null, ALL *Vnd MUST be null.
        using (var doc = await FetchWithPermissionsAsync("payments.write"))
        {
            Assert.Equal(JsonValueKind.Null, doc.RootElement.GetProperty("orders").ValueKind);
            Assert.Equal(2L, doc.RootElement.GetProperty("payments").GetProperty("unsettledCodCount").GetInt64());
            Assert.Equal(JsonValueKind.Null, doc.RootElement.GetProperty("payments").GetProperty("unsettledCodAmountVnd").ValueKind);
            Assert.Equal(JsonValueKind.Null, doc.RootElement.GetProperty("payments").GetProperty("awaitingBankTransferAmountVnd").ValueKind);
            Assert.Equal(JsonValueKind.Null, doc.RootElement.GetProperty("monthlyRevenue").ValueKind);
        }

        // finance.read only -> monthlyRevenue non-null; operational counts (orders/payments/inventory/care/ops) MUST remain null.
        using (var doc = await FetchWithPermissionsAsync("finance.read"))
        {
            Assert.Equal(1_150_000L, doc.RootElement.GetProperty("monthlyRevenue").GetProperty("netRevenueVnd").GetInt64());
            foreach (var section in new[] { "orders", "payments", "inventory", "customerCare", "operations" })
                Assert.Equal(JsonValueKind.Null, doc.RootElement.GetProperty(section).ValueKind);
        }

        // customers.read only -> customerCare count only, rest null.
        using (var doc = await FetchWithPermissionsAsync("customers.read"))
        {
            Assert.Equal(2L, doc.RootElement.GetProperty("customerCare").GetProperty("followUpsDueTodayCount").GetInt64());
            foreach (var section in new[] { "orders", "payments", "inventory", "monthlyRevenue", "operations" })
                Assert.Equal(JsonValueKind.Null, doc.RootElement.GetProperty(section).ValueKind);
        }

        // staff.manage only -> operations non-null, rest null.
        using (var doc = await FetchWithPermissionsAsync("staff.manage"))
        {
            Assert.Equal(1L, doc.RootElement.GetProperty("operations").GetProperty("deadOutboxCount").GetInt64());
            foreach (var section in new[] { "orders", "payments", "inventory", "customerCare", "monthlyRevenue" })
                Assert.Equal(JsonValueKind.Null, doc.RootElement.GetProperty(section).ValueKind);
        }
    }

    [Fact]
    public async Task CrossMonthCommercialRefundProducesNegativeNetRevenueWithoutClamping()
    {
        await using var app = await P009Harness.CreateAsync(fixture, services =>
        {
            services.RemoveAll<IClock>();
            services.AddSingleton<IClock>(new FixedClock(FixedNowUtc));
        });

        await app.LoginAsync();
        await using (var conn = new NpgsqlConnection(app.OwnerConnection))
        {
            await conn.OpenAsync();
            var customerId = await InsertCustomerAsync(conn, "KH-NEG-01", "Khách âm NR", "+84919000001", "active", null);
            var priorOrderId = await InsertOrderAsync(conn, "TP2610120001", customerId, OrderStatus.Delivered, OrderPaymentMethod.BankTransfer,
                OrderPaymentStatus.Paid, subtotalVnd: 800_000L, discountVnd: 0L, shippingFeeVnd: 0L, isBackfilled: false,
                placedAt: new DateTime(2026, 10, 10, 4, 0, 0, DateTimeKind.Utc),
                deliveredAt: new DateTime(2026, 10, 12, 4, 0, 0, DateTimeKind.Utc));
            await InsertRefundAsync(conn, priorOrderId, RefundKind.Adjustment, 250_000L, 0L,
                new DateTime(2026, 11, 5, 4, 0, 0, DateTimeKind.Utc), app.OwnerId);
        }

        using var resp = await app.Client.GetAsync(DashboardUrl);
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync());
        var rev = doc.RootElement.GetProperty("monthlyRevenue");
        Assert.Equal(0L, rev.GetProperty("deliveredOrdersCount").GetInt64());
        Assert.Equal(0L, rev.GetProperty("grossMerchandiseVnd").GetInt64());
        Assert.Equal(0L, rev.GetProperty("shippingFeeVnd").GetInt64());
        Assert.Equal(250_000L, rev.GetProperty("refundsVnd").GetInt64());
        Assert.Equal(-250_000L, rev.GetProperty("netRevenueVnd").GetInt64());
    }

    private static void AssertNoPiiOrCosts(string rawJson)
    {
        Assert.DoesNotContain("Khách riêng tư", rawJson, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("0912345678", rawJson, StringComparison.Ordinal);
        Assert.DoesNotContain("+84912345678", rawJson, StringComparison.Ordinal);
        Assert.DoesNotContain("private-customer@example.test", rawJson, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("unitCost", rawJson, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("avgCost", rawJson, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("cogs", rawJson, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("grossProfit", rawJson, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("netProfit", rawJson, StringComparison.OrdinalIgnoreCase);
    }

    private static async Task SeedDashboardScenarioAsync(P009Harness app)
    {
        await using var conn = new NpgsqlConnection(app.OwnerConnection);
        await conn.OpenAsync();

        var activeCustomerId = await InsertCustomerAsync(conn, "KH-DASH-01", "Khách riêng tư", "+84912345678", "active", null);
        var erasedCustomerId = await InsertCustomerAsync(conn, "KH-DASH-02", "[Đã xóa]", null, "erased", null);
        var mergedCustomerId = await InsertCustomerAsync(conn, "KH-DASH-03", "Khách đã gộp", null, "active", activeCustomerId);

        // 1. Pending confirmation (COD pending, non-backfilled) -> counts in pendingConfirmationOrders (1)
        await InsertOrderAsync(conn, "TP2611140001", activeCustomerId, OrderStatus.Pending, OrderPaymentMethod.Cod,
            OrderPaymentStatus.Unpaid, 200_000L, 0L, 25_000L, false, new DateTime(2026, 11, 14, 5, 0, 0, DateTimeKind.Utc), null);

        // 2. Pending unpaid bank transfer (total 600_000) -> counts ONLY in awaitingBankTransferOrders (#1, remaining 600_000), NOT pendingConfirmationOrders
        await InsertOrderAsync(conn, "TP2611140002", activeCustomerId, OrderStatus.Pending, OrderPaymentMethod.BankTransfer,
            OrderPaymentStatus.Unpaid, 600_000L, 0L, 0L, false, new DateTime(2026, 11, 14, 6, 0, 0, DateTimeKind.Utc), null);

        // 3. Confirmed partially paid bank transfer (total 500_000, paid 200_000) -> counts in confirmedOrders (1) AND awaitingBankTransferOrders (#2, remaining 300_000)
        var bt2Id = await InsertOrderAsync(conn, "TP2611140003", activeCustomerId, OrderStatus.Confirmed, OrderPaymentMethod.BankTransfer,
            OrderPaymentStatus.PartiallyPaid, 500_000L, 0L, 0L, false, new DateTime(2026, 11, 14, 7, 0, 0, DateTimeKind.Utc), null);
        await InsertPaymentAsync(conn, bt2Id, PaymentMethod.BankTransfer, 200_000L, PaymentRecordStatus.Confirmed, app.OwnerId);

        // 4. Cancelled paid order -> needsRefundOrders (#1), with a cancellation refund (excluded from RF) still leaving net paid > 0
        var cancelledId = await InsertOrderAsync(conn, "TP2611100004", activeCustomerId, OrderStatus.Cancelled, OrderPaymentMethod.BankTransfer,
            OrderPaymentStatus.PartiallyRefunded, 300_000L, 0L, 0L, false, new DateTime(2026, 11, 10, 5, 0, 0, DateTimeKind.Utc), null);
        await InsertPaymentAsync(conn, cancelledId, PaymentMethod.BankTransfer, 300_000L, PaymentRecordStatus.Confirmed, app.OwnerId);
        await InsertRefundAsync(conn, cancelledId, RefundKind.Cancellation, 120_000L, 0L, new DateTime(2026, 11, 11, 5, 0, 0, DateTimeKind.Utc), app.OwnerId);

        // 5. Delivered current VN month (#1: 2026-10-31T17:30:00Z == 2026-11-01 00:30+07) + return refund (150_000) + approved return refund pending -> needsRefundOrders (#2)
        var del1Id = await InsertOrderAsync(conn, "TP2610300005", activeCustomerId, OrderStatus.Delivered, OrderPaymentMethod.Cod,
            OrderPaymentStatus.Paid, 1_000_000L, 100_000L, 30_000L, false,
            new DateTime(2026, 10, 30, 5, 0, 0, DateTimeKind.Utc),
            new DateTime(2026, 10, 31, 17, 30, 0, DateTimeKind.Utc));
        await InsertPaymentAsync(conn, del1Id, PaymentMethod.Cod, 450_000L, PaymentRecordStatus.AwaitingSettlement, app.OwnerId);
        var returnReqId = await InsertReturnRequestAsync(conn, "DT-DASH-01", del1Id, ReturnRequestStatus.Resolved, ReturnResolution.Refund, app.OwnerId);
        await InsertRefundAsync(conn, del1Id, RefundKind.Return, 150_000L, 20_000L, new DateTime(2026, 11, 5, 5, 0, 0, DateTimeKind.Utc), app.OwnerId, returnReqId);
        // Second return request approved for refund -> triggers needsRefundOrders (#2)
        await InsertReturnRequestAsync(conn, "DT-DASH-02", del1Id, ReturnRequestStatus.Approved, ReturnResolution.Refund, app.OwnerId);

        // 6. Delivered current VN month (#2) + overpayment refund (25_000, excluded from RF) + second unsettled COD (300_000 -> total COD 2 / 750_000)
        var del2Id = await InsertOrderAsync(conn, "TP2611080006", activeCustomerId, OrderStatus.Delivered, OrderPaymentMethod.Cod,
            OrderPaymentStatus.Paid, 400_000L, 0L, 20_000L, false,
            new DateTime(2026, 11, 8, 5, 0, 0, DateTimeKind.Utc),
            new DateTime(2026, 11, 10, 5, 0, 0, DateTimeKind.Utc));
        await InsertPaymentAsync(conn, del2Id, PaymentMethod.Cod, 300_000L, PaymentRecordStatus.AwaitingSettlement, app.OwnerId);
        await InsertRefundAsync(conn, del2Id, RefundKind.Overpayment, 25_000L, 0L, new DateTime(2026, 11, 11, 5, 0, 0, DateTimeKind.Utc), app.OwnerId);

        // 7. Prior VN month delivered order (2026-10-31T16:30:00Z == 2026-10-31 23:30+07) -> excluded from delivered count/R1/S,
        //    but its November adjustment refund (50_000) IS included in RF per BR-FIN-02!
        var prevMonthId = await InsertOrderAsync(conn, "TP2610290007", activeCustomerId, OrderStatus.Delivered, OrderPaymentMethod.BankTransfer,
            OrderPaymentStatus.Paid, 900_000L, 0L, 40_000L, false,
            new DateTime(2026, 10, 29, 5, 0, 0, DateTimeKind.Utc),
            new DateTime(2026, 10, 31, 16, 30, 0, DateTimeKind.Utc));
        await InsertRefundAsync(conn, prevMonthId, RefundKind.Adjustment, 50_000L, 0L, new DateTime(2026, 11, 12, 5, 0, 0, DateTimeKind.Utc), app.OwnerId);

        // 8. Backfilled delivered order in November + adjustment refund -> BOTH excluded (BR-FIN-01/02)
        var backfilledId = await InsertOrderAsync(conn, "TP2611030008", activeCustomerId, OrderStatus.Delivered, OrderPaymentMethod.Cod,
            OrderPaymentStatus.Paid, 700_000L, 0L, 15_000L, true,
            new DateTime(2026, 11, 3, 5, 0, 0, DateTimeKind.Utc),
            new DateTime(2026, 11, 5, 5, 0, 0, DateTimeKind.Utc));
        await InsertRefundAsync(conn, backfilledId, RefundKind.Adjustment, 80_000L, 0L, new DateTime(2026, 11, 6, 5, 0, 0, DateTimeKind.Utc), app.OwnerId);

        // 9. Inventory: 1 low-stock variant (balanced ledger) + 1 healthy-stock variant with ledger mismatch
        var productTypeId = await GetFirstProductTypeIdAsync(conn);
        var productId = await InsertProductAsync(conn, productTypeId, "Trà dashboard", "tra-dashboard");
        // Variant 1: threshold 5, on_hand 3, ledger 3 -> low stock, no mismatch
        var lowVarId = await InsertVariantAsync(conn, productId, "SKU-DASH-LOW", lowStockThreshold: 5);
        await InsertStockLevelAsync(conn, lowVarId, onHand: 3, reserved: 0);
        await InsertStockMovementAsync(conn, lowVarId, quantity: 3, onHandAfter: 3);
        // Variant 2: threshold 2, on_hand 10, ledger 8 -> NOT low stock, HAS mismatch
        var misVarId = await InsertVariantAsync(conn, productId, "SKU-DASH-MIS", lowStockThreshold: 2);
        await InsertStockLevelAsync(conn, misVarId, onHand: 10, reserved: 0);
        await InsertStockMovementAsync(conn, misVarId, quantity: 8, onHandAfter: 8);

        // 10. Follow-ups (FixedNowUtc = 2026-11-15 10:00 VN; end of day VN = 2026-11-15T17:00:00Z):
        //   Included #1: overdue (2026-11-14T10:00:00Z)
        await InsertInteractionAsync(conn, activeCustomerId, app.OwnerId, new DateTime(2026, 11, 14, 10, 0, 0, DateTimeKind.Utc), null);
        //   Included #2: due today at 23:30 VN (2026-11-15T16:30:00Z)
        await InsertInteractionAsync(conn, activeCustomerId, app.OwnerId, new DateTime(2026, 11, 15, 16, 30, 0, DateTimeKind.Utc), null);
        //   Excluded: due tomorrow at 00:00 VN (2026-11-15T17:00:00Z)
        await InsertInteractionAsync(conn, activeCustomerId, app.OwnerId, new DateTime(2026, 11, 15, 17, 0, 0, DateTimeKind.Utc), null);
        //   Excluded: already done
        await InsertInteractionAsync(conn, activeCustomerId, app.OwnerId, new DateTime(2026, 11, 15, 5, 0, 0, DateTimeKind.Utc), new DateTime(2026, 11, 15, 6, 0, 0, DateTimeKind.Utc));
        //   Excluded: erased customer
        await InsertInteractionAsync(conn, erasedCustomerId, app.OwnerId, new DateTime(2026, 11, 15, 5, 0, 0, DateTimeKind.Utc), null);
        //   Excluded: merged customer
        await InsertInteractionAsync(conn, mergedCustomerId, app.OwnerId, new DateTime(2026, 11, 15, 5, 0, 0, DateTimeKind.Utc), null);

        // 11. Outbox: 1 dead + 1 pending (only dead counts)
        await InsertOutboxAsync(conn, "dead");
        await InsertOutboxAsync(conn, "pending");
    }

    private static async Task<Guid> InsertCustomerAsync(NpgsqlConnection conn, string code, string fullName, string? phone, string contactStatus, Guid? mergedInto)
    {
        var id = Guid.CreateVersion7();
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO crm.customers (id, code, full_name, phone_e164, email, customer_group, is_vip, origin, acquisition_source, contact_status, search_text, merged_into_customer_id)
            VALUES (@id, @code, @full_name, @phone, @email, 'retail', false, 'admin', 'other', @status, @search, @merged)
            """, conn);
        cmd.Parameters.AddWithValue("id", id);
        cmd.Parameters.AddWithValue("code", code);
        cmd.Parameters.AddWithValue("full_name", fullName);
        cmd.Parameters.AddWithValue("phone", (object?)phone ?? DBNull.Value);
        cmd.Parameters.AddWithValue("email", contactStatus == "active" && mergedInto is null ? "private-customer@example.test" : (object)DBNull.Value);
        cmd.Parameters.AddWithValue("status", contactStatus);
        cmd.Parameters.AddWithValue("search", code.ToLowerInvariant());
        cmd.Parameters.AddWithValue("merged", (object?)mergedInto ?? DBNull.Value);
        await cmd.ExecuteNonQueryAsync();
        return id;
    }

    private static async Task<Guid> InsertOrderAsync(
        NpgsqlConnection conn, string code, Guid customerId, string status, string paymentMethod, string paymentStatus,
        long subtotalVnd, long discountVnd, long shippingFeeVnd, bool isBackfilled, DateTime placedAt, DateTime? deliveredAt)
    {
        var id = Guid.CreateVersion7();
        var totalVnd = subtotalVnd - discountVnd + shippingFeeVnd;
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO sales.orders (
                id, code, origin, sales_channel, customer_id, status, payment_method, payment_status,
                contact_name, contact_phone, receiver_name, receiver_phone, province_code, province_name, ward_name, address_line,
                subtotal_vnd, discount_vnd, shipping_fee_vnd, total_vnd, acquisition_source, is_first_purchase, placed_at, delivered_at, cancelled_at, is_backfilled
            ) VALUES (
                @id, @code, 'admin', 'phone', @cid, @status, @pm, @ps,
                'Khách riêng tư', '+84912345678', 'Khách riêng tư', '+84912345678', '01', 'Hà Nội', 'Phúc Xá', '12 Đường Kiểm Thử',
                @sub, @disc, @ship, @total, 'other', false, @placed, @delivered, @cancelled, @backfilled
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
        cmd.Parameters.AddWithValue("delivered", (object?)deliveredAt ?? DBNull.Value);
        cmd.Parameters.AddWithValue("cancelled", status == OrderStatus.Cancelled ? placedAt.AddHours(1) : (object)DBNull.Value);
        cmd.Parameters.AddWithValue("backfilled", isBackfilled);
        await cmd.ExecuteNonQueryAsync();
        return id;
    }

    private static async Task InsertPaymentAsync(NpgsqlConnection conn, Guid orderId, string method, long amountVnd, string status, Guid staffId)
    {
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO sales.payments (id, order_id, method, provider, amount_vnd, status, received_at, created_by, confirmed_by, confirmed_at)
            VALUES (@id, @oid, @method, 'manual', @amount, @status, now(), @staff, @confirmedBy, @confirmedAt)
            """, conn);
        cmd.Parameters.AddWithValue("id", Guid.CreateVersion7());
        cmd.Parameters.AddWithValue("oid", orderId);
        cmd.Parameters.AddWithValue("method", method);
        cmd.Parameters.AddWithValue("amount", amountVnd);
        cmd.Parameters.AddWithValue("status", status);
        cmd.Parameters.AddWithValue("staff", staffId);
        cmd.Parameters.AddWithValue("confirmedBy", status == PaymentRecordStatus.Confirmed ? staffId : (object)DBNull.Value);
        cmd.Parameters.AddWithValue("confirmedAt", status == PaymentRecordStatus.Confirmed ? DateTime.UtcNow : (object)DBNull.Value);
        await cmd.ExecuteNonQueryAsync();
    }

    private static async Task<Guid> InsertReturnRequestAsync(NpgsqlConnection conn, string code, Guid orderId, string status, string resolution, Guid staffId)
    {
        var id = Guid.CreateVersion7();
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO sales.return_requests (id, code, order_id, reason, description, status, resolution, requested_at, created_by)
            VALUES (@id, @code, @oid, 'defective', 'Kiểm thử hoàn tiền', @status, @res, now(), @staff)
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
        NpgsqlConnection conn, Guid orderId, string kind, long amountVnd, long shippingAmountVnd, DateTime refundedAt, Guid staffId, Guid? returnRequestId = null)
    {
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO sales.refunds (id, order_id, return_request_id, kind, amount_vnd, shipping_amount_vnd, method, reason, refunded_at, created_by)
            VALUES (@id, @oid, @rrid, @kind, @amount, @ship, 'bank_transfer', 'Kiểm thử hoàn tiền', @refundedAt, @staff)
            """, conn);
        cmd.Parameters.AddWithValue("id", Guid.CreateVersion7());
        cmd.Parameters.AddWithValue("oid", orderId);
        cmd.Parameters.AddWithValue("rrid", (object?)returnRequestId ?? DBNull.Value);
        cmd.Parameters.AddWithValue("kind", kind);
        cmd.Parameters.AddWithValue("amount", amountVnd);
        cmd.Parameters.AddWithValue("ship", shippingAmountVnd);
        cmd.Parameters.AddWithValue("refundedAt", refundedAt);
        cmd.Parameters.AddWithValue("staff", staffId);
        await cmd.ExecuteNonQueryAsync();
    }

    private static async Task<Guid> GetFirstProductTypeIdAsync(NpgsqlConnection conn)
    {
        await using var select = new NpgsqlCommand("SELECT id FROM catalog.product_types LIMIT 1", conn);
        var existing = await select.ExecuteScalarAsync();
        if (existing is Guid g) return g;

        var id = Guid.CreateVersion7();
        await using var insert = new NpgsqlCommand("""
            INSERT INTO catalog.product_types (id, code, sku_prefix, name, sort_order)
            VALUES (@id, 'tea', 'TRA', 'Trà', 1)
            """, conn);
        insert.Parameters.AddWithValue("id", id);
        await insert.ExecuteNonQueryAsync();
        return id;
    }

    private static async Task<Guid> InsertProductAsync(NpgsqlConnection conn, Guid productTypeId, string name, string slug)
    {
        var id = Guid.CreateVersion7();
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO catalog.products (id, sku_base, product_type_id, name, slug, status, published_at, search_text)
            VALUES (@id, 'TRA-DS-0001', @pt, @name, @slug, 'active', now(), @slug)
            """, conn);
        cmd.Parameters.AddWithValue("id", id);
        cmd.Parameters.AddWithValue("pt", productTypeId);
        cmd.Parameters.AddWithValue("name", name);
        cmd.Parameters.AddWithValue("slug", slug);
        await cmd.ExecuteNonQueryAsync();
        return id;
    }

    private static async Task<Guid> InsertVariantAsync(NpgsqlConnection conn, Guid productId, string sku, int lowStockThreshold)
    {
        var id = Guid.CreateVersion7();
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO catalog.variants (id, product_id, sku, name, position, price_vnd, low_stock_threshold, status)
            VALUES (@id, @pid, @sku, '100g', 1, 250000, @thr, 'active')
            """, conn);
        cmd.Parameters.AddWithValue("id", id);
        cmd.Parameters.AddWithValue("pid", productId);
        cmd.Parameters.AddWithValue("sku", sku);
        cmd.Parameters.AddWithValue("thr", lowStockThreshold);
        await cmd.ExecuteNonQueryAsync();
        return id;
    }

    private static async Task InsertStockLevelAsync(NpgsqlConnection conn, Guid variantId, int onHand, int reserved)
    {
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO inventory.stock_levels (variant_id, on_hand, reserved, avg_cost_vnd)
            VALUES (@vid, @onHand, @reserved, 120000)
            """, conn);
        cmd.Parameters.AddWithValue("vid", variantId);
        cmd.Parameters.AddWithValue("onHand", onHand);
        cmd.Parameters.AddWithValue("reserved", reserved);
        await cmd.ExecuteNonQueryAsync();
    }

    private static async Task InsertStockMovementAsync(NpgsqlConnection conn, Guid variantId, int quantity, int onHandAfter)
    {
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO inventory.stock_movements (id, variant_id, movement_type, quantity, on_hand_after, unit_cost_vnd, actor_type, occurred_at)
            VALUES (@id, @vid, 'opening', @qty, @after, 120000, 'system', now())
            """, conn);
        cmd.Parameters.AddWithValue("id", Guid.CreateVersion7());
        cmd.Parameters.AddWithValue("vid", variantId);
        cmd.Parameters.AddWithValue("qty", quantity);
        cmd.Parameters.AddWithValue("after", onHandAfter);
        await cmd.ExecuteNonQueryAsync();
    }

    private static async Task InsertInteractionAsync(NpgsqlConnection conn, Guid customerId, Guid staffId, DateTime followUpAt, DateTime? followUpDoneAt)
    {
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO crm.interactions (id, customer_id, staff_id, channel, kind, content, occurred_at, follow_up_at, follow_up_done_at, follow_up_result)
            VALUES (@id, @cid, @sid, 'zalo_personal', 'follow_up', 'Chăm sóc khách riêng tư', @occurred, @followUpAt, @doneAt, @result)
            """, conn);
        cmd.Parameters.AddWithValue("id", Guid.CreateVersion7());
        cmd.Parameters.AddWithValue("cid", customerId);
        cmd.Parameters.AddWithValue("sid", staffId);
        cmd.Parameters.AddWithValue("occurred", followUpAt.AddHours(-2));
        cmd.Parameters.AddWithValue("followUpAt", followUpAt);
        cmd.Parameters.AddWithValue("doneAt", (object?)followUpDoneAt ?? DBNull.Value);
        cmd.Parameters.AddWithValue("result", followUpDoneAt.HasValue ? "Đã liên hệ" : (object)DBNull.Value);
        await cmd.ExecuteNonQueryAsync();
    }

    private static async Task InsertOutboxAsync(NpgsqlConnection conn, string status)
    {
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO platform.outbox_messages (id, type, payload, occurred_at, available_at, attempts, status)
            VALUES (@id, 'InventoryAlert', '{}'::jsonb, now(), now(), 10, @status)
            """, conn);
        cmd.Parameters.AddWithValue("id", Guid.CreateVersion7());
        cmd.Parameters.AddWithValue("status", status);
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
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            if (!Request.Headers.TryGetValue("X-Test-Permissions", out var headerValues))
                return Task.FromResult(AuthenticateResult.NoResult());

            var claims = new List<Claim>
            {
                new(ClaimTypes.NameIdentifier, Guid.CreateVersion7().ToString("D")),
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
