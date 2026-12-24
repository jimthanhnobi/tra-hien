using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using TeaPremium.Api.Iam;
using TeaPremium.Application.Notifications;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Payments;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Orders;
using TeaPremium.Infrastructure.Notifications;
using TeaPremium.Infrastructure.Outbox;
using static TeaPremium.IntegrationTests.CustomersApiTests;
using static TeaPremium.IntegrationTests.OrderConcurrencyTests;
using static TeaPremium.IntegrationTests.PaymentRecordingAndIdempotencyTests;

namespace TeaPremium.IntegrationTests;

[System.Diagnostics.CodeAnalysis.SuppressMessage("Naming", "CA1707", Justification = "Preserve required BR/AC/GAP/G identifiers in test names.")]
public sealed class StoreOrderLookupTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private static readonly DateTimeOffset BaseNow = new(2026, 12, 5, 9, 0, 0, TimeSpan.Zero);
    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    private static readonly OrderContactSnapshot LookupContact = new(
        ContactName: "Nguyễn Văn An",
        ContactPhone: "+84901234567",
        ContactEmail: "secret.buyer@example.invalid",
        ReceiverName: "Đỗ Thị Ánh",
        ReceiverPhone: "+84912345678",
        ProvinceCode: "79",
        ProvinceName: "TP Hồ Chí Minh",
        WardCode: "79001",
        WardName: "Phường Bến Nghé",
        AddressLine: "Số 42 Đường Lê Lợi, Tòa Nhà Bí Mật");

    private static readonly OrderAttributionSnapshot Attribution = new(OrderAcquisitionSource.Direct, true);

    private static readonly HashSet<string> ForbiddenJsonKeys = new(StringComparer.OrdinalIgnoreCase)
    {
        "addressLine", "street", "line1", "contactEmail", "email", "contactPhone", "receiverPhone",
        "contactName", "receiverName", "unitCostVnd", "avgCostVnd", "costVnd", "shippingCostVnd",
        "returnCostVnd", "internalNote", "customerNote", "discountNote", "statusReason",
        "priceOverrideReason", "note", "customerId", "customerAccountId", "createdByStaffId",
        "createdBy", "id", "orderId", "variantId", "productId", "rowVersion", "utm",
        "trackingLinkId", "campaignId"
    };

    private sealed class MutableClock(DateTimeOffset now) : IClock
    {
        public DateTimeOffset UtcNow { get; set; } = now;
    }

    private sealed class CapturingSmtpSender : ISmtpTransport
    {
        private readonly ConcurrentQueue<SmtpEnvelope> _messages = new();
        public SmtpEnvelope[] Messages => _messages.ToArray();

        public Task SendAsync(SmtpEnvelope envelope, CancellationToken cancellationToken)
        {
            _messages.Enqueue(envelope);
            return Task.CompletedTask;
        }
    }

    private sealed class TestClientIpStartupFilter : IStartupFilter
    {
        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
        {
            app.Use(async (ctx, nextMiddleware) =>
            {
                if (ctx.Request.Headers.TryGetValue("X-Test-Client-Ip", out var rawIp)
                    && IPAddress.TryParse(rawIp.ToString(), out var parsed))
                {
                    ctx.Connection.RemoteIpAddress = parsed;
                }

                await nextMiddleware();
            });
            next(app);
        };
    }

    [Fact]
    public async Task BR_IAM_05_BR_ORD_11_BR_PAY_04_LookupHappyPathCodBankTransferVietQrShipmentAndZeroPiiLeak()
    {
        var clock = new MutableClock(BaseNow);
        await using var app = await CreateHarnessAsync(clock);
        await SeedBankSettingsAsync(app, "970436", "Vietcombank", "0123456789", "TRA HIEN");

        var (customerId, _, variantId, _) = await SeedProductVariantAndCustomerAsync(
            app, isUniquePiece: false, onHand: 10, priceVnd: 500_000L, suffix: "lkp1");
        await app.ExecuteAsync($"UPDATE inventory.stock_levels SET avg_cost_vnd = 371947 WHERE variant_id = '{variantId}';");

        var codOrder = await PlaceWebOrderAsync(
            app, customerId, variantId, OrderPaymentMethod.Cod, quantity: 1,
            customerNote: "Gọi 0988777666 để mở cổng");
        var bankOrder = await PlaceWebOrderAsync(
            app, customerId, variantId, OrderPaymentMethod.BankTransfer, quantity: 1,
            customerNote: "Gọi 0988777666 khi giao hàng");
        await app.ExecuteAsync($"UPDATE sales.orders SET internal_note = 'VIP margin 40% secret' WHERE id IN ('{codOrder.Id}', '{bankOrder.Id}');");

        using var storeClient = CreateStoreClient(app);
        var csrf = await GetStoreCsrfAsync(storeClient);

        // 1. Lookup COD pending order using lowercase code + formatted contact phone -> "Chờ xác nhận", paymentInstructions == null.
        using (var res = await PostLookupAsync(storeClient, csrf, codOrder.Code.ToLowerInvariant(), "090-123.4567"))
        {
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            Assert.True(res.Headers.CacheControl?.NoStore);
            var rawJson = await res.Content.ReadAsStringAsync();
            AssertZeroPiiAndCostLeak(rawJson);

            var view = JsonSerializer.Deserialize<StoreOrderLookupView>(rawJson, WebJson)!;
            Assert.Equal(codOrder.Code, view.OrderCode);
            Assert.Equal(OrderStatus.Pending, view.Status);
            Assert.Equal("Chờ xác nhận", view.StatusLabel);
            Assert.Equal(OrderPaymentMethod.Cod, view.PaymentMethod);
            Assert.Equal(OrderPaymentStatus.Unpaid, view.PaymentStatus);
            Assert.True(view.CanCancel);
            Assert.Equal("N*** V*** A***", view.ContactNameMasked);
            Assert.Equal("*******567", view.ContactPhoneMasked);
            Assert.Equal("Đ*** T*** Á***", view.Shipping.ReceiverNameMasked);
            Assert.Equal("*******678", view.Shipping.ReceiverPhoneMasked);
            Assert.Equal("Phường Bến Nghé", view.Shipping.WardName);
            Assert.Equal("TP Hồ Chí Minh", view.Shipping.ProvinceName);
            Assert.Null(view.PaymentInstructions);
            Assert.Single(view.Lines);
            Assert.Empty(view.Shipments);
        }

        // 2. Lookup bank_transfer pending order using receiver_phone (+84912345678) -> "Chờ thanh toán" + valid VietQR.
        using (var res = await PostLookupAsync(storeClient, csrf, bankOrder.Code, "+84 912 345 678"))
        {
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            Assert.True(res.Headers.CacheControl?.NoStore);
            var rawJson = await res.Content.ReadAsStringAsync();
            AssertZeroPiiAndCostLeak(rawJson);

            var view = JsonSerializer.Deserialize<StoreOrderLookupView>(rawJson, WebJson)!;
            Assert.Equal(OrderStatus.Pending, view.Status);
            Assert.Equal("Chờ thanh toán", view.StatusLabel);
            Assert.True(view.CanCancel);
            Assert.Equal(bankOrder.TotalVnd, view.RemainingVnd);
            Assert.Equal(0L, view.PaidVnd);
            Assert.NotNull(view.PaymentInstructions);
            Assert.Equal("Vietcombank", view.PaymentInstructions.BankName);
            Assert.Equal("0123456789", view.PaymentInstructions.AccountNumber);
            Assert.Equal("TRA HIEN", view.PaymentInstructions.AccountName);
            Assert.Equal(bankOrder.TotalVnd, view.PaymentInstructions.AmountVnd);
            Assert.Equal(bankOrder.Code, view.PaymentInstructions.TransferContent);
            Assert.Equal(bankOrder.PaymentDueAt, view.PaymentInstructions.DueAt);
            Assert.True(VietQrPayloadBuilder.VerifyCrc(view.PaymentInstructions.VietQrPayload));
        }

        // 3. Partial payment on bank_transfer order -> still "Chờ thanh toán", CanCancel == false, VietQR amount == remainingVnd!
        await RecordPaymentCommandAsync(app, bankOrder.Id, 200_000L, clock.UtcNow);
        using (var res = await PostLookupAsync(storeClient, csrf, bankOrder.Code, "0901234567"))
        {
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            var view = await res.Content.ReadFromJsonAsync<StoreOrderLookupView>(WebJson);
            Assert.NotNull(view);
            Assert.Equal(OrderStatus.Pending, view.Status);
            Assert.Equal("Chờ thanh toán", view.StatusLabel);
            Assert.Equal(OrderPaymentStatus.PartiallyPaid, view.PaymentStatus);
            Assert.False(view.CanCancel);
            Assert.Equal(200_000L, view.PaidVnd);
            Assert.Equal(bankOrder.TotalVnd - 200_000L, view.RemainingVnd);
            Assert.NotNull(view.PaymentInstructions);
            Assert.Equal(bankOrder.TotalVnd - 200_000L, view.PaymentInstructions.AmountVnd);
            Assert.True(VietQrPayloadBuilder.VerifyCrc(view.PaymentInstructions.VietQrPayload));
        }

        // 4. Pay remainder -> BR-PAY-03 auto-confirms -> "Đã xác nhận", paymentInstructions == null.
        await RecordPaymentCommandAsync(app, bankOrder.Id, bankOrder.TotalVnd - 200_000L, clock.UtcNow);
        using (var res = await PostLookupAsync(storeClient, csrf, bankOrder.Code, "0901234567"))
        {
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            var view = await res.Content.ReadFromJsonAsync<StoreOrderLookupView>(WebJson);
            Assert.NotNull(view);
            Assert.Equal(OrderStatus.Confirmed, view.Status);
            Assert.Equal("Đã xác nhận", view.StatusLabel);
            Assert.Equal(OrderPaymentStatus.Paid, view.PaymentStatus);
            Assert.False(view.CanCancel);
            Assert.Equal(0L, view.RemainingVnd);
            Assert.Null(view.PaymentInstructions);
        }

        // 5. Create shipment with internal shippingCostVnd & driver note -> "Đang giao", shipment visible without cost or driver note.
        await CreateShipmentCommandAsync(app, bankOrder.Id, "GHN", "GHN-TRK-9901", shippingCostVnd: 28_500L, note: "Tài xế Hùng 0999888777");
        using (var res = await PostLookupAsync(storeClient, csrf, bankOrder.Code, "0901234567"))
        {
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            var rawJson = await res.Content.ReadAsStringAsync();
            AssertZeroPiiAndCostLeak(rawJson);
            Assert.DoesNotContain("Tài xế Hùng", rawJson, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("0999888777", rawJson, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("28500", rawJson, StringComparison.OrdinalIgnoreCase);

            var view = JsonSerializer.Deserialize<StoreOrderLookupView>(rawJson, WebJson)!;
            Assert.Equal(OrderStatus.Shipping, view.Status);
            Assert.Equal("Đang giao", view.StatusLabel);
            var shipment = Assert.Single(view.Shipments);
            Assert.Equal(ShipmentPurpose.Order, shipment.Purpose);
            Assert.Equal("GHN", shipment.CarrierName);
            Assert.Equal("GHN-TRK-9901", shipment.TrackingCode);
            Assert.Equal(ShipmentStatus.Created, shipment.Status);
            Assert.NotNull(view.ShippedAt);
        }
    }

    [Fact]
    public async Task BR_IAM_05_AC_P3_05_ThrottleSharedAcrossLookupAndCancelValidationDoesNotCountAndEnforcesRateLimits()
    {
        var clock = new MutableClock(BaseNow);
        await using var app = await CreateHarnessAsync(clock);
        var (customerId, _, variantId, _) = await SeedProductVariantAndCustomerAsync(
            app, isUniquePiece: false, onHand: 10, priceVnd: 300_000L, suffix: "lkp2");
        var order = await PlaceWebOrderAsync(app, customerId, variantId, OrderPaymentMethod.Cod, quantity: 1);

        using var storeClient = CreateStoreClient(app);
        var csrf = await GetStoreCsrfAsync(storeClient);

        // 1. Bad format (400 validation_failed) repeated 12 times across 2 minutes MUST NOT trigger Tier-2 lockout.
        for (var i = 0; i < 12; i++)
        {
            if (i == 6)
            {
                clock.UtcNow = clock.UtcNow.AddMinutes(2);
            }

            using var badRes = await PostLookupAsync(storeClient, csrf, "BAD-CODE", "123", clientIp: "203.0.113.10");
            await AssertProblemAsync(badRes, HttpStatusCode.BadRequest, "validation_failed");
            Assert.True(badRes.Headers.CacheControl?.NoStore);
        }

        // Still succeeds after 12 validation failures!
        using (var okRes = await PostLookupAsync(storeClient, csrf, order.Code, "0901234567", clientIp: "203.0.113.10"))
        {
            Assert.Equal(HttpStatusCode.OK, okRes.StatusCode);
        }

        // Advance past Tier-1 minute window for clean Tier-2 test.
        clock.UtcNow = clock.UtcNow.AddMinutes(2);

        // 2. Non-existent order vs existing order with wrong phone -> identical 404 not_found + shared failure counter across lookup & cancel.
        string? missingDetail = null;
        string? wrongPhoneDetail = null;

        for (var i = 0; i < 3; i++)
        {
            using var res = await PostLookupAsync(storeClient, csrf, "TP261205ZZZZ", "0901234567", clientIp: "203.0.113.10");
            missingDetail = await AssertProblemAsync(res, HttpStatusCode.NotFound, "not_found");
            Assert.True(res.Headers.CacheControl?.NoStore);
        }

        for (var i = 0; i < 3; i++)
        {
            using var res = await PostLookupAsync(storeClient, csrf, order.Code, "0989999999", clientIp: "203.0.113.10");
            wrongPhoneDetail = await AssertProblemAsync(res, HttpStatusCode.NotFound, "not_found");
            Assert.True(res.Headers.CacheControl?.NoStore);
        }

        Assert.Equal(missingDetail, wrongPhoneDetail);

        // 4 more failures on /lookup/cancel -> reaches 10 total failures within 1 hour -> IP locked for 1 hour!
        for (var i = 0; i < 4; i++)
        {
            using var res = await PostCancelAsync(storeClient, csrf, order.Code, "0989999999", reason: "wrong", clientIp: "203.0.113.10");
            await AssertProblemAsync(res, HttpStatusCode.NotFound, "not_found");
            Assert.True(res.Headers.CacheControl?.NoStore);
        }

        // 11th request (EVEN WITH VALID matching code+phone) on BOTH lookup and cancel -> 429 rate_limited + Retry-After + no-store!
        using (var blockedLookup = await PostLookupAsync(storeClient, csrf, order.Code, "0901234567", clientIp: "203.0.113.10"))
        {
            await AssertRateLimitedAsync(blockedLookup);
        }

        using (var blockedCancel = await PostCancelAsync(storeClient, csrf, order.Code, "0901234567", reason: null, clientIp: "203.0.113.10"))
        {
            await AssertRateLimitedAsync(blockedCancel);
        }

        // Different IP is completely isolated and succeeds!
        using (var otherIpRes = await PostLookupAsync(storeClient, csrf, order.Code, "0901234567", clientIp: "203.0.113.20"))
        {
            Assert.Equal(HttpStatusCode.OK, otherIpRes.StatusCode);
        }

        // At +59 minutes: IP 203.0.113.10 is STILL blocked.
        clock.UtcNow = clock.UtcNow.AddMinutes(59);
        using (var stillBlocked = await PostLookupAsync(storeClient, csrf, order.Code, "0901234567", clientIp: "203.0.113.10"))
        {
            await AssertRateLimitedAsync(stillBlocked);
        }

        // At +60 minutes: unblocked!
        clock.UtcNow = clock.UtcNow.AddMinutes(1);
        using (var unblocked = await PostLookupAsync(storeClient, csrf, order.Code, "0901234567", clientIp: "203.0.113.10"))
        {
            Assert.Equal(HttpStatusCode.OK, unblocked.StatusCode);
        }

        // 3. Tier-1 rate limit: 20 requests/minute/IP on distinct IP 203.0.113.30.
        for (var i = 0; i < 20; i++)
        {
            using var res = await PostLookupAsync(storeClient, csrf, order.Code, "0901234567", clientIp: "203.0.113.30");
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        }

        using (var tier1Blocked = await PostLookupAsync(storeClient, csrf, order.Code, "0901234567", clientIp: "203.0.113.30"))
        {
            await AssertRateLimitedAsync(tier1Blocked);
        }

        clock.UtcNow = clock.UtcNow.AddSeconds(61);
        using (var tier1Recovered = await PostLookupAsync(storeClient, csrf, order.Code, "0901234567", clientIp: "203.0.113.30"))
        {
            Assert.Equal(HttpStatusCode.OK, tier1Recovered.StatusCode);
        }
    }

    [Fact]
    public async Task GAP_P304_01_CustomerCancelPendingReleasesStockRevertsVoucherAuditsRedactedAndBlocksPaidOrNonPendingWithoutFailPenalty()
    {
        var clock = new MutableClock(BaseNow);
        var smtp = new CapturingSmtpSender();
        await using var app = await CreateHarnessAsync(clock, smtp);

        var (customerId, _, variantId, _) = await SeedProductVariantAndCustomerAsync(
            app, isUniquePiece: false, onHand: 10, priceVnd: 500_000L, suffix: "lkp3");
        var voucherId = Guid.CreateVersion7();
        await app.ExecuteAsync($"""
INSERT INTO pricing.vouchers(id,code,kind,discount_type,discount_value,min_order_vnd,starts_at,ends_at,usage_limit,per_customer_limit,status)
VALUES ('{voucherId}','CANCEL50','manual','fixed',50000,200000,'2026-12-01T00:00:00Z','2026-12-20T00:00:00Z',5,2,'active');
""");

        // Order A: pending web bank_transfer with voucher and qty 2 (confirmedPaidVnd == 0).
        var pendingOrder = await PlaceWebOrderAsync(app, customerId, variantId, OrderPaymentMethod.BankTransfer, quantity: 2, voucherCode: "CANCEL50");
        Assert.Equal(2, await ScalarAsync<int>(app, $"SELECT reserved FROM inventory.stock_levels WHERE variant_id='{variantId}'"));
        Assert.Equal(1, await ScalarAsync<int>(app, $"SELECT used_count FROM pricing.vouchers WHERE id='{voucherId}'"));
        var movesBefore = await ScalarAsync<long>(app, "SELECT count(*) FROM inventory.stock_movements");

        using var storeClient = CreateStoreClient(app);
        var csrf = await GetStoreCsrfAsync(storeClient);

        // 1. Customer self-cancels pending unpaid order with free-text reason containing PII.
        const string piiReason = "Tôi đổi ý, liên hệ 0911222333 số nhà 99 Lê Duẩn";
        using (var cancelRes = await PostCancelAsync(storeClient, csrf, pendingOrder.Code, "0901234567", piiReason, clientIp: "203.0.113.50"))
        {
            Assert.Equal(HttpStatusCode.OK, cancelRes.StatusCode);
            Assert.True(cancelRes.Headers.CacheControl?.NoStore);
            var rawJson = await cancelRes.Content.ReadAsStringAsync();
            AssertZeroPiiAndCostLeak(rawJson);
            Assert.DoesNotContain("0911222333", rawJson, StringComparison.Ordinal);
            Assert.DoesNotContain("99 Lê Duẩn", rawJson, StringComparison.Ordinal);

            var view = JsonSerializer.Deserialize<StoreOrderLookupView>(rawJson, WebJson)!;
            Assert.Equal(OrderStatus.Cancelled, view.Status);
            Assert.Equal("Đã hủy", view.StatusLabel);
            Assert.False(view.CanCancel);
            Assert.Equal(0L, view.RemainingVnd);
            Assert.NotNull(view.CancelledAt);
            Assert.Null(view.PaymentInstructions);
        }

        // Verify atomic side effects: status, history, reservation released (0 stock movements), voucher reverted, audit redacted, outbox OrderCancelled + P3-06 email.
        Assert.Equal(OrderStatus.Cancelled, await ScalarAsync<string>(app, $"SELECT status FROM sales.orders WHERE id='{pendingOrder.Id}'"));
        Assert.Equal(1L, await ScalarAsync<long>(app, $"SELECT count(*) FROM sales.order_status_history WHERE order_id='{pendingOrder.Id}' AND from_status='pending' AND to_status='cancelled' AND actor_type='customer' AND actor_id IS NULL"));
        Assert.Equal(0, await ScalarAsync<int>(app, $"SELECT reserved FROM inventory.stock_levels WHERE variant_id='{variantId}'"));
        Assert.Equal("released", await ScalarAsync<string>(app, $"SELECT status FROM inventory.reservations WHERE order_line_id='{pendingOrder.Lines[0].Id}'"));
        Assert.Equal("order_cancelled", await ScalarAsync<string>(app, $"SELECT close_reason FROM inventory.reservations WHERE order_line_id='{pendingOrder.Lines[0].Id}'"));
        Assert.Equal(movesBefore, await ScalarAsync<long>(app, "SELECT count(*) FROM inventory.stock_movements"));
        Assert.Equal(0, await ScalarAsync<int>(app, $"SELECT used_count FROM pricing.vouchers WHERE id='{voucherId}'"));
        Assert.Equal("reverted", await ScalarAsync<string>(app, $"SELECT status FROM pricing.voucher_redemptions WHERE order_id='{pendingOrder.Id}'"));

        var auditPayload = await ScalarAsync<string>(app, $"SELECT COALESCE(changes::text, '') FROM platform.audit_logs WHERE entity_type='sales.orders' AND entity_id='{pendingOrder.Id}' AND action='update' ORDER BY occurred_at DESC LIMIT 1");
        Assert.Contains("cancelled", auditPayload, StringComparison.Ordinal);
        Assert.DoesNotContain("0911222333", auditPayload, StringComparison.Ordinal);
        Assert.DoesNotContain("99 Lê Duẩn", auditPayload, StringComparison.Ordinal);

        Assert.Equal(1L, await ScalarAsync<long>(app, $"SELECT count(*) FROM platform.outbox_messages WHERE type='OrderCancelled' AND payload->>'orderId'='{pendingOrder.Id}'"));
        await DispatchOutboxUntilEmptyAsync(app);
        var cancelEmail = Assert.Single(smtp.Messages, m => m.Subject.Contains(pendingOrder.Code, StringComparison.Ordinal) && m.Subject.Contains("hủy", StringComparison.OrdinalIgnoreCase));
        Assert.DoesNotContain("0911222333", cancelEmail.PlainTextBody, StringComparison.Ordinal);
        Assert.DoesNotContain("99 Lê Duẩn", cancelEmail.PlainTextBody, StringComparison.Ordinal);

        // 2. Repeated cancel on already-cancelled order with matching code+phone -> 409 invalid_status_transition AND DOES NOT COUNT as failure!
        for (var i = 0; i < 11; i++)
        {
            if (i == 6)
            {
                clock.UtcNow = clock.UtcNow.AddMinutes(2);
            }

            using var againRes = await PostCancelAsync(storeClient, csrf, pendingOrder.Code, "0901234567", null, clientIp: "203.0.113.50");
            await AssertProblemAsync(againRes, HttpStatusCode.Conflict, "invalid_status_transition");
            Assert.True(againRes.Headers.CacheControl?.NoStore);
        }

        // Still NOT blocked by Tier-2 lockout!
        using (var stillWorks = await PostLookupAsync(storeClient, csrf, pendingOrder.Code, "0901234567", clientIp: "203.0.113.50"))
        {
            Assert.Equal(HttpStatusCode.OK, stillWorks.StatusCode);
        }

        // 3. Pending bank_transfer order with partial confirmed payment (confirmedPaidVnd > 0) -> 409 order_has_payments (keeps pending/reservation).
        var partiallyPaidOrder = await PlaceWebOrderAsync(app, customerId, variantId, OrderPaymentMethod.BankTransfer, quantity: 1);
        await RecordPaymentCommandAsync(app, partiallyPaidOrder.Id, 100_000L, clock.UtcNow);
        using (var paidCancelRes = await PostCancelAsync(storeClient, csrf, partiallyPaidOrder.Code, "0901234567", null, clientIp: "203.0.113.51"))
        {
            await AssertProblemAsync(paidCancelRes, HttpStatusCode.Conflict, "order_has_payments");
            Assert.True(paidCancelRes.Headers.CacheControl?.NoStore);
        }
        Assert.Equal(OrderStatus.Pending, await ScalarAsync<string>(app, $"SELECT status FROM sales.orders WHERE id='{partiallyPaidOrder.Id}'"));
        Assert.Equal("active", await ScalarAsync<string>(app, $"SELECT status FROM inventory.reservations WHERE order_line_id='{partiallyPaidOrder.Lines[0].Id}'"));

        // 4. Confirmed COD order -> 409 invalid_status_transition.
        var confirmedOrder = await PlaceWebOrderAsync(app, customerId, variantId, OrderPaymentMethod.Cod, quantity: 1);
        await ConfirmOrderCommandAsync(app, confirmedOrder.Id);
        using (var confCancelRes = await PostCancelAsync(storeClient, csrf, confirmedOrder.Code, "0901234567", null, clientIp: "203.0.113.52"))
        {
            await AssertProblemAsync(confCancelRes, HttpStatusCode.Conflict, "invalid_status_transition");
            Assert.True(confCancelRes.Headers.CacheControl?.NoStore);
        }
    }

    [Fact]
    public async Task G09_StoreOrderLookupEnforcesStoreCsrfStrictJsonNoStoreAndAdminCookieIsolation()
    {
        var clock = new MutableClock(BaseNow);
        await using var app = await CreateHarnessAsync(clock);
        await app.LoginAsync();

        var (customerId, _, variantId, _) = await SeedProductVariantAndCustomerAsync(
            app, isUniquePiece: false, onHand: 10, priceVnd: 200_000L, suffix: "lkp4");
        var order = await PlaceWebOrderAsync(app, customerId, variantId, OrderPaymentMethod.Cod, quantity: 1);

        using var storeClient = CreateStoreClient(app);

        // 1. Missing CSRF on lookup & cancel -> 400 csrf_invalid + no-store.
        using (var noCsrfLookup = await storeClient.PostAsJsonAsync("/api/v1/store/orders/lookup", new { code = order.Code, phone = "0901234567" }))
        {
            await AssertProblemAsync(noCsrfLookup, HttpStatusCode.BadRequest, "csrf_invalid");
            Assert.True(noCsrfLookup.Headers.CacheControl?.NoStore);
        }

        using (var noCsrfCancel = await storeClient.PostAsJsonAsync("/api/v1/store/orders/lookup/cancel", new { code = order.Code, phone = "0901234567" }))
        {
            await AssertProblemAsync(noCsrfCancel, HttpStatusCode.BadRequest, "csrf_invalid");
            Assert.True(noCsrfCancel.Headers.CacheControl?.NoStore);
        }

        var csrf = await GetStoreCsrfAsync(storeClient);

        // 2. Non-JSON Content-Type -> 415 unsupported_media_type + no-store.
        using (var textReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/store/orders/lookup"))
        {
            textReq.Headers.Add("X-CSRF-TOKEN", csrf);
            textReq.Content = new StringContent("code=123", Encoding.UTF8, "text/plain");
            using var textRes = await storeClient.SendAsync(textReq);
            await AssertProblemAsync(textRes, HttpStatusCode.UnsupportedMediaType, "unsupported_media_type");
            Assert.True(textRes.Headers.CacheControl?.NoStore);
        }

        // 3. Strict JSON: unknown property ("orderCode" instead of "code") -> 400 validation_failed + no-store.
        using (var unknownReq = CreateRawJsonPost("/api/v1/store/orders/lookup", csrf, $"{{\"orderCode\":\"{order.Code}\",\"phone\":\"0901234567\"}}"))
        using (var unknownRes = await storeClient.SendAsync(unknownReq))
        {
            await AssertProblemAsync(unknownRes, HttpStatusCode.BadRequest, "validation_failed");
            Assert.True(unknownRes.Headers.CacheControl?.NoStore);
        }

        // 4. AdminCookie isolation: Admin CSRF token fails on store lookup; and even with a Store CSRF token in the same
        // cookie jar holding __Host-tp_admin, cancelling via lookup/cancel NEVER attributes audit or history to staff/OwnerId.
        using (var adminCsrfRes = await app.Client.GetAsync("/api/v1/admin/auth/csrf"))
        {
            adminCsrfRes.EnsureSuccessStatusCode();
            var adminCsrf = (await adminCsrfRes.Content.ReadFromJsonAsync<CsrfResponse>())!;
            using var wrongCsrf = await PostLookupAsync(app.Client, adminCsrf.Token, order.Code, "0901234567");
            await AssertProblemAsync(wrongCsrf, HttpStatusCode.BadRequest, "csrf_invalid");
        }

        var adminJarStoreCsrf = await GetStoreCsrfAsync(app.Client);
        using (var cancelWithAdminCookie = await PostCancelAsync(app.Client, adminJarStoreCsrf, order.Code, "0901234567", reason: null))
        {
            Assert.Equal(HttpStatusCode.OK, cancelWithAdminCookie.StatusCode);
            Assert.True(cancelWithAdminCookie.Headers.CacheControl?.NoStore);
        }

        Assert.Equal(0L, await ScalarAsync<long>(app, $"SELECT count(*) FROM platform.audit_logs WHERE entity_type='sales.orders' AND entity_id='{order.Id}' AND action='update' AND (actor_type='staff' OR actor_id='{app.OwnerId}')"));
        Assert.Equal(1L, await ScalarAsync<long>(app, $"SELECT count(*) FROM sales.order_status_history WHERE order_id='{order.Id}' AND to_status='cancelled' AND actor_type='customer' AND actor_id IS NULL"));
    }

    [Fact]
    public async Task GAP_P304_01_ConcurrentCustomerCancelVsPaymentRecordingSerializesCleanlyUnderL1Lock()
    {
        var clock = new MutableClock(BaseNow);
        await using var app = await CreateHarnessAsync(clock);
        var (customerId, _, variantId, _) = await SeedProductVariantAndCustomerAsync(
            app, isUniquePiece: false, onHand: 20, priceVnd: 500_000L, suffix: "lkp5");

        const int rounds = 6;
        var cancelWins = 0;
        var paymentWins = 0;

        for (var i = 0; i < rounds; i++)
        {
            var order = await PlaceWebOrderAsync(app, customerId, variantId, OrderPaymentMethod.BankTransfer, quantity: 1);
            var gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

            var cancelTask = Task.Run(async () =>
            {
                await gate.Task;
                await using var scope = app.Factory.Services.CreateAsyncScope();
                var handler = scope.ServiceProvider.GetRequiredService<ICommandHandler<CancelPublicOrder, StoreOrderLookupView>>();
                return await handler.Handle(new CancelPublicOrder(order.Code, "0901234567", null), CancellationToken.None);
            });

            var payTask = Task.Run(async () =>
            {
                await gate.Task;
                await using var scope = app.Factory.Services.CreateAsyncScope();
                var handler = scope.ServiceProvider.GetRequiredService<ICommandHandler<RecordOrderPayment, PaymentRecordedView>>();
                return await handler.Handle(new RecordOrderPayment(
                    order.Id, PaymentMethod.BankTransfer, 200_000L, clock.UtcNow, $"RACE-{i}-{Guid.CreateVersion7():N}", "Race", app.OwnerId), CancellationToken.None);
            });

            gate.SetResult();
            var cancelResult = await cancelTask;
            var payResult = await payTask;
            Assert.True(payResult.IsSuccess, payResult.IsSuccess ? "" : $"{payResult.Error.Code}: {payResult.Error.Message}");

            var finalStatus = await ScalarAsync<string>(app, $"SELECT status FROM sales.orders WHERE id='{order.Id}'");
            var resStatus = await ScalarAsync<string>(app, $"SELECT status FROM inventory.reservations WHERE order_line_id='{order.Lines[0].Id}'");

            if (cancelResult.IsSuccess)
            {
                cancelWins++;
                Assert.Equal(OrderStatus.Cancelled, finalStatus);
                Assert.Equal(ReservationStatus.Released, resStatus);
                Assert.True(payResult.Value.NeedsRefund);
            }
            else
            {
                paymentWins++;
                Assert.Equal("order_has_payments", cancelResult.Error.Code);
                Assert.Equal(OrderStatus.Pending, finalStatus);
                Assert.Equal(ReservationStatus.Active, resStatus);
            }
        }

        Assert.Equal(rounds, cancelWins + paymentWins);
        Assert.Equal(paymentWins, await ScalarAsync<int>(app, $"SELECT reserved FROM inventory.stock_levels WHERE variant_id='{variantId}'"));
    }

    [Fact]
    public async Task BR_IAM_05_AddressesOfOneIpv6NetworkShareTheLookupLimit()
    {
        await using var app = await CreateHarnessAsync(new MutableClock(BaseNow));
        using var client = CreateStoreClient(app);
        var csrf = await GetStoreCsrfAsync(client);

        for (var i = 1; i <= 20; i++)
        {
            using var res = await PostLookupAsync(client, csrf, "BAD-CODE", "123", clientIp: $"2001:db8:1:1::{i:x}");
            await AssertProblemAsync(res, HttpStatusCode.BadRequest, "validation_failed");
        }

        using (var sameNetwork = await PostLookupAsync(client, csrf, "BAD-CODE", "123", clientIp: "2001:db8:1:1:ffff::9"))
            await AssertRateLimitedAsync(sameNetwork);
        using (var otherNetwork = await PostLookupAsync(client, csrf, "BAD-CODE", "123", clientIp: "2001:db8:1:2::1"))
            await AssertProblemAsync(otherNetwork, HttpStatusCode.BadRequest, "validation_failed");
    }

    private Task<P009Harness> CreateHarnessAsync(IClock clock, ISmtpTransport? smtp = null) =>
        P009Harness.CreateAsync(fixture, services =>
        {
            services.RemoveAll<IClock>();
            services.AddSingleton(clock);
            services.AddSingleton<IStartupFilter, TestClientIpStartupFilter>();
            if (smtp is not null)
            {
                services.RemoveAll<ISmtpTransport>();
                services.AddSingleton(smtp);
                services.RemoveAll<NotificationOptions>();
                services.AddSingleton(new NotificationOptions
                {
                    SmtpHost = "127.0.0.1",
                    SmtpFromEmail = "shop@example.invalid",
                    CustomerEmailEnabledFromUtc = BaseNow.AddDays(-1)
                });
            }
        });

    private static HttpClient CreateStoreClient(P009Harness app) =>
        app.Factory.CreateClient(new() { BaseAddress = new("https://localhost"), HandleCookies = true });

    private static async Task<string> GetStoreCsrfAsync(HttpClient client)
    {
        using var res = await client.GetAsync("/api/v1/store/auth/csrf");
        res.EnsureSuccessStatusCode();
        var body = (await res.Content.ReadFromJsonAsync<CsrfResponse>())!;
        return body.Token;
    }

    private static Task<HttpResponseMessage> PostLookupAsync(
        HttpClient client, string csrf, string code, string phone, string? clientIp = null)
    {
        var req = CreateRawJsonPost("/api/v1/store/orders/lookup", csrf, JsonSerializer.Serialize(new { code, phone }, WebJson), clientIp);
        return client.SendAsync(req);
    }

    private static Task<HttpResponseMessage> PostCancelAsync(
        HttpClient client, string csrf, string code, string phone, string? reason, string? clientIp = null)
    {
        var req = CreateRawJsonPost("/api/v1/store/orders/lookup/cancel", csrf, JsonSerializer.Serialize(new { code, phone, reason }, WebJson), clientIp);
        return client.SendAsync(req);
    }

    private static HttpRequestMessage CreateRawJsonPost(string url, string csrf, string rawJson, string? clientIp = null)
    {
        var req = new HttpRequestMessage(HttpMethod.Post, url)
        {
            Content = new StringContent(rawJson, Encoding.UTF8, "application/json")
        };
        req.Headers.Add("X-CSRF-TOKEN", csrf);
        if (clientIp is not null)
        {
            req.Headers.Add("X-Test-Client-Ip", clientIp);
        }

        return req;
    }

    private static async Task<string?> AssertProblemAsync(HttpResponseMessage response, HttpStatusCode expectedStatus, string expectedCode)
    {
        Assert.Equal(expectedStatus, response.StatusCode);
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal(expectedCode, doc.RootElement.GetProperty("code").GetString());
        return doc.RootElement.TryGetProperty("detail", out var detail) ? detail.GetString() : null;
    }

    private static async Task AssertRateLimitedAsync(HttpResponseMessage response)
    {
        await AssertProblemAsync(response, HttpStatusCode.TooManyRequests, "rate_limited");
        Assert.True(response.Headers.CacheControl?.NoStore);
        Assert.True(response.Headers.TryGetValues("Retry-After", out var values));
        var raw = Assert.Single(values);
        Assert.True(int.TryParse(raw, out var seconds) && seconds >= 1, $"Expected positive integer Retry-After, got '{raw}'.");
    }

    private static void AssertZeroPiiAndCostLeak(string rawJson)
    {
        foreach (var forbiddenValue in new[]
        {
            "42 Đường Lê Lợi",
            "Tòa Nhà Bí Mật",
            "secret.buyer@example.invalid",
            "Nguyễn Văn An",
            "Đỗ Thị Ánh",
            "0901234567",
            "+84901234567",
            "0912345678",
            "+84912345678",
            "0988777666",
            "VIP margin",
            "371947"
        })
        {
            Assert.DoesNotContain(forbiddenValue, rawJson, StringComparison.OrdinalIgnoreCase);
        }

        using var doc = JsonDocument.Parse(rawJson);
        AssertNoForbiddenKeysRecursive(doc.RootElement);
    }

    private static void AssertNoForbiddenKeysRecursive(JsonElement element)
    {
        if (element.ValueKind == JsonValueKind.Object)
        {
            foreach (var prop in element.EnumerateObject())
            {
                Assert.DoesNotContain(prop.Name, ForbiddenJsonKeys);
                AssertNoForbiddenKeysRecursive(prop.Value);
            }
        }
        else if (element.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in element.EnumerateArray())
            {
                AssertNoForbiddenKeysRecursive(item);
            }
        }
    }

    private static async Task SeedBankSettingsAsync(P009Harness app, string bin, string bankName, string accountNumber, string accountName)
    {
        var json = JsonSerializer.Serialize(new
        {
            bin,
            bank_name = bankName,
            account_number = accountNumber,
            account_name = accountName
        });
        await app.ExecuteAsync($"""
INSERT INTO platform.settings(key, value, updated_at)
VALUES ('payment.bank', '{json.Replace("'", "''", StringComparison.Ordinal)}'::jsonb, now())
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
""");
    }

    private static async Task<OrderSummary> PlaceWebOrderAsync(
        P009Harness app,
        Guid customerId,
        Guid variantId,
        string paymentMethod,
        int quantity = 1,
        string? voucherCode = null,
        string? customerNote = null)
    {
        await using var scope = app.Factory.Services.CreateAsyncScope();
        var handler = scope.ServiceProvider.GetRequiredService<ICommandHandler<CreateWebOrder, OrderSummary>>();
        var res = await handler.Handle(new CreateWebOrder(
            customerId, null, paymentMethod, LookupContact, [new(variantId, quantity)],
            voucherCode, null, null, Attribution, customerNote), CancellationToken.None);
        Assert.True(res.IsSuccess, res.IsSuccess ? "" : $"{res.Error.Code}: {res.Error.Message}");
        return res.Value;
    }

    private static async Task RecordPaymentCommandAsync(P009Harness app, Guid orderId, long amountVnd, DateTimeOffset receivedAt)
    {
        await using var scope = app.Factory.Services.CreateAsyncScope();
        var handler = scope.ServiceProvider.GetRequiredService<ICommandHandler<RecordOrderPayment, PaymentRecordedView>>();
        var res = await handler.Handle(new RecordOrderPayment(
            orderId, PaymentMethod.BankTransfer, amountVnd, receivedAt, $"REF-{Guid.CreateVersion7():N}", "Test", app.OwnerId), CancellationToken.None);
        Assert.True(res.IsSuccess, res.IsSuccess ? "" : $"{res.Error.Code}: {res.Error.Message}");
    }

    private static async Task ConfirmOrderCommandAsync(P009Harness app, Guid orderId)
    {
        await using var scope = app.Factory.Services.CreateAsyncScope();
        var version = (uint)await ScalarAsync<long>(app, $"SELECT xmin::text::bigint FROM sales.orders WHERE id='{orderId}'");
        var handler = scope.ServiceProvider.GetRequiredService<ICommandHandler<ConfirmOrder, OrderSummary>>();
        var res = await handler.Handle(new ConfirmOrder(orderId, version, OrderActorType.Staff, app.OwnerId, true, "Đã gọi xác nhận"), CancellationToken.None);
        Assert.True(res.IsSuccess, res.IsSuccess ? "" : $"{res.Error.Code}: {res.Error.Message}");
    }

    private static async Task CreateShipmentCommandAsync(
        P009Harness app,
        Guid orderId,
        string carrierName,
        string trackingCode,
        long shippingCostVnd,
        string note)
    {
        await using var scope = app.Factory.Services.CreateAsyncScope();
        var handler = scope.ServiceProvider.GetRequiredService<ICommandHandler<CreateOrderShipment, ShipmentDetailView>>();
        var res = await handler.Handle(new CreateOrderShipment(
            orderId, carrierName, trackingCode, shippingCostVnd, note, app.OwnerId), CancellationToken.None);
        Assert.True(res.IsSuccess, res.IsSuccess ? "" : $"{res.Error.Code}: {res.Error.Message}");
    }

    private static async Task DispatchOutboxUntilEmptyAsync(P009Harness app)
    {
        for (var i = 0; i < 10; i++)
        {
            await using var scope = app.Factory.Services.CreateAsyncScope();
            var processed = await scope.ServiceProvider.GetRequiredService<OutboxBatchProcessor>().ProcessAsync(40, CancellationToken.None);
            if (processed == 0)
            {
                break;
            }
        }
    }
}
