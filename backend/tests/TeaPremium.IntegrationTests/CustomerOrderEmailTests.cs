using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Notifications;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Outbox;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Orders;
using TeaPremium.Infrastructure.Notifications;
using TeaPremium.Infrastructure.Outbox;
using TeaPremium.Infrastructure.Persistence;
using OrderRow = TeaPremium.Infrastructure.Persistence.Order;
using static TeaPremium.IntegrationTests.OrderConcurrencyTests;
using static TeaPremium.IntegrationTests.PaymentRecordingAndIdempotencyTests;

namespace TeaPremium.IntegrationTests;

public sealed class CustomerOrderEmailTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>, IDisposable
{
    private static readonly DateTimeOffset Cutover = new(2026, 12, 3, 1, 0, 0, TimeSpan.Zero);
    private const string ShopEmail = "shop@example.invalid";
    private const string ReplacementEmail = "new@example.invalid";
    private readonly ManualNotificationClock _clock = new(Cutover);
    private readonly CapturingSmtp _smtp = new();
    private readonly NotificationLogCollector _logs = new();

    public void Dispose() => _logs.Dispose();

    [Fact]
    public async Task BrPay03OnlyAutoConfirmationQueuesPaidEmailAndExistingApiStillEnforcesPermissions()
    {
        await using var app = await CreateHarnessAsync();
        var (customer, _, variant, _) = await SeedProductVariantAndCustomerAsync(app, false, 20, 470_000L);
        var order = await CreateWebBankOrderAsync(app, customer, variant);
        var path = $"/api/v1/admin/orders/{order.Id}/payments";
        await app.LoginAsync();
        var content = await CustomersApiTests.CreateStaffAsync(app, "content");
        await app.LoginAsync(content, CustomersApiTests.StaffNewPassword);
        using (var forbidden = await PostIdempotentJsonAsync(app.Client, path, Payment(100_000), Guid.NewGuid().ToString("D")))
            Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);

        await app.LoginAsync();
        await RecordAsync(app, order.Id, 100_000);
        await ProcessAsync(app);
        Assert.Single(Subjects("Đã đặt đơn"));
        Assert.Empty(Subjects("Đã nhận thanh toán"));

        await RecordAsync(app, order.Id, 400_000);
        await ProcessAsync(app);
        Assert.Single(Subjects("Đã nhận thanh toán"));

        await app.ExecuteAsync("UPDATE platform.settings SET value = 'false' WHERE key = 'orders.auto_confirm_on_full_payment'");
        var manual = await CreateWebBankOrderAsync(app, customer, variant);
        await RecordAsync(app, manual.Id, 500_000);
        await ProcessAsync(app);
        Assert.Single(Subjects("Đã nhận thanh toán"));
        await ConfirmAsync(app, manual.Id);
        await ProcessAsync(app);
        Assert.Single(Subjects("Đã nhận thanh toán"));

        await app.ExecuteAsync($"""
            UPDATE platform.settings SET value = 'true' WHERE key = 'orders.auto_confirm_on_full_payment';
            UPDATE platform.settings SET value = '0' WHERE key = 'shipping.flat_fee_vnd';
            INSERT INTO pricing.vouchers(id,code,kind,discount_type,discount_value,min_order_vnd,starts_at,ends_at,status)
            VALUES ('{Guid.NewGuid()}','FREE470K','manual','fixed',470000,0,'2026-12-02T00:00:00Z','2026-12-04T00:00:00Z','active');
            """);
        var zero = await CreateWebBankOrderAsync(app, customer, variant, voucherCode: "FREE470K");
        Assert.Equal(0, zero.TotalVnd);
        await ConfirmAsync(app, zero.Id);
        await ProcessAsync(app);
        Assert.Contains(Subjects("Đã đặt đơn"), x => x.Subject.Contains(zero.Code, StringComparison.Ordinal));
        Assert.Single(Subjects("Đã nhận thanh toán"));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("invalid-address")]
    [InlineData(ReplacementEmail)]
    public async Task BrPlt03SendTimeRechecksMissingInvalidOrChangedOrderEmail(string? changedAddress)
    {
        await using var app = await CreateHarnessAsync();
        var (customer, _, variant, _) = await SeedProductVariantAndCustomerAsync(app, false, 5, 470_000L);
        var order = await CreateWebBankOrderAsync(app, customer, variant);
        await ProcessAsync(app, 1);
        var deliveryId = NotificationContracts.CustomerOrderDeliveryId(order.Id, NotificationTemplateNames.OrderPlacedCustomer);
        await using (var db = app.OwnerContext())
        {
            var queued = await db.OutboxMessages.SingleAsync(x => x.Id == deliveryId);
            Assert.DoesNotContain(SampleContact.ContactEmail!, queued.Payload);
            Assert.DoesNotContain(SampleContact.AddressLine, queued.Payload);
            await db.Set<OrderRow>().Where(x => x.Id == order.Id)
                .ExecuteUpdateAsync(update => update.SetProperty(x => x.ContactEmail, changedAddress));
        }
        // A duplicate cannot rebind the row after its first email has changed.
        await EnqueueAsync(app, order, OrderEventTypes.OrderPlaced, OrderStatus.Pending);
        await ProcessAsync(app);
        Assert.Empty(_smtp.Attempts);
        await using var state = app.OwnerContext();
        Assert.Equal("processed", (await state.OutboxMessages.SingleAsync(x => x.Id == deliveryId)).Status);
        Assert.DoesNotContain(_logs.Entries, x => x.Message.Contains(SampleContact.ContactEmail!, StringComparison.Ordinal));
    }

    [Fact]
    public async Task BrCrm11EraseSuppressesQueuedCancellationAndVoidSuppressesQueuedPayment()
    {
        await using var app = await CreateHarnessAsync();
        await app.LoginAsync();
        var (customer, _, variant, _) = await SeedProductVariantAndCustomerAsync(app, false, 5, 470_000L);
        var order = await CreateWebBankOrderAsync(app, customer, variant);
        await ProcessAsync(app);
        await RecordAsync(app, order.Id, 500_000);
        await ProcessAsync(app, 1);
        Guid paymentId;
        await using (var db = app.OwnerContext())
            paymentId = await db.Set<Payment>().Where(x => x.OrderId == order.Id).Select(x => x.Id).SingleAsync();
        using (var response = await app.MutateAsync(HttpMethod.Post, $"/api/v1/admin/payments/{paymentId}/void",
            new { reason = "Ghi nham" }))
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        await ProcessAsync(app);
        Assert.Empty(Subjects("Đã nhận thanh toán"));

        await CancelAsync(app, order.Id, OrderActorType.Staff, "Ghi chu rieng khong gui");
        // Cancellation may also generate stock/cache events before the delivery row.
        await ProcessUntilQueuedAsync(app, order.Id, NotificationTemplateNames.OrderCancelledCustomer);
        using (var erased = await app.MutateAsync(HttpMethod.Post, $"/api/v1/admin/customers/{customer}/erase",
            new { reason = "Yeu cau xoa", requestChannel = "phone" }))
            Assert.Equal(HttpStatusCode.OK, erased.StatusCode);
        await ProcessAsync(app);
        Assert.Empty(Subjects("Đơn hàng đã hủy"));
    }

    [Fact]
    public async Task G30ReplacementCreatedBeforeDispatchDoesNotReplaceOriginalCarrierOrSendAnotherEmail()
    {
        await using var app = await CreateHarnessAsync();
        await app.LoginAsync();
        var (customer, _, variant, _) = await SeedProductVariantAndCustomerAsync(app, false, 5, 470_000L);
        var order = await CreateWebBankOrderAsync(app, customer, variant, paymentMethod: OrderPaymentMethod.Cod);
        await ConfirmAsync(app, order.Id);
        var original = await CommandAsync<CreateOrderShipment, ShipmentDetailView>(app,
            new(order.Id, "Hãng gốc", "ORIGINAL", null, null, app.OwnerId));
        await ProcessUntilQueuedAsync(app, order.Id, NotificationTemplateNames.OrderShippedCustomer);
        _clock.Advance(TimeSpan.FromMinutes(1));
        await CommandAsync<RecordShipmentEvent, ShipmentDetailView>(app,
            new(original.Id, ShipmentStatus.Delivered, _clock.UtcNow, null, null, app.OwnerId));

        const string returns = "/api/v1/admin/returns";
        using var created = await PostIdempotentJsonAsync(app.Client, returns, new
        {
            orderId = order.Id,
            reason = ReturnReason.Defective,
            description = "Phiếu kiểm thử",
            lines = new[] { new ReturnRequestedLine(order.Lines[0].Id, 1) },
            evidenceAssetIds = Array.Empty<Guid>(),
            overrideReason = "Kiểm thử ngoại lệ bằng chứng"
        }, Guid.NewGuid().ToString("D"));
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var request = (await created.Content.ReadFromJsonAsync<ReturnSummary>())!;
        using var approvedResponse = await app.MutateAsync(HttpMethod.Post, $"{returns}/{request.Id}/approve", new
        {
            request.RowVersion,
            resolution = ReturnResolution.Replacement,
            lines = new[] { new ReturnApprovalLine(order.Lines[0].Id, false) }
        });
        Assert.Equal(HttpStatusCode.OK, approvedResponse.StatusCode);
        var approved = (await approvedResponse.Content.ReadFromJsonAsync<ReturnSummary>())!;
        using var replacement = await app.MutateAsync(HttpMethod.Post, $"{returns}/{request.Id}/shipments", new
        {
            approved.RowVersion,
            carrierName = "Hãng thay thế",
            trackingCode = "REPLACEMENT"
        });
        Assert.Equal(HttpStatusCode.Created, replacement.StatusCode);
        await ProcessAsync(app);
        var sent = Assert.Single(Subjects("Đơn hàng đang giao"));
        Assert.Contains("ORIGINAL", sent.PlainTextBody);
        Assert.DoesNotContain("REPLACEMENT", sent.PlainTextBody);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("TRACK<123>")]
    public async Task BrShp02OriginalShipmentUsesLatestTrackingAtDeliveryAndPatchDoesNotSendAgain(string? tracking)
    {
        await using var app = await CreateHarnessAsync();
        var (customer, _, variant, _) = await SeedProductVariantAndCustomerAsync(app, false, 5, 470_000L);
        var order = await CreateWebBankOrderAsync(app, customer, variant, paymentMethod: OrderPaymentMethod.Cod);
        await ConfirmAsync(app, order.Id);
        await ProcessAsync(app);
        var shipment = await CommandAsync<CreateOrderShipment, ShipmentDetailView>(app,
            new(order.Id, "Hãng <Giao>", null, null, null, app.OwnerId));
        await ProcessUntilQueuedAsync(app, order.Id, NotificationTemplateNames.OrderShippedCustomer);
        if (tracking is not null)
            shipment = await PatchTrackingAsync(app, shipment, tracking);
        await ProcessAsync(app);

        var sent = Assert.Single(Subjects("Đơn hàng đang giao"));
        Assert.Contains("Hãng &lt;Giao&gt;", sent.HtmlBody);
        if (tracking is null)
            Assert.DoesNotContain("Mã vận đơn", sent.PlainTextBody);
        else
            Assert.Contains("TRACK&lt;123&gt;", sent.HtmlBody);

        await PatchTrackingAsync(app, shipment, "LATE-TRACKING");
        await ProcessAsync(app);
        Assert.Single(Subjects("Đơn hàng đang giao"));
        await using var db = app.OwnerContext();
        Assert.DoesNotContain(await db.OutboxMessages.ToListAsync(), x =>
            x.Payload.Contains("LATE-TRACKING", StringComparison.Ordinal) ||
            x.Payload.Contains("TRACK<123>", StringComparison.Ordinal));
    }

    [Fact]
    public async Task BrPlt03CutoverAndExclusionsLeaveShopAndCrmAddressIndependent()
    {
        _clock.Advance(TimeSpan.FromMinutes(-1));
        await using var app = await CreateHarnessAsync();
        await app.ExecuteAsync($"""
            INSERT INTO platform.settings (key, value, updated_at)
            VALUES ('notify.shop_emails', '["{ShopEmail}"]', '2026-12-02T00:00:00Z')
            ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at;
            """);
        var (customer, _, variant, _) = await SeedProductVariantAndCustomerAsync(app, false, 10, 470_000L);
        var old = await CreateWebBankOrderAsync(app, customer, variant);
        _clock.Advance(TimeSpan.FromMinutes(1));
        var admin = await CreateAdminOrderAsync(app, customer, variant);
        var missing = await CreateWebBankOrderAsync(app, customer, variant);
        await using (var db = app.OwnerContext())
        {
            await db.Set<OrderRow>().Where(x => x.Id == admin.Id)
                .ExecuteUpdateAsync(update => update.SetProperty(x => x.ContactEmail, ReplacementEmail));
            await db.Set<OrderRow>().Where(x => x.Id == missing.Id)
                .ExecuteUpdateAsync(update => update.SetProperty(x => x.ContactEmail, (string?)null));
        }
        var backfill = await CreateWebBankOrderAsync(app, customer, variant);
        await app.ExecuteAsync($"""
            UPDATE sales.orders SET is_backfilled = true, status = 'delivered', delivered_at = '2026-12-02T00:00:00Z'
            WHERE id = '{backfill.Id}';
            """);
        await ProcessAsync(app);
        Assert.Equal(3, _smtp.Attempts.Count(x => x.ToEmail == ShopEmail));
        Assert.All(_smtp.Attempts, x => Assert.Equal(ShopEmail, x.ToEmail));

        await CancelAsync(app, old.Id, OrderActorType.System, "payment_expired");
        await ProcessUntilQueuedAsync(app, old.Id, NotificationTemplateNames.OrderCancelledCustomer);
        await app.ExecuteAsync($"UPDATE crm.customers SET email = '{ReplacementEmail}' WHERE id = '{customer}';");
        await ProcessAsync(app);
        var expired = Assert.Single(Subjects("Đơn hàng đã hủy"));
        Assert.Contains("hết hạn thanh toán", expired.PlainTextBody);
        Assert.Equal(SampleContact.ContactEmail, expired.ToEmail);
        await CancelAsync(app, missing.Id, OrderActorType.Staff, "Ly do noi bo email@example.invalid");
        await ProcessAsync(app);
        Assert.Single(Subjects("Đơn hàng đã hủy"));
    }

    [Fact]
    public async Task BrPlt04FailedSmtpRetriesThenSendsGenericCancellationOnceWithoutPrivateReason()
    {
        await using var app = await CreateHarnessAsync();
        var (customer, _, variant, _) = await SeedProductVariantAndCustomerAsync(app, false, 5, 470_000L);
        var order = await CreateWebBankOrderAsync(app, customer, variant);
        await ProcessAsync(app);
        await CancelAsync(app, order.Id, OrderActorType.Staff, "Ly do rieng email@example.invalid");
        _smtp.Fail = true;
        await ProcessAsync(app);
        Assert.Single(Subjects("Đơn hàng đã hủy"));
        _smtp.Fail = false;
        _clock.Advance(TimeSpan.FromMinutes(2));
        await ProcessAsync(app);
        await EnqueueAsync(app, order, OrderEventTypes.OrderCancelled, OrderStatus.Cancelled);
        await ProcessAsync(app);
        var attempts = Subjects("Đơn hàng đã hủy").ToArray();
        Assert.Equal(2, attempts.Length);
        Assert.All(attempts, x =>
        {
            Assert.DoesNotContain("hết hạn", x.PlainTextBody);
            Assert.DoesNotContain("email@example.invalid", x.PlainTextBody);
        });
        await using var db = app.OwnerContext();
        var log = await db.NotificationLogs.SingleAsync(x => x.Template == NotificationTemplateNames.OrderCancelledCustomer);
        Assert.Equal("sent", log.Status);
    }

    [Fact]
    public async Task BrPlt02ConcurrentFanoutAndDeadLetterKeepOneRowAndOneRetryBudget()
    {
        _smtp.Fail = true;
        await using var app = await CreateHarnessAsync();
        var (customer, _, variant, _) = await SeedProductVariantAndCustomerAsync(app, false, 5, 470_000L);
        var order = await CreateWebBankOrderAsync(app, customer, variant);
        await EnqueueAsync(app, order, OrderEventTypes.OrderPlaced, OrderStatus.Pending);
        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var handlers = scope.ServiceProvider.GetServices<IOutboxHandler>().ToArray();
            foreach (var eventType in OrderEventTypes.All)
                Assert.IsType<TeaPremium.Infrastructure.Orders.CompositeOrderOutboxHandler>(
                    Assert.Single(handlers, handler => handler.MessageType == eventType));
        }
        await Task.WhenAll(ProcessAsync(app, 1), ProcessAsync(app, 1));
        await ProcessAsync(app);
        var id = NotificationContracts.CustomerOrderDeliveryId(order.Id, NotificationTemplateNames.OrderPlacedCustomer);
        for (var attempt = 1; attempt <= 10; attempt++)
        {
            await using var db = app.OwnerContext();
            var row = await db.OutboxMessages.SingleAsync(x => x.Id == id);
            Assert.Equal(attempt, row.Attempts);
            Assert.Equal("notification_delivery_failed", row.LastError);
            Assert.Equal(attempt == 10 ? "dead" : "pending", row.Status);
            if (attempt == 10) break;

            var backoff = TimeSpan.FromMinutes(Math.Min(1 << attempt, 360));
            Assert.Equal(_clock.UtcNow.UtcDateTime + backoff, row.AvailableAt);
            _clock.Advance(backoff);
            await ProcessAsync(app);
        }
        await EnqueueAsync(app, order, OrderEventTypes.OrderPlaced, OrderStatus.Pending);
        await ProcessAsync(app);
        Assert.Equal(10, _smtp.Attempts.Count);
        await using var state = app.OwnerContext();
        Assert.Single(await state.OutboxMessages.Where(x => x.Type == NotificationContracts.DeliveryMessageType).ToListAsync());
        var log = Assert.Single(await state.NotificationLogs.ToListAsync());
        Assert.Equal("failed", log.Status);
        Assert.Equal("notification_delivery_failed", log.Error);
        Assert.DoesNotContain(_logs.Entries, x => x.Message.Contains("provider details", StringComparison.Ordinal));
    }

    private Task<P009Harness> CreateHarnessAsync() => P009Harness.CreateAsync(fixture, services =>
    {
        services.RemoveAll<TimeProvider>();
        services.RemoveAll<IClock>();
        services.RemoveAll<ISmtpTransport>();
        services.RemoveAll<NotificationOptions>();
        services.AddSingleton<TimeProvider>(_clock);
        services.AddSingleton<IClock>(_clock);
        services.AddSingleton<ISmtpTransport>(_smtp);
        services.AddSingleton<ILoggerProvider>(_logs);
        services.AddSingleton(new NotificationOptions
        {
            SmtpHost = "127.0.0.1",
            SmtpFromEmail = "sender@example.invalid",
            CustomerEmailEnabledFromUtc = Cutover
        });
    });

    private IEnumerable<SmtpEnvelope> Subjects(string prefix) =>
        _smtp.Attempts.Where(x => x.Subject.StartsWith(prefix, StringComparison.Ordinal));

    private object Payment(long amount) => new { method = "bank_transfer", amountVnd = amount, receivedAt = _clock.UtcNow };

    private async Task RecordAsync(P009Harness app, Guid orderId, long amount)
    {
        using var response = await PostIdempotentJsonAsync(app.Client, $"/api/v1/admin/orders/{orderId}/payments",
            Payment(amount), Guid.NewGuid().ToString("D"));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    private static Task<OrderSummary> ConfirmAsync(P009Harness app, Guid orderId) =>
        CommandAsync<ConfirmOrder, OrderSummary>(app, new(orderId, null, OrderActorType.Staff, app.OwnerId, true, "Đã gọi"));

    private static Task<OrderSummary> CancelAsync(P009Harness app, Guid orderId, string actor, string reason) =>
        CommandAsync<CancelOrder, OrderSummary>(app, new(orderId, null, actor,
            actor == OrderActorType.Staff ? app.OwnerId : null, reason));

    private static Task<ShipmentDetailView> PatchTrackingAsync(P009Harness app, ShipmentDetailView shipment, string tracking)
    {
        Assert.True(CatalogVersions.TryDecode(shipment.RowVersion, out var version));
        return CommandAsync<PatchShipment, ShipmentDetailView>(app, new(shipment.Id,
            new(version, true, tracking, false, null, false, null), app.OwnerId));
    }

    private static async Task<T> CommandAsync<TCommand, T>(P009Harness app, TCommand command)
        where TCommand : ICommand<T>
    {
        await using var scope = app.Factory.Services.CreateAsyncScope();
        var result = await scope.ServiceProvider.GetRequiredService<ICommandHandler<TCommand, T>>().Handle(command, default);
        Assert.True(result.IsSuccess, result.IsSuccess ? "" : result.Error.Code);
        return result.Value;
    }

    private static async Task<int> ProcessAsync(P009Harness app, int size = 40)
    {
        await using var scope = app.Factory.Services.CreateAsyncScope();
        return await scope.ServiceProvider.GetRequiredService<OutboxBatchProcessor>().ProcessAsync(size, default);
    }

    private static async Task ProcessUntilQueuedAsync(P009Harness app, Guid orderId, string template)
    {
        var id = NotificationContracts.CustomerOrderDeliveryId(orderId, template);
        for (var i = 0; i < 10; i++)
        {
            Assert.Equal(1, await ProcessAsync(app, 1));
            await using var db = app.OwnerContext();
            if (await db.OutboxMessages.AnyAsync(x => x.Id == id && x.Status == "pending")) return;
        }
        Assert.Fail("Expected customer delivery was not queued.");
    }

    private async Task EnqueueAsync(P009Harness app, OrderSummary order, string type, string status)
    {
        await using var db = app.OwnerContext();
        db.OutboxMessages.Add(new OutboxMessage
        {
            Id = Guid.CreateVersion7(),
            Type = type,
            Payload = OrderOutboxMessage.Serialize(new(order.Id, order.Code, status, _clock.UtcNow)),
            OccurredAt = _clock.UtcNow.UtcDateTime,
            AvailableAt = _clock.UtcNow.UtcDateTime,
            Status = "pending"
        });
        await db.SaveChangesAsync();
    }

    private sealed class CapturingSmtp : ISmtpTransport
    {
        public ConcurrentQueue<SmtpEnvelope> Attempts { get; } = new();
        public bool Fail { get; set; }

        public Task SendAsync(SmtpEnvelope envelope, CancellationToken cancellationToken)
        {
            Attempts.Enqueue(envelope);
            if (Fail) throw new InvalidOperationException($"provider details for {envelope.ToEmail}");
            return Task.CompletedTask;
        }
    }
}
