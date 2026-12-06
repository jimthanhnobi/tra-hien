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
using TeaPremium.Application.Time;
using TeaPremium.Domain.Finance;
using TeaPremium.Domain.Orders;
using static TeaPremium.IntegrationTests.CustomersApiTests;

namespace TeaPremium.IntegrationTests;

public sealed class P404ProductsSlowStockCustomersApiTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private const string PnlUrl = "/api/v1/admin/reports/pnl";
    private const string ProductsUrl = "/api/v1/admin/reports/products";
    private const string SlowStockUrl = "/api/v1/admin/reports/slow-stock";
    private const string CustomersUrl = "/api/v1/admin/reports/customers";
    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    [Fact]
    public async Task TransportFailClosedAuthAndQueryValidationEnforceGapP407AndGapP409()
    {
        var clock = new FixedClock(new DateTimeOffset(2026, 11, 25, 3, 0, 0, TimeSpan.Zero));
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions { Clock = clock });
        await using (var db = app.OwnerContext())
            Assert.False(db.Database.HasPendingModelChanges());

        // Plain HTTP rejected with 400 https_required on all 3 endpoints.
        using (var httpClient = app.Factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            BaseAddress = new("http://localhost"),
            AllowAutoRedirect = false
        }))
        {
            foreach (var url in new[] { ProductsUrl, SlowStockUrl, CustomersUrl })
            {
                using var resp = await httpClient.GetAsync(url);
                await AssertProblemAsync(resp, HttpStatusCode.BadRequest, "https_required");
            }
        }

        // Anonymous rejected with 401 unauthenticated and Cache-Control: no-store.
        foreach (var url in new[] { ProductsUrl, SlowStockUrl, CustomersUrl })
        {
            using var anon = await app.Client.GetAsync(url);
            await AssertProblemAsync(anon, HttpStatusCode.Unauthorized, "unauthenticated");
            Assert.True(anon.Headers.CacheControl?.NoStore);
        }

        await app.LoginAsync();
        var salesEmail = await CreateStaffAsync(app, "sales");
        var contentEmail = await CreateStaffAsync(app, "content");

        // sales and content lack finance.read -> 403 forbidden on all 3 endpoints.
        foreach (var email in new[] { salesEmail, contentEmail })
        {
            using var staffClient = app.Factory.CreateClient(new WebApplicationFactoryClientOptions
            {
                BaseAddress = new("https://localhost"),
                AllowAutoRedirect = false
            });
            await LoginClientAsync(staffClient, email, StaffNewPassword);
            foreach (var url in new[] { ProductsUrl, SlowStockUrl, CustomersUrl })
            {
                using var resp = await staffClient.GetAsync(url);
                await AssertProblemAsync(resp, HttpStatusCode.Forbidden, "forbidden");
            }
        }

        // Owner receives 200 OK + Cache-Control: no-store on empty DB with defaults.
        using (var prodOk = await app.Client.GetAsync(ProductsUrl))
        {
            Assert.Equal(HttpStatusCode.OK, prodOk.StatusCode);
            Assert.True(prodOk.Headers.CacheControl?.NoStore);
            var view = (await prodOk.Content.ReadFromJsonAsync<ProductReportView>(WebJson))!;
            Assert.Equal(new DateOnly(2026, 11, 1), view.FromDate);
            Assert.Equal(new DateOnly(2026, 12, 1), view.ToDate);
            Assert.Equal("product", view.GroupBy);
            Assert.Equal("revenue", view.SortBy);
            Assert.Equal(1, view.Page);
            Assert.Equal(50, view.PageSize);
            Assert.Equal(0, view.TotalItems);
            Assert.Empty(view.Items);
            Assert.True(view.Completeness.IsComplete);
        }

        using (var slowOk = await app.Client.GetAsync(SlowStockUrl))
        {
            Assert.Equal(HttpStatusCode.OK, slowOk.StatusCode);
            Assert.True(slowOk.Headers.CacheControl?.NoStore);
            var view = (await slowOk.Content.ReadFromJsonAsync<SlowStockReportView>(WebJson))!;
            Assert.Equal(90, view.DaysThreshold);
            Assert.Equal(0, view.TotalItems);
            Assert.Equal(0L, view.InventoryValueVnd);
            Assert.Equal(0L, view.MissingAvgCostCount);
            Assert.False(view.HasIncompleteValuation);
            Assert.Null(view.WarningMessage);
        }

        // Valid boundary days=1 and days=3650 on /slow-stock.
        foreach (var days in new[] { 1, 3650 })
        {
            using var ok = await app.Client.GetAsync($"{SlowStockUrl}?days={days}");
            Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        }

        using (var custOk = await app.Client.GetAsync(CustomersUrl))
        {
            Assert.Equal(HttpStatusCode.OK, custOk.StatusCode);
            Assert.True(custOk.Headers.CacheControl?.NoStore);
            var view = (await custOk.Content.ReadFromJsonAsync<CustomerReportView>(WebJson))!;
            Assert.Equal(new DateOnly(2026, 11, 1), view.FromDate);
            Assert.Equal(new DateOnly(2026, 12, 1), view.ToDate);
            Assert.Equal(0L, view.ActiveCustomersCount);
            Assert.Equal(0L, view.NewCustomersCount);
            Assert.Equal(0L, view.ReturningCustomersCount);
            Assert.Equal(0L, view.AverageOrderValueVnd);
            Assert.Equal(0m, view.RepeatPurchaseRatePercent);
        }

        // Strict query validation -> 400 validation_failed.
        foreach (var badProductQuery in new[]
        {
            "?groupBy=",
            "?groupBy=%20",
            "?groupBy=PRODUCT",
            "?groupBy=category",
            "?sortBy=",
            "?sortBy=REVENUE",
            "?sortBy=margin",
            "?page=0",
            "?page=1000001",
            "?pageSize=0",
            "?pageSize=101",
            "?from=2026-11-01",
            "?from=2026-12-01&to=2026-11-01",
            "?from=2026-01-01&to=2031-01-02"
        })
        {
            using var bad = await app.Client.GetAsync(ProductsUrl + badProductQuery);
            await AssertProblemAsync(bad, HttpStatusCode.BadRequest, "validation_failed");
        }

        foreach (var badSlowQuery in new[]
        {
            "?days=0",
            "?days=-10",
            "?days=3651",
            "?page=0",
            "?page=1000001",
            "?pageSize=0",
            "?pageSize=101"
        })
        {
            using var bad = await app.Client.GetAsync(SlowStockUrl + badSlowQuery);
            await AssertProblemAsync(bad, HttpStatusCode.BadRequest, "validation_failed");
        }

        foreach (var badCustQuery in new[]
        {
            "?from=2026-11-01",
            "?to=2026-12-01",
            "?from=2026-11-01&to=2026-11-01",
            "?from=2026-01-01&to=2031-01-02"
        })
        {
            using var bad = await app.Client.GetAsync(CustomersUrl + badCustQuery);
            await AssertProblemAsync(bad, HttpStatusCode.BadRequest, "validation_failed");
        }

        // Strict single-permission isolation (GAP-P4-07):
        // - /products & /slow-stock require BOTH finance.read AND costs.read (fail-closed)
        // - /customers requires ONLY finance.read (MUST succeed WITHOUT costs.read!)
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

        foreach (var costProtectedUrl in new[] { ProductsUrl, SlowStockUrl })
        {
            foreach (var insufficient in new[] { "NONE", "finance.read", "costs.read", "finance.write,catalog.read" })
            {
                using var req = new HttpRequestMessage(HttpMethod.Get, costProtectedUrl);
                req.Headers.Add("X-Test-Permissions", insufficient);
                using var resp = await permApp.Client.SendAsync(req);
                await AssertProblemAsync(resp, HttpStatusCode.Forbidden, "forbidden");
            }

            using var both = new HttpRequestMessage(HttpMethod.Get, costProtectedUrl);
            both.Headers.Add("X-Test-Permissions", "finance.read,costs.read");
            using var ok = await permApp.Client.SendAsync(both);
            Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
            Assert.True(ok.Headers.CacheControl?.NoStore);
        }

        foreach (var insufficient in new[] { "NONE", "costs.read", "finance.write,customers.read" })
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, CustomersUrl);
            req.Headers.Add("X-Test-Permissions", insufficient);
            using var resp = await permApp.Client.SendAsync(req);
            await AssertProblemAsync(resp, HttpStatusCode.Forbidden, "forbidden");
        }

        // finance.read ALONE (without costs.read) MUST succeed on /customers!
        using (var financeOnly = new HttpRequestMessage(HttpMethod.Get, CustomersUrl))
        {
            financeOnly.Headers.Add("X-Test-Permissions", "finance.read");
            using var ok = await permApp.Client.SendAsync(financeOnly);
            Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
            Assert.True(ok.Headers.CacheControl?.NoStore);
        }
    }

    [Fact]
    public async Task BrFin07ProductsReconcile100PercentWithPnlAcrossAllFourDimensionsLargestRemainderAndUnclassified()
    {
        var clock = new FixedClock(new DateTimeOffset(2026, 11, 25, 3, 0, 0, TimeSpan.Zero));
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions { Clock = clock });
        await app.LoginAsync();

        await using var conn = new NpgsqlConnection(app.OwnerConnection);
        await conn.OpenAsync();

        var customerId = await InsertCustomerAsync(conn, "KH-P404-PROD", "Nguyễn Thị Ẩn Danh", "+84912000111", "andanh@example.com", hadLegacyPurchase: false);

        var typeTeapot = await InsertProductTypeAsync(conn, "am_tra_p404", "AM", "Ấm trà");
        var typeCup = await InsertProductTypeAsync(conn, "chen_tra_p404", "CH", "Chén trà");
        var matChuNe = await InsertMaterialAsync(conn, "ZN", "chu-ne-p404", "Chu Nê");
        var artChuBan = await InsertArtisanAsync(conn, "chu-ban-p404", "Chu Bân");

        // Product 1: has material + artisan.
        var (prod1, var1A, var1B) = await InsertProductWithTwoVariantsAsync(
            conn, "AM-ZN-4041", "am-tu-sa-p404-1", "Ấm Tử Sa Chu Nê", typeTeapot, matChuNe, artChuBan, "SKU-P404-1A", "SKU-P404-1B", Utc(2026, 1, 1, 0, 0));
        // Product 2: NULL material AND NULL artisan -> must group into "Chưa phân loại"!
        var (prod2, var2A, _) = await InsertProductWithTwoVariantsAsync(
            conn, "CH-XX-4042", "chen-moc-p404-2", "Chén Mộc Thủ Công", typeCup, null, null, "SKU-P404-2A", "SKU-P404-2B", Utc(2026, 1, 1, 0, 0));

        // Order 1 (Nov exact start boundary 2026-11-01 00:00 VN = 2026-10-31 17:00Z):
        // 3 equal lines of 100_000 (subtotal 300_000), discount 100 -> Largest Remainder tie-break order_lines.id ASC:
        // line1 (prod1, id ...0001) gets discount 34 -> R1=99_966, C1=120_000 -> GP=-20_034 (negative!)
        // line2 (prod1, id ...0002) gets discount 33 -> R1=99_967, C1=50_000  -> GP=+49_967
        // line3 (prod2, id ...0003) gets discount 33 -> R1=99_967, C1=40_000  -> GP=+59_967
        var novOrder1 = await InsertOrderAsync(
            conn, "TP2610314041", customerId, OrderStatus.Delivered, subtotalVnd: 300_000L, discountVnd: 100L, shippingFeeVnd: 30_000L,
            isBackfilled: false, placedAt: Utc(2026, 10, 31, 10, 0), deliveredAt: Utc(2026, 10, 31, 17, 0));
        await InsertOrderLineAsync(conn, Guid.Parse("01960000-0000-7000-8000-000000404001"), novOrder1, var1A, prod1, "SKU-P404-1A", 1, 100_000L, 120_000L);
        await InsertOrderLineAsync(conn, Guid.Parse("01960000-0000-7000-8000-000000404002"), novOrder1, var1B, prod1, "SKU-P404-1B", 1, 100_000L, 50_000L);
        await InsertOrderLineAsync(conn, Guid.Parse("01960000-0000-7000-8000-000000404003"), novOrder1, var2A, prod2, "SKU-P404-2A", 2, 50_000L, 20_000L);

        // Order 2 (Nov): prod2 line with NULL unit_cost_vnd -> triggers BR-FIN-03 completeness warning!
        var novOrder2 = await InsertOrderAsync(
            conn, "TP2611104042", customerId, OrderStatus.Delivered, subtotalVnd: 500_000L, discountVnd: 0L, shippingFeeVnd: 0L,
            isBackfilled: false, placedAt: Utc(2026, 11, 10, 2, 0), deliveredAt: Utc(2026, 11, 10, 5, 0));
        await InsertOrderLineAsync(conn, Guid.Parse("01960000-0000-7000-8000-000000404004"), novOrder2, var2A, prod2, "SKU-P404-2A", 5, 100_000L, null);

        // Order 3 (Nov): Backfilled order -> excluded when includeBackfilled=false, included when true.
        var novBackfill = await InsertOrderAsync(
            conn, "TP2611154043", customerId, OrderStatus.Delivered, subtotalVnd: 1_000_000L, discountVnd: 50_000L, shippingFeeVnd: 0L,
            isBackfilled: true, placedAt: Utc(2026, 11, 15, 2, 0), deliveredAt: Utc(2026, 11, 15, 3, 0));
        await InsertOrderLineAsync(conn, Guid.Parse("01960000-0000-7000-8000-000000404005"), novBackfill, var1A, prod1, "SKU-P404-1A", 1, 1_000_000L, 400_000L);

        // Boundary orders outside Nov (Oct 31 23:30 VN and Dec 1 00:00 VN) -> EXCLUDED!
        var octOrder = await InsertOrderAsync(
            conn, "TP2610314044", customerId, OrderStatus.Delivered, subtotalVnd: 9_000_000L, discountVnd: 0L, shippingFeeVnd: 0L,
            isBackfilled: false, placedAt: Utc(2026, 10, 31, 10, 0), deliveredAt: Utc(2026, 10, 31, 16, 30));
        await InsertOrderLineAsync(conn, Guid.CreateVersion7(), octOrder, var1A, prod1, "SKU-P404-1A", 1, 9_000_000L, 4_000_000L);

        var decOrder = await InsertOrderAsync(
            conn, "TP2611304045", customerId, OrderStatus.Delivered, subtotalVnd: 8_000_000L, discountVnd: 0L, shippingFeeVnd: 0L,
            isBackfilled: false, placedAt: Utc(2026, 11, 30, 10, 0), deliveredAt: Utc(2026, 11, 30, 17, 0));
        await InsertOrderLineAsync(conn, Guid.CreateVersion7(), decOrder, var1A, prod1, "SKU-P404-1A", 1, 8_000_000L, 3_000_000L);

        // Reconcile against P&L for BOTH includeBackfilled=false and includeBackfilled=true across ALL 4 groupBy values!
        foreach (var includeBackfilled in new[] { false, true })
        {
            var pnl = (await app.Client.GetFromJsonAsync<PnlReportView>(
                $"{PnlUrl}?from=2026-11-01&to=2026-12-01&includeBackfilled={includeBackfilled.ToString().ToLowerInvariant()}",
                WebJson))!;

            foreach (var groupBy in ProductReportGroupBy.All)
            {
                using var resp = await app.Client.GetAsync(
                    $"{ProductsUrl}?from=2026-11-01&to=2026-12-01&groupBy={groupBy}&includeBackfilled={includeBackfilled.ToString().ToLowerInvariant()}");
                Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
                Assert.True(resp.Headers.CacheControl?.NoStore);

                var rawJson = await resp.Content.ReadAsStringAsync();
                AssertZeroPiiInRawJson(rawJson, "Ẩn Danh", "912000111", "andanh@example.com");

                var view = JsonSerializer.Deserialize<ProductReportView>(rawJson, WebJson)!;
                Assert.Equal(groupBy, view.GroupBy);
                Assert.Equal(pnl.DeliveredOrdersCount, view.Totals.DeliveredOrdersCount);
                Assert.Equal(pnl.GrossMerchandiseVnd, view.Totals.LineNetRevenueVnd);
                Assert.Equal(pnl.SoldCogsVnd, view.Totals.SoldCogsVnd);
                Assert.Equal(pnl.GrossMerchandiseVnd - pnl.SoldCogsVnd, view.Totals.LineGrossProfitVnd);

                Assert.Equal(view.Totals.LineNetRevenueVnd, view.Items.Sum(x => x.LineNetRevenueVnd));
                Assert.Equal(view.Totals.SoldCogsVnd, view.Items.Sum(x => x.SoldCogsVnd));
                Assert.Equal(view.Totals.LineGrossProfitVnd, view.Items.Sum(x => x.LineGrossProfitVnd));

                // BR-FIN-03 completeness reflects the missing unit_cost_vnd line!
                Assert.False(view.Completeness.IsComplete);
                Assert.Equal(PnlCalculator.IncompleteProfitWarning, view.Completeness.WarningMessage);
                Assert.Equal(1L, view.Completeness.MissingOrderLineCostCount);
                Assert.Equal(1L, view.Totals.MissingCostLinesCount);

                if (groupBy is ProductReportGroupBy.Material or ProductReportGroupBy.Artisan)
                {
                    var unclassified = Assert.Single(view.Items, x => x.Key == ProductReportCalculator.UnclassifiedKey);
                    Assert.Null(unclassified.GroupId);
                    Assert.Null(unclassified.Code);
                    Assert.Equal(ProductReportCalculator.UnclassifiedName, unclassified.Name);
                    Assert.Equal(599_967L, unclassified.LineNetRevenueVnd);
                }
            }
        }

        // Verify Largest Remainder tie-break on prod1 (lines 1 & 2 got discounts 34 + 33 = 67 -> R1 = 199_933)
        // and pagination preserves full-period Totals on page=1&pageSize=1!
        var paged = (await app.Client.GetFromJsonAsync<ProductReportView>(
            $"{ProductsUrl}?from=2026-11-01&to=2026-12-01&groupBy=product&sortBy=revenue&page=1&pageSize=1",
            WebJson))!;
        Assert.Equal(2, paged.TotalItems);
        Assert.Single(paged.Items);
        Assert.Equal(prod2, paged.Items[0].GroupId); // 599_967 > 199_933
        Assert.Equal(799_900L, paged.Totals.LineNetRevenueVnd);

        var page2 = (await app.Client.GetFromJsonAsync<ProductReportView>(
            $"{ProductsUrl}?from=2026-11-01&to=2026-12-01&groupBy=product&sortBy=revenue&page=2&pageSize=1",
            WebJson))!;
        Assert.Single(page2.Items);
        Assert.Equal(prod1, page2.Items[0].GroupId);
        Assert.Equal(67L, page2.Items[0].AllocatedDiscountVnd);
        Assert.Equal(199_933L, page2.Items[0].LineNetRevenueVnd);
        Assert.Equal(170_000L, page2.Items[0].SoldCogsVnd);
        Assert.Equal(29_933L, page2.Items[0].LineGrossProfitVnd);
        Assert.Equal(799_900L, page2.Totals.LineNetRevenueVnd);
    }

    [Fact]
    public async Task BrFin07SlowStockFallbackChainInactiveVariantsValuationAndMissingAvgCost()
    {
        var nowUtc = new DateTimeOffset(2026, 11, 25, 12, 0, 0, TimeSpan.Zero);
        var now = nowUtc.UtcDateTime;
        var clock = new FixedClock(nowUtc);
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions { Clock = clock });
        await app.LoginAsync();

        await using var conn = new NpgsqlConnection(app.OwnerConnection);
        await conn.OpenAsync();
        var staffId = await GetOwnerStaffIdAsync(conn);

        var typeId = await InsertProductTypeAsync(conn, "slow_type_p404", "SL", "Ấm tồn kho");
        var matId = await InsertMaterialAsync(conn, "SL", "slow-mat-p404", "Đoạn Nê");
        var productId = await InsertProductAsync(conn, "SL-SL-4041", "am-ton-lau-p404", "Ấm Tồn Kho P4-04", typeId, matId, null, "active");

        // 1. Old sale (110d ago) + recent receipt (5d ago) -> last_sale_at wins -> INCLUDED (val 1_500_000)
        var vOldSale = await InsertVariantWithStockAsync(conn, productId, "SL-404-01", "active", 3, 1, 500_000L, now.AddDays(-200));
        await InsertMovementAsync(conn, vOldSale, "sale", -1, 500_000L, now.AddDays(-110), staffId);
        await InsertMovementAsync(conn, vOldSale, "receipt", 2, 500_000L, now.AddDays(-5), staffId);

        // 2. Never sold, created 200d ago, recent receipt (10d ago) -> EXCLUDED (no false positive on new stock!)
        var vRecentReceipt = await InsertVariantWithStockAsync(conn, productId, "SL-404-02", "active", 5, 0, 200_000L, now.AddDays(-200));
        await InsertMovementAsync(conn, vRecentReceipt, "receipt", 5, 200_000L, now.AddDays(-10), staffId);

        // 3. Never sold, old opening (95d ago) -> INCLUDED (val 600_000)
        var vOldOpening = await InsertVariantWithStockAsync(conn, productId, "SL-404-03", "active", 2, 0, 300_000L, now.AddDays(-200));
        await InsertMovementAsync(conn, vOldOpening, "opening", 2, 300_000L, now.AddDays(-95), staffId);

        // 4. Inactive variant with on_hand > 0, no movements, created 120d ago -> INCLUDED (val 400_000)
        var vInactive = await InsertVariantWithStockAsync(conn, productId, "SL-404-04", "inactive", 4, 0, 100_000L, now.AddDays(-120));

        // 5. Missing avg_cost_vnd (NULL), no movements, created 100d ago -> INCLUDED (missingAvgCostCount = 1)
        var vMissingCost = await InsertVariantWithStockAsync(conn, productId, "SL-404-05", "active", 2, 0, null, now.AddDays(-100));

        // 6. Exact cutoff boundary (created exactly 90d ago) -> INCLUDED (val 50_000)
        var vExactCutoff = await InsertVariantWithStockAsync(conn, productId, "SL-404-06", "active", 1, 0, 50_000L, now.AddDays(-90));

        // 7. Just inside cutoff (90d - 1s ago) -> EXCLUDED
        _ = await InsertVariantWithStockAsync(conn, productId, "SL-404-07", "active", 1, 0, 50_000L, now.AddDays(-90).AddSeconds(1));

        // 8. Zero on_hand even though old sale -> EXCLUDED
        var vZeroStock = await InsertVariantWithStockAsync(conn, productId, "SL-404-08", "active", 0, 0, 50_000L, now.AddDays(-400));
        await InsertMovementAsync(conn, vZeroStock, "sale", -1, 50_000L, now.AddDays(-300), staffId);

        using var resp = await app.Client.GetAsync(SlowStockUrl);
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        Assert.True(resp.Headers.CacheControl?.NoStore);
        var rawJson = await resp.Content.ReadAsStringAsync();
        AssertZeroPiiInRawJson(rawJson, "phone", "email", "address");

        var view = JsonSerializer.Deserialize<SlowStockReportView>(rawJson, WebJson)!;
        Assert.Equal(90, view.DaysThreshold);
        Assert.Equal(5, view.TotalItems);
        Assert.Equal(12L, view.TotalOnHandQuantity);
        Assert.Equal(2_550_000L, view.InventoryValueVnd);
        Assert.Equal(1L, view.MissingAvgCostCount);
        Assert.True(view.HasIncompleteValuation);
        Assert.NotNull(view.WarningMessage);

        Assert.Equal([vOldSale, vOldOpening, vInactive, vExactCutoff, vMissingCost], view.Items.Select(x => x.VariantId).ToArray());

        var inactiveItem = Assert.Single(view.Items, x => x.VariantId == vInactive);
        Assert.Equal("inactive", inactiveItem.VariantStatus);
        Assert.Equal(400_000L, inactiveItem.InventoryValueVnd);
        Assert.Equal(ProductReportCalculator.UnclassifiedName, inactiveItem.ArtisanName);

        var missingItem = Assert.Single(view.Items, x => x.VariantId == vMissingCost);
        Assert.Null(missingItem.AvgCostVnd);
        Assert.Null(missingItem.InventoryValueVnd);

        // Custom threshold ?days=105 filters out vOldOpening (95d), vMissingCost (100d), vExactCutoff (90d) -> only vOldSale & vInactive remain!
        var customDays = (await app.Client.GetFromJsonAsync<SlowStockReportView>($"{SlowStockUrl}?days=105", WebJson))!;
        Assert.Equal(105, customDays.DaysThreshold);
        Assert.Equal(2, customDays.TotalItems);
        Assert.Equal(0L, customDays.MissingAvgCostCount);
        Assert.False(customDays.HasIncompleteValuation);
        Assert.Null(customDays.WarningMessage);
        Assert.Equal(1_900_000L, customDays.InventoryValueVnd);
    }

    [Fact]
    public async Task BrFin06CustomersMutuallyExclusivePartitionBrRet04BackfillHadLegacyAndZeroPii()
    {
        var clock = new FixedClock(new DateTimeOffset(2026, 11, 25, 3, 0, 0, TimeSpan.Zero));
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions { Clock = clock });
        await app.LoginAsync();

        await using var conn = new NpgsqlConnection(app.OwnerConnection);
        await conn.OpenAsync();
        var staffId = await GetOwnerStaffIdAsync(conn);

        var typeId = await InsertProductTypeAsync(conn, "cust_type_p404", "CT", "Trà cụ");
        var (prodId, varId, _) = await InsertProductWithTwoVariantsAsync(
            conn, "CT-XX-4041", "tra-cu-p404", "Trà Cụ P4-04", typeId, null, null, "SKU-C404-A", "SKU-C404-B", Utc(2026, 1, 1, 0, 0));

        var custLegacy = await InsertCustomerAsync(conn, "KH-P404-A", "Nguyễn Văn Bí Mật", "+84912345671", "bimat1@example.com", hadLegacyPurchase: true);
        var custBackfill = await InsertCustomerAsync(conn, "KH-P404-B", "Trần Thị Bảo Mật", "+84912345672", "bimat2@example.com", hadLegacyPurchase: false);
        var custRet04 = await InsertCustomerAsync(conn, "KH-P404-C", "Lê Văn Hoàn Trả", "+84912345673", "bimat3@example.com", hadLegacyPurchase: false);
        var custNewTwo = await InsertCustomerAsync(conn, "KH-P404-D", "Phạm Khách Mới", "+84912345674", "bimat4@example.com", hadLegacyPurchase: false);
        var custOctOnly = await InsertCustomerAsync(conn, "KH-P404-E", "Hoàng Tháng Mười", "+84912345675", "bimat5@example.com", hadLegacyPurchase: false);
        _ = await InsertCustomerAsync(conn, "KH-P404-F", "Võ Legacy Không Đơn", "+84912345676", "bimat6@example.com", hadLegacyPurchase: true);
        var custDecOnly = await InsertCustomerAsync(conn, "KH-P404-G", "Đỗ Tháng Mười Hai", "+84912345677", "bimat7@example.com", hadLegacyPurchase: false);

        // Prior orders strictly before 2026-11-01 00:00 VN (2026-10-31 17:00Z):
        // 1. custBackfill: backfilled Oct order -> makes custBackfill RETURNING in Nov even when includeBackfilled=false!
        var priorBackfillOrder = await InsertOrderAsync(
            conn, "TP2610014041", custBackfill, OrderStatus.Delivered, 1_000_000L, 0L, 0L, isBackfilled: true,
            Utc(2026, 10, 1, 2, 0), Utc(2026, 10, 1, 3, 0));
        await InsertOrderLineAsync(conn, Guid.CreateVersion7(), priorBackfillOrder, varId, prodId, "SKU-C404-A", 1, 1_000_000L, 400_000L);

        // 2. custRet04: Oct order that was 100% returned via resolved+refund ReturnRequest & commercially refunded (BR-RET-04)
        //    -> DOES NOT count as prior purchase, so custRet04 MUST be classified as NEW in Nov!
        var priorRet04Order = await InsertOrderAsync(
            conn, "TP2610154042", custRet04, OrderStatus.Delivered, 900_000L, 100_000L, 30_000L, isBackfilled: false,
            Utc(2026, 10, 15, 2, 0), Utc(2026, 10, 16, 3, 0));
        var ret04LineId = Guid.CreateVersion7();
        await InsertOrderLineAsync(conn, ret04LineId, priorRet04Order, varId, prodId, "SKU-C404-A", 2, 450_000L, 200_000L);
        var rrId = await InsertReturnRequestAsync(conn, "RT-P404-001", priorRet04Order, ReturnRequestStatus.Resolved, ReturnResolution.Refund, staffId);
        await InsertReturnLineAsync(conn, rrId, ret04LineId, 2);
        await InsertRefundAsync(conn, priorRet04Order, rrId, RefundKind.Return, 800_000L, 0L, Utc(2026, 10, 20, 4, 0), staffId);

        // 3. custOctOnly: valid Oct order delivered at 2026-10-31 23:30 VN (16:30Z) -> outside Nov, counts in repeat denominator.
        var octOnlyOrder = await InsertOrderAsync(
            conn, "TP2610314043", custOctOnly, OrderStatus.Delivered, 600_000L, 0L, 0L, isBackfilled: false,
            Utc(2026, 10, 31, 10, 0), Utc(2026, 10, 31, 16, 30));
        await InsertOrderLineAsync(conn, Guid.CreateVersion7(), octOnlyOrder, varId, prodId, "SKU-C404-A", 1, 600_000L, 250_000L);

        // Period orders in Nov [2026-11-01 00:00 VN, 2026-12-01 00:00 VN):
        var nov1 = await InsertOrderAsync(conn, "TP2611014044", custLegacy, OrderStatus.Delivered, 1_000_000L, 0L, 30_000L, false, Utc(2026, 10, 31, 16, 0), Utc(2026, 10, 31, 17, 0));
        await InsertOrderLineAsync(conn, Guid.CreateVersion7(), nov1, varId, prodId, "SKU-C404-A", 1, 1_000_000L, 400_000L);

        var nov2 = await InsertOrderAsync(conn, "TP2611054045", custBackfill, OrderStatus.Delivered, 2_000_000L, 0L, 0L, false, Utc(2026, 11, 5, 2, 0), Utc(2026, 11, 5, 4, 0));
        await InsertOrderLineAsync(conn, Guid.CreateVersion7(), nov2, varId, prodId, "SKU-C404-A", 1, 2_000_000L, 800_000L);

        var nov3 = await InsertOrderAsync(conn, "TP2611084046", custRet04, OrderStatus.Delivered, 1_500_000L, 0L, 0L, false, Utc(2026, 11, 8, 2, 0), Utc(2026, 11, 8, 4, 0));
        await InsertOrderLineAsync(conn, Guid.CreateVersion7(), nov3, varId, prodId, "SKU-C404-A", 1, 1_500_000L, 600_000L);

        var nov4 = await InsertOrderAsync(conn, "TP2611104047", custNewTwo, OrderStatus.Delivered, 500_000L, 0L, 0L, false, Utc(2026, 11, 10, 2, 0), Utc(2026, 11, 10, 4, 0));
        await InsertOrderLineAsync(conn, Guid.CreateVersion7(), nov4, varId, prodId, "SKU-C404-A", 1, 500_000L, 200_000L);

        var nov5 = await InsertOrderAsync(conn, "TP2611124048", custNewTwo, OrderStatus.Delivered, 500_003L, 0L, 0L, false, Utc(2026, 11, 12, 2, 0), Utc(2026, 11, 12, 4, 0));
        await InsertOrderLineAsync(conn, Guid.CreateVersion7(), nov5, varId, prodId, "SKU-C404-A", 1, 500_003L, 200_000L);

        // Dec boundary order (2026-12-01 00:00 VN = 2026-11-30 17:00Z) -> EXCLUDED from Nov period AND repeat rate!
        var decOrder = await InsertOrderAsync(conn, "TP2611304049", custDecOnly, OrderStatus.Delivered, 7_000_000L, 0L, 0L, false, Utc(2026, 11, 30, 10, 0), Utc(2026, 11, 30, 17, 0));
        await InsertOrderLineAsync(conn, Guid.CreateVersion7(), decOrder, varId, prodId, "SKU-C404-A", 1, 7_000_000L, 3_000_000L);

        var pnl = (await app.Client.GetFromJsonAsync<PnlReportView>($"{PnlUrl}?from=2026-11-01&to=2026-12-01", WebJson))!;

        using var resp = await app.Client.GetAsync($"{CustomersUrl}?from=2026-11-01&to=2026-12-01");
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        Assert.True(resp.Headers.CacheControl?.NoStore);

        var rawJson = await resp.Content.ReadAsStringAsync();
        AssertZeroPiiInRawJson(
            rawJson,
            "Bí Mật", "Bảo Mật", "Hoàn Trả", "Khách Mới",
            "912345671", "912345672", "bimat1@", "bimat2@",
            "phone", "email", "address", "fullName", "cogs", "profit", "cost");

        var view = JsonSerializer.Deserialize<CustomerReportView>(rawJson, WebJson)!;

        // Reconcile R1 and DeliveredOrdersCount with P&L!
        Assert.Equal(pnl.DeliveredOrdersCount, view.DeliveredOrdersCount);
        Assert.Equal(pnl.GrossMerchandiseVnd, view.GrossMerchandiseVnd);
        Assert.Equal(5L, view.DeliveredOrdersCount);
        Assert.Equal(5_500_003L, view.GrossMerchandiseVnd);
        // 5_500_003 / 5 = 1_100_000.6 -> half-up = 1_100_001
        Assert.Equal(1_100_001L, view.AverageOrderValueVnd);

        // Mutually exclusive partition: new + returning == activeCustomers
        Assert.Equal(4L, view.ActiveCustomersCount);
        Assert.Equal(2L, view.ReturningCustomersCount); // custLegacy, custBackfill
        Assert.Equal(2L, view.NewCustomersCount);       // custRet04 (Oct order voided by BR-RET-04), custNewTwo
        Assert.Equal(view.ActiveCustomersCount, view.NewCustomersCount + view.ReturningCustomersCount);

        Assert.Equal(2L, view.ReturningCustomerOrdersCount);
        Assert.Equal(3L, view.NewCustomerOrdersCount);
        Assert.Equal(3_000_000L, view.ReturningCustomerGrossMerchandiseVnd);
        Assert.Equal(2_500_003L, view.NewCustomerGrossMerchandiseVnd);

        // Repeat purchase rate as of < 2026-12-01 VN:
        // Customers with >= 1 valid purchase: 6 (A=2, B=2, C=1, D=2, E=1, F=1; G excluded as Dec)
        // Repeat (>= 2): 3 (A, B, D) -> 50%
        Assert.Equal(6L, view.CustomersWithPurchasesCount);
        Assert.Equal(3L, view.RepeatCustomersCount);
        Assert.Equal(50m, view.RepeatPurchaseRatePercent);
    }

    private static void AssertZeroPiiInRawJson(string rawJson, params string[] forbiddenFragments)
    {
        foreach (var fragment in forbiddenFragments)
            Assert.DoesNotContain(fragment, rawJson, StringComparison.OrdinalIgnoreCase);
    }

    private static DateTime Utc(int y, int m, int d, int h, int min) =>
        new(y, m, d, h, min, 0, DateTimeKind.Utc);

    private static async Task<Guid> GetOwnerStaffIdAsync(NpgsqlConnection conn)
    {
        await using var cmd = new NpgsqlCommand("SELECT id FROM iam.staff_users LIMIT 1", conn);
        return (Guid)(await cmd.ExecuteScalarAsync())!;
    }

    private static async Task<Guid> InsertCustomerAsync(
        NpgsqlConnection conn,
        string code,
        string fullName,
        string phoneE164,
        string email,
        bool hadLegacyPurchase)
    {
        var id = Guid.CreateVersion7();
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO crm.customers (id, code, full_name, phone_e164, email, customer_group, origin, acquisition_source, contact_status, had_legacy_purchase, search_text)
            VALUES (@id, @code, @name, @phone, @email, 'retail', 'web', 'direct', 'active', @legacy, '')
            """, conn);
        cmd.Parameters.AddWithValue("id", id);
        cmd.Parameters.AddWithValue("code", code);
        cmd.Parameters.AddWithValue("name", fullName);
        cmd.Parameters.AddWithValue("phone", phoneE164);
        cmd.Parameters.AddWithValue("email", email);
        cmd.Parameters.AddWithValue("legacy", hadLegacyPurchase);
        await cmd.ExecuteNonQueryAsync();
        return id;
    }

    private static async Task<Guid> InsertProductTypeAsync(NpgsqlConnection conn, string code, string skuPrefix, string name)
    {
        var id = Guid.CreateVersion7();
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO catalog.product_types (id, code, sku_prefix, name)
            VALUES (@id, @code, @prefix, @name)
            """, conn);
        cmd.Parameters.AddWithValue("id", id);
        cmd.Parameters.AddWithValue("code", code);
        cmd.Parameters.AddWithValue("prefix", skuPrefix);
        cmd.Parameters.AddWithValue("name", name);
        await cmd.ExecuteNonQueryAsync();
        return id;
    }

    private static async Task<Guid> InsertMaterialAsync(NpgsqlConnection conn, string skuCode, string slug, string name)
    {
        var id = Guid.CreateVersion7();
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO catalog.materials (id, sku_code, slug, name, kind, status)
            VALUES (@id, @skuCode, @slug, @name, 'clay', 'published')
            """, conn);
        cmd.Parameters.AddWithValue("id", id);
        cmd.Parameters.AddWithValue("skuCode", skuCode);
        cmd.Parameters.AddWithValue("slug", slug);
        cmd.Parameters.AddWithValue("name", name);
        await cmd.ExecuteNonQueryAsync();
        return id;
    }

    private static async Task<Guid> InsertArtisanAsync(NpgsqlConnection conn, string slug, string name)
    {
        var id = Guid.CreateVersion7();
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO catalog.artisans (id, slug, name, status)
            VALUES (@id, @slug, @name, 'published')
            """, conn);
        cmd.Parameters.AddWithValue("id", id);
        cmd.Parameters.AddWithValue("slug", slug);
        cmd.Parameters.AddWithValue("name", name);
        await cmd.ExecuteNonQueryAsync();
        return id;
    }

    private static async Task<Guid> InsertProductAsync(
        NpgsqlConnection conn,
        string skuBase,
        string slug,
        string name,
        Guid productTypeId,
        Guid? materialId,
        Guid? artisanId,
        string status)
    {
        var id = Guid.CreateVersion7();
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO catalog.products (id, sku_base, product_type_id, slug, name, material_id, artisan_id, status, published_at)
            VALUES (@id, @skuBase, @typeId, @slug, @name, @matId, @artId, @status, @pubAt)
            """, conn);
        cmd.Parameters.AddWithValue("id", id);
        cmd.Parameters.AddWithValue("skuBase", skuBase);
        cmd.Parameters.AddWithValue("typeId", productTypeId);
        cmd.Parameters.AddWithValue("slug", slug);
        cmd.Parameters.AddWithValue("name", name);
        cmd.Parameters.AddWithValue("matId", (object?)materialId ?? DBNull.Value);
        cmd.Parameters.AddWithValue("artId", (object?)artisanId ?? DBNull.Value);
        cmd.Parameters.AddWithValue("status", status);
        cmd.Parameters.AddWithValue("pubAt", status == "active" ? DateTime.UtcNow : (object)DBNull.Value);
        await cmd.ExecuteNonQueryAsync();
        return id;
    }

    private static async Task<(Guid ProductId, Guid VariantA, Guid VariantB)> InsertProductWithTwoVariantsAsync(
        NpgsqlConnection conn,
        string skuBase,
        string slug,
        string name,
        Guid productTypeId,
        Guid? materialId,
        Guid? artisanId,
        string skuA,
        string skuB,
        DateTime createdAt)
    {
        var productId = await InsertProductAsync(conn, skuBase, slug, name, productTypeId, materialId, artisanId, "active");
        var varA = await InsertVariantWithStockAsync(conn, productId, skuA, "active", 10, 0, 100_000L, createdAt);
        var varB = await InsertVariantWithStockAsync(conn, productId, skuB, "active", 10, 0, 100_000L, createdAt);
        return (productId, varA, varB);
    }

    private static async Task<Guid> InsertVariantWithStockAsync(
        NpgsqlConnection conn,
        Guid productId,
        string sku,
        string status,
        int onHand,
        int reserved,
        long? avgCostVnd,
        DateTime createdAt)
    {
        var id = Guid.CreateVersion7();
        await using (var cmd = new NpgsqlCommand("""
            INSERT INTO catalog.variants (id, product_id, sku, price_vnd, status, created_at, updated_at)
            VALUES (@id, @pid, @sku, 1000000, @status, @created, @created)
            """, conn))
        {
            cmd.Parameters.AddWithValue("id", id);
            cmd.Parameters.AddWithValue("pid", productId);
            cmd.Parameters.AddWithValue("sku", sku);
            cmd.Parameters.AddWithValue("status", status);
            cmd.Parameters.AddWithValue("created", createdAt);
            await cmd.ExecuteNonQueryAsync();
        }

        await using (var stockCmd = new NpgsqlCommand("""
            INSERT INTO inventory.stock_levels (variant_id, on_hand, reserved, avg_cost_vnd)
            VALUES (@vid, @onHand, @reserved, @avg)
            """, conn))
        {
            stockCmd.Parameters.AddWithValue("vid", id);
            stockCmd.Parameters.AddWithValue("onHand", onHand);
            stockCmd.Parameters.AddWithValue("reserved", reserved);
            stockCmd.Parameters.AddWithValue("avg", (object?)avgCostVnd ?? DBNull.Value);
            await stockCmd.ExecuteNonQueryAsync();
        }

        return id;
    }

    private static async Task InsertMovementAsync(
        NpgsqlConnection conn,
        Guid variantId,
        string movementType,
        int quantity,
        long? unitCostVnd,
        DateTime occurredAt,
        Guid staffId)
    {
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO inventory.stock_movements (
                id, variant_id, movement_type, quantity, unit_cost_vnd, on_hand_after,
                actor_type, actor_id, occurred_at
            ) VALUES (
                @id, @vid, @type, @qty, @cost, 1,
                'staff', @staff, @at
            )
            """, conn);
        cmd.Parameters.AddWithValue("id", Guid.CreateVersion7());
        cmd.Parameters.AddWithValue("vid", variantId);
        cmd.Parameters.AddWithValue("type", movementType);
        cmd.Parameters.AddWithValue("qty", quantity);
        cmd.Parameters.AddWithValue("cost", (object?)unitCostVnd ?? DBNull.Value);
        cmd.Parameters.AddWithValue("staff", staffId);
        cmd.Parameters.AddWithValue("at", occurredAt);
        await cmd.ExecuteNonQueryAsync();
    }

    private static async Task<Guid> InsertOrderAsync(
        NpgsqlConnection conn,
        string code,
        Guid customerId,
        string status,
        long subtotalVnd,
        long discountVnd,
        long shippingFeeVnd,
        bool isBackfilled,
        DateTime placedAt,
        DateTime? deliveredAt)
    {
        var id = Guid.CreateVersion7();
        var totalVnd = subtotalVnd - discountVnd + shippingFeeVnd;
        var origin = isBackfilled ? "admin" : "web";
        var salesChannel = isBackfilled ? "in_person" : "web";
        DateTime? paymentDueAt = !isBackfilled ? placedAt.AddHours(24) : null;
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO sales.orders (
                id, code, origin, sales_channel, customer_id, status, payment_method, payment_status, payment_due_at,
                contact_name, contact_phone, receiver_name, receiver_phone, province_code, province_name, ward_name, address_line,
                subtotal_vnd, discount_vnd, shipping_fee_vnd, total_vnd, acquisition_source, is_first_purchase,
                placed_at, delivered_at, is_backfilled
            ) VALUES (
                @id, @code, @origin, @salesChannel, @cid, @status, 'bank_transfer', 'paid', @dueAt,
                'Khách Ẩn Danh', '+84912345678', 'Khách Ẩn Danh', '+84912345678', '01', 'Hà Nội', 'Ba Đình', '123 Đường Riêng Tư',
                @subtotal, @discount, @shipFee, @total, 'direct', false,
                @placed, @delivered, @backfilled
            )
            """, conn);
        cmd.Parameters.AddWithValue("id", id);
        cmd.Parameters.AddWithValue("code", code);
        cmd.Parameters.AddWithValue("origin", origin);
        cmd.Parameters.AddWithValue("salesChannel", salesChannel);
        cmd.Parameters.AddWithValue("cid", customerId);
        cmd.Parameters.AddWithValue("status", status);
        cmd.Parameters.AddWithValue("dueAt", (object?)paymentDueAt ?? DBNull.Value);
        cmd.Parameters.AddWithValue("subtotal", subtotalVnd);
        cmd.Parameters.AddWithValue("discount", discountVnd);
        cmd.Parameters.AddWithValue("shipFee", shippingFeeVnd);
        cmd.Parameters.AddWithValue("total", totalVnd);
        cmd.Parameters.AddWithValue("placed", placedAt);
        cmd.Parameters.AddWithValue("delivered", (object?)deliveredAt ?? DBNull.Value);
        cmd.Parameters.AddWithValue("backfilled", isBackfilled);
        await cmd.ExecuteNonQueryAsync();
        return id;
    }

    private static async Task InsertOrderLineAsync(
        NpgsqlConnection conn,
        Guid lineId,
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
                @id, @oid, @vid, @pid, @sku, 'Sản phẩm P4-04', @qty,
                @price, @price, 'list', @total, @cost
            )
            """, conn);
        cmd.Parameters.AddWithValue("id", lineId);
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
            VALUES (@id, @code, @oid, 'defective', 'Đổi trả P4-04', @status, @res, now(), @staff)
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

    private static async Task InsertReturnLineAsync(NpgsqlConnection conn, Guid returnRequestId, Guid orderLineId, int quantity)
    {
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO sales.return_lines (id, return_request_id, order_line_id, quantity, restockable)
            VALUES (@id, @rrid, @olid, @qty, true)
            """, conn);
        cmd.Parameters.AddWithValue("id", Guid.CreateVersion7());
        cmd.Parameters.AddWithValue("rrid", returnRequestId);
        cmd.Parameters.AddWithValue("olid", orderLineId);
        cmd.Parameters.AddWithValue("qty", quantity);
        await cmd.ExecuteNonQueryAsync();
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
            VALUES (@id, @oid, @rrid, @kind, @amount, @shipAmount, 'bank_transfer', 'Hoàn tiền P4-04', @at, @staff)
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

    private sealed class FixedClock(DateTimeOffset utcNow) : IClock
    {
        public DateTimeOffset UtcNow => utcNow;
    }

    private sealed class HeaderPermissionAuthHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder) : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        private static readonly Guid SyntheticActorId = Guid.Parse("01960000-0000-7000-8000-000000004004");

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
