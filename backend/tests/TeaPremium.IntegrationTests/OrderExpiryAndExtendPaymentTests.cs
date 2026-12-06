using System.Collections.Concurrent;
using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Npgsql;
using NpgsqlTypes;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Notifications;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Payments;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Inventory;
using TeaPremium.Domain.Orders;
using TeaPremium.Infrastructure.Jobs;
using TeaPremium.Infrastructure.Notifications;
using TeaPremium.Infrastructure.Outbox;
using TeaPremium.Infrastructure.Persistence;
using static TeaPremium.IntegrationTests.CustomersApiTests;
using static TeaPremium.IntegrationTests.OrderConcurrencyTests;
using static TeaPremium.IntegrationTests.PaymentRecordingAndIdempotencyTests;

namespace TeaPremium.IntegrationTests;

[System.Diagnostics.CodeAnalysis.SuppressMessage("Naming", "CA1707", Justification = "Preserve required BR-* identifiers in test names.")]
public sealed class OrderExpiryAndExtendPaymentTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private static readonly DateTimeOffset BaseNow = new(2026, 12, 5, 8, 0, 0, TimeSpan.Zero);

    private static readonly OrderContactSnapshot WebContact = new(
        "Nguyen Van Expired", "+84900000301", "buyer-p303@example.invalid",
        "Nguyen Van Expired", "+84900000301", "79", "TP Ho Chi Minh", "79001", "Phuong 1", "12 Duong Kiem Thu P303");

    private static readonly OrderAttributionSnapshot Attribution = new(OrderAcquisitionSource.Direct, true);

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

    private sealed class CapturingJobLogger : ILogger<ExpireUnpaidOrdersJob>
    {
        private readonly ConcurrentQueue<string> _entries = new();
        public string[] Entries => _entries.ToArray();
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;
        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
            => _entries.Enqueue(formatter(state, exception));
    }

    [Fact]
    public async Task BR_ORD_05_ExpireUnpaidOrdersCancelsOverdueWebBankTransferReleasesStockRevertsVoucherAndQueuesP306Email()
    {
        var clock = new MutableClock(BaseNow);
        var smtp = new CapturingSmtpSender();
        await using var app = await CreateNotificationHarnessAsync(clock, smtp);

        var (customerId, _, variantId, _) = await SeedProductVariantAndCustomerAsync(app, isUniquePiece: false, onHand: 10, priceVnd: 500_000L, suffix: "exp1");
        var voucherId = Guid.CreateVersion7();
        await app.ExecuteAsync($"""
INSERT INTO pricing.vouchers(id,code,kind,discount_type,discount_value,min_order_vnd,starts_at,ends_at,usage_limit,per_customer_limit,status)
VALUES ('{voucherId}','EXPIRE100','manual','fixed',100000,200000,'2026-12-01T00:00:00Z','2026-12-20T00:00:00Z',5,2,'active');
""");

        // Order 1 placed at BaseNow (payment_due_at = BaseNow + 24h) with voucher and qty 2
        var overdueOrder = await PlaceWebOrderAsync(app, customerId, variantId, OrderPaymentMethod.BankTransfer, quantity: 2, voucherCode: "EXPIRE100");
        Assert.Equal(OrderStatus.Pending, overdueOrder.Status);
        Assert.Equal(OrderPaymentStatus.Unpaid, overdueOrder.PaymentStatus);
        Assert.Equal(BaseNow.AddHours(24), overdueOrder.PaymentDueAt);

        // Order 2 placed 1 hour later (payment_due_at = BaseNow + 25h) — will hit exact boundary payment_due_at == nowUtc
        clock.UtcNow = BaseNow.AddHours(1);
        var exactBoundaryOrder = await PlaceWebOrderAsync(app, customerId, variantId, OrderPaymentMethod.BankTransfer, quantity: 1);
        Assert.Equal(BaseNow.AddHours(25), exactBoundaryOrder.PaymentDueAt);

        Assert.Equal(3, await ScalarAsync<int>(app, $"SELECT reserved FROM inventory.stock_levels WHERE variant_id='{variantId}'"));
        Assert.Equal(1, await ScalarAsync<int>(app, $"SELECT used_count FROM pricing.vouchers WHERE id='{voucherId}'"));
        var movesBefore = await ScalarAsync<long>(app, "SELECT count(*) FROM inventory.stock_movements");

        // Advance clock to exact due time of Order 2 (past due time of Order 1).
        clock.UtcNow = BaseNow.AddHours(25);
        var logger = new CapturingJobLogger();
        using var job = CreateJob(app, clock, logger);
        Assert.True(await job.RunOnceAsync());

        var summary = job.LastCommittedSummary;
        Assert.NotNull(summary);
        Assert.Equal(2, summary.CandidateCount);
        Assert.Equal(2, summary.ExpiredCount);
        Assert.Equal(0, summary.SkippedCount);
        Assert.Equal(0, summary.FailedCount);

        // Both orders cancelled with status_reason = 'payment_expired', actor = system.
        foreach (var order in new[] { overdueOrder, exactBoundaryOrder })
        {
            Assert.Equal(OrderStatus.Cancelled, await ScalarAsync<string>(app, $"SELECT status FROM sales.orders WHERE id='{order.Id}'"));
            Assert.Equal("payment_expired", await ScalarAsync<string>(app, $"SELECT status_reason FROM sales.orders WHERE id='{order.Id}'"));
            Assert.Equal(OrderPaymentStatus.Unpaid, await ScalarAsync<string>(app, $"SELECT payment_status FROM sales.orders WHERE id='{order.Id}'"));
            Assert.Equal(1L, await ScalarAsync<long>(app, $"SELECT count(*) FROM sales.order_status_history WHERE order_id='{order.Id}' AND from_status='pending' AND to_status='cancelled' AND actor_type='system' AND actor_id IS NULL AND reason='payment_expired'"));
            Assert.Equal("released", await ScalarAsync<string>(app, $"SELECT status FROM inventory.reservations WHERE order_line_id='{order.Lines[0].Id}'"));
            Assert.Equal("payment_expired", await ScalarAsync<string>(app, $"SELECT close_reason FROM inventory.reservations WHERE order_line_id='{order.Lines[0].Id}'"));
            Assert.Equal(1L, await ScalarAsync<long>(app, $"SELECT count(*) FROM platform.audit_logs WHERE entity_type='sales.orders' AND entity_id='{order.Id}' AND action='update' AND actor_type='system' AND actor_id IS NULL"));
        }

        // Reservations fully released (0 stock movements created) and voucher reverted.
        Assert.Equal(0, await ScalarAsync<int>(app, $"SELECT reserved FROM inventory.stock_levels WHERE variant_id='{variantId}'"));
        Assert.Equal(movesBefore, await ScalarAsync<long>(app, "SELECT count(*) FROM inventory.stock_movements"));
        Assert.Equal(0, await ScalarAsync<int>(app, $"SELECT used_count FROM pricing.vouchers WHERE id='{voucherId}'"));
        Assert.Equal("reverted", await ScalarAsync<string>(app, $"SELECT status FROM pricing.voucher_redemptions WHERE order_id='{overdueOrder.Id}'"));

        // Outbox dispatches OrderCancelled(payment_expired) -> CustomerOrderEmailStep sends expiry email (P3-06).
        await DispatchOutboxUntilEmptyAsync(app);
        var cancelEmails = smtp.Messages.Where(m => m.Subject.StartsWith("Đơn hàng đã hủy", StringComparison.Ordinal)).ToArray();
        Assert.Equal(2, cancelEmails.Length);
        Assert.Contains(cancelEmails, m => m.Subject.Contains(overdueOrder.Code, StringComparison.Ordinal) && m.PlainTextBody.Contains("hết hạn thanh toán", StringComparison.Ordinal));
        Assert.Contains(cancelEmails, m => m.Subject.Contains(exactBoundaryOrder.Code, StringComparison.Ordinal) && m.PlainTextBody.Contains("hết hạn thanh toán", StringComparison.Ordinal));

        // Logs contain zero PII.
        var logText = string.Join('\n', logger.Entries);
        Assert.DoesNotContain(WebContact.ContactPhone, logText, StringComparison.Ordinal);
        Assert.DoesNotContain(WebContact.ContactEmail!, logText, StringComparison.Ordinal);
        Assert.DoesNotContain(WebContact.ContactName, logText, StringComparison.Ordinal);

        // Idempotent second run processes 0 candidates.
        Assert.True(await job.RunOnceAsync());
        Assert.Equal(new ExpireUnpaidOrdersRunSummary(0, 0, 0, 0), job.LastCommittedSummary);
    }

    [Fact]
    public async Task BR_ORD_05_ExpireUnpaidOrdersSkipsPartiallyPaidCodZeroVndAdminBackfilledAndNotYetDueOrders()
    {
        var clock = new MutableClock(BaseNow);
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock));
        var (customerId, _, variantId, _) = await SeedProductVariantAndCustomerAsync(app, isUniquePiece: false, onHand: 50, priceVnd: 500_000L, suffix: "skip");

        await app.ExecuteAsync($"""
UPDATE platform.settings SET value = '0' WHERE key = 'shipping.flat_fee_vnd';
INSERT INTO pricing.vouchers(id,code,kind,discount_type,discount_value,min_order_vnd,starts_at,ends_at,status)
VALUES ('{Guid.CreateVersion7()}','FREE500K','manual','fixed',500000,0,'2026-12-01T00:00:00Z','2026-12-20T00:00:00Z','active');
""");

        // 1. Eligible overdue web bank_transfer unpaid order
        var eligible = await PlaceWebOrderAsync(app, customerId, variantId, OrderPaymentMethod.BankTransfer);
        // 2. Partially paid web bank_transfer order (must NEVER auto-cancel!)
        var partial = await PlaceWebOrderAsync(app, customerId, variantId, OrderPaymentMethod.BankTransfer);
        await RecordPaymentCommandAsync(app, partial.Id, 100_000L, clock.UtcNow);
        // 3. Web COD order
        var cod = await PlaceWebOrderAsync(app, customerId, variantId, OrderPaymentMethod.Cod);
        // 4. Web 0-VND bank_transfer order
        var zero = await PlaceWebOrderAsync(app, customerId, variantId, OrderPaymentMethod.BankTransfer, voucherCode: "FREE500K");
        Assert.Equal(0L, zero.TotalVnd);
        // 5. Admin bank_transfer pending order
        var adminOrder = await PlaceAdminOrderAsync(app, customerId, variantId, OrderPaymentMethod.BankTransfer);
        // 6. Backfilled delivered admin order
        var backfilledId = await InsertBackfilledOrderAsync(app, customerId);

        // Advance clock to BaseNow + 30h, then place a fresh web bank_transfer order not yet due (+54h)
        clock.UtcNow = BaseNow.AddHours(30);
        var notYetDue = await PlaceWebOrderAsync(app, customerId, variantId, OrderPaymentMethod.BankTransfer);

        using var job = CreateJob(app, clock, new CapturingJobLogger());
        Assert.True(await job.RunOnceAsync());

        Assert.Equal(new ExpireUnpaidOrdersRunSummary(1, 1, 0, 0), job.LastCommittedSummary);
        Assert.Equal(OrderStatus.Cancelled, await ScalarAsync<string>(app, $"SELECT status FROM sales.orders WHERE id='{eligible.Id}'"));

        // Every single protected order remains untouched!
        Assert.Equal(OrderStatus.Pending, await ScalarAsync<string>(app, $"SELECT status FROM sales.orders WHERE id='{partial.Id}'"));
        Assert.Equal(OrderPaymentStatus.PartiallyPaid, await ScalarAsync<string>(app, $"SELECT payment_status FROM sales.orders WHERE id='{partial.Id}'"));
        Assert.Equal(OrderStatus.Pending, await ScalarAsync<string>(app, $"SELECT status FROM sales.orders WHERE id='{cod.Id}'"));
        Assert.Equal(OrderStatus.Pending, await ScalarAsync<string>(app, $"SELECT status FROM sales.orders WHERE id='{zero.Id}'"));
        Assert.Equal(OrderStatus.Pending, await ScalarAsync<string>(app, $"SELECT status FROM sales.orders WHERE id='{adminOrder.Id}'"));
        Assert.Equal(OrderStatus.Delivered, await ScalarAsync<string>(app, $"SELECT status FROM sales.orders WHERE id='{backfilledId}'"));
        Assert.Equal(OrderStatus.Pending, await ScalarAsync<string>(app, $"SELECT status FROM sales.orders WHERE id='{notYetDue.Id}'"));

        // 5 non-backfilled still-pending orders keep their active reservations (1 qty each)
        Assert.Equal(5, await ScalarAsync<int>(app, $"SELECT reserved FROM inventory.stock_levels WHERE variant_id='{variantId}'"));
    }

    [Fact]
    public async Task BR_ORD_05_ExpireUnpaidOrdersRespectsBatchLimit100AndSessionAdvisoryLock()
    {
        var clock = new MutableClock(BaseNow.AddHours(48));
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock));
        var (customerId, productId, variantId, sku) = await SeedProductVariantAndCustomerAsync(app, isUniquePiece: false, onHand: 200, priceVnd: 100_000L, suffix: "batch");

        const int totalOrders = 105;
        var sql = new StringBuilder();
        for (var i = 0; i < totalOrders; i++)
        {
            var oid = Guid.CreateVersion7();
            var lid = Guid.CreateVersion7();
            var rid = Guid.CreateVersion7();
            var code = $"TP261205B{i:D3}";
            var dueIso = BaseNow.AddMinutes(i).ToString("O");
            sql.AppendLine(CultureInfo.InvariantCulture, $"""
INSERT INTO sales.orders(id,code,origin,sales_channel,customer_id,status,payment_method,payment_status,payment_due_at,
 contact_name,contact_phone,receiver_name,receiver_phone,province_code,province_name,ward_code,ward_name,address_line,
 subtotal_vnd,discount_vnd,shipping_fee_vnd,total_vnd,acquisition_source,is_first_purchase,placed_at)
VALUES ('{oid}','{code}','web','web','{customerId}','pending','bank_transfer','unpaid','{dueIso}',
 'Batch Buyer','+84900000309','Batch Buyer','+84900000309','79','TP Ho Chi Minh','79001','Phuong 1','1 St',
 100000,0,0,100000,'direct',true,'{BaseNow:O}');
INSERT INTO sales.order_lines(id,order_id,variant_id,product_id,sku,product_name,quantity,list_price_vnd,unit_price_vnd,price_source,line_total_vnd)
VALUES ('{lid}','{oid}','{variantId}','{productId}','{sku}','Am Batch',1,100000,100000,'list',100000);
INSERT INTO inventory.reservations(id,variant_id,order_line_id,quantity,status)
VALUES ('{rid}','{variantId}','{lid}',1,'active');
""");
        }
        sql.AppendLine(CultureInfo.InvariantCulture, $"UPDATE inventory.stock_levels SET reserved = {totalOrders} WHERE variant_id = '{variantId}';");
        await app.ExecuteAsync(sql.ToString());

        using var job = CreateJob(app, clock, new CapturingJobLogger());

        // 1. Hold advisory lock on a separate session -> job must skip (return false) and touch 0 rows.
        await using (var lockHolder = new NpgsqlConnection(app.RuntimeConnection))
        {
            await lockHolder.OpenAsync();
            await using var lockCmd = new NpgsqlCommand("SELECT pg_try_advisory_lock(@key)", lockHolder);
            lockCmd.Parameters.Add("key", NpgsqlDbType.Bigint).Value = PeriodicJob.AdvisoryLockKey(ExpireUnpaidOrdersJob.JobName);
            Assert.Equal(true, await lockCmd.ExecuteScalarAsync());

            Assert.False(await job.RunOnceAsync());
            Assert.Equal((long)totalOrders, await ScalarAsync<long>(app, "SELECT count(*) FROM sales.orders WHERE status='pending'"));

            await using var unlockCmd = new NpgsqlCommand("SELECT pg_advisory_unlock(@key)", lockHolder);
            unlockCmd.Parameters.Add("key", NpgsqlDbType.Bigint).Value = PeriodicJob.AdvisoryLockKey(ExpireUnpaidOrdersJob.JobName);
            Assert.Equal(true, await unlockCmd.ExecuteScalarAsync());
        }

        // 2. First unlocked run caps strictly at 100 orders.
        Assert.True(await job.RunOnceAsync());
        Assert.Equal(new ExpireUnpaidOrdersRunSummary(100, 100, 0, 0), job.LastCommittedSummary);
        Assert.Equal(5L, await ScalarAsync<long>(app, "SELECT count(*) FROM sales.orders WHERE status='pending'"));
        Assert.Equal(5, await ScalarAsync<int>(app, $"SELECT reserved FROM inventory.stock_levels WHERE variant_id='{variantId}'"));

        // 3. Second run finishes remaining 5 orders.
        Assert.True(await job.RunOnceAsync());
        Assert.Equal(new ExpireUnpaidOrdersRunSummary(5, 5, 0, 0), job.LastCommittedSummary);
        Assert.Equal(0L, await ScalarAsync<long>(app, "SELECT count(*) FROM sales.orders WHERE status='pending'"));
        Assert.Equal(0, await ScalarAsync<int>(app, $"SELECT reserved FROM inventory.stock_levels WHERE variant_id='{variantId}'"));
    }

    [Fact]
    public async Task BR_ORD_06_ExtendPaymentHttpValidatesAuthCsrfBoundsConcurrencyAndRedactsReasonInAudit()
    {
        var clock = new MutableClock(BaseNow);
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock));
        var (customerId, _, variantId, _) = await SeedProductVariantAndCustomerAsync(app, isUniquePiece: false, onHand: 20, priceVnd: 500_000L, suffix: "ext");

        var webBank = await PlaceWebOrderAsync(app, customerId, variantId, OrderPaymentMethod.BankTransfer);
        var webPartial = await PlaceWebOrderAsync(app, customerId, variantId, OrderPaymentMethod.BankTransfer);
        await RecordPaymentCommandAsync(app, webPartial.Id, 100_000L, BaseNow);
        var webCod = await PlaceWebOrderAsync(app, customerId, variantId, OrderPaymentMethod.Cod);
        var adminBank = await PlaceAdminOrderAsync(app, customerId, variantId, OrderPaymentMethod.BankTransfer);

        var path = $"/api/v1/admin/orders/{webBank.Id}/extend-payment";
        var initialVersion = CatalogVersions.Encode(webBank.Version);

        // 1. Unauthenticated -> 401
        using (var anon = await app.Client.PostAsJsonAsync(path, new { rowVersion = initialVersion, hours = 24, reason = "Khach xin gia han" }))
            await AssertProblemAsync(anon, HttpStatusCode.Unauthorized, "unauthenticated");

        // 2. Staff without orders.write (content role) -> 403
        await app.LoginAsync();
        var contentEmail = await CreateStaffAsync(app, "content");
        await app.LoginAsync(contentEmail, StaffNewPassword);
        using (var forbidden = await app.MutateAsync(HttpMethod.Post, path, new { rowVersion = initialVersion, hours = 24, reason = "Khach xin gia han" }))
            await AssertProblemAsync(forbidden, HttpStatusCode.Forbidden, "forbidden");

        // 3. Owner without CSRF -> 400 csrf_invalid
        await app.LoginAsync();
        using (var noCsrf = await app.Client.PostAsJsonAsync(path, new { rowVersion = initialVersion, hours = 24, reason = "Khach xin gia han" }))
            await AssertProblemAsync(noCsrf, HttpStatusCode.BadRequest, "csrf_invalid");

        // 4. Bounds & strict JSON validation -> 400 validation_failed
        foreach (object badPayload in new object[]
        {
            new { rowVersion = initialVersion, hours = 0, reason = "Khach xin gia han" },
            new { rowVersion = initialVersion, hours = 73, reason = "Khach xin gia han" },
            new { rowVersion = initialVersion, hours = 24, reason = "ab" },
            new { rowVersion = initialVersion, hours = 24, reason = new string('x', 501) },
            new { rowVersion = "not-a-valid-version", hours = 24, reason = "Khach xin gia han" },
            new { rowVersion = initialVersion, hours = 24, reason = "Khach xin gia han", extraField = true }
        })
        {
            using var bad = await app.MutateAsync(HttpMethod.Post, path, badPayload);
            await AssertProblemAsync(bad, HttpStatusCode.BadRequest, "validation_failed");
        }

        // 5. Happy path 1 (oldDue > now): newDue = oldDue + 24h; reason contains sentinel PII that MUST NOT appear in audit logs.
        const string piiReason = "Khach 0909888777 Nguyen Bi Mat hen chuyen khoan sang mai";
        clock.UtcNow = BaseNow.AddHours(2);
        using var ok1 = await app.MutateAsync(HttpMethod.Post, path, new { rowVersion = initialVersion, hours = 24, reason = piiReason });
        Assert.Equal(HttpStatusCode.OK, ok1.StatusCode);
        var detail1 = (await ok1.Content.ReadFromJsonAsync<AdminOrderDetailView>())!;
        var expectedDue1 = BaseNow.AddHours(48); // max(BaseNow+24h, BaseNow+2h) + 24h
        Assert.Equal(expectedDue1, detail1.PaymentDueAt);
        Assert.False(detail1.IsExpiring);
        Assert.NotEqual(initialVersion, detail1.RowVersion);
        Assert.Contains(detail1.History, h => h.FromStatus == OrderStatus.Pending && h.ToStatus == OrderStatus.Pending && h.Reason!.Contains("+24", StringComparison.Ordinal));

        // 6. Stale rowVersion -> 409 concurrency_conflict
        using var stale = await app.MutateAsync(HttpMethod.Post, path, new { rowVersion = initialVersion, hours = 12, reason = "Thu lai bang phien ban cu" });
        await AssertProblemAsync(stale, HttpStatusCode.Conflict, "concurrency_conflict");

        // 7. Happy path 2 (oldDue < now, 2nd extension, 72h max): newDue = now + 72h
        clock.UtcNow = expectedDue1.AddHours(5);
        await app.LoginAsync(); // Re-authenticate after advancing clock past admin cookie lifetime.
        using var ok2 = await app.MutateAsync(HttpMethod.Post, path, new { rowVersion = detail1.RowVersion, hours = 72, reason = "Gia han lan 2 sau khi qua han nhe" });
        Assert.Equal(HttpStatusCode.OK, ok2.StatusCode);
        var detail2 = (await ok2.Content.ReadFromJsonAsync<AdminOrderDetailView>())!;
        Assert.Equal(clock.UtcNow.AddHours(72), detail2.PaymentDueAt);

        // 8. Partially paid web bank_transfer pending order is eligible
        var partialDetail = (await app.Client.GetFromJsonAsync<AdminOrderDetailView>($"/api/v1/admin/orders/{webPartial.Id}"))!;
        using var okPartial = await app.MutateAsync(HttpMethod.Post, $"/api/v1/admin/orders/{webPartial.Id}/extend-payment",
            new { rowVersion = partialDetail.RowVersion, hours = 12, reason = "Khach da chuyen mot phan, cho phan con lai" });
        Assert.Equal(HttpStatusCode.OK, okPartial.StatusCode);

        // 9. Ineligible orders (COD, admin order, cancelled order) -> 409 invalid_status_transition
        foreach (var ineligibleId in new[] { webCod.Id, adminBank.Id })
        {
            var d = (await app.Client.GetFromJsonAsync<AdminOrderDetailView>($"/api/v1/admin/orders/{ineligibleId}"))!;
            using var res = await app.MutateAsync(HttpMethod.Post, $"/api/v1/admin/orders/{ineligibleId}/extend-payment",
                new { rowVersion = d.RowVersion, hours = 12, reason = "Khong hop le" });
            await AssertProblemAsync(res, HttpStatusCode.Conflict, "invalid_status_transition");
        }

        // 10. Audit log contains payment_due_at before/after AND strictly excludes PII reason!
        var auditChanges = await ScalarAsync<string>(app, $"""
SELECT string_agg(changes::text, ' ') FROM platform.audit_logs
 WHERE entity_type='sales.orders' AND entity_id='{webBank.Id}' AND action='update'
""");
        Assert.Contains("payment_due_at", auditChanges, StringComparison.Ordinal);
        Assert.DoesNotContain("0909888777", auditChanges, StringComparison.Ordinal);
        Assert.DoesNotContain("Nguyen Bi Mat", auditChanges, StringComparison.Ordinal);
        Assert.DoesNotContain(piiReason, auditChanges, StringComparison.Ordinal);

        var auditApiJson = await app.Client.GetStringAsync($"/api/v1/admin/audit?entityType=sales.orders&entityId={webBank.Id}");
        Assert.Contains("payment_due_at", auditApiJson, StringComparison.Ordinal);
        Assert.DoesNotContain("0909888777", auditApiJson, StringComparison.Ordinal);
        Assert.DoesNotContain("Nguyen Bi Mat", auditApiJson, StringComparison.Ordinal);
    }

    [Fact]
    public async Task BR_PAY_03_ConcurrentConfirmPaymentAndExpireUnpaidOrdersExactlyOneWinsWithZeroSplitBrain()
    {
        var clock = new MutableClock(BaseNow);
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock));
        var (customerId, _, variantId, _) = await SeedProductVariantAndCustomerAsync(app, isUniquePiece: false, onHand: 50, priceVnd: 500_000L, suffix: "race");

        const int rounds = 10;
        var orderIds = new List<(Guid OrderId, Guid LineId, Guid VoucherId, long TotalVnd)>(rounds);
        for (var i = 0; i < rounds; i++)
        {
            var voucherId = Guid.CreateVersion7();
            var voucherCode = $"RACE{i:D2}";
            await app.ExecuteAsync($"""
INSERT INTO pricing.vouchers(id,code,kind,discount_type,discount_value,min_order_vnd,starts_at,ends_at,usage_limit,per_customer_limit,status)
VALUES ('{voucherId}','{voucherCode}','manual','fixed',50000,100000,'2026-12-01T00:00:00Z','2026-12-20T00:00:00Z',5,5,'active');
""");
            var created = await PlaceWebOrderAsync(app, customerId, variantId, OrderPaymentMethod.BankTransfer, quantity: 1, voucherCode: voucherCode);
            orderIds.Add((created.Id, created.Lines[0].Id, voucherId, created.TotalVnd));
        }

        // Advance past payment_due_at so both ConfirmPayment (BR-PAY-03) and ExpireUnpaidOrder contend on L1 FOR UPDATE!
        clock.UtcNow = BaseNow.AddHours(25);
        var paymentWins = 0;
        var expiryWins = 0;

        foreach (var (orderId, lineId, voucherId, totalVnd) in orderIds)
        {
            var startGate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var ready = 0;

            var payTask = Task.Run(async () =>
            {
                await using var scope = app.Factory.Services.CreateAsyncScope();
                var handler = scope.ServiceProvider.GetRequiredService<ICommandHandler<RecordOrderPayment, PaymentRecordedView>>();
                if (Interlocked.Increment(ref ready) == 2) startGate.TrySetResult();
                await startGate.Task;
                return await handler.Handle(new RecordOrderPayment(
                    orderId, PaymentMethod.BankTransfer, totalVnd, clock.UtcNow, $"TX-{orderId:N}", "Race payment", app.OwnerId), CancellationToken.None);
            });

            var expireTask = Task.Run(async () =>
            {
                await using var scope = app.Factory.Services.CreateAsyncScope();
                var handler = scope.ServiceProvider.GetRequiredService<ICommandHandler<ExpireUnpaidOrder, ExpireUnpaidOrderOutcome>>();
                if (Interlocked.Increment(ref ready) == 2) startGate.TrySetResult();
                await startGate.Task;
                return await handler.Handle(new ExpireUnpaidOrder(orderId), CancellationToken.None);
            });

            await Task.WhenAll(payTask, expireTask);
            var payResult = await payTask;
            var expireResult = await expireTask;

            Assert.True(payResult.IsSuccess, payResult.IsSuccess ? "" : payResult.Error.Code);
            Assert.True(expireResult.IsSuccess, expireResult.IsSuccess ? "" : expireResult.Error.Code);

            var finalStatus = await ScalarAsync<string>(app, $"SELECT status FROM sales.orders WHERE id='{orderId}'");
            var resStatus = await ScalarAsync<string>(app, $"SELECT status FROM inventory.reservations WHERE order_line_id='{lineId}'");
            var voucherUsed = await ScalarAsync<int>(app, $"SELECT used_count FROM pricing.vouchers WHERE id='{voucherId}'");
            var redemptionStatus = await ScalarAsync<string>(app, $"SELECT status FROM pricing.voucher_redemptions WHERE order_id='{orderId}'");

            if (finalStatus == OrderStatus.Confirmed)
            {
                paymentWins++;
                // Payment won first -> BR-PAY-03 auto-confirmed, expiry skipped cleanly, reservation & voucher preserved.
                Assert.True(payResult.Value.AutoConfirmed);
                Assert.False(payResult.Value.NeedsRefund);
                Assert.Equal(ExpireUnpaidOrderStatus.Skipped, expireResult.Value.Status);
                Assert.Equal(OrderPaymentStatus.Paid, await ScalarAsync<string>(app, $"SELECT payment_status FROM sales.orders WHERE id='{orderId}'"));
                Assert.Equal(ReservationStatus.Active, resStatus);
                Assert.Equal(1, voucherUsed);
                Assert.Equal("applied", redemptionStatus);
            }
            else
            {
                expiryWins++;
                // Expiry won first -> cancelled, reservation released, voucher reverted; late payment recorded per BR-PAY-01 with needs_refund=true and NO auto-confirm.
                Assert.Equal(OrderStatus.Cancelled, finalStatus);
                Assert.Equal(ExpireUnpaidOrderStatus.Expired, expireResult.Value.Status);
                Assert.False(payResult.Value.AutoConfirmed);
                Assert.True(payResult.Value.NeedsRefund);
                Assert.Equal("payment_expired", await ScalarAsync<string>(app, $"SELECT status_reason FROM sales.orders WHERE id='{orderId}'"));
                Assert.Equal(ReservationStatus.Released, resStatus);
                Assert.Equal(0, voucherUsed);
                Assert.Equal("reverted", redemptionStatus);
            }
        }

        Assert.Equal(rounds, paymentWins + expiryWins);
        Assert.Equal(paymentWins, await ScalarAsync<int>(app, $"SELECT reserved FROM inventory.stock_levels WHERE variant_id='{variantId}'"));
    }

    [Fact]
    public async Task BR_ORD_05_06_ConcurrentExtendPaymentAndExpireUnpaidOrdersExactlyOneWins()
    {
        var clock = new MutableClock(BaseNow);
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(Clock: clock));
        var (customerId, _, variantId, _) = await SeedProductVariantAndCustomerAsync(app, isUniquePiece: false, onHand: 20, priceVnd: 500_000L, suffix: "erace");

        const int rounds = 6;
        var createdOrders = new List<OrderSummary>(rounds);
        for (var i = 0; i < rounds; i++)
            createdOrders.Add(await PlaceWebOrderAsync(app, customerId, variantId, OrderPaymentMethod.BankTransfer, quantity: 1));

        clock.UtcNow = BaseNow.AddHours(25);
        var extendWins = 0;
        var expiryWins = 0;

        foreach (var order in createdOrders)
        {
            var startGate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var ready = 0;

            var extendTask = Task.Run(async () =>
            {
                await using var scope = app.Factory.Services.CreateAsyncScope();
                var handler = scope.ServiceProvider.GetRequiredService<ICommandHandler<ExtendAdminOrderPayment, AdminOrderDetailView>>();
                if (Interlocked.Increment(ref ready) == 2) startGate.TrySetResult();
                await startGate.Task;
                return await handler.Handle(new ExtendAdminOrderPayment(
                    order.Id, order.Version, 24, "Gia han canh tranh", new OrderActor(app.OwnerId, true, true, true)), CancellationToken.None);
            });

            var expireTask = Task.Run(async () =>
            {
                await using var scope = app.Factory.Services.CreateAsyncScope();
                var handler = scope.ServiceProvider.GetRequiredService<ICommandHandler<ExpireUnpaidOrder, ExpireUnpaidOrderOutcome>>();
                if (Interlocked.Increment(ref ready) == 2) startGate.TrySetResult();
                await startGate.Task;
                return await handler.Handle(new ExpireUnpaidOrder(order.Id), CancellationToken.None);
            });

            await Task.WhenAll(extendTask, expireTask);
            var extendResult = await extendTask;
            var expireResult = await expireTask;

            Assert.True(expireResult.IsSuccess);
            var finalStatus = await ScalarAsync<string>(app, $"SELECT status FROM sales.orders WHERE id='{order.Id}'");
            var resStatus = await ScalarAsync<string>(app, $"SELECT status FROM inventory.reservations WHERE order_line_id='{order.Lines[0].Id}'");

            if (extendResult.IsSuccess)
            {
                extendWins++;
                Assert.Equal(OrderStatus.Pending, finalStatus);
                Assert.Equal(ExpireUnpaidOrderStatus.Skipped, expireResult.Value.Status);
                Assert.Equal(ReservationStatus.Active, resStatus);
                Assert.Equal(clock.UtcNow.AddHours(24), extendResult.Value.PaymentDueAt);
            }
            else
            {
                expiryWins++;
                Assert.Equal("concurrency_conflict", extendResult.Error.Code);
                Assert.Equal(OrderStatus.Cancelled, finalStatus);
                Assert.Equal(ExpireUnpaidOrderStatus.Expired, expireResult.Value.Status);
                Assert.Equal(ReservationStatus.Released, resStatus);
            }
        }

        Assert.Equal(rounds, extendWins + expiryWins);
        Assert.Equal(extendWins, await ScalarAsync<int>(app, $"SELECT reserved FROM inventory.stock_levels WHERE variant_id='{variantId}'"));
    }

    private sealed class StubHostEnvironment(string environmentName) : IHostEnvironment
    {
        public string EnvironmentName { get; set; } = environmentName;
        public string ApplicationName { get; set; } = "TeaPremium.Api";
        public string ContentRootPath { get; set; } = ".";
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }

    [Theory]
    [InlineData("Production", "1", 300)]
    [InlineData("Production", "2", 300)]
    [InlineData("Production", "60", 300)]
    [InlineData("Production", "999", 300)]
    [InlineData("Production", null, 300)]
    [InlineData("CI", "2", 2)]
    [InlineData("CI", "1", 1)]
    [InlineData("CI", "300", 300)]
    [InlineData("CI", "0", 1)]
    [InlineData("CI", "-15", 1)]
    [InlineData("CI", "301", 300)]
    [InlineData("CI", "9999", 300)]
    [InlineData("CI", "not-a-number", 300)]
    [InlineData("CI", "", 300)]
    [InlineData("CI", null, 300)]
    [InlineData("Development", "5", 5)]
    [InlineData("Test", "3", 3)]
    public void GAP_P311_02_ResolvePollInterval_Enforces300sInProductionAndClampsInNonProduction(
        string environmentName, string? configuredSeconds, int expectedSeconds)
    {
        var values = new Dictionary<string, string?>();
        if (configuredSeconds is not null)
            values[ExpireUnpaidOrdersJob.PollIntervalConfigKey] = configuredSeconds;
        var config = new ConfigurationBuilder().AddInMemoryCollection(values).Build();
        var env = new StubHostEnvironment(environmentName);

        var actual = ExpireUnpaidOrdersJob.ResolvePollInterval(config, env);

        Assert.Equal(TimeSpan.FromSeconds(expectedSeconds), actual);
    }

    [Fact]
    public void GAP_P311_02_ResolvePollInterval_NullHostEnvironmentFailsClosedTo300Seconds()
    {
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                [ExpireUnpaidOrdersJob.PollIntervalConfigKey] = "2"
            })
            .Build();

        Assert.Equal(TimeSpan.FromSeconds(300), ExpireUnpaidOrdersJob.ResolvePollInterval(config, hostEnvironment: null));
    }

    [Fact]
    public async Task GAP_P311_02_ExpireUnpaidOrdersJobInstance_RespectsEnvironmentGuardForEffectivePollInterval()
    {
        var clock = new MutableClock(BaseNow);
        var smtp = new CapturingSmtpSender();
        await using var app = await CreateNotificationHarnessAsync(clock, smtp);
        var scopeFactory = app.Factory.Services.GetRequiredService<IServiceScopeFactory>();
        var logger = new CapturingJobLogger();

        var overrideConfig = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ConnectionStrings:Default"] = app.Configuration.GetConnectionString("Default"),
                [ExpireUnpaidOrdersJob.PollIntervalConfigKey] = "2"
            })
            .Build();

        using var ciJob = new ExpireUnpaidOrdersJob(
            scopeFactory, overrideConfig, new StubHostEnvironment("CI"), TimeProvider.System, clock, logger);
        using var prodJob = new ExpireUnpaidOrdersJob(
            scopeFactory, overrideConfig, new StubHostEnvironment("Production"), TimeProvider.System, clock, logger);

        Assert.Equal(TimeSpan.FromSeconds(2), ciJob.EffectivePollInterval);
        Assert.Equal(TimeSpan.FromSeconds(300), prodJob.EffectivePollInterval);
    }

    private Task<P009Harness> CreateNotificationHarnessAsync(IClock clock, ISmtpTransport smtp) =>
        P009Harness.CreateAsync(fixture, services =>
        {
            services.RemoveAll<IClock>();
            services.AddSingleton(clock);
            services.RemoveAll<ISmtpTransport>();
            services.AddSingleton(smtp);
            services.RemoveAll<NotificationOptions>();
            services.AddSingleton(new NotificationOptions
            {
                SmtpHost = "127.0.0.1",
                SmtpFromEmail = "shop@example.invalid",
                CustomerEmailEnabledFromUtc = BaseNow.AddDays(-1)
            });
        });

    private static ExpireUnpaidOrdersJob CreateJob(P009Harness app, IClock clock, ILogger<ExpireUnpaidOrdersJob> logger) =>
        new(app.Factory.Services.GetRequiredService<IServiceScopeFactory>(), app.Configuration,
            app.Factory.Services.GetRequiredService<IHostEnvironment>(), TimeProvider.System, clock, logger);

    private static async Task<OrderSummary> PlaceWebOrderAsync(
        P009Harness app, Guid customerId, Guid variantId, string paymentMethod, int quantity = 1, string? voucherCode = null)
    {
        await using var scope = app.Factory.Services.CreateAsyncScope();
        var handler = scope.ServiceProvider.GetRequiredService<ICommandHandler<CreateWebOrder, OrderSummary>>();
        var res = await handler.Handle(new CreateWebOrder(
            customerId, null, paymentMethod, WebContact, [new(variantId, quantity)],
            voucherCode, null, null, Attribution, null), CancellationToken.None);
        Assert.True(res.IsSuccess, res.IsSuccess ? "" : $"{res.Error.Code}: {res.Error.Message}");
        return res.Value;
    }

    private static async Task<OrderSummary> PlaceAdminOrderAsync(
        P009Harness app, Guid customerId, Guid variantId, string paymentMethod)
    {
        await using var scope = app.Factory.Services.CreateAsyncScope();
        var handler = scope.ServiceProvider.GetRequiredService<ICommandHandler<CreateAdminOrder, OrderSummary>>();
        var res = await handler.Handle(new CreateAdminOrder(
            SalesChannel.Phone, customerId, app.OwnerId, true, paymentMethod, WebContact, [new(variantId, 1)],
            null, null, null, null, null, Attribution, null, null), CancellationToken.None);
        Assert.True(res.IsSuccess, res.IsSuccess ? "" : $"{res.Error.Code}: {res.Error.Message}");
        return res.Value;
    }

    private static async Task<Guid> InsertBackfilledOrderAsync(P009Harness app, Guid customerId)
    {
        var orderId = Guid.CreateVersion7();
        var deliveredIso = BaseNow.AddDays(-5).ToString("O");
        await app.ExecuteAsync($"""
INSERT INTO sales.orders(id,code,origin,sales_channel,customer_id,status,payment_method,payment_status,
 contact_name,contact_phone,receiver_name,receiver_phone,province_code,province_name,ward_code,ward_name,address_line,
 subtotal_vnd,discount_vnd,shipping_fee_vnd,total_vnd,acquisition_source,is_first_purchase,placed_at,delivered_at,is_backfilled)
VALUES ('{orderId}','TP261130BF01','admin','phone','{customerId}','delivered','bank_transfer','unpaid',
 'Backfill Buyer','+84900000308','Backfill Buyer','+84900000308','79','TP Ho Chi Minh','79001','Phuong 1','1 St',
 500000,0,0,500000,'direct',true,'{deliveredIso}','{deliveredIso}',true);
""");
        return orderId;
    }

    private static async Task RecordPaymentCommandAsync(P009Harness app, Guid orderId, long amountVnd, DateTimeOffset receivedAt)
    {
        await using var scope = app.Factory.Services.CreateAsyncScope();
        var handler = scope.ServiceProvider.GetRequiredService<ICommandHandler<RecordOrderPayment, PaymentRecordedView>>();
        var res = await handler.Handle(new RecordOrderPayment(
            orderId, PaymentMethod.BankTransfer, amountVnd, receivedAt, $"REF-{Guid.CreateVersion7():N}", "Partial", app.OwnerId), CancellationToken.None);
        Assert.True(res.IsSuccess, res.IsSuccess ? "" : $"{res.Error.Code}: {res.Error.Message}");
    }

    private static async Task DispatchOutboxUntilEmptyAsync(P009Harness app)
    {
        for (var i = 0; i < 10; i++)
        {
            await using var scope = app.Factory.Services.CreateAsyncScope();
            var processed = await scope.ServiceProvider.GetRequiredService<OutboxBatchProcessor>().ProcessAsync(40, CancellationToken.None);
            if (processed == 0)
                break;
        }
    }
}
