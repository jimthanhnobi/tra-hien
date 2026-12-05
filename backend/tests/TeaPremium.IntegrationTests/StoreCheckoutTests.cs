using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using TeaPremium.Api.Iam;
using TeaPremium.Api.Store;
using TeaPremium.Application.Cart;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Orders;
using TeaPremium.Infrastructure.Outbox;
using TeaPremium.Infrastructure.Persistence;
using OrderRow = TeaPremium.Infrastructure.Persistence.Order;

namespace TeaPremium.IntegrationTests;

[System.Diagnostics.CodeAnalysis.SuppressMessage("Naming", "CA1707", Justification = "Preserve required BR/AC/G identifiers in test names.")]
public sealed class StoreCheckoutTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private static DateTimeOffset CurrentSecondUtc()
    {
        var utc = DateTimeOffset.UtcNow.AddMinutes(1);
        return new DateTimeOffset(utc.Year, utc.Month, utc.Day, utc.Hour, utc.Minute, utc.Second, TimeSpan.Zero);
    }

    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);
    private static readonly HashSet<string> ForbiddenQuoteFields = new(StringComparer.OrdinalIgnoreCase)
    {
        "onHand", "reserved", "available", "avgCostVnd", "lowStockThreshold", "costVnd", "tokenHash", "phone", "email"
    };

    private sealed class MutableClock(DateTimeOffset now) : IClock
    {
        public DateTimeOffset UtcNow { get; set; } = now;
    }

    private sealed class CustomerProbeStartupFilter(Guid customerAccountId) : IStartupFilter
    {
        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
        {
            app.Map("/__test-issue-customer", branch => branch.Run(async ctx =>
            {
                var identity = new ClaimsIdentity(
                    [new Claim(ClaimTypes.NameIdentifier, customerAccountId.ToString())],
                    StoreSecurity.CustomerScheme);
                await ctx.SignInAsync(StoreSecurity.CustomerScheme, new ClaimsPrincipal(identity));
                ctx.Response.StatusCode = StatusCodes.Status204NoContent;
            }));
            next(app);
        };
    }

    [Fact]
    public async Task BR_CRT_05_G10_QuoteCalculatesSaleVoucherShippingExcludesUnavailableAndBlocksPhoneOracle()
    {
        var clock = new MutableClock(CurrentSecondUtc());
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock));
        var seeded = await SeedCatalogAndLocationsAsync(app, clock.UtcNow);
        await SeedVoucherAsync(app, "TEA50K", "fixed", 50_000L, minOrderVnd: 200_000L, perCustomerLimit: 1, boundCustomerId: null, clock.UtcNow);

        using var client = CreateStoreClient(app);
        var csrf = await GetStoreCsrfAsync(client);

        // 1. CSRF required on POST /api/v1/store/checkout/quote.
        using (var noCsrf = await client.PostAsJsonAsync("/api/v1/store/checkout/quote", new { provinceCode = "79" }))
        {
            await AssertProblemAsync(noCsrf, HttpStatusCode.BadRequest, "csrf_invalid");
            Assert.True(noCsrf.Headers.CacheControl?.NoStore);
        }

        // 2. G10 Anti-oracle: sending "phone" field in quote body MUST fail with 400 validation_failed.
        using (var oracleReq = CreatePostJson("/api/v1/store/checkout/quote", csrf, """{"provinceCode":"79","phone":"0901234567"}"""))
        using (var oracleRes = await client.SendAsync(oracleReq))
        {
            await AssertProblemAsync(oracleRes, HttpStatusCode.BadRequest, "validation_failed");
            Assert.True(oracleRes.Headers.CacheControl?.NoStore);
        }

        // 3. G10: both discountCode & referralCode -> 400 validation_failed; referralCode alone -> 422 referral_not_available.
        using (var bothReq = CreatePostJson("/api/v1/store/checkout/quote", csrf, new { provinceCode = "79", discountCode = "TEA50K", referralCode = "REF123" }))
        using (var bothRes = await client.SendAsync(bothReq))
            await AssertProblemAsync(bothRes, HttpStatusCode.BadRequest, "validation_failed");

        using (var refReq = CreatePostJson("/api/v1/store/checkout/quote", csrf, new { provinceCode = "79", referralCode = "REF123" }))
        using (var refRes = await client.SendAsync(refReq))
            await AssertProblemAsync(refRes, HttpStatusCode.UnprocessableEntity, "referral_not_available");

        // 4. Add active sale-priced item (qty=2, sale=420k, list=500k) and an item that later becomes inactive.
        await PutCartItemAsync(client, csrf, seeded.RegularVariantId, 2);
        await PutCartItemAsync(client, csrf, seeded.SecondVariantId, 1);

        // Deactivate second variant -> must be excluded from merchandise and flagged unavailable.
        await app.ExecuteAsync($"UPDATE catalog.variants SET status = 'inactive' WHERE id = '{seeded.SecondVariantId}'");

        using var quoteReq = CreatePostJson("/api/v1/store/checkout/quote", csrf, new { provinceCode = "79", discountCode = "tea50k" });
        using var quoteRes = await client.SendAsync(quoteReq);
        Assert.Equal(HttpStatusCode.OK, quoteRes.StatusCode);
        Assert.True(quoteRes.Headers.CacheControl?.NoStore);

        var body = await quoteRes.Content.ReadAsStringAsync();
        AssertNoForbiddenFields(body, ForbiddenQuoteFields);

        var quote = JsonSerializer.Deserialize<StoreCheckoutQuoteView>(body, WebJson)!;
        Assert.Equal(2, quote.Lines.Count);
        Assert.True(quote.HasUnavailableItems);
        Assert.Equal(840_000L, quote.MerchandiseVnd); // 2 * 420k sale price
        Assert.Equal(50_000L, quote.DiscountVnd);
        Assert.Equal("TEA50K", quote.DiscountLabel);
        Assert.Equal(30_000L, quote.ShippingFeeVnd); // 790k < 1_000_000 freeship threshold
        Assert.Equal(820_000L, quote.TotalVnd);
        Assert.Contains(quote.Lines, l => l.VariantId == seeded.RegularVariantId && l.IsAvailable && l.PriceSource == "sale" && l.ListPriceVnd == 500_000L && l.UnitPriceVnd == 420_000L);
        Assert.Contains(quote.Lines, l => l.VariantId == seeded.SecondVariantId && !l.IsAvailable && l.UnavailableReason == "variant_not_sellable");
    }

    [Fact]
    public async Task BR_CRT_06_07_PlaceWebOrderCodBankTransferVietQrUtmIdempotentReplayAndOutbox()
    {
        var clock = new MutableClock(CurrentSecondUtc());
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock));
        var seeded = await SeedCatalogAndLocationsAsync(app, clock.UtcNow);
        await SeedBankSettingsAsync(app, "970436", "Vietcombank", "0123456789", "TRA HIEN");

        using var client = CreateStoreClient(app);
        var csrf = await GetStoreCsrfAsync(client);

        // 1. Add 1 regular variant (420k sale + 30k ship = 450k).
        await PutCartItemAsync(client, csrf, seeded.RegularVariantId, 1);

        // 2. Place COD order with tp_utm cookie containing allowed keys + malicious unknown key.
        var idemKey1 = Guid.NewGuid().ToString("D");
        var codBody = BuildPlaceOrderPayload(
            phone: "0901234567",
            email: null,
            paymentMethod: "cod",
            expectedTotalVnd: 450_000L,
            marketingConsent: false);

        using var codReq = CreatePostJson("/api/v1/store/checkout/orders", csrf, codBody, idemKey1);
        codReq.Headers.Add("Cookie", "tp_utm=" + Uri.EscapeDataString("""{"utm_source":"Google","utm_medium":"cpc","utm_campaign":"tet_2026","utm_content":"drop_me","email":"leak@x.invalid"}"""));

        StoreOrderCreatedView firstCreated;
        using (var codRes = await client.SendAsync(codReq))
        {
            Assert.Equal(HttpStatusCode.Created, codRes.StatusCode);
            Assert.True(codRes.Headers.CacheControl?.NoStore);
            // Must preserve tp_cart cookie on 201 (never emit deletion Set-Cookie for tp_cart).
            if (codRes.Headers.TryGetValues("Set-Cookie", out var setCookies))
                Assert.DoesNotContain(setCookies, c => c.StartsWith("tp_cart=", StringComparison.Ordinal));

            firstCreated = (await codRes.Content.ReadFromJsonAsync<StoreOrderCreatedView>(WebJson))!;
            Assert.True(OrderCode.IsValid(firstCreated.OrderCode));
            Assert.Equal("pending", firstCreated.Status);
            Assert.Equal(450_000L, firstCreated.TotalVnd);
            Assert.Equal("cod", firstCreated.PaymentMethod);
            Assert.Null(firstCreated.PaymentInstructions);
        }

        // DB assertions: cart deleted, customer created with google_ads, utm filtered, stock reserved, OrderPlaced outbox enqueued.
        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            Assert.Equal(0, await db.Set<Cart>().CountAsync());
            var order = await db.Set<OrderRow>().AsNoTracking().SingleAsync(x => x.Code == firstCreated.OrderCode);
            Assert.Equal("web", order.Origin);
            Assert.Equal("web", order.SalesChannel);
            Assert.Equal("google_ads", order.AcquisitionSource);
            Assert.True(order.IsFirstPurchase);
            Assert.NotNull(order.Utm);
            Assert.Contains("google", order.Utm!, StringComparison.Ordinal);
            Assert.DoesNotContain("utm_content", order.Utm!, StringComparison.Ordinal);
            Assert.DoesNotContain("leak@x.invalid", order.Utm!, StringComparison.Ordinal);

            var customer = await db.Set<Customer>().AsNoTracking().SingleAsync(x => x.Id == order.CustomerId);
            Assert.Equal("web", customer.Origin);
            Assert.Equal("google_ads", customer.AcquisitionSource);
            Assert.Equal("+84901234567", customer.PhoneE164);
            Assert.Null(customer.Email);

            var level = await db.Set<StockLevel>().AsNoTracking().SingleAsync(x => x.VariantId == seeded.RegularVariantId);
            Assert.Equal(1, level.Reserved);

            var outboxRow = await db.OutboxMessages.AsNoTracking().SingleAsync(x => x.Type == OrderEventTypes.OrderPlaced);
            Assert.Contains(firstCreated.OrderCode, outboxRow.Payload, StringComparison.Ordinal);
        }

        // 3. Guest idempotent replay with SAME Idempotency-Key & SAME body (tp_cart cookie preserved!) -> replays exact 201!
        using (var replayReq = CreatePostJson("/api/v1/store/checkout/orders", csrf, codBody, idemKey1))
        using (var replayRes = await client.SendAsync(replayReq))
        {
            Assert.Equal(HttpStatusCode.Created, replayRes.StatusCode);
            Assert.True(replayRes.Headers.CacheControl?.NoStore);
            var replayed = (await replayRes.Content.ReadFromJsonAsync<StoreOrderCreatedView>(WebJson))!;
            Assert.Equal(firstCreated.OrderCode, replayed.OrderCode);
            Assert.Equal(firstCreated.TotalVnd, replayed.TotalVnd);
        }

        // 4. Idempotency-Mode: replay-only hits existing receipt; unknown key returns 409 idempotency_reconciliation_required; mutated body returns 409 idempotency_key_reused.
        using (var replayOnlyReq = CreatePostJson("/api/v1/store/checkout/orders", csrf, codBody, idemKey1, idempotencyMode: "replay-only"))
        using (var replayOnlyRes = await client.SendAsync(replayOnlyReq))
        {
            Assert.Equal(HttpStatusCode.Created, replayOnlyRes.StatusCode);
            var replayed = (await replayOnlyRes.Content.ReadFromJsonAsync<StoreOrderCreatedView>(WebJson))!;
            Assert.Equal(firstCreated.OrderCode, replayed.OrderCode);
        }

        using (var missingReplayReq = CreatePostJson("/api/v1/store/checkout/orders", csrf, codBody, Guid.NewGuid().ToString("D"), idempotencyMode: "replay-only"))
        using (var missingReplayRes = await client.SendAsync(missingReplayReq))
            await AssertProblemAsync(missingReplayRes, HttpStatusCode.Conflict, "idempotency_reconciliation_required");

        var differentBody = BuildPlaceOrderPayload(phone: "0901234567", email: "new@example.invalid", paymentMethod: "cod", expectedTotalVnd: 450_000L, marketingConsent: false);
        using (var reusedKeyReq = CreatePostJson("/api/v1/store/checkout/orders", csrf, differentBody, idemKey1))
        using (var reusedKeyRes = await client.SendAsync(reusedKeyReq))
            await AssertProblemAsync(reusedKeyRes, HttpStatusCode.Conflict, "idempotency_key_reused");

        // 5. Place bank_transfer order for SAME phone with email -> links to existing customer, fills missing email, does NOT overwrite full_name, returns valid VietQR!
        await PutCartItemAsync(client, csrf, seeded.RegularVariantId, 1);
        var bankBody = BuildPlaceOrderPayload(
            name: "Different Name Should Not Overwrite",
            phone: "0901234567",
            email: "filled@example.invalid",
            paymentMethod: "bank_transfer",
            expectedTotalVnd: 450_000L,
            marketingConsent: false);

        using var bankReq = CreatePostJson("/api/v1/store/checkout/orders", csrf, bankBody, Guid.NewGuid().ToString("D"));
        using var bankRes = await client.SendAsync(bankReq);
        Assert.Equal(HttpStatusCode.Created, bankRes.StatusCode);
        var bankCreated = (await bankRes.Content.ReadFromJsonAsync<StoreOrderCreatedView>(WebJson))!;
        Assert.Equal("bank_transfer", bankCreated.PaymentMethod);
        Assert.NotNull(bankCreated.PaymentInstructions);
        Assert.Equal("Vietcombank", bankCreated.PaymentInstructions!.BankName);
        Assert.Equal("0123456789", bankCreated.PaymentInstructions.AccountNumber);
        Assert.Equal("TRA HIEN", bankCreated.PaymentInstructions.AccountName);
        Assert.Equal(450_000L, bankCreated.PaymentInstructions.AmountVnd);
        Assert.Equal(bankCreated.OrderCode, bankCreated.PaymentInstructions.TransferContent);
        Assert.Equal(clock.UtcNow.AddHours(24), bankCreated.PaymentInstructions.DueAt);
        Assert.True(VietQrPayloadBuilder.VerifyCrc(bankCreated.PaymentInstructions.VietQrPayload));
        Assert.Contains("A000000727", bankCreated.PaymentInstructions.VietQrPayload, StringComparison.Ordinal);
        Assert.Contains("QRIBFTTA", bankCreated.PaymentInstructions.VietQrPayload, StringComparison.Ordinal);
        Assert.Contains(bankCreated.OrderCode, bankCreated.PaymentInstructions.VietQrPayload, StringComparison.Ordinal);

        // Verify BR-CRT-07 customer merge & OrderPlaced outbox dispatch does not break P3-06/P2-13 subscribers.
        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            Assert.Equal(1, await db.Set<Customer>().CountAsync());
            var customer = await db.Set<Customer>().AsNoTracking().SingleAsync();
            Assert.Equal("Nguyen Van Khach", customer.FullName); // Preserved original name
            Assert.Equal("filled@example.invalid", customer.Email); // Filled missing email
            Assert.Equal("google_ads", customer.AcquisitionSource); // Preserved acquisition_source

            var processor = scope.ServiceProvider.GetRequiredService<OutboxBatchProcessor>();
            var processed = await processor.ProcessAsync(20, CancellationToken.None);
            Assert.True(processed >= 2);
            var deadCount = await db.OutboxMessages.AsNoTracking().CountAsync(x => x.Status == "dead");
            Assert.Equal(0, deadCount);
        }
    }

    [Fact]
    public async Task GAP_P302_01_ZeroVndOrderAndMissingOrDisabledPaymentMethod()
    {
        var clock = new MutableClock(CurrentSecondUtc());
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock));
        var seeded = await SeedCatalogAndLocationsAsync(app, clock.UtcNow);

        using var client = CreateStoreClient(app);
        var csrf = await GetStoreCsrfAsync(client);
        await PutCartItemAsync(client, csrf, seeded.RegularVariantId, 1);

        // 1. No payment.bank configured -> bank_transfer with total > 0 returns 422 payment_method_unavailable.
        var body = BuildPlaceOrderPayload(phone: "0902222333", email: null, paymentMethod: "bank_transfer", expectedTotalVnd: 450_000L, marketingConsent: false);
        using (var req = CreatePostJson("/api/v1/store/checkout/orders", csrf, body, Guid.NewGuid().ToString("D")))
        using (var res = await client.SendAsync(req))
            await AssertProblemAsync(res, HttpStatusCode.UnprocessableEntity, "payment_method_unavailable");

        // 2. 0-VND order (100% voucher + 0 shipping) succeeds with bank_transfer even WITHOUT payment.bank, paymentInstructions == null!
        await app.ExecuteAsync("UPDATE platform.settings SET value = '0' WHERE key = 'shipping.flat_fee_vnd'");
        await SeedVoucherAsync(app, "FREE420K", "fixed", 420_000L, minOrderVnd: 0L, perCustomerLimit: 1, boundCustomerId: null, clock.UtcNow);

        var zeroBody = BuildPlaceOrderPayload(
            phone: "0902222333",
            email: null,
            paymentMethod: "bank_transfer",
            expectedTotalVnd: 0L,
            marketingConsent: false,
            discountCode: "FREE420K");

        using (var req = CreatePostJson("/api/v1/store/checkout/orders", csrf, zeroBody, Guid.NewGuid().ToString("D")))
        using (var res = await client.SendAsync(req))
        {
            Assert.Equal(HttpStatusCode.Created, res.StatusCode);
            var created = (await res.Content.ReadFromJsonAsync<StoreOrderCreatedView>(WebJson))!;
            Assert.Equal(0L, created.TotalVnd);
            Assert.Equal("pending", created.Status);
            Assert.Equal("bank_transfer", created.PaymentMethod);
            Assert.Null(created.PaymentInstructions);

            await using var scope = app.Factory.Services.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var row = await db.Set<OrderRow>().AsNoTracking().SingleAsync(x => x.Code == created.OrderCode);
            Assert.Equal("paid", row.PaymentStatus);
            Assert.NotNull(row.PaymentDueAt);
        }

        // 3. Disabling COD in payment.methods_enabled -> 422 payment_method_unavailable.
        await app.ExecuteAsync("""UPDATE platform.settings SET value = '["bank_transfer"]' WHERE key = 'payment.methods_enabled'""");
        await PutCartItemAsync(client, csrf, seeded.RegularVariantId, 1);

        var codBody = BuildPlaceOrderPayload(phone: "0902222333", email: null, paymentMethod: "cod", expectedTotalVnd: 420_000L, marketingConsent: false);
        using (var req = CreatePostJson("/api/v1/store/checkout/orders", csrf, codBody, Guid.NewGuid().ToString("D")))
        using (var res = await client.SendAsync(req))
            await AssertProblemAsync(res, HttpStatusCode.UnprocessableEntity, "payment_method_unavailable");
    }

    [Fact]
    public async Task AC_P3_01_PriceChangedReturns409QuoteDataWithoutPiiAndOutOfStockCapsAvailable()
    {
        var clock = new MutableClock(CurrentSecondUtc());
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock));
        var seeded = await SeedCatalogAndLocationsAsync(app, clock.UtcNow, regularOnHand: 20);

        using var client = CreateStoreClient(app);
        var csrf = await GetStoreCsrfAsync(client);
        await PutCartItemAsync(client, csrf, seeded.RegularVariantId, 2);

        // Quote shows 2 * 420k + 30k = 870k.
        using (var qReq = CreatePostJson("/api/v1/store/checkout/quote", csrf, new { provinceCode = "79" }))
        using (var qRes = await client.SendAsync(qReq))
        {
            Assert.Equal(HttpStatusCode.OK, qRes.StatusCode);
            var q = (await qRes.Content.ReadFromJsonAsync<StoreCheckoutQuoteView>(WebJson))!;
            Assert.Equal(870_000L, q.TotalVnd);
        }

        // Admin ends sale price so effective price rises from 420k to 500k (2 * 500k = 1_000_000 -> freeship -> total = 1_000_000).
        await app.ExecuteAsync($"DELETE FROM pricing.sale_prices WHERE variant_id = '{seeded.RegularVariantId}'");

        var staleOrderBody = BuildPlaceOrderPayload(
            phone: "0903333444",
            email: "secret-buyer@example.invalid",
            paymentMethod: "cod",
            expectedTotalVnd: 870_000L,
            marketingConsent: false);

        using (var req = CreatePostJson("/api/v1/store/checkout/orders", csrf, staleOrderBody, Guid.NewGuid().ToString("D")))
        using (var res = await client.SendAsync(req))
        {
            Assert.Equal(HttpStatusCode.Conflict, res.StatusCode);
            Assert.True(res.Headers.CacheControl?.NoStore);
            var text = await res.Content.ReadAsStringAsync();
            Assert.DoesNotContain("0903333444", text, StringComparison.Ordinal);
            Assert.DoesNotContain("+8490333444", text, StringComparison.Ordinal);
            Assert.DoesNotContain("secret-buyer@example.invalid", text, StringComparison.Ordinal);
            Assert.DoesNotContain("Nguyen Van Khach", text, StringComparison.Ordinal);

            using var doc = JsonDocument.Parse(text);
            Assert.Equal("price_changed", doc.RootElement.GetProperty("code").GetString());
            var data = doc.RootElement.GetProperty("data");
            Assert.Equal(870_000L, data.GetProperty("expectedTotalVnd").GetInt64());
            var freshQuote = data.GetProperty("quote");
            Assert.Equal(1_000_000L, freshQuote.GetProperty("totalVnd").GetInt64());
            AssertNoForbiddenFields(freshQuote.GetRawText(), ForbiddenQuoteFields);
        }

        // Verify rollback: 0 orders created, cart still exists.
        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            Assert.Equal(0, await db.Set<OrderRow>().CountAsync());
            Assert.Equal(1, await db.Set<Cart>().CountAsync());
        }

        // Out-of-stock available cap test: cart has qty=5, lower stock to 3 (with max_quantity_per_line_web = 10 -> available = 3).
        await PutCartItemAsync(client, csrf, seeded.RegularVariantId, 5);
        await app.ExecuteAsync($"UPDATE inventory.stock_levels SET on_hand = 3, reserved = 0 WHERE variant_id = '{seeded.RegularVariantId}'");

        var oosBody = BuildPlaceOrderPayload(phone: "0903333444", email: null, paymentMethod: "cod", expectedTotalVnd: 2_500_000L, marketingConsent: false);
        using (var req = CreatePostJson("/api/v1/store/checkout/orders", csrf, oosBody, Guid.NewGuid().ToString("D")))
        using (var res = await client.SendAsync(req))
        {
            Assert.Equal(HttpStatusCode.Conflict, res.StatusCode);
            using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync());
            Assert.Equal("out_of_stock", doc.RootElement.GetProperty("code").GetString());
            var data = doc.RootElement.GetProperty("data");
            Assert.Equal(seeded.RegularVariantId, data.GetProperty("variantId").GetGuid());
            Assert.Equal("SKU-REG-01", data.GetProperty("sku").GetString());
            Assert.Equal(3, data.GetProperty("available").GetInt32());
        }

        // Out-of-stock cap when raw available (6) exceeds max_quantity_per_line_web (4) and cart line requests 8 (via raised setting then lowered, or direct stock test):
        // Test with max_quantity_per_line_web = 10, cart has 10, stock = 8 -> available = 8; then verify unique piece with stock = 0 returns available = 0.
        await PutCartItemAsync(client, csrf, seeded.RegularVariantId, 0);
        await PutCartItemAsync(client, csrf, seeded.UniqueVariantId, 1);
        await app.ExecuteAsync($"UPDATE inventory.stock_levels SET on_hand = 0, reserved = 0 WHERE variant_id = '{seeded.UniqueVariantId}'");

        var uniqueOosBody = BuildPlaceOrderPayload(phone: "0903333444", email: null, paymentMethod: "cod", expectedTotalVnd: 3_500_000L, marketingConsent: false);
        using (var req = CreatePostJson("/api/v1/store/checkout/orders", csrf, uniqueOosBody, Guid.NewGuid().ToString("D")))
        using (var res = await client.SendAsync(req))
        {
            Assert.Equal(HttpStatusCode.Conflict, res.StatusCode);
            using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync());
            Assert.Equal("out_of_stock", doc.RootElement.GetProperty("code").GetString());
            var data = doc.RootElement.GetProperty("data");
            Assert.Equal(seeded.UniqueVariantId, data.GetProperty("variantId").GetGuid());
            Assert.Equal(0, data.GetProperty("available").GetInt32());
        }
    }

    [Fact]
    public async Task G06_CheckoutMarketingConsentTrueGrantsAndRedactsEvidenceAndFalseDoesNotRevoke()
    {
        var clock = new MutableClock(CurrentSecondUtc());
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock));
        var seeded = await SeedCatalogAndLocationsAsync(app, clock.UtcNow);

        using var client = CreateStoreClient(app);
        var csrf = await GetStoreCsrfAsync(client);

        // 1. Order 1 with marketingConsent = true -> creates crm.consents row + audited with evidence redacted.
        await PutCartItemAsync(client, csrf, seeded.RegularVariantId, 1);
        var consentTrueBody = BuildPlaceOrderPayload(
            phone: "0904444555",
            email: null,
            paymentMethod: "cod",
            expectedTotalVnd: 450_000L,
            marketingConsent: true);

        string firstOrderCode;
        using (var req = CreatePostJson("/api/v1/store/checkout/orders", csrf, consentTrueBody, Guid.NewGuid().ToString("D")))
        using (var res = await client.SendAsync(req))
        {
            Assert.Equal(HttpStatusCode.Created, res.StatusCode);
            firstOrderCode = (await res.Content.ReadFromJsonAsync<StoreOrderCreatedView>(WebJson))!.OrderCode;
        }

        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var consent = await db.Set<Consent>().AsNoTracking().SingleAsync();
            Assert.Equal("zalo_personal", consent.Channel);
            Assert.Equal("marketing_new_products", consent.Purpose);
            Assert.Equal("granted", consent.Status);
            Assert.Equal("checkout", consent.Source);
            Assert.Equal(firstOrderCode, consent.Evidence);

            var auditRow = await db.AuditLogs.AsNoTracking()
                .SingleAsync(x => x.EntityType == "crm.consents" && x.EntityId == consent.Id);
            Assert.DoesNotContain(firstOrderCode, auditRow.Changes, StringComparison.Ordinal);
            using var changesDoc = JsonDocument.Parse(auditRow.Changes);
            Assert.Equal("[redacted]", changesDoc.RootElement.GetProperty("evidence").GetProperty("after").GetString());
            Assert.Equal("granted", changesDoc.RootElement.GetProperty("status").GetProperty("after").GetString());
            Assert.Equal("checkout", changesDoc.RootElement.GetProperty("source").GetProperty("after").GetString());
        }

        // 2. Order 2 for same customer with marketingConsent = false -> MUST NOT revoke existing consent!
        await PutCartItemAsync(client, csrf, seeded.RegularVariantId, 1);
        var consentFalseBody = BuildPlaceOrderPayload(
            phone: "0904444555",
            email: null,
            paymentMethod: "cod",
            expectedTotalVnd: 450_000L,
            marketingConsent: false);

        using (var req = CreatePostJson("/api/v1/store/checkout/orders", csrf, consentFalseBody, Guid.NewGuid().ToString("D")))
        using (var res = await client.SendAsync(req))
            Assert.Equal(HttpStatusCode.Created, res.StatusCode);

        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var consent = await db.Set<Consent>().AsNoTracking().SingleAsync();
            Assert.Equal("granted", consent.Status);
            Assert.Equal(firstOrderCode, consent.Evidence);
        }
    }

    [Fact]
    public async Task BR_CRT_07_G10_LoggedInCustomerVoucherLimitSaveAddressAndAdminCookieIsolation()
    {
        var clock = new MutableClock(CurrentSecondUtc());
        var customerAccountId = Guid.CreateVersion7();

        await using var app = await P009Harness.CreateAsync(fixture, services =>
        {
            services.Replace(ServiceDescriptor.Singleton<IClock>(clock));
            services.AddAuthentication().AddCookie(StoreSecurity.CustomerScheme, options =>
            {
                options.Cookie.Name = "__Host-tp_customer";
                options.Cookie.Path = "/";
                options.Cookie.HttpOnly = true;
                options.Cookie.SecurePolicy = CookieSecurePolicy.Always;
                options.Cookie.SameSite = SameSiteMode.Lax;
            });
            services.AddSingleton<IStartupFilter>(new CustomerProbeStartupFilter(customerAccountId));
        });

        var seeded = await SeedCatalogAndLocationsAsync(app, clock.UtcNow);
        var customerId = await SeedCustomerWithAccountAsync(app, customerAccountId, "+84905555666", clock.UtcNow);
        await SeedVoucherAsync(app, "BOUND50K", "fixed", 50_000L, minOrderVnd: 200_000L, perCustomerLimit: 1, boundCustomerId: customerId, clock.UtcNow);
        await SeedVoucherAsync(app, "ONCE50K", "fixed", 50_000L, minOrderVnd: 200_000L, perCustomerLimit: 1, boundCustomerId: null, clock.UtcNow);

        // 1. Logged-in customer signs into CustomerCookie, quotes bound voucher, places order buying for another phone with saveAddress=true.
        using var customerClient = CreateStoreClient(app);
        using (var signIn = await customerClient.GetAsync("/__test-issue-customer"))
            Assert.Equal(HttpStatusCode.NoContent, signIn.StatusCode);

        var customerCsrf = await GetStoreCsrfAsync(customerClient);
        await PutCartItemAsync(customerClient, customerCsrf, seeded.RegularVariantId, 1);

        using (var quoteReq = CreatePostJson("/api/v1/store/checkout/quote", customerCsrf, new { provinceCode = "79", discountCode = "BOUND50K" }))
        using (var quoteRes = await customerClient.SendAsync(quoteReq))
        {
            Assert.Equal(HttpStatusCode.OK, quoteRes.StatusCode);
            var quote = (await quoteRes.Content.ReadFromJsonAsync<StoreCheckoutQuoteView>(WebJson))!;
            Assert.Equal(50_000L, quote.DiscountVnd);
            Assert.Equal(400_000L, quote.TotalVnd); // 420k - 50k + 30k
        }

        // Place order with different contact phone (buying for someone else) + saveAddress=true.
        var loggedInBody = BuildPlaceOrderPayload(
            phone: "0907777888",
            email: null,
            paymentMethod: "cod",
            expectedTotalVnd: 400_000L,
            marketingConsent: false,
            saveAddress: true,
            discountCode: "BOUND50K");

        using (var req = CreatePostJson("/api/v1/store/checkout/orders", customerCsrf, loggedInBody, Guid.NewGuid().ToString("D")))
        using (var res = await customerClient.SendAsync(req))
        {
            Assert.Equal(HttpStatusCode.Created, res.StatusCode);
            var created = (await res.Content.ReadFromJsonAsync<StoreOrderCreatedView>(WebJson))!;

            await using var scope = app.Factory.Services.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var order = await db.Set<OrderRow>().AsNoTracking().SingleAsync(x => x.Code == created.OrderCode);
            Assert.Equal(customerId, order.CustomerId);
            Assert.Equal(customerAccountId, order.CustomerAccountId);
            Assert.Equal("+84907777888", order.ContactPhone);

            var savedAddr = await db.Set<CustomerAddress>().AsNoTracking().SingleAsync(x => x.CustomerId == customerId);
            Assert.True(savedAddr.IsDefault);
            Assert.Equal("79", savedAddr.ProvinceCode);
            Assert.Equal("79001", savedAddr.WardCode);
        }

        // Second quote for same logged-in customer with BOUND50K (perCustomerLimit=1) -> 422 voucher_customer_limit!
        await PutCartItemAsync(customerClient, customerCsrf, seeded.RegularVariantId, 1);
        using (var quoteAgainReq = CreatePostJson("/api/v1/store/checkout/quote", customerCsrf, new { provinceCode = "79", discountCode = "BOUND50K" }))
        using (var quoteAgainRes = await customerClient.SendAsync(quoteAgainReq))
            await AssertProblemAsync(quoteAgainRes, HttpStatusCode.UnprocessableEntity, "voucher_customer_limit");

        // 2. Guest voucher per_customer_limit enforced on POST checkout/orders via contact.phone; saveAddress ignored for guest.
        using var guestClient = CreateStoreClient(app);
        var guestCsrf = await GetStoreCsrfAsync(guestClient);
        await PutCartItemAsync(guestClient, guestCsrf, seeded.RegularVariantId, 1);

        var guestBody1 = BuildPlaceOrderPayload(
            phone: "0908888999",
            email: null,
            paymentMethod: "cod",
            expectedTotalVnd: 400_000L,
            marketingConsent: false,
            saveAddress: true,
            discountCode: "ONCE50K");

        using (var req = CreatePostJson("/api/v1/store/checkout/orders", guestCsrf, guestBody1, Guid.NewGuid().ToString("D")))
        using (var res = await guestClient.SendAsync(req))
            Assert.Equal(HttpStatusCode.Created, res.StatusCode);

        // Guest saveAddress must NOT create a crm.customer_addresses row.
        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var guestCustomer = await db.Set<Customer>().AsNoTracking().SingleAsync(x => x.PhoneE164 == "+84908888999");
            Assert.Equal(0, await db.Set<CustomerAddress>().CountAsync(x => x.CustomerId == guestCustomer.Id));
        }

        // Second guest order with same phone & ONCE50K -> 422 voucher_customer_limit!
        await PutCartItemAsync(guestClient, guestCsrf, seeded.RegularVariantId, 1);
        using (var req = CreatePostJson("/api/v1/store/checkout/orders", guestCsrf, guestBody1, Guid.NewGuid().ToString("D")))
        using (var res = await guestClient.SendAsync(req))
            await AssertProblemAsync(res, HttpStatusCode.UnprocessableEntity, "voucher_customer_limit");

        // 3. AdminCookie isolation: logged-in admin calling Store checkout NEVER binds staff identity as CustomerAccountId or audit actor.
        await app.LoginAsync();
        var adminStoreCsrf = await GetStoreCsrfAsync(app.Client);
        await PutCartItemAsync(app.Client, adminStoreCsrf, seeded.RegularVariantId, 1);
        var adminGuestBody = BuildPlaceOrderPayload(phone: "0909999111", email: null, paymentMethod: "cod", expectedTotalVnd: 450_000L, marketingConsent: false);
        using (var req = CreatePostJson("/api/v1/store/checkout/orders", adminStoreCsrf, adminGuestBody, Guid.NewGuid().ToString("D")))
        using (var res = await app.Client.SendAsync(req))
        {
            Assert.Equal(HttpStatusCode.Created, res.StatusCode);
            var created = (await res.Content.ReadFromJsonAsync<StoreOrderCreatedView>(WebJson))!;
            await using var scope = app.Factory.Services.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var order = await db.Set<OrderRow>().AsNoTracking().SingleAsync(x => x.Code == created.OrderCode);
            Assert.Null(order.CustomerAccountId);
            Assert.Null(order.CreatedByStaffId);
            var audit = await db.AuditLogs.AsNoTracking().FirstAsync(x => x.EntityType == "sales.orders" && x.EntityId == order.Id);
            Assert.Equal("system", audit.ActorType);
            Assert.Null(audit.ActorId);
        }
    }

    [Fact]
    public async Task BR_CRT_09_HoneypotAndReferralValidationOnPlaceOrder()
    {
        var clock = new MutableClock(CurrentSecondUtc());
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock));
        var seeded = await SeedCatalogAndLocationsAsync(app, clock.UtcNow, regularOnHand: 50, uniqueOnHand: 1);

        using var client = CreateStoreClient(app);
        var csrf = await GetStoreCsrfAsync(client);
        await PutCartItemAsync(client, csrf, seeded.RegularVariantId, 1);

        var spamBody = BuildPlaceOrderPayload(phone: "0906111222", email: null, paymentMethod: "cod", expectedTotalVnd: 450_000L, marketingConsent: false, website: "https://bot.example");
        using (var req = CreatePostJson("/api/v1/store/checkout/orders", csrf, spamBody, Guid.NewGuid().ToString("D")))
        using (var res = await client.SendAsync(req))
            await AssertProblemAsync(res, HttpStatusCode.BadRequest, "validation_failed");

        var refBody = BuildPlaceOrderPayload(phone: "0906111222", email: null, paymentMethod: "cod", expectedTotalVnd: 450_000L, marketingConsent: false, referralCode: "REF123");
        using (var req = CreatePostJson("/api/v1/store/checkout/orders", csrf, refBody, Guid.NewGuid().ToString("D")))
        using (var res = await client.SendAsync(req))
            await AssertProblemAsync(res, HttpStatusCode.UnprocessableEntity, "referral_not_available");

        var bothBody = BuildPlaceOrderPayload(phone: "0906111222", email: null, paymentMethod: "cod", expectedTotalVnd: 450_000L, marketingConsent: false, discountCode: "CODE1", referralCode: "REF123");
        using (var req = CreatePostJson("/api/v1/store/checkout/orders", csrf, bothBody, Guid.NewGuid().ToString("D")))
        using (var res = await client.SendAsync(req))
            await AssertProblemAsync(res, HttpStatusCode.BadRequest, "validation_failed");
    }

    [Fact]
    public async Task BR_CRT_06_ConcurrentStoreCheckoutOnLastUniquePieceExactlyOneSucceedsAndNineReturnOutOfStock()
    {
        var clock = new MutableClock(CurrentSecondUtc());
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock));
        var seeded = await SeedCatalogAndLocationsAsync(app, clock.UtcNow, regularOnHand: 50, uniqueOnHand: 1);

        // PG17 concurrency on last unique piece (10 parallel HTTP guests -> exactly 1 succeeds 201, 9 return 409 out_of_stock with available=0).
        const int uniqueConcurrency = 10;
        var uniqueClients = new (HttpClient Client, string Csrf)[uniqueConcurrency];
        try
        {
            for (var i = 0; i < uniqueConcurrency; i++)
            {
                var c = CreateStoreClient(app);
                var token = await GetStoreCsrfAsync(c);
                await PutCartItemAsync(c, token, seeded.UniqueVariantId, 1);
                uniqueClients[i] = (c, token);
            }

            var gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var ready = 0;
            var uniqueTasks = uniqueClients.Select((entry, idx) => Task.Run(async () =>
            {
                var body = BuildPlaceOrderPayload(
                    phone: $"090620000{idx}",
                    email: null,
                    paymentMethod: "cod",
                    expectedTotalVnd: 3_500_000L,
                    marketingConsent: false);
                if (Interlocked.Increment(ref ready) == uniqueConcurrency) gate.TrySetResult();
                await gate.Task;

                using var req = CreatePostJson("/api/v1/store/checkout/orders", entry.Csrf, body, Guid.NewGuid().ToString("D"));
                using var res = await entry.Client.SendAsync(req);
                var text = await res.Content.ReadAsStringAsync();
                return (res.StatusCode, text);
            })).ToArray();

            var uniqueResults = await Task.WhenAll(uniqueTasks);
            Assert.Single(uniqueResults, r => r.StatusCode == HttpStatusCode.Created);
            var oosFailures = uniqueResults.Where(r => r.StatusCode == HttpStatusCode.Conflict).ToArray();
            Assert.Equal(uniqueConcurrency - 1, oosFailures.Length);
            Assert.All(oosFailures, f =>
            {
                using var doc = JsonDocument.Parse(f.text);
                Assert.Equal("out_of_stock", doc.RootElement.GetProperty("code").GetString());
                Assert.Equal(0, doc.RootElement.GetProperty("data").GetProperty("available").GetInt32());
            });

            await using var scope = app.Factory.Services.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            Assert.Equal(1, await db.Set<OrderRow>().CountAsync());
            Assert.Equal(1, await db.Set<Reservation>().CountAsync(r => r.Status == ReservationStatus.Active));
        }
        finally
        {
            foreach (var (c, _) in uniqueClients) c?.Dispose();
        }
    }

    [Fact]
    public async Task BR_CRT_09_SamePhoneConcurrentAdvisoryLockDailyCapAndRateLimit429()
    {
        var clock = new MutableClock(CurrentSecondUtc());
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock));
        var seeded = await SeedCatalogAndLocationsAsync(app, clock.UtcNow, regularOnHand: 50);
        await SeedBankSettingsAsync(app, "970436", "Vietcombank", "0123456789", "TRA HIEN");

        // 1. Concurrent same-phone bank_transfer orders (6 parallel carts -> pg_advisory_xact_lock guarantees at most 3 succeed, 3 return 422 too_many_pending_orders).
        const int phoneConcurrency = 6;
        var phoneClients = new (HttpClient Client, string Csrf)[phoneConcurrency];
        try
        {
            for (var i = 0; i < phoneConcurrency; i++)
            {
                var c = CreateStoreClient(app);
                var token = await GetStoreCsrfAsync(c);
                await PutCartItemAsync(c, token, seeded.RegularVariantId, 1);
                phoneClients[i] = (c, token);
            }

            var gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var ready = 0;
            var tasks = phoneClients.Select(entry => Task.Run(async () =>
            {
                var body = BuildPlaceOrderPayload(
                    phone: "0906333444",
                    email: null,
                    paymentMethod: "bank_transfer",
                    expectedTotalVnd: 450_000L,
                    marketingConsent: false);
                if (Interlocked.Increment(ref ready) == phoneConcurrency) gate.TrySetResult();
                await gate.Task;

                using var req = CreatePostJson("/api/v1/store/checkout/orders", entry.Csrf, body, Guid.NewGuid().ToString("D"));
                using var res = await entry.Client.SendAsync(req);
                var text = await res.Content.ReadAsStringAsync();
                return (res.StatusCode, text);
            })).ToArray();

            var results = await Task.WhenAll(tasks);
            Assert.Equal(3, results.Count(r => r.StatusCode == HttpStatusCode.Created));
            var blocked = results.Where(r => r.StatusCode == HttpStatusCode.UnprocessableEntity).ToArray();
            Assert.Equal(3, blocked.Length);
            Assert.All(blocked, b =>
            {
                using var doc = JsonDocument.Parse(b.text);
                Assert.Equal("too_many_pending_orders", doc.RootElement.GetProperty("code").GetString());
            });
        }
        finally
        {
            foreach (var (c, _) in phoneClients) c?.Dispose();
        }

        // 2. Daily cap: same phone already has 3 orders today; place 2 COD orders -> 4th & 5th succeed, 6th COD returns 422 too_many_pending_orders!
        using var dailyClient = CreateStoreClient(app);
        var dailyCsrf = await GetStoreCsrfAsync(dailyClient);
        for (var i = 0; i < 2; i++)
        {
            await PutCartItemAsync(dailyClient, dailyCsrf, seeded.RegularVariantId, 1);
            var codBody = BuildPlaceOrderPayload(phone: "0906333444", email: null, paymentMethod: "cod", expectedTotalVnd: 450_000L, marketingConsent: false);
            using var req = CreatePostJson("/api/v1/store/checkout/orders", dailyCsrf, codBody, Guid.NewGuid().ToString("D"));
            using var res = await dailyClient.SendAsync(req);
            Assert.Equal(HttpStatusCode.Created, res.StatusCode);
        }

        await PutCartItemAsync(dailyClient, dailyCsrf, seeded.RegularVariantId, 1);
        var sixthBody = BuildPlaceOrderPayload(phone: "0906333444", email: null, paymentMethod: "cod", expectedTotalVnd: 450_000L, marketingConsent: false);
        using (var req = CreatePostJson("/api/v1/store/checkout/orders", dailyCsrf, sixthBody, Guid.NewGuid().ToString("D")))
        using (var res = await dailyClient.SendAsync(req))
            await AssertProblemAsync(res, HttpStatusCode.UnprocessableEntity, "too_many_pending_orders");

        // 3. Rate limit (02 §6: 10/min/IP): we have already sent 6 + 2 + 1 = 9 requests to /store/checkout/orders.
        // 10th request is processed (returns 422 too_many_pending_orders), 11th request MUST return 429 rate_limited + no-store!
        using (var tenthReq = CreatePostJson("/api/v1/store/checkout/orders", dailyCsrf, sixthBody, Guid.NewGuid().ToString("D")))
        using (var tenthRes = await dailyClient.SendAsync(tenthReq))
            Assert.Equal(HttpStatusCode.UnprocessableEntity, tenthRes.StatusCode);

        using (var eleventhReq = CreatePostJson("/api/v1/store/checkout/orders", dailyCsrf, sixthBody, Guid.NewGuid().ToString("D")))
        using (var eleventhRes = await dailyClient.SendAsync(eleventhReq))
        {
            await AssertProblemAsync(eleventhRes, HttpStatusCode.TooManyRequests, "rate_limited");
            Assert.True(eleventhRes.Headers.CacheControl?.NoStore);
        }
    }

    [Fact]
    public async Task BR_CRT_08_DoNotContactCustomerCanStillPlaceWebOrderAndKeepsDoNotContactStatus()
    {
        var clock = new MutableClock(CurrentSecondUtc());
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock));
        var seeded = await SeedCatalogAndLocationsAsync(app, clock.UtcNow);

        var customerId = Guid.CreateVersion7();
        var nowUtc = clock.UtcNow.UtcDateTime;
        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            db.Set<Customer>().Add(new Customer
            {
                Id = customerId,
                Code = "KH900088",
                FullName = "Khach Khong Lien He",
                PhoneE164 = "+84905111222",
                CustomerGroup = "retail",
                Origin = "web",
                AcquisitionSource = "direct",
                ContactStatus = "do_not_contact",
                SearchText = "khach khong lien he kh900088",
                CreatedAt = nowUtc,
                UpdatedAt = nowUtc
            });
            await db.SaveChangesAsync();
        }

        using var client = CreateStoreClient(app);
        var csrf = await GetStoreCsrfAsync(client);
        await PutCartItemAsync(client, csrf, seeded.RegularVariantId, 1);

        var body = BuildPlaceOrderPayload(
            phone: "0905111222",
            email: null,
            paymentMethod: "cod",
            expectedTotalVnd: 450_000L,
            marketingConsent: false);

        StoreOrderCreatedView created;
        using (var req = CreatePostJson("/api/v1/store/checkout/orders", csrf, body, Guid.NewGuid().ToString("D")))
        using (var res = await client.SendAsync(req))
        {
            Assert.Equal(HttpStatusCode.Created, res.StatusCode);
            Assert.True(res.Headers.CacheControl?.NoStore);
            created = (await res.Content.ReadFromJsonAsync<StoreOrderCreatedView>(WebJson))!;
            Assert.Equal("pending", created.Status);
            Assert.Equal(450_000L, created.TotalVnd);
        }

        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            Assert.Equal(1, await db.Set<Customer>().CountAsync());

            var order = await db.Set<OrderRow>().AsNoTracking().SingleAsync(x => x.Code == created.OrderCode);
            Assert.Equal(customerId, order.CustomerId);

            var customer = await db.Set<Customer>().AsNoTracking().SingleAsync(x => x.Id == customerId);
            Assert.Equal("do_not_contact", customer.ContactStatus);
            Assert.Equal("Khach Khong Lien He", customer.FullName);
        }
    }

    private sealed record SeededCheckoutData(Guid RegularVariantId, Guid SecondVariantId, Guid UniqueVariantId);

    private static async Task<SeededCheckoutData> SeedCatalogAndLocationsAsync(
        P009Harness app,
        DateTimeOffset now,
        int regularOnHand = 20,
        int uniqueOnHand = 1)
    {
        var typeId = Guid.CreateVersion7();
        var regProductId = Guid.CreateVersion7();
        var regVariantId = Guid.CreateVersion7();
        var secondVariantId = Guid.CreateVersion7();
        var uniqueProductId = Guid.CreateVersion7();
        var uniqueVariantId = Guid.CreateVersion7();
        var nowUtc = now.UtcDateTime;

        var csv = "province_code,province_name,ward_code,ward_name\n"
            + "79,TP Ho Chi Minh,,\n"
            + "79,TP Ho Chi Minh,79001,Phuong Ben Nghe\n";
        var bundle = P009ImportTests.Bundle(1, csv);
        var plan = await app.PlanAsync(bundle);
        var applied = await app.ApplyAsync(bundle, app.Approve(bundle, plan));
        Assert.True(applied.IsSuccess, applied.IsSuccess ? "" : applied.Error.Code);

        await using var scope = app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();

        db.Set<ProductType>().Add(new ProductType
        {
            Id = typeId,
            Code = "teapot_" + typeId.ToString("N")[..6],
            Name = "Am tra",
            SortOrder = 1,
            IsActive = true
        });

        db.Set<Product>().AddRange(
            new Product
            {
                Id = regProductId,
                SkuBase = "AM-TN-0001",
                ProductTypeId = typeId,
                Name = "Am Tu Sa Thuong",
                Slug = "am-tu-sa-thuong-" + regProductId.ToString("N")[..6],
                Status = "active",
                PublishedAt = nowUtc,
                FirstPublishedAt = nowUtc,
                SearchText = "am tu sa thuong",
                CreatedAt = nowUtc,
                UpdatedAt = nowUtc
            },
            new Product
            {
                Id = uniqueProductId,
                SkuBase = "AM-DB-0002",
                ProductTypeId = typeId,
                Name = "Am Doc Ban Nghe Nhan",
                Slug = "am-doc-ban-" + uniqueProductId.ToString("N")[..6],
                Status = "active",
                PublishedAt = nowUtc,
                FirstPublishedAt = nowUtc,
                SearchText = "am doc ban",
                CreatedAt = nowUtc,
                UpdatedAt = nowUtc
            });

        db.Set<Variant>().AddRange(
            new Variant
            {
                Id = regVariantId,
                ProductId = regProductId,
                Sku = "SKU-REG-01",
                Name = "180ml",
                PriceVnd = 500_000L,
                IsUniquePiece = false,
                LowStockThreshold = 3,
                Position = 0,
                Status = "active",
                CreatedAt = nowUtc,
                UpdatedAt = nowUtc
            },
            new Variant
            {
                Id = secondVariantId,
                ProductId = regProductId,
                Sku = "SKU-REG-02",
                Name = "220ml",
                PriceVnd = 300_000L,
                IsUniquePiece = false,
                LowStockThreshold = 3,
                Position = 1,
                Status = "active",
                CreatedAt = nowUtc,
                UpdatedAt = nowUtc
            },
            new Variant
            {
                Id = uniqueVariantId,
                ProductId = uniqueProductId,
                Sku = "SKU-UNQ-01",
                Name = "Doc ban",
                PriceVnd = 3_500_000L,
                IsUniquePiece = true,
                LowStockThreshold = 1,
                Position = 0,
                Status = "active",
                CreatedAt = nowUtc,
                UpdatedAt = nowUtc
            });

        db.Set<StockLevel>().AddRange(
            new StockLevel { VariantId = regVariantId, OnHand = regularOnHand, Reserved = 0, AvgCostVnd = 200_000L, UpdatedAt = nowUtc },
            new StockLevel { VariantId = secondVariantId, OnHand = 10, Reserved = 0, AvgCostVnd = 120_000L, UpdatedAt = nowUtc },
            new StockLevel { VariantId = uniqueVariantId, OnHand = uniqueOnHand, Reserved = 0, AvgCostVnd = 1_800_000L, UpdatedAt = nowUtc });

        db.Set<SalePrice>().Add(new SalePrice
        {
            Id = Guid.CreateVersion7(),
            VariantId = regVariantId,
            SalePriceVnd = 420_000L,
            StartsAt = nowUtc.AddHours(-1),
            EndsAt = nowUtc.AddDays(1),
            CreatedAt = nowUtc
        });

        await db.SaveChangesAsync();
        return new SeededCheckoutData(regVariantId, secondVariantId, uniqueVariantId);
    }

    private static async Task SeedVoucherAsync(
        P009Harness app,
        string code,
        string discountType,
        long discountValue,
        long minOrderVnd,
        int perCustomerLimit,
        Guid? boundCustomerId,
        DateTimeOffset now)
    {
        await using var scope = app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        db.Set<Voucher>().Add(new Voucher
        {
            Id = Guid.CreateVersion7(),
            Code = code,
            Kind = "manual",
            DiscountType = discountType,
            DiscountValue = discountValue,
            MaxDiscountVnd = null,
            MinOrderVnd = minOrderVnd,
            StartsAt = now.UtcDateTime.AddHours(-1),
            EndsAt = now.UtcDateTime.AddDays(2),
            UsageLimit = 100,
            PerCustomerLimit = perCustomerLimit,
            BoundCustomerId = boundCustomerId,
            UsedCount = 0,
            Status = "active",
            CreatedAt = now.UtcDateTime
        });
        await db.SaveChangesAsync();
    }

    private static async Task SeedBankSettingsAsync(
        P009Harness app,
        string bin,
        string bankName,
        string accountNumber,
        string accountName)
    {
        var json = JsonSerializer.Serialize(new
        {
            bin,
            bank_name = bankName,
            account_number = accountNumber,
            account_name = accountName
        });

        await app.ExecuteAsync($"""
            INSERT INTO platform.settings (key, value, updated_at)
            VALUES ('payment.bank', '{json.Replace("'", "''", StringComparison.Ordinal)}'::jsonb, now())
            ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
            """);
    }

    private static async Task<Guid> SeedCustomerWithAccountAsync(
        P009Harness app,
        Guid accountId,
        string phoneE164,
        DateTimeOffset now)
    {
        var customerId = Guid.CreateVersion7();
        var nowUtc = now.UtcDateTime;
        await using var scope = app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();

        db.Set<Customer>().Add(new Customer
        {
            Id = customerId,
            Code = "KH900001",
            FullName = "Khach Tai Khoan",
            PhoneE164 = phoneE164,
            CustomerGroup = "retail",
            Origin = "web",
            AcquisitionSource = "direct",
            ContactStatus = "active",
            SearchText = "khach tai khoan kh900001",
            CreatedAt = nowUtc,
            UpdatedAt = nowUtc
        });

        db.Set<CustomerAccount>().Add(new CustomerAccount
        {
            Id = accountId,
            CustomerId = customerId,
            LoginPhone = phoneE164,
            Status = "active",
            SecurityStamp = Guid.NewGuid().ToString("N"),
            CreatedAt = nowUtc
        });

        await db.SaveChangesAsync();
        return customerId;
    }

    private static HttpClient CreateStoreClient(P009Harness app)
        => app.Factory.CreateClient(new() { BaseAddress = new("https://localhost"), HandleCookies = true });

    private static async Task<string> GetStoreCsrfAsync(HttpClient client)
    {
        using var res = await client.GetAsync("/api/v1/store/auth/csrf");
        res.EnsureSuccessStatusCode();
        var body = (await res.Content.ReadFromJsonAsync<CsrfResponse>(WebJson))!;
        return body.Token;
    }

    private static async Task PutCartItemAsync(HttpClient client, string csrf, Guid variantId, int quantity)
    {
        using var req = new HttpRequestMessage(HttpMethod.Put, $"/api/v1/store/cart/items/{variantId}")
        {
            Content = JsonContent.Create(new { quantity })
        };
        req.Headers.Add(StoreSecurity.CsrfHeaderName, csrf);
        using var res = await client.SendAsync(req);
        res.EnsureSuccessStatusCode();
    }

    private static HttpRequestMessage CreatePostJson(
        string url,
        string csrf,
        object payload,
        string? idempotencyKey = null,
        string? idempotencyMode = null)
    {
        var json = payload is string raw ? raw : JsonSerializer.Serialize(payload, WebJson);
        var req = new HttpRequestMessage(HttpMethod.Post, url)
        {
            Content = new StringContent(json, Encoding.UTF8, "application/json")
        };
        req.Headers.Add(StoreSecurity.CsrfHeaderName, csrf);
        if (idempotencyKey is not null)
            req.Headers.Add("Idempotency-Key", idempotencyKey);
        if (idempotencyMode is not null)
            req.Headers.Add("Idempotency-Mode", idempotencyMode);
        return req;
    }

    private static object BuildPlaceOrderPayload(
        string phone,
        string? email,
        string paymentMethod,
        long expectedTotalVnd,
        bool marketingConsent,
        string name = "Nguyen Van Khach",
        bool saveAddress = false,
        string? discountCode = null,
        string? referralCode = null,
        string? website = "") => new
        {
            contact = new { name, phone, email },
            shipping = new
            {
                receiverName = "Tran Thi Nhan",
                receiverPhone = "0909876543",
                provinceCode = "79",
                wardCode = "79001",
                addressLine = "123 Nguyen Hue, Quan 1"
            },
            paymentMethod,
            acceptTerms = true,
            marketingConsent,
            expectedTotalVnd,
            saveAddress,
            customerNote = "Giao gio hanh chinh",
            discountCode,
            referralCode,
            website
        };

    private static async Task AssertProblemAsync(HttpResponseMessage response, HttpStatusCode status, string code)
    {
        Assert.Equal(status, response.StatusCode);
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal(code, doc.RootElement.GetProperty("code").GetString());
    }

    private static void AssertNoForbiddenFields(string json, HashSet<string> forbidden)
    {
        using var doc = JsonDocument.Parse(json);
        Walk(doc.RootElement);

        void Walk(JsonElement element)
        {
            switch (element.ValueKind)
            {
                case JsonValueKind.Object:
                    foreach (var prop in element.EnumerateObject())
                    {
                        Assert.DoesNotContain(prop.Name, forbidden);
                        Walk(prop.Value);
                    }
                    break;
                case JsonValueKind.Array:
                    foreach (var item in element.EnumerateArray())
                        Walk(item);
                    break;
            }
        }
    }
}
