using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using TeaPremium.Api.Iam;
using TeaPremium.Application.Cart;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.IntegrationTests;

[System.Diagnostics.CodeAnalysis.SuppressMessage("Naming", "CA1707", Justification = "Preserve required BR-* identifiers in test names.")]
public sealed class StoreCartTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private static readonly DateTimeOffset BaseUtc = new(2026, 12, 5, 8, 0, 0, TimeSpan.Zero);
    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);
    private static readonly HashSet<string> ForbiddenCartFields = new(StringComparer.OrdinalIgnoreCase)
    {
        "onHand", "reserved", "available", "avgCostVnd", "lowStockThreshold", "stock",
        "movements", "storageKey", "searchText", "rowVersion", "createdBy", "costVnd", "tokenHash"
    };

    private sealed class MutableClock(DateTimeOffset now) : IClock
    {
        public DateTimeOffset UtcNow { get; set; } = now;
    }

    private sealed class CapturingLoggerProvider : ILoggerProvider
    {
        private readonly ConcurrentQueue<string> _messages = new();
        public string Text => string.Join('\n', _messages);
        public ILogger CreateLogger(string categoryName) => new CapturingLogger(_messages);
        public void Dispose() { }

        private sealed class CapturingLogger(ConcurrentQueue<string> messages) : ILogger
        {
            public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
            public bool IsEnabled(LogLevel logLevel) => true;
            public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
                => messages.Enqueue(formatter(state, exception));
        }
    }

    [Fact]
    public async Task BR_CRT_01_BR_CRT_02_LazyCookieSha256Sliding30dClampAndDelete204()
    {
        var clock = new MutableClock(BaseUtc);
        var logs = new CapturingLoggerProvider();
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock, LoggerProvider: logs));
        var seeded = await SeedCatalogAsync(app);

        using var client = app.Factory.CreateClient(new() { BaseAddress = new("https://localhost"), HandleCookies = true });
        var csrf = await GetStoreCsrfAsync(client);

        // 1. GET without cookie returns empty cart, Cache-Control: no-store, and does NOT create tp_cart cookie or DB row.
        using (var emptyGet = await client.GetAsync("/api/v1/store/cart"))
        {
            Assert.Equal(HttpStatusCode.OK, emptyGet.StatusCode);
            Assert.True(emptyGet.Headers.CacheControl?.NoStore);
            Assert.False(emptyGet.Headers.TryGetValues("Set-Cookie", out _));
            var view = (await emptyGet.Content.ReadFromJsonAsync<StoreCartView>())!;
            Assert.Empty(view.Items);
            Assert.Equal(0, view.TotalQuantity);
            Assert.Equal(0, view.MerchandiseVnd);
            Assert.False(view.HasUnavailableItems);
        }

        // 2. PUT qty=0 without an existing cart returns 200 empty and does NOT create cookie or DB row.
        using (var zeroPut = await PutItemAsync(client, csrf, seeded.RegularVariantId, 0))
        {
            Assert.Equal(HttpStatusCode.OK, zeroPut.StatusCode);
            Assert.True(zeroPut.Headers.CacheControl?.NoStore);
            Assert.False(zeroPut.Headers.TryGetValues("Set-Cookie", out _));
            var view = (await zeroPut.Content.ReadFromJsonAsync<StoreCartView>())!;
            Assert.Empty(view.Items);
        }

        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            Assert.Equal(0, await db.Set<Cart>().CountAsync());
        }

        // 3. PUT qty=15 on regular variant (available=4, maxWeb=10) -> lazily creates tp_cart cookie, clamps to 4, warns quantity_adjusted.
        string rawCartToken;
        using (var firstPut = await PutItemAsync(client, csrf, seeded.RegularVariantId, 15))
        {
            Assert.Equal(HttpStatusCode.OK, firstPut.StatusCode);
            Assert.True(firstPut.Headers.CacheControl?.NoStore);
            var setCookie = Assert.Single(
                firstPut.Headers.GetValues("Set-Cookie"),
                c => c.StartsWith("tp_cart=", StringComparison.Ordinal));
            Assert.Contains("httponly", setCookie, StringComparison.OrdinalIgnoreCase);
            Assert.Contains("secure", setCookie, StringComparison.OrdinalIgnoreCase);
            Assert.Contains("samesite=lax", setCookie, StringComparison.OrdinalIgnoreCase);
            Assert.Contains("path=/", setCookie, StringComparison.OrdinalIgnoreCase);
            Assert.Contains("max-age=2592000", setCookie, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("domain=", setCookie, StringComparison.OrdinalIgnoreCase);

            rawCartToken = setCookie["tp_cart=".Length..].Split(';')[0];
            Assert.True(CartToken.IsValidFormat(rawCartToken));

            var bodyText = await firstPut.Content.ReadAsStringAsync();
            AssertNoForbiddenFields(bodyText);
            Assert.DoesNotContain(rawCartToken, bodyText, StringComparison.Ordinal);

            var view = JsonSerializer.Deserialize<StoreCartView>(bodyText, WebJson)!;
            var item = Assert.Single(view.Items);
            Assert.Equal(4, item.Quantity);
            Assert.Equal(500_000, item.ListPriceVnd);
            Assert.Equal(500_000, item.UnitPriceVnd);
            Assert.Equal(2_000_000, item.LineTotalVnd);
            Assert.True(item.IsAvailable);
            Assert.Equal("in_stock", item.Availability);
            Assert.False(item.LowStock); // available == 4 (> 3)
            Assert.Contains(view.Warnings, w => w.Code == "quantity_adjusted" && w.VariantId == seeded.RegularVariantId);
        }

        // DB stores ONLY SHA-256 hash of raw cookie token, never the raw token; logs never contain raw token.
        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var cart = await db.Set<Cart>().SingleAsync();
            Assert.Equal(CartToken.Hash(rawCartToken), cart.TokenHash);
            Assert.NotEqual(rawCartToken, cart.TokenHash);
            Assert.Null(cart.CustomerAccountId);
            Assert.Equal(BaseUtc.AddDays(30).UtcDateTime, cart.ExpiresAt);
        }
        Assert.DoesNotContain(rawCartToken, logs.Text, StringComparison.Ordinal);

        // 4. Unique piece (BR-INV-09) requested qty=3 -> clamped to 1 + warning quantity_adjusted.
        using (var uniquePut = await PutItemAsync(client, csrf, seeded.UniqueVariantId, 3))
        {
            Assert.Equal(HttpStatusCode.OK, uniquePut.StatusCode);
            var view = (await uniquePut.Content.ReadFromJsonAsync<StoreCartView>())!;
            Assert.Equal(2, view.Items.Count);
            var uniqueLine = view.Items.Single(x => x.VariantId == seeded.UniqueVariantId);
            Assert.Equal(1, uniqueLine.Quantity);
            Assert.True(uniqueLine.IsUniquePiece);
            Assert.True(uniqueLine.LowStock); // available == 1 (<= 3)
            Assert.Contains(view.Warnings, w => w.Code == "quantity_adjusted" && w.VariantId == seeded.UniqueVariantId);
        }

        // 5. Sliding 30-day expiry: advance 20 days, PUT qty=0 removes regular line and extends expires_at by 30 days.
        clock.UtcNow = BaseUtc.AddDays(20);
        using (var removePut = await PutItemAsync(client, csrf, seeded.RegularVariantId, 0))
        {
            Assert.Equal(HttpStatusCode.OK, removePut.StatusCode);
            var view = (await removePut.Content.ReadFromJsonAsync<StoreCartView>())!;
            var remaining = Assert.Single(view.Items);
            Assert.Equal(seeded.UniqueVariantId, remaining.VariantId);
        }

        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var cart = await db.Set<Cart>().SingleAsync();
            Assert.Equal(BaseUtc.AddDays(50).UtcDateTime, cart.ExpiresAt);
        }

        // 6. DELETE /api/v1/store/cart -> 204 No Content, deletes cart + clears tp_cart cookie.
        using (var delReq = new HttpRequestMessage(HttpMethod.Delete, "/api/v1/store/cart"))
        {
            delReq.Headers.Add("X-CSRF-TOKEN", csrf);
            using var delRes = await client.SendAsync(delReq);
            Assert.Equal(HttpStatusCode.NoContent, delRes.StatusCode);
            Assert.True(delRes.Headers.CacheControl?.NoStore);
            Assert.Contains(delRes.Headers.GetValues("Set-Cookie"), c => c.StartsWith("tp_cart=;", StringComparison.Ordinal));
        }

        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            Assert.Equal(0, await db.Set<Cart>().CountAsync());
            Assert.Equal(0, await db.Set<CartItem>().CountAsync());
        }

        // Second DELETE is idempotent 204.
        using (var delAgainReq = new HttpRequestMessage(HttpMethod.Delete, "/api/v1/store/cart"))
        {
            delAgainReq.Headers.Add("X-CSRF-TOKEN", csrf);
            using var delAgainRes = await client.SendAsync(delAgainReq);
            Assert.Equal(HttpStatusCode.NoContent, delAgainRes.StatusCode);
        }
    }

    [Fact]
    public async Task BR_CRT_02_BR_CAT_15_OutOfStock409ZeroRawStockLeakAndSellabilityAndHardCap99()
    {
        var clock = new MutableClock(BaseUtc);
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock));
        var seeded = await SeedCatalogAsync(app);

        using var client = app.Factory.CreateClient(new() { BaseAddress = new("https://localhost"), HandleCookies = true });
        var csrf = await GetStoreCsrfAsync(client);

        // 1. Out of stock -> 409 out_of_stock with ZERO raw stock numbers/fields.
        using (var oosRes = await PutItemAsync(client, csrf, seeded.OutOfStockVariantId, 1))
        {
            Assert.Equal(HttpStatusCode.Conflict, oosRes.StatusCode);
            var text = await oosRes.Content.ReadAsStringAsync();
            using var doc = JsonDocument.Parse(text);
            Assert.Equal("out_of_stock", doc.RootElement.GetProperty("code").GetString());
            Assert.False(doc.RootElement.TryGetProperty("data", out _));
            AssertNoForbiddenFields(text);
        }

        // 2. Inactive variant / null price / draft product -> 422 variant_not_sellable.
        foreach (var unsellableId in new[] { seeded.InactiveVariantId, seeded.NullPriceVariantId, seeded.DraftProductVariantId })
        {
            using var res = await PutItemAsync(client, csrf, unsellableId, 1);
            await AssertProblemAsync(res, HttpStatusCode.UnprocessableEntity, "variant_not_sellable");
        }

        // 3. Unknown variant -> 404 not_found; negative qty -> 400 validation_failed.
        using (var missing = await PutItemAsync(client, csrf, Guid.CreateVersion7(), 1))
            await AssertProblemAsync(missing, HttpStatusCode.NotFound, "not_found");
        using (var negative = await PutItemAsync(client, csrf, seeded.RegularVariantId, -1))
            await AssertProblemAsync(negative, HttpStatusCode.BadRequest, "validation_failed");

        // 4. Hard cap 99 even if orders.max_quantity_per_line_web > 99 and available > 99.
        await app.ExecuteAsync("""
            UPDATE platform.settings SET value = '200' WHERE key = 'orders.max_quantity_per_line_web';
            UPDATE inventory.stock_levels SET on_hand = 250, reserved = 0 WHERE variant_id = @vid;
            """.Replace("@vid", $"'{seeded.RegularVariantId}'", StringComparison.Ordinal));

        using var hardCapRes = await PutItemAsync(client, csrf, seeded.RegularVariantId, 150);
        Assert.Equal(HttpStatusCode.OK, hardCapRes.StatusCode);
        var view = (await hardCapRes.Content.ReadFromJsonAsync<StoreCartView>())!;
        var line = Assert.Single(view.Items);
        Assert.Equal(99, line.Quantity);
        Assert.Contains(view.Warnings, w => w.Code == "quantity_adjusted" && w.VariantId == seeded.RegularVariantId);
    }

    [Fact]
    public async Task BR_CRT_02_EnforcesMax50DistinctLinesWith422CartLimitExceeded()
    {
        var clock = new MutableClock(BaseUtc);
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock));
        var seeded = await SeedCatalogAsync(app);

        // Seed 51 sellable in-stock variants on the active product.
        var variantIds = new List<Guid>(51);
        for (var i = 0; i < 51; i++)
        {
            var id = Guid.CreateVersion7();
            variantIds.Add(id);
            await app.ExecuteAsync($"""
                INSERT INTO catalog.variants(id,product_id,sku,name,price_vnd,is_unique_piece,status,position)
                VALUES ('{id}','{seeded.ActiveProductId}','CAP-{i:000}','Bien the {i}',100000,false,'active',{i + 10});
                INSERT INTO inventory.stock_levels(variant_id,on_hand,reserved)
                VALUES ('{id}',10,0);
                """);
        }

        using var client = app.Factory.CreateClient(new() { BaseAddress = new("https://localhost"), HandleCookies = true });
        var csrf = await GetStoreCsrfAsync(client);

        for (var i = 0; i < 50; i++)
        {
            using var res = await PutItemAsync(client, csrf, variantIds[i], 1);
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        }

        // 51st distinct line -> 422 cart_limit_exceeded.
        using (var overflow = await PutItemAsync(client, csrf, variantIds[50], 1))
        {
            await AssertProblemAsync(overflow, HttpStatusCode.UnprocessableEntity, "cart_limit_exceeded");
        }

        // Updating an existing line among the 50 still succeeds!
        using (var updateExisting = await PutItemAsync(client, csrf, variantIds[0], 3))
        {
            Assert.Equal(HttpStatusCode.OK, updateExisting.StatusCode);
            var view = (await updateExisting.Content.ReadFromJsonAsync<StoreCartView>())!;
            Assert.Equal(50, view.Items.Count);
            Assert.Equal(3, view.Items.Single(x => x.VariantId == variantIds[0]).Quantity);
        }
    }

    [Fact]
    public async Task BR_CRT_03_BR_PRC_01_GetCartRecalculatesSalePricesStockDropsAndUnavailableLines()
    {
        var clock = new MutableClock(BaseUtc);
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock));
        var seeded = await SeedCatalogAsync(app);

        using var client = app.Factory.CreateClient(new() { BaseAddress = new("https://localhost"), HandleCookies = true });
        var csrf = await GetStoreCsrfAsync(client);

        Assert.Equal(HttpStatusCode.OK, (await PutItemAsync(client, csrf, seeded.RegularVariantId, 4)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await PutItemAsync(client, csrf, seeded.UniqueVariantId, 1)).StatusCode);

        // Add active sale price on RegularVariant (500k -> 420k), drop its stock from 4 -> 2, and deactivate UniqueVariant.
        var saleId = Guid.CreateVersion7();
        await app.ExecuteAsync($"""
            INSERT INTO pricing.sale_prices(id,variant_id,sale_price_vnd,starts_at,ends_at,created_by)
            VALUES ('{saleId}','{seeded.RegularVariantId}',420000,'2026-12-05T00:00:00Z','2026-12-06T00:00:00Z','{app.OwnerId}');
            UPDATE inventory.stock_levels SET on_hand = 2, reserved = 0 WHERE variant_id = '{seeded.RegularVariantId}';
            UPDATE catalog.variants SET status = 'inactive' WHERE id = '{seeded.UniqueVariantId}';
            """);

        using (var getRes = await client.GetAsync("/api/v1/store/cart"))
        {
            Assert.Equal(HttpStatusCode.OK, getRes.StatusCode);
            Assert.True(getRes.Headers.CacheControl?.NoStore);
            var raw = await getRes.Content.ReadAsStringAsync();
            AssertNoForbiddenFields(raw);

            var view = JsonSerializer.Deserialize<StoreCartView>(raw, WebJson)!;
            Assert.True(view.HasUnavailableItems);
            Assert.Equal(2, view.TotalQuantity);
            Assert.Equal(840_000, view.MerchandiseVnd); // 2 * 420_000 (unavailable unique piece excluded!)

            var regular = view.Items.Single(x => x.VariantId == seeded.RegularVariantId);
            Assert.True(regular.IsAvailable);
            Assert.Equal(2, regular.Quantity); // clamped on read from 4 -> 2
            Assert.Equal(500_000, regular.ListPriceVnd);
            Assert.Equal(420_000, regular.UnitPriceVnd);
            Assert.Equal(840_000, regular.LineTotalVnd);
            Assert.True(regular.LowStock); // available == 2 (<= 3)

            var unique = view.Items.Single(x => x.VariantId == seeded.UniqueVariantId);
            Assert.False(unique.IsAvailable);
            Assert.Equal("variant_not_sellable", unique.UnavailableReason);
            Assert.Null(unique.ListPriceVnd);
            Assert.Null(unique.UnitPriceVnd);
            Assert.Equal(0, unique.LineTotalVnd);

            Assert.Contains(view.Warnings, w => w.Code == "quantity_adjusted" && w.VariantId == seeded.RegularVariantId);
            Assert.Contains(view.Warnings, w => w.Code == "variant_not_sellable" && w.VariantId == seeded.UniqueVariantId);
        }

        // Advance clock past sale end and drop RegularVariant stock to 0 -> out_of_stock, excluded from totals.
        clock.UtcNow = BaseUtc.AddDays(2);
        await app.ExecuteAsync($"UPDATE inventory.stock_levels SET on_hand = 0, reserved = 0 WHERE variant_id = '{seeded.RegularVariantId}';");
        using (var oosGet = await client.GetAsync("/api/v1/store/cart"))
        {
            var view = (await oosGet.Content.ReadFromJsonAsync<StoreCartView>())!;
            Assert.Equal(0, view.TotalQuantity);
            Assert.Equal(0, view.MerchandiseVnd);
            var regular = view.Items.Single(x => x.VariantId == seeded.RegularVariantId);
            Assert.False(regular.IsAvailable);
            Assert.Equal("out_of_stock", regular.UnavailableReason);
            Assert.Equal(500_000, regular.UnitPriceVnd); // sale expired -> back to list price
        }

        // Advance clock past 30-day expiry -> GET returns empty cart.
        clock.UtcNow = BaseUtc.AddDays(31);
        using (var expiredGet = await client.GetAsync("/api/v1/store/cart"))
        {
            var view = (await expiredGet.Content.ReadFromJsonAsync<StoreCartView>())!;
            Assert.Empty(view.Items);
            Assert.Equal(0, view.MerchandiseVnd);
        }
    }

    [Fact]
    public async Task BR_CRT_04_CartMergeServiceMergesClampsCapsDeletesGuestCartAndIsIdempotent()
    {
        var clock = new MutableClock(BaseUtc);
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock));
        var seeded = await SeedCatalogAsync(app);
        var accountId = await SeedCustomerAccountAsync(app);

        // Increase RegularVariant stock to 5 so 3 (account) + 4 (guest) = 7 clamps to 5.
        await app.ExecuteAsync($"UPDATE inventory.stock_levels SET on_hand = 5, reserved = 0 WHERE variant_id = '{seeded.RegularVariantId}';");

        // Extra sellable variant only in guest cart.
        var extraVariantId = Guid.CreateVersion7();
        await app.ExecuteAsync($"""
            INSERT INTO catalog.variants(id,product_id,sku,name,price_vnd,is_unique_piece,status,position)
            VALUES ('{extraVariantId}','{seeded.ActiveProductId}','EXTRA-01','Bien the them',200000,false,'active',5);
            INSERT INTO inventory.stock_levels(variant_id,on_hand,reserved)
            VALUES ('{extraVariantId}',8,0);
            """);

        // Guest puts Regular(4), Unique(1), Extra(2), plus we inject an out-of-stock line directly in guest cart.
        var guestToken = CartToken.Generate();
        var guestCartId = Guid.CreateVersion7();
        var accountCartId = Guid.CreateVersion7();
        var nowSql = BaseUtc.UtcDateTime.ToString("O");
        var expSql = BaseUtc.AddDays(30).UtcDateTime.ToString("O");

        await app.ExecuteAsync($"""
            INSERT INTO sales.carts(id,token_hash,customer_account_id,created_at,updated_at,expires_at)
            VALUES ('{guestCartId}','{CartToken.Hash(guestToken)}',NULL,'{nowSql}','{nowSql}','{expSql}'),
                   ('{accountCartId}','{CartToken.Hash(CartToken.Generate())}','{accountId}','{nowSql}','{nowSql}','{expSql}');
            INSERT INTO sales.cart_items(cart_id,variant_id,quantity,added_at)
            VALUES ('{guestCartId}','{seeded.RegularVariantId}',4,'{nowSql}'),
                   ('{guestCartId}','{seeded.UniqueVariantId}',1,'{nowSql}'),
                   ('{guestCartId}','{extraVariantId}',2,'{nowSql}'),
                   ('{guestCartId}','{seeded.OutOfStockVariantId}',1,'{nowSql}'),
                   ('{accountCartId}','{seeded.RegularVariantId}',3,'{nowSql}'),
                   ('{accountCartId}','{seeded.UniqueVariantId}',1,'{nowSql}');
            """);

        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var merge = scope.ServiceProvider.GetRequiredService<ICartMergeService>();
            var first = await merge.MergeGuestCartAsync(accountId, guestToken, CancellationToken.None);
            Assert.True(first.Merged);
            Assert.Equal(3, first.MergedLineCount);
            Assert.Equal(1, first.DroppedLineCount); // OutOfStockVariantId dropped
            Assert.True(first.HadClampedQuantities);

            // Second call with same token is an idempotent no-op.
            var second = await merge.MergeGuestCartAsync(accountId, guestToken, CancellationToken.None);
            Assert.False(second.Merged);
            Assert.Equal(0, second.MergedLineCount);
            Assert.Equal(0, second.DroppedLineCount);
        }

        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            Assert.False(await db.Set<Cart>().AnyAsync(c => c.Id == guestCartId));
            var accountCart = await db.Set<Cart>().SingleAsync(c => c.CustomerAccountId == accountId);
            Assert.NotEqual(CartToken.Hash(guestToken), accountCart.TokenHash);

            var items = await db.Set<CartItem>().Where(x => x.CartId == accountCart.Id).ToDictionaryAsync(x => x.VariantId, x => x.Quantity);
            Assert.Equal(3, items.Count);
            Assert.Equal(5, items[seeded.RegularVariantId]); // 3 + 4 clamped to available=5
            Assert.Equal(1, items[seeded.UniqueVariantId]);  // 1 + 1 clamped to unique=1
            Assert.Equal(2, items[extraVariantId]);          // moved from guest cart
            Assert.False(items.ContainsKey(seeded.OutOfStockVariantId));
        }

        // Ambient transaction rollback safety: rolling back outer UoW preserves guest cart!
        var rollbackToken = CartToken.Generate();
        var rollbackGuestId = Guid.CreateVersion7();
        await app.ExecuteAsync($"""
            INSERT INTO sales.carts(id,token_hash,customer_account_id,created_at,updated_at,expires_at)
            VALUES ('{rollbackGuestId}','{CartToken.Hash(rollbackToken)}',NULL,'{nowSql}','{nowSql}','{expSql}');
            INSERT INTO sales.cart_items(cart_id,variant_id,quantity,added_at)
            VALUES ('{rollbackGuestId}','{extraVariantId}',1,'{nowSql}');
            """);

        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var uow = scope.ServiceProvider.GetRequiredService<IUnitOfWork>();
            var merge = scope.ServiceProvider.GetRequiredService<ICartMergeService>();
            var aborted = await uow.ExecuteAsync(async ct =>
            {
                var merged = await merge.MergeGuestCartAsync(accountId, rollbackToken, ct);
                Assert.True(merged.Merged);
                return Application.Results.Result.Failure<int>(
                    new Application.Results.Error("abort_test", "Rollback test", Application.Results.ErrorType.BusinessRule));
            }, CancellationToken.None);
            Assert.False(aborted.IsSuccess);
        }

        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            Assert.True(await db.Set<Cart>().AnyAsync(c => c.Id == rollbackGuestId));
        }
    }

    [Fact]
    public async Task BR_CRT_04_CartMergeIntoExpiredAccountCartReplacesStaleItemsIncludingOverlappingVariants()
    {
        var clock = new MutableClock(BaseUtc);
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock));
        var seeded = await SeedCatalogAsync(app);
        var accountId = await SeedCustomerAccountAsync(app);

        // Increase RegularVariant stock to 5 so an accidental 3 (expired) + 2 (guest) sum would be observable.
        await app.ExecuteAsync($"UPDATE inventory.stock_levels SET on_hand = 5, reserved = 0 WHERE variant_id = '{seeded.RegularVariantId}';");

        var extraVariantId = Guid.CreateVersion7();
        await app.ExecuteAsync($"""
            INSERT INTO catalog.variants(id,product_id,sku,name,price_vnd,is_unique_piece,status,position)
            VALUES ('{extraVariantId}','{seeded.ActiveProductId}','EXPIRED-EXTRA','Biến thể mới',200000,false,'active',6);
            INSERT INTO inventory.stock_levels(variant_id,on_hand,reserved)
            VALUES ('{extraVariantId}',8,0);
            """);

        var guestToken = CartToken.Generate();
        var guestCartId = Guid.CreateVersion7();
        var expiredAccountCartId = Guid.CreateVersion7();
        var expiredAccountTokenHash = CartToken.Hash(CartToken.Generate());
        var oldCreatedSql = BaseUtc.AddDays(-35).UtcDateTime.ToString("O");
        var expiredAtSql = BaseUtc.AddMinutes(-1).UtcDateTime.ToString("O");
        var nowSql = BaseUtc.UtcDateTime.ToString("O");
        var guestExpSql = BaseUtc.AddDays(30).UtcDateTime.ToString("O");

        // Expired account cart has Regular (overlapping with guest) and Unique (non-overlapping stale item).
        // Active guest cart has Regular (overlapping) and Extra (non-overlapping new item).
        await app.ExecuteAsync($"""
            INSERT INTO sales.carts(id,token_hash,customer_account_id,created_at,updated_at,expires_at)
            VALUES ('{expiredAccountCartId}','{expiredAccountTokenHash}','{accountId}','{oldCreatedSql}','{oldCreatedSql}','{expiredAtSql}'),
                   ('{guestCartId}','{CartToken.Hash(guestToken)}',NULL,'{nowSql}','{nowSql}','{guestExpSql}');
            INSERT INTO sales.cart_items(cart_id,variant_id,quantity,added_at)
            VALUES ('{expiredAccountCartId}','{seeded.RegularVariantId}',3,'{oldCreatedSql}'),
                   ('{expiredAccountCartId}','{seeded.UniqueVariantId}',1,'{oldCreatedSql}'),
                   ('{guestCartId}','{seeded.RegularVariantId}',2,'{nowSql}'),
                   ('{guestCartId}','{extraVariantId}',3,'{nowSql}');
            """);

        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var merge = scope.ServiceProvider.GetRequiredService<ICartMergeService>();
            var merged = await merge.MergeGuestCartAsync(accountId, guestToken, CancellationToken.None);
            Assert.True(merged.Merged);
            Assert.Equal(2, merged.MergedLineCount);
            Assert.Equal(0, merged.DroppedLineCount);
            Assert.False(merged.HadClampedQuantities);
        }

        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            Assert.False(await db.Set<Cart>().AnyAsync(c => c.Id == guestCartId));
            Assert.False(await db.Set<Cart>().AnyAsync(c => c.Id == expiredAccountCartId));

            var accountCart = await db.Set<Cart>().SingleAsync(c => c.CustomerAccountId == accountId);
            Assert.NotEqual(expiredAccountCartId, accountCart.Id);
            Assert.NotEqual(expiredAccountTokenHash, accountCart.TokenHash);
            Assert.NotEqual(CartToken.Hash(guestToken), accountCart.TokenHash);
            Assert.Equal(BaseUtc.AddDays(30).UtcDateTime, accountCart.ExpiresAt);

            var items = await db.Set<CartItem>()
                .Where(x => x.CartId == accountCart.Id)
                .ToDictionaryAsync(x => x.VariantId, x => x.Quantity);
            Assert.Equal(2, items.Count);
            Assert.Equal(2, items[seeded.RegularVariantId]); // Strictly guest qty=2, not 3+2
            Assert.Equal(3, items[extraVariantId]);
            Assert.False(items.ContainsKey(seeded.UniqueVariantId)); // Stale item purged

            var cartService = scope.ServiceProvider.GetRequiredService<IStoreCartService>();
            var view = await cartService.GetAsync(new StoreCartActor(accountId, null), CancellationToken.None);
            Assert.Equal(2, view.Items.Count);
            Assert.Equal(5, view.TotalQuantity);
            Assert.Equal(2 * 500_000L + 3 * 200_000L, view.MerchandiseVnd);
        }
    }

    [Fact]
    public async Task BR_CRT_01_BR_CRT_02_AuthenticatedAccountActorLifecycleExpiryRotationAndNoCookie()
    {
        var clock = new MutableClock(BaseUtc);
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock));
        var seeded = await SeedCatalogAsync(app);
        var accountId = await SeedCustomerAccountAsync(app);
        var actor = new StoreCartActor(accountId, null);

        // 1. Initial GetAsync on authenticated account without cart returns Empty and creates no DB row.
        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var service = scope.ServiceProvider.GetRequiredService<IStoreCartService>();
            var empty = await service.GetAsync(actor, CancellationToken.None);
            Assert.Empty(empty.Items);
            Assert.Equal(0, empty.TotalQuantity);
            Assert.Equal(0, empty.MerchandiseVnd);

            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            Assert.Equal(0, await db.Set<Cart>().CountAsync());
        }

        // 2. SetItemQuantityAsync creates account cart without emitting tp_cart cookie (CookieDirective == None).
        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var service = scope.ServiceProvider.GetRequiredService<IStoreCartService>();
            var setResult = await service.SetItemQuantityAsync(actor, seeded.RegularVariantId, 2, CancellationToken.None);
            Assert.True(setResult.IsSuccess);
            Assert.Equal(CartCookieDirective.None, setResult.Value.Cookie);
            var item = Assert.Single(setResult.Value.Cart.Items);
            Assert.Equal(seeded.RegularVariantId, item.VariantId);
            Assert.Equal(2, item.Quantity);
            Assert.Equal(1_000_000L, setResult.Value.Cart.MerchandiseVnd);
        }

        Guid initialCartId;
        string initialTokenHash;
        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var cart = await db.Set<Cart>().SingleAsync(c => c.CustomerAccountId == accountId);
            initialCartId = cart.Id;
            initialTokenHash = cart.TokenHash;
            Assert.Equal(BaseUtc.AddDays(30).UtcDateTime, cart.ExpiresAt);

            var service = scope.ServiceProvider.GetRequiredService<IStoreCartService>();
            var view = await service.GetAsync(actor, CancellationToken.None);
            var item = Assert.Single(view.Items);
            Assert.Equal(seeded.RegularVariantId, item.VariantId);
            Assert.Equal(2, item.Quantity);
        }

        // 3. Add unique piece (clamped to 1) & remove regular (qty=0); authenticated mutations never emit tp_cart.
        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var service = scope.ServiceProvider.GetRequiredService<IStoreCartService>();
            var addUnique = await service.SetItemQuantityAsync(actor, seeded.UniqueVariantId, 3, CancellationToken.None);
            Assert.True(addUnique.IsSuccess);
            Assert.Equal(CartCookieDirective.None, addUnique.Value.Cookie);
            Assert.Equal(2, addUnique.Value.Cart.Items.Count);
            Assert.Equal(1, addUnique.Value.Cart.Items.Single(x => x.VariantId == seeded.UniqueVariantId).Quantity);
        }

        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var service = scope.ServiceProvider.GetRequiredService<IStoreCartService>();
            var removeRegular = await service.SetItemQuantityAsync(actor, seeded.RegularVariantId, 0, CancellationToken.None);
            Assert.True(removeRegular.IsSuccess);
            Assert.Equal(CartCookieDirective.None, removeRegular.Value.Cookie);
            var remaining = Assert.Single(removeRegular.Value.Cart.Items);
            Assert.Equal(seeded.UniqueVariantId, remaining.VariantId);
        }

        // 4. Advance past 30-day expiry: GetAsync returns Empty; SetItemQuantityAsync deletes stale cart,
        //    creates a fresh cart with rotated Id/TokenHash, drops stale items, and emits CookieDirective.None.
        clock.UtcNow = BaseUtc.AddDays(31);
        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var service = scope.ServiceProvider.GetRequiredService<IStoreCartService>();
            var expiredView = await service.GetAsync(actor, CancellationToken.None);
            Assert.Empty(expiredView.Items);
            Assert.Equal(0, expiredView.MerchandiseVnd);
        }

        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var service = scope.ServiceProvider.GetRequiredService<IStoreCartService>();
            var recreated = await service.SetItemQuantityAsync(actor, seeded.RegularVariantId, 2, CancellationToken.None);
            Assert.True(recreated.IsSuccess);
            Assert.Equal(CartCookieDirective.None, recreated.Value.Cookie);
            var item = Assert.Single(recreated.Value.Cart.Items);
            Assert.Equal(seeded.RegularVariantId, item.VariantId);
            Assert.Equal(2, item.Quantity);
        }

        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var rotatedCart = await db.Set<Cart>().SingleAsync(c => c.CustomerAccountId == accountId);
            Assert.NotEqual(initialCartId, rotatedCart.Id);
            Assert.NotEqual(initialTokenHash, rotatedCart.TokenHash);
            Assert.Equal(clock.UtcNow.AddDays(30).UtcDateTime, rotatedCart.ExpiresAt);

            var dbItems = await db.Set<CartItem>().Where(x => x.CartId == rotatedCart.Id).ToListAsync();
            var dbItem = Assert.Single(dbItems);
            Assert.Equal(seeded.RegularVariantId, dbItem.VariantId);
            Assert.Equal(2, dbItem.Quantity);
        }

        // 5. ClearAsync removes account cart and returns CookieDirective.None when no guest cookie is present.
        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var service = scope.ServiceProvider.GetRequiredService<IStoreCartService>();
            var directive = await service.ClearAsync(actor, CancellationToken.None);
            Assert.Equal(CartCookieDirective.None, directive);
        }

        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            Assert.Equal(0, await db.Set<Cart>().CountAsync());
            Assert.Equal(0, await db.Set<CartItem>().CountAsync());

            var service = scope.ServiceProvider.GetRequiredService<IStoreCartService>();
            var afterClear = await service.GetAsync(actor, CancellationToken.None);
            Assert.Empty(afterClear.Items);

            // If a stale guest cookie was sent alongside an authenticated ClearAsync, directive clears it.
            var clearStaleGuestCookie = await service.ClearAsync(
                new StoreCartActor(accountId, CartToken.Generate()),
                CancellationToken.None);
            Assert.Equal(CartCookieDirective.Clear, clearStaleGuestCookie);
        }
    }

    [Fact]
    public async Task ConcurrentPutRequestsOnSameGuestCartSerializeCleanlyOnPostgres()
    {
        var clock = new MutableClock(BaseUtc);
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock));
        var seeded = await SeedCatalogAsync(app);

        using var client = app.Factory.CreateClient(new() { BaseAddress = new("https://localhost"), HandleCookies = true });
        var csrf = await GetStoreCsrfAsync(client);

        // Seed initial guest cart cookie so parallel PUTs contend on the same cart row.
        Assert.Equal(HttpStatusCode.OK, (await PutItemAsync(client, csrf, seeded.RegularVariantId, 1)).StatusCode);

        var extraIds = new Guid[6];
        for (var i = 0; i < extraIds.Length; i++)
        {
            extraIds[i] = Guid.CreateVersion7();
            await app.ExecuteAsync($"""
                INSERT INTO catalog.variants(id,product_id,sku,name,price_vnd,is_unique_piece,status,position)
                VALUES ('{extraIds[i]}','{seeded.ActiveProductId}','CONC-{i:00}','Conc {i}',150000,false,'active',{i + 20});
                INSERT INTO inventory.stock_levels(variant_id,on_hand,reserved)
                VALUES ('{extraIds[i]}',10,0);
                """);
        }

        var responses = await Task.WhenAll(extraIds.Select(id => PutItemAsync(client, csrf, id, 2)));
        Assert.All(responses, r => Assert.Equal(HttpStatusCode.OK, r.StatusCode));
        foreach (var r in responses) r.Dispose();

        using var finalGet = await client.GetAsync("/api/v1/store/cart");
        Assert.Equal(HttpStatusCode.OK, finalGet.StatusCode);
        var finalView = (await finalGet.Content.ReadFromJsonAsync<StoreCartView>())!;
        Assert.Equal(7, finalView.Items.Count);
        Assert.Equal(1 + 6 * 2, finalView.TotalQuantity);
    }

    private static async Task<string> GetStoreCsrfAsync(HttpClient client)
    {
        using var res = await client.GetAsync("/api/v1/store/auth/csrf");
        res.EnsureSuccessStatusCode();
        return (await res.Content.ReadFromJsonAsync<CsrfResponse>())!.Token;
    }

    private static Task<HttpResponseMessage> PutItemAsync(HttpClient client, string csrfToken, Guid variantId, int quantity)
    {
        var req = new HttpRequestMessage(HttpMethod.Put, $"/api/v1/store/cart/items/{variantId}")
        {
            Content = JsonContent.Create(new { quantity })
        };
        req.Headers.Add("X-CSRF-TOKEN", csrfToken);
        return client.SendAsync(req);
    }

    private static async Task AssertProblemAsync(HttpResponseMessage response, HttpStatusCode status, string code)
    {
        Assert.Equal(status, response.StatusCode);
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal(code, doc.RootElement.GetProperty("code").GetString());
    }

    private static void AssertNoForbiddenFields(string json)
    {
        using var doc = JsonDocument.Parse(json);
        Walk(doc.RootElement);

        static void Walk(JsonElement element)
        {
            if (element.ValueKind == JsonValueKind.Object)
            {
                foreach (var prop in element.EnumerateObject())
                {
                    Assert.DoesNotContain(prop.Name, ForbiddenCartFields);
                    Walk(prop.Value);
                }
            }
            else if (element.ValueKind == JsonValueKind.Array)
            {
                foreach (var item in element.EnumerateArray())
                {
                    Walk(item);
                }
            }
        }
    }

    private sealed record SeededCatalog(
        Guid ActiveProductId,
        Guid RegularVariantId,
        Guid UniqueVariantId,
        Guid OutOfStockVariantId,
        Guid InactiveVariantId,
        Guid NullPriceVariantId,
        Guid DraftProductVariantId);

    private static async Task<SeededCatalog> SeedCatalogAsync(P009Harness app)
    {
        var typeId = Guid.CreateVersion7();
        var catId = Guid.CreateVersion7();
        var activeProductId = Guid.CreateVersion7();
        var draftProductId = Guid.CreateVersion7();
        var regularVariantId = Guid.CreateVersion7();
        var uniqueVariantId = Guid.CreateVersion7();
        var oosVariantId = Guid.CreateVersion7();
        var inactiveVariantId = Guid.CreateVersion7();
        var nullPriceVariantId = Guid.CreateVersion7();
        var draftVariantId = Guid.CreateVersion7();

        await app.ExecuteAsync($"""
            INSERT INTO catalog.product_types(id,code,sku_prefix,name) VALUES ('{typeId}','teapot','AM','Ấm trà');
            INSERT INTO catalog.categories(id,slug,name,status,sort_order) VALUES ('{catId}','am-tra','Ấm trà','visible',1);
            INSERT INTO catalog.products(id,product_type_id,primary_category_id,slug,sku_base,name,short_description,description_html,status,published_at)
            VALUES ('{activeProductId}','{typeId}','{catId}','am-tu-sa-cart','AM-XX-1001','Ấm Tử Sa Cart','Mô tả ngắn','<p>Mô tả</p>','active','2026-12-01T00:00:00Z'),
                   ('{draftProductId}','{typeId}','{catId}','am-nhap-cart','AM-XX-1002','Ấm Nháp Cart','Mô tả ngắn','<p>Mô tả</p>','draft',NULL);
            INSERT INTO catalog.product_categories(product_id,category_id) VALUES ('{activeProductId}','{catId}'),('{draftProductId}','{catId}');
            INSERT INTO catalog.variants(id,product_id,sku,name,price_vnd,is_unique_piece,status,position)
            VALUES ('{regularVariantId}','{activeProductId}','AM-XX-1001','Bản thường',500000,false,'active',1),
                   ('{uniqueVariantId}','{activeProductId}','AM-XX-1001-U','Độc bản',3500000,true,'active',2),
                   ('{oosVariantId}','{activeProductId}','AM-XX-1001-OOS','Hết hàng',600000,false,'active',3),
                   ('{inactiveVariantId}','{activeProductId}','AM-XX-1001-IN','Ẩn',600000,false,'inactive',4),
                   ('{nullPriceVariantId}','{activeProductId}','AM-XX-1001-NP','Thiếu giá',NULL,false,'active',5),
                   ('{draftVariantId}','{draftProductId}','AM-XX-1002','Nháp',400000,false,'active',1);
            INSERT INTO inventory.stock_levels(variant_id,on_hand,reserved)
            VALUES ('{regularVariantId}',4,0),
                   ('{uniqueVariantId}',1,0),
                   ('{oosVariantId}',0,0),
                   ('{inactiveVariantId}',5,0),
                   ('{nullPriceVariantId}',5,0),
                   ('{draftVariantId}',5,0);
            """);

        return new SeededCatalog(
            activeProductId,
            regularVariantId,
            uniqueVariantId,
            oosVariantId,
            inactiveVariantId,
            nullPriceVariantId,
            draftVariantId);
    }

    private static async Task<Guid> SeedCustomerAccountAsync(P009Harness app)
    {
        var customerId = Guid.CreateVersion7();
        var accountId = Guid.CreateVersion7();
        await app.ExecuteAsync($"""
            INSERT INTO crm.customers(id,code,full_name,phone_e164,origin,acquisition_source,contact_status)
            VALUES ('{customerId}','KH900001','Khách Thử Nghiệm','+84901234567','web','direct','active');
            INSERT INTO crm.customer_accounts(id,customer_id,login_phone,status,security_stamp)
            VALUES ('{accountId}','{customerId}','+84901234567','active','stamp-initial');
            """);
        return accountId;
    }
}
