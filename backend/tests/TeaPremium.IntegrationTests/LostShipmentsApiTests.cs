using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using TeaPremium.Api.Iam;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Finance;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Orders.Contracts;
using TeaPremium.Application.Payments;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Orders;
using TeaPremium.Infrastructure.Media;
using static TeaPremium.IntegrationTests.CustomersApiTests;
using static TeaPremium.IntegrationTests.OrderConcurrencyTests;
using static TeaPremium.IntegrationTests.PaymentRecordingAndIdempotencyTests;

namespace TeaPremium.IntegrationTests;

// BR-SHP-06: a failed parcel that the carrier lost, and what happens when it turns up.
public sealed class LostShipmentsApiTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private const string Returns = "/api/v1/admin/returns";
    private const string FailReason = "Khach khong nghe may";
    private const string LossReason = "Buu cuc noi bo bao that lac kien";
    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    private sealed class TestClock(DateTimeOffset? start = null) : IClock
    {
        public DateTimeOffset UtcNow { get; set; } = start ?? new(2026, 12, 10, 3, 0, 0, TimeSpan.Zero);
    }

    [Fact]
    public async Task LosingAFailedParcelRecordsTheReasonAndMovesNeitherStockNorOrderNorPayment()
    {
        var clock = new TestClock();
        await using var app = await OpenAsync(clock);
        var (customer, _, variant, _) = await SeedProductVariantAndCustomerAsync(app, false, 5, 500_000, "lost01", avgCostVnd: 200_000);
        // A second order keeps some stock reserved.
        await CreateAdminOrderAsync(app, customer, variant, 1, OrderPaymentMethod.Cod, confirmNow: true);
        var order = await CreateAdminOrderAsync(app, customer, variant, 2, OrderPaymentMethod.Cod, confirmNow: true);
        await PayAsync(app, clock, order, 300_000);
        var shipment = await ShipAsync(app, clock, order);
        var failed = await EventAsync(app, clock, shipment.Id, ShipmentStatus.Failed, FailReason);
        Assert.Null(failed.LostAt);

        var stock = await StockAsync(app);
        var before = await OrderAsync(app, order.Id);
        Assert.Equal(OrderPaymentStatus.PartiallyPaid, before.PaymentStatus);
        Assert.Equal(new { OnHand = 3, Reserved = 1 }, new { OnHand = await OnHandAsync(app, variant), Reserved = await ReservedAsync(app, variant) });

        clock.UtcNow = clock.UtcNow.AddHours(3);
        var lostAt = clock.UtcNow.AddHours(-1);
        var lost = await ReadAsync<ShipmentDetailView>(await PostEventAsync(app, shipment.Id, ShipmentStatus.Lost, lostAt, $"  {LossReason}  "));

        Assert.Equal(ShipmentStatus.Lost, lost.Status);
        Assert.Equal(lostAt, lost.LostAt);
        Assert.Equal(failed.FailedAt, lost.FailedAt);
        Assert.Null(lost.ReturnedAt);
        Assert.Equal(OrderStatus.DeliveryFailed, lost.OrderStatus);
        Assert.NotEqual(failed.RowVersion, lost.RowVersion);
        Assert.Equal([ShipmentStatus.Created, ShipmentStatus.Failed, ShipmentStatus.Lost], lost.Events.Select(x => x.Status));
        var entry = lost.Events[^1];
        Assert.Equal((LossReason, ShipmentEventSource.Manual, lostAt), (entry.Note, entry.Source, entry.OccurredAt));
        Assert.Equal(app.OwnerId, await ScalarAsync<Guid>(app,
            $"SELECT created_by FROM sales.shipment_events WHERE shipment_id='{shipment.Id}' AND status='lost' AND note='{LossReason}'"));

        Assert.Equal(stock, await StockAsync(app));
        var after = await OrderAsync(app, order.Id);
        Assert.Equal(OrderStatus.DeliveryFailed, after.Status);
        Assert.Equal(before.StatusReason, after.StatusReason);
        Assert.Equal(before.PaymentStatus, after.PaymentStatus);
        Assert.Equal(before.NetPaidVnd, after.NetPaidVnd);
        Assert.True(after.NeedsRefund);
        Assert.Equal(before.History.Count, after.History.Count);
        var shown = Assert.Single(after.Shipments);
        Assert.Equal((ShipmentStatus.Lost, (DateTimeOffset?)lostAt), (shown.Status, shown.LostAt));

        // The audit log says what happened and when, but keeps the free-text reason out.
        var audit = JsonNode.Parse(await ScalarAsync<string>(app, $"""
            SELECT changes::text FROM platform.audit_logs
            WHERE entity_type='sales.shipments' AND entity_id='{shipment.Id}' ORDER BY occurred_at DESC, id DESC LIMIT 1
            """))!;
        Assert.Equal(ShipmentStatus.Failed, (string?)audit["status"]!["before"]);
        Assert.Equal(ShipmentStatus.Lost, (string?)audit["status"]!["after"]);
        Assert.Equal(lostAt, DateTimeOffset.Parse((string)audit["lost_at"]!["after"]!, System.Globalization.CultureInfo.InvariantCulture));
        Assert.Equal(0L, await ScalarAsync<long>(app, $"SELECT count(*) FROM platform.audit_logs WHERE changes::text LIKE '%{LossReason}%'"));
    }

    [Fact]
    public async Task LossIsRefusedWithoutAReasonOrWithAnImpossibleTimeOrAReturnCostOrASecondTime()
    {
        var clock = new TestClock();
        await using var app = await OpenAsync(clock);
        var (_, _, shipment) = await FailedParcelAsync(app, clock, "lost02");
        clock.UtcNow = clock.UtcNow.AddHours(2);
        var failedAt = shipment.FailedAt!.Value;
        var before = await TraceAsync(app, shipment.Id);

        foreach (var note in new[] { null, "", "   " })
            await RefusedAsync(ShipmentStatus.Lost, clock.UtcNow, note, null, HttpStatusCode.UnprocessableEntity, "loss_reason_required");
        await RefusedAsync(ShipmentStatus.Lost, clock.UtcNow, new string('x', Shipment.MaxNoteLength + 1), null, HttpStatusCode.BadRequest, "validation_failed");
        await RefusedAsync(ShipmentStatus.Lost, clock.UtcNow, "That\u0007lac", null, HttpStatusCode.BadRequest, "validation_failed");
        await RefusedAsync(ShipmentStatus.Lost, clock.UtcNow, LossReason, 0, HttpStatusCode.BadRequest, "validation_failed");
        await RefusedAsync(ShipmentStatus.Lost, clock.UtcNow.AddSeconds(1), LossReason, null, HttpStatusCode.UnprocessableEntity, "invalid_event_time");
        await RefusedAsync(ShipmentStatus.Lost, failedAt.AddSeconds(-1), LossReason, null, HttpStatusCode.UnprocessableEntity, "invalid_event_time");

        await ReadAsync<ShipmentDetailView>(await PostEventAsync(app, shipment.Id, ShipmentStatus.Lost, failedAt, LossReason));
        before = await TraceAsync(app, shipment.Id);
        foreach (var status in new[] { ShipmentStatus.Lost, ShipmentStatus.Failed, ShipmentStatus.Delivered, ShipmentStatus.InTransit, ShipmentStatus.PickedUp })
            await RefusedAsync(status, clock.UtcNow, LossReason, null, HttpStatusCode.Conflict, "invalid_status_transition");

        async Task RefusedAsync(string status, DateTimeOffset at, string? note, long? returnCostVnd, HttpStatusCode expected, string code)
        {
            using var response = await PostEventAsync(app, shipment.Id, status, at, note, returnCostVnd);
            await AssertProblemAsync(response, expected, code);
            Assert.Equal(before, await TraceAsync(app, shipment.Id));
        }
    }

    [Fact]
    public async Task OnlyAFailedParcelCanBeLost()
    {
        var clock = new TestClock();
        await using var app = await OpenAsync(clock);
        var (customer, _, variant, _) = await SeedProductVariantAndCustomerAsync(app, false, 10, 500_000, "lost03");

        foreach (var from in new[]
        {
            ShipmentStatus.Created, ShipmentStatus.PickedUp, ShipmentStatus.InTransit,
            ShipmentStatus.Delivered, ShipmentStatus.Returned, ShipmentStatus.Cancelled
        })
        {
            var order = await CreateAdminOrderAsync(app, customer, variant, 1, OrderPaymentMethod.Cod, confirmNow: true);
            var shipment = await ShipAsync(app, clock, order);
            if (from == ShipmentStatus.Returned)
                await EventAsync(app, clock, shipment.Id, ShipmentStatus.Failed, FailReason);
            if (from == ShipmentStatus.Cancelled) // No route cancels a shipment.
                await app.ExecuteAsync($"UPDATE sales.shipments SET status='cancelled' WHERE id='{shipment.Id}'");
            else if (from != ShipmentStatus.Created)
                await EventAsync(app, clock, shipment.Id, from);

            var before = await TraceAsync(app, shipment.Id);
            clock.UtcNow = clock.UtcNow.AddMinutes(1);
            using var refused = await PostEventAsync(app, shipment.Id, ShipmentStatus.Lost, clock.UtcNow, LossReason);
            await AssertProblemAsync(refused, HttpStatusCode.Conflict, "invalid_status_transition");
            Assert.Equal(before, await TraceAsync(app, shipment.Id));
        }
    }

    [Fact]
    public async Task AFoundParcelGoesBackToStockOnceAtItsSaleCostAndKeepsTheLossTime()
    {
        var clock = new TestClock();
        await using var app = await OpenAsync(clock);
        var (order, variant, shipment) = await FailedParcelAsync(app, clock, "lost04", quantity: 2);
        var lost = await EventAsync(app, clock, shipment.Id, ShipmentStatus.Lost, LossReason);
        // The average cost moved on while the parcel was missing: 3 left at 300,000 and 2 sold at 200,000.
        await app.ExecuteAsync($"UPDATE inventory.stock_levels SET avg_cost_vnd=300000 WHERE variant_id='{variant}'");
        clock.UtcNow = clock.UtcNow.AddDays(1);
        await app.LoginAsync();

        using (var early = await PostEventAsync(app, shipment.Id, ShipmentStatus.Returned, lost.LostAt!.Value.AddSeconds(-1)))
            await AssertProblemAsync(early, HttpStatusCode.UnprocessableEntity, "invalid_event_time");
        using (var future = await PostEventAsync(app, shipment.Id, ShipmentStatus.Returned, clock.UtcNow.AddSeconds(1)))
            await AssertProblemAsync(future, HttpStatusCode.UnprocessableEntity, "invalid_event_time");
        Assert.Equal(3, await OnHandAsync(app, variant));

        var found = await ReadAsync<ShipmentDetailView>(await PostEventAsync(app, shipment.Id, ShipmentStatus.Returned, clock.UtcNow, returnCostVnd: 18_000));
        Assert.Equal(ShipmentStatus.Returned, found.Status);
        Assert.Equal(lost.LostAt, found.LostAt);
        Assert.Equal(clock.UtcNow, found.ReturnedAt);
        Assert.Equal(18_000L, found.ReturnCostVnd);
        Assert.Equal(OrderStatus.DeliveryFailed, found.OrderStatus);
        Assert.Equal(5, await OnHandAsync(app, variant));
        Assert.Equal(260_000L, await ScalarAsync<long>(app, $"SELECT avg_cost_vnd FROM inventory.stock_levels WHERE variant_id='{variant}'"));

        using (var again = await PostEventAsync(app, shipment.Id, ShipmentStatus.Returned, clock.UtcNow))
            await AssertProblemAsync(again, HttpStatusCode.Conflict, "invalid_status_transition");
        using (var lostAgain = await PostEventAsync(app, shipment.Id, ShipmentStatus.Lost, clock.UtcNow, LossReason))
            await AssertProblemAsync(lostAgain, HttpStatusCode.Conflict, "invalid_status_transition");
        Assert.Equal(5, await OnHandAsync(app, variant));
        Assert.Equal("1 2 200000", await ScalarAsync<string>(app, $"""
            SELECT concat_ws(' ', count(*), sum(quantity), min(unit_cost_vnd)) FROM inventory.stock_movements
            WHERE movement_type='return_restock' AND ref_type='order' AND ref_id='{order.Id}'
            """));
    }

    [Theory]
    [InlineData(ShipmentStatus.Lost, ShipmentStatus.Returned)]
    [InlineData(ShipmentStatus.Returned, ShipmentStatus.Lost)]
    [InlineData(ShipmentStatus.Lost, ShipmentStatus.Lost)]
    [InlineData(ShipmentStatus.Returned, ShipmentStatus.Returned)]
    public async Task TwoPeopleRecordingTheSameParcelAtOnceEndInOneConsistentState(string first, string second)
    {
        var clock = new TestClock();
        await using var app = await OpenAsync(clock);
        var sales = await CreateStaffAsync(app, "sales");
        var (order, variant, shipment) = await FailedParcelAsync(app, clock, "lost05", quantity: 2);
        clock.UtcNow = clock.UtcNow.AddHours(1);
        using var colleague = app.Factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new("https://localhost"), AllowAutoRedirect = false });
        await LoginClientAsync(colleague, sales, StaffNewPassword);

        await using var blocker = new NpgsqlConnection(app.RuntimeConnection);
        await blocker.OpenAsync();
        await using var transaction = await blocker.BeginTransactionAsync();
        await using (var orderLock = new NpgsqlCommand($"SELECT id FROM sales.orders WHERE id='{order.Id}' FOR UPDATE", blocker, transaction))
            Assert.Equal(order.Id, await orderLock.ExecuteScalarAsync());

        var pending = new List<Task<HttpResponseMessage>>();
        foreach (var (client, status) in new[] { (app.Client, first), (colleague, second) })
        {
            pending.Add(SendEventAsync(client, shipment.Id, status, clock.UtcNow, LossReason));
            await WaitForBlockedAsync(app, blocker.ProcessID, pending.Count);
        }
        await transaction.RollbackAsync();
        var responses = await Task.WhenAll(pending);

        var accepted = new List<string>();
        foreach (var (response, status) in responses.Zip([first, second]))
        {
            using (response)
            {
                if (response.IsSuccessStatusCode) accepted.Add(status);
                else await AssertProblemAsync(response, HttpStatusCode.Conflict, "invalid_status_transition");
            }
        }

        var saved = Assert.Single((await OrderAsync(app, order.Id)).Shipments);
        // Each accepted event is in the history once, and the state follows from exactly those events.
        Assert.Equal(accepted.Order(), saved.Events.Select(x => x.Status).Where(x => x is ShipmentStatus.Lost or ShipmentStatus.Returned).Order());
        Assert.Equal(accepted.Distinct().Count(), accepted.Count);
        var returned = accepted.Contains(ShipmentStatus.Returned);
        Assert.Equal(first == ShipmentStatus.Returned || second == ShipmentStatus.Returned, returned);
        Assert.Equal(returned ? ShipmentStatus.Returned : ShipmentStatus.Lost, saved.Status);
        Assert.Equal(accepted.Contains(ShipmentStatus.Lost), saved.LostAt is not null);
        Assert.Equal(returned, saved.ReturnedAt is not null);
        Assert.Equal(returned ? 5 : 3, await OnHandAsync(app, variant));
        Assert.Equal(returned ? 1L : 0L, await ScalarAsync<long>(app,
            $"SELECT count(*) FROM inventory.stock_movements WHERE movement_type='return_restock' AND ref_id='{order.Id}'"));
    }

    [Fact]
    public async Task LossNeedsTheSamePermissionAsOtherShipmentEvents()
    {
        var clock = new TestClock();
        await using var app = await OpenAsync(clock);
        var sales = await CreateStaffAsync(app, "sales");
        var content = await CreateStaffAsync(app, "content");
        var (_, _, shipment) = await FailedParcelAsync(app, clock, "lost06");
        clock.UtcNow = clock.UtcNow.AddHours(1);
        var body = new { status = ShipmentStatus.Lost, occurredAt = clock.UtcNow.ToString("O"), note = LossReason };
        var path = $"/api/v1/admin/shipments/{shipment.Id}/events";

        using (var noCsrf = await app.Client.PostAsJsonAsync(path, body))
            await AssertProblemAsync(noCsrf, HttpStatusCode.BadRequest, "csrf_invalid");
        using (var anonymous = app.Factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new("https://localhost"), AllowAutoRedirect = false }))
        using (var denied = await anonymous.PostAsJsonAsync(path, body))
            await AssertProblemAsync(denied, HttpStatusCode.Unauthorized, "unauthenticated");
        await app.LoginAsync(content, StaffNewPassword);
        using (var denied = await app.MutateAsync(HttpMethod.Post, path, body))
            await AssertProblemAsync(denied, HttpStatusCode.Forbidden, "forbidden");
        Assert.Equal(ShipmentStatus.Failed, await StatusAsync(app, shipment.Id));

        await app.LoginAsync(sales, StaffNewPassword);
        var lost = await ReadAsync<ShipmentDetailView>(await app.MutateAsync(HttpMethod.Post, path, body));
        Assert.Equal(ShipmentStatus.Lost, lost.Status);
    }

    [Fact]
    public async Task APrepaidOrderWithALostParcelCanBeRefundedAndOrderedAgain()
    {
        // Ordering again needs the imported wards, approved at the real time, and a customer with a real code.
        var clock = new TestClock(new DateTimeOffset(DateTime.UtcNow.Date.AddDays(1), TimeSpan.Zero));
        await using var app = await OpenAsync(clock);
        await AdminOrdersPricingSecurityAndBackfillTests.SeedAdminLocationsAsync(app);
        var (_, _, variant, _) = await SeedProductVariantAndCustomerAsync(app, false, 5, 500_000, "lost07");
        var customer = await AdminOrdersPricingSecurityAndBackfillTests.CreateHttpCustomerAsync(app, "Khach Dat Lai", "0900000707");
        var order = await CreateAdminOrderAsync(app, customer, variant, 2, OrderPaymentMethod.BankTransfer, confirmNow: true);
        await PayAsync(app, clock, order, order.TotalVnd);
        var shipment = await ShipAsync(app, clock, order);
        await EventAsync(app, clock, shipment.Id, ShipmentStatus.Failed, FailReason);
        await EventAsync(app, clock, shipment.Id, ShipmentStatus.Lost, LossReason);
        Assert.True((await OrderAsync(app, order.Id)).NeedsRefund);

        var refund = await ReadAsync<RefundRecordedView>(await PostIdempotentJsonAsync(app.Client, $"/api/v1/admin/orders/{order.Id}/refunds", new
        {
            kind = RefundKind.Cancellation,
            amountVnd = order.TotalVnd,
            method = "bank_transfer",
            reason = "Hang bi that lac",
            refundedAt = clock.UtcNow.ToString("O")
        }, Guid.NewGuid().ToString("D")));
        Assert.Equal(OrderPaymentStatus.Refunded, refund.OrderPaymentStatus);
        Assert.False(refund.NeedsRefund);

        var again = await ReadAsync<AdminOrderCreatedView>(await PostIdempotentJsonAsync(app.Client,
            $"/api/v1/admin/orders/{order.Id}/reorder", new { }, Guid.NewGuid().ToString("D")), HttpStatusCode.Created);
        var copy = await OrderAsync(app, again.Id);
        Assert.Equal(OrderStatus.Pending, copy.Status);
        Assert.Empty(copy.Shipments);
        var line = Assert.Single(copy.Lines);
        Assert.Equal((variant, 2), (line.VariantId, line.Quantity));
        Assert.Equal((3, 2), (await OnHandAsync(app, variant), await ReservedAsync(app, variant)));

        var source = await OrderAsync(app, order.Id);
        Assert.Equal(OrderStatus.DeliveryFailed, source.Status);
        Assert.Equal(ShipmentStatus.Lost, Assert.Single(source.Shipments).Status);
    }

    [Fact]
    public async Task CustomersSeeThatTheParcelIsLostButNotTheInternalReasonOrTime()
    {
        var clock = new TestClock(new DateTimeOffset(DateTime.UtcNow.Date, TimeSpan.Zero));
        await using var app = await OpenAsync(clock);
        var (order, _, shipment) = await FailedParcelAsync(app, clock, "lost08");
        await EventAsync(app, clock, shipment.Id, ShipmentStatus.Lost, LossReason);

        using var store = app.Factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new("https://localhost"), AllowAutoRedirect = false });
        var lookup = await SendAsCustomerAsync(store, "/api/v1/store/auth/csrf", "/api/v1/store/orders/lookup",
            new { code = order.Code, phone = "0900000701" }, HttpStatusCode.OK);
        AssertPublicView(lookup);
        Assert.Equal(ShipmentStatus.Lost, Assert.Single(JsonSerializer.Deserialize<StoreOrderLookupView>(lookup, WebJson)!.Shipments).Status);

        // The account takes over the seeded customer by phone, and staff unlock the earlier orders.
        using var account = app.Factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new("https://localhost"), AllowAutoRedirect = false });
        await SendAsCustomerAsync(account, "/api/v1/account/auth/csrf", "/api/v1/account/auth/register",
            new { phone = "0900000101", fullName = "Khach Thu Nghiem", password = "SecretPassword123!" }, HttpStatusCode.Created);
        var customer = await ScalarAsync<Guid>(app, $"SELECT customer_id FROM sales.orders WHERE id='{order.Id}'");
        using (var verified = await app.MutateAsync(HttpMethod.Post, $"/api/v1/admin/customers/{customer}/verify-account-phone", new { note = "Da goi xac minh" }))
            Assert.True(verified.IsSuccessStatusCode, await verified.Content.ReadAsStringAsync());
        using var detail = await account.GetAsync($"/api/v1/account/orders/{order.Code}");
        var body = await detail.Content.ReadAsStringAsync();
        Assert.True(detail.StatusCode == HttpStatusCode.OK, body);
        AssertPublicView(body);
        Assert.Equal(ShipmentStatus.Lost, Assert.Single(JsonSerializer.Deserialize<AccountOrderDetailView>(body, WebJson)!.Shipments).Status);

        static void AssertPublicView(string json)
        {
            Assert.DoesNotContain(LossReason, json, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain(FailReason, json, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("lostAt", json, StringComparison.OrdinalIgnoreCase);
        }
    }

    [Fact]
    public async Task ALostUniquePieceStaysSoldUntilItIsFound()
    {
        var clock = new TestClock();
        await using var app = await OpenAsync(clock);
        var (customer, product, variant, _) = await SeedProductVariantAndCustomerAsync(app, true, 1, 5_000_000, "lost09");
        var order = await CreateAdminOrderAsync(app, customer, variant, 1, OrderPaymentMethod.Cod, confirmNow: true);
        var shipment = await ShipAsync(app, clock, order);
        await EventAsync(app, clock, shipment.Id, ShipmentStatus.Failed, FailReason);

        await EventAsync(app, clock, shipment.Id, ShipmentStatus.Lost, LossReason);
        Assert.Equal(("sold", true), await StorefrontAsync());

        await EventAsync(app, clock, shipment.Id, ShipmentStatus.Returned);
        Assert.Equal(("in_stock", false), await StorefrontAsync());
        var resold = await CreateAdminOrderAsync(app, customer, variant, 1, OrderPaymentMethod.Cod, confirmNow: true);
        Assert.Equal(OrderStatus.Confirmed, resold.Status);

        async Task<(string Availability, bool SoldOut)> StorefrontAsync()
        {
            var detail = await app.Client.GetFromJsonAsync<StoreProductDetail>("/api/v1/store/products/pot-p2-lost09", WebJson);
            return (Assert.Single(detail!.Variants).Availability,
                await ScalarAsync<bool>(app, $"SELECT sold_out_at IS NOT NULL FROM catalog.products WHERE id='{product}'"));
        }
    }

    [Fact]
    public async Task AFailedReplacementBlocksTheReturnUntilItIsLostOrBackInStock()
    {
        var clock = new TestClock();
        await using var app = await OpenAsync(clock);
        var (order, variant, request) = await ApprovedReplacementAsync(app, clock, "lost10");
        var (first, version) = await SendReplacementAsync(app, clock, request.Id, request.RowVersion);
        await EventAsync(app, clock, first, ShipmentStatus.Failed, FailReason);
        await BlockedAsync();

        // The loss itself changes neither the stock nor the return nor the delivered order.
        var stock = await StockAsync(app);
        var lost = await EventAsync(app, clock, first, ShipmentStatus.Lost, LossReason);
        Assert.Equal(OrderStatus.Delivered, lost.OrderStatus);
        Assert.Equal(stock, await StockAsync(app));
        Assert.Equal((ReturnRequestStatus.Approved, ReturnResolution.Replacement), await ReturnStateAsync(app, request.Id));

        (var second, version) = await SendReplacementAsync(app, clock, request.Id, version);
        Assert.Equal(0, await OnHandAsync(app, variant));
        await BlockedAsync();

        // One lost parcel does not excuse another that failed and is still out.
        await EventAsync(app, clock, second, ShipmentStatus.Failed, FailReason);
        await BlockedAsync();
        await EventAsync(app, clock, second, ShipmentStatus.Returned);
        version = (await ReturnAsync(app, request.Id)).RowVersion;
        var (third, _) = await SendReplacementAsync(app, clock, request.Id, version);
        await EventAsync(app, clock, third, ShipmentStatus.Delivered);
        Assert.Equal((ReturnRequestStatus.Resolved, ReturnResolution.Replacement), await ReturnStateAsync(app, request.Id));
        Assert.Equal(1, await ScalarAsync<int>(app, $"SELECT returned_quantity FROM sales.order_lines WHERE order_id='{order.Id}'"));

        async Task BlockedAsync()
        {
            using var resend = await PostAsync(app, $"{Returns}/{request.Id}/shipments", new { rowVersion = version, carrierName = "GHN" });
            await AssertProblemAsync(resend, HttpStatusCode.Conflict, "replacement_shipment_pending");
            using var refund = await SwitchToRefundAsync(app, request.Id, version);
            await AssertProblemAsync(refund, HttpStatusCode.Conflict, "replacement_shipment_pending");
        }
    }

    [Theory]
    [InlineData("approved")]
    [InlineData("resolved")]
    [InlineData("refund")]
    public async Task ALostReplacementFoundLaterGoesBackToStockWithoutChangingTheReturn(string meanwhile)
    {
        var clock = new TestClock();
        await using var app = await OpenAsync(clock);
        var (order, variant, request) = await ApprovedReplacementAsync(app, clock, "lost11");
        var (first, version) = await SendReplacementAsync(app, clock, request.Id, request.RowVersion);
        await EventAsync(app, clock, first, ShipmentStatus.Failed, FailReason);
        await EventAsync(app, clock, first, ShipmentStatus.Lost, LossReason);
        await app.ExecuteAsync($"UPDATE inventory.stock_levels SET avg_cost_vnd=70000 WHERE variant_id='{variant}'");
        if (meanwhile == "resolved")
        {
            var (second, _) = await SendReplacementAsync(app, clock, request.Id, version);
            await EventAsync(app, clock, second, ShipmentStatus.Delivered);
        }
        else if (meanwhile == "refund")
        {
            await ReadAsync<ReturnSummary>(await SwitchToRefundAsync(app, request.Id, version));
        }

        var before = await ReturnAsync(app, request.Id);
        Assert.Equal(meanwhile == "resolved" ? ReturnRequestStatus.Resolved : ReturnRequestStatus.Approved, before.Status);
        Assert.Equal(meanwhile == "refund" ? ReturnResolution.Refund : ReturnResolution.Replacement, before.Resolution);
        var returnedQuantity = await ReturnedQuantityAsync();
        var onHand = await OnHandAsync(app, variant);

        var found = await EventAsync(app, clock, first, ShipmentStatus.Returned);
        Assert.NotNull(found.LostAt);
        Assert.Equal(OrderStatus.Delivered, found.OrderStatus);
        Assert.Equal(onHand + 1, await OnHandAsync(app, variant));
        using (var again = await PostEventAsync(app, first, ShipmentStatus.Returned, clock.UtcNow))
            await AssertProblemAsync(again, HttpStatusCode.Conflict, "invalid_status_transition");
        Assert.Equal(onHand + 1, await OnHandAsync(app, variant));
        Assert.Equal("1 1 50000", await ScalarAsync<string>(app, $"""
            SELECT concat_ws(' ', count(*), sum(quantity), min(unit_cost_vnd)) FROM inventory.stock_movements
            WHERE movement_type='return_restock' AND ref_type='return' AND ref_id='{request.Id}'
            """));

        var after = await ReturnAsync(app, request.Id);
        Assert.Equal(before with { RowVersion = after.RowVersion }, after);
        Assert.Equal(returnedQuantity, await ReturnedQuantityAsync());

        // An open replacement return can still send its next parcel after the find.
        if (meanwhile == "approved")
            await SendReplacementAsync(app, clock, request.Id, after.RowVersion);

        Task<int> ReturnedQuantityAsync() =>
            ScalarAsync<int>(app, $"SELECT returned_quantity FROM sales.order_lines WHERE order_id='{order.Id}'");
    }

    [Fact]
    public async Task ALossCostsTheMonthItHappenedAndIsGivenBackInTheMonthTheParcelIsFound()
    {
        // Vietnam's December starts at 17:00Z on 30 November, so both events fall on the same UTC day.
        var december = new DateTimeOffset(2026, 11, 30, 17, 0, 0, TimeSpan.Zero);
        var clock = new TestClock(december.AddHours(-6));
        await using var app = await OpenAsync(clock);
        var (customer, _, first, _) = await SeedProductVariantAndCustomerAsync(app, false, 5, 1_000_000, "lost12", avgCostVnd: 400_000);
        var second = await AddProductAndVariantAsync(app, false, 5, 500_000, "lost12b", avgCostVnd: 150_000);
        var order = await CreateOrderAsync(app, customer, [new(first, 2), new(second, 3)]);
        var shipment = await ShipAsync(app, clock, order, shippingCostVnd: 30_000);
        await EventAsync(app, clock, shipment.Id, ShipmentStatus.Failed, FailReason);

        var failed = await PnlAsync(app, "2026-11-01", "2026-12-01");
        Assert.Equal(0L, failed.OperatingCostBreakdown.LostShipmentNetCostVnd);
        Assert.Equal((30_000L, -30_000L), (failed.OperatingCostVnd, failed.NetProfitVnd));
        Assert.Equal(1L, failed.Completeness.UnreturnedFailedShipmentsCount);

        clock.UtcNow = december.AddSeconds(-1);
        await ReadAsync<ShipmentDetailView>(await PostEventAsync(app, shipment.Id, ShipmentStatus.Lost, clock.UtcNow, LossReason));
        const long cost = 2 * 400_000 + 3 * 150_000;
        var november = await PnlAsync(app, "2026-11-01", "2026-12-01");
        Assert.Equal(cost, november.OperatingCostBreakdown.LostShipmentNetCostVnd);
        Assert.Equal(30_000 + cost, november.OperatingCostVnd);
        Assert.Equal(-30_000 - cost, november.NetProfitVnd);
        Assert.Equal((0L, 0L, 0L, 0L), (november.DeliveredOrdersCount, november.NetRevenueVnd, november.CogsVnd, november.GrossProfitVnd));
        Assert.Equal(0L, november.Completeness.UnreturnedFailedShipmentsCount);
        Assert.True(november.Completeness.IsComplete);

        clock.UtcNow = december;
        Assert.Equal(0L, (await PnlAsync(app, "2026-12-01", "2027-01-01")).OperatingCostVnd);
        await ReadAsync<ShipmentDetailView>(await PostEventAsync(app, shipment.Id, ShipmentStatus.Returned, clock.UtcNow));

        var found = await PnlAsync(app, "2026-12-01", "2027-01-01");
        Assert.Equal(-cost, found.OperatingCostBreakdown.LostShipmentNetCostVnd);
        Assert.Equal((-cost, cost), (found.OperatingCostVnd, found.NetProfitVnd));
        Assert.Equal((0L, 0L), (found.NetRevenueVnd, found.CogsVnd));
        var novemberLater = await PnlAsync(app, "2026-11-01", "2026-12-01");
        Assert.Equal(ComparableReport(november), ComparableReport(novemberLater));
        var bothMonths = await PnlAsync(app, "2026-11-01", "2027-01-01");
        Assert.Equal((0L, 30_000L), (bothMonths.OperatingCostBreakdown.LostShipmentNetCostVnd, bothMonths.OperatingCostVnd));
    }

    [Fact]
    public async Task AParcelLostAndFoundInTheSameMonthCostsOnlyItsShipping()
    {
        var clock = new TestClock();
        await using var app = await OpenAsync(clock);
        var (_, _, shipment) = await FailedParcelAsync(app, clock, "lost13", quantity: 2, shippingCostVnd: 30_000);
        await EventAsync(app, clock, shipment.Id, ShipmentStatus.Lost, LossReason);
        Assert.Equal(400_000L, (await PnlAsync(app)).OperatingCostBreakdown.LostShipmentNetCostVnd);

        clock.UtcNow = clock.UtcNow.AddMinutes(1);
        await ReadAsync<ShipmentDetailView>(await PostEventAsync(app, shipment.Id, ShipmentStatus.Returned, clock.UtcNow, returnCostVnd: 12_000));
        var report = await PnlAsync(app);
        Assert.Equal(0L, report.OperatingCostBreakdown.LostShipmentNetCostVnd);
        Assert.Equal((42_000L, -42_000L), (report.OperatingCostVnd, report.NetProfitVnd));
    }

    [Fact]
    public async Task ALostReplacementIsCountedOnceAsReplacementOut()
    {
        var clock = new TestClock();
        await using var app = await OpenAsync(clock);
        var (_, _, request) = await ApprovedReplacementAsync(app, clock, "lost14");
        var (shipment, _) = await SendReplacementAsync(app, clock, request.Id, request.RowVersion);
        await EventAsync(app, clock, shipment, ShipmentStatus.Failed, FailReason);
        var before = await PnlAsync(app);
        Assert.Equal((50_000L, 50_000L), (before.OperatingCostBreakdown.ReplacementOutCostVnd, before.OperatingCostVnd));

        await EventAsync(app, clock, shipment, ShipmentStatus.Lost, LossReason);
        var lost = await PnlAsync(app);
        Assert.Equal(before.OperatingCostBreakdown, lost.OperatingCostBreakdown);
        Assert.Equal(0L, lost.OperatingCostBreakdown.LostShipmentNetCostVnd);
        Assert.Equal(before.NetProfitVnd, lost.NetProfitVnd);
        Assert.Equal(before.Completeness.MissingOrderLineCostCount, lost.Completeness.MissingOrderLineCostCount);

        await EventAsync(app, clock, shipment, ShipmentStatus.Returned);
        var found = (await PnlAsync(app)).OperatingCostBreakdown;
        Assert.Equal((50_000L, 50_000L, 0L), (found.ReplacementOutCostVnd, found.ReplacementReturnedCostVnd, found.LostShipmentNetCostVnd));
    }

    [Fact]
    public async Task ALostLineWithoutAUnitCostMarksTheProfitAsIncomplete()
    {
        var clock = new TestClock();
        await using var app = await OpenAsync(clock);
        var (customer, _, known, _) = await SeedProductVariantAndCustomerAsync(app, false, 5, 1_000_000, "lost15", avgCostVnd: 400_000);
        var unknown = await AddProductAndVariantAsync(app, false, 5, 500_000, "lost15b", avgCostVnd: null);
        var order = await CreateOrderAsync(app, customer, [new(known, 1), new(unknown, 2)]);
        var shipment = await ShipAsync(app, clock, order, shippingCostVnd: 0);
        await EventAsync(app, clock, shipment.Id, ShipmentStatus.Failed, FailReason);
        var failed = (await PnlAsync(app)).Completeness;
        Assert.Equal((0L, true), (failed.MissingOrderLineCostCount, failed.IsComplete));

        await EventAsync(app, clock, shipment.Id, ShipmentStatus.Lost, LossReason);
        var report = await PnlAsync(app);
        Assert.Equal(400_000L, report.OperatingCostBreakdown.LostShipmentNetCostVnd);
        Assert.Equal((1L, false), (report.Completeness.MissingOrderLineCostCount, report.Completeness.IsComplete));
        Assert.Equal("Lãi chưa chính xác", report.Completeness.WarningMessage);

        // Another month does not carry the warning.
        Assert.True((await PnlAsync(app, "2026-11-01", "2026-12-01")).Completeness.IsComplete);
    }

    private async Task<P009Harness> OpenAsync(TestClock clock)
    {
        var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions { Clock = clock, MediaStorage = new FakeMediaStorage() });
        await app.LoginAsync();
        return app;
    }

    private static async Task<(OrderSummary Order, Guid Variant, ShipmentDetailView Shipment)> FailedParcelAsync(
        P009Harness app, TestClock clock, string suffix, int quantity = 1, long? shippingCostVnd = null)
    {
        var (customer, _, variant, _) = await SeedProductVariantAndCustomerAsync(app, false, 5, 500_000, suffix, avgCostVnd: 200_000);
        var order = await CreateAdminOrderAsync(app, customer, variant, quantity, OrderPaymentMethod.Cod, confirmNow: true);
        var shipment = await ShipAsync(app, clock, order, shippingCostVnd);
        return (order, variant, await EventAsync(app, clock, shipment.Id, ShipmentStatus.Failed, FailReason));
    }

    // Two pieces sold and delivered at a cost of 50,000 each, one of them waiting for a replacement; two are left in stock.
    private static async Task<(OrderSummary Order, Guid Variant, ReturnSummary Return)> ApprovedReplacementAsync(
        P009Harness app, TestClock clock, string suffix)
    {
        var (customer, _, variant, _) = await SeedProductVariantAndCustomerAsync(app, false, 4, 100_000, suffix, avgCostVnd: 50_000);
        var order = await CreateAdminOrderAsync(app, customer, variant, 2, OrderPaymentMethod.Cod, confirmNow: true);
        var shipment = await ShipAsync(app, clock, order);
        await EventAsync(app, clock, shipment.Id, ShipmentStatus.Delivered);
        var request = await ReadAsync<ReturnSummary>(await PostIdempotentJsonAsync(app.Client, Returns, new
        {
            orderId = order.Id,
            reason = ReturnReason.Defective,
            description = "Phiếu kiểm thử",
            lines = new[] { new ReturnRequestedLine(order.Lines[0].Id, 1) },
            evidenceAssetIds = Array.Empty<Guid>(),
            overrideReason = "Test"
        }, Guid.NewGuid().ToString("D")), HttpStatusCode.Created);
        request = await ReadAsync<ReturnSummary>(await PostAsync(app, $"{Returns}/{request.Id}/approve", new
        {
            request.RowVersion,
            resolution = ReturnResolution.Replacement,
            lines = new[] { new ReturnApprovalLine(order.Lines[0].Id, false) }
        }));
        return (order, variant, request);
    }

    private static async Task<(Guid Shipment, string RowVersion)> SendReplacementAsync(
        P009Harness app, TestClock clock, Guid request, string rowVersion)
    {
        clock.UtcNow = clock.UtcNow.AddMinutes(1);
        var sent = await ReadAsync<ReplacementShipmentCreated>(
            await PostAsync(app, $"{Returns}/{request}/shipments", new { rowVersion, carrierName = "GHN", shippingCostVnd = 0 }), HttpStatusCode.Created);
        return (sent.Shipment.Id, sent.RowVersion);
    }

    private static Task<HttpResponseMessage> SwitchToRefundAsync(P009Harness app, Guid request, string rowVersion) =>
        PostAsync(app, $"{Returns}/{request}/approve",
            new { rowVersion, resolution = ReturnResolution.Refund, lines = Array.Empty<ReturnApprovalLine>(), note = "Khach muon nhan lai tien" });

    private static async Task<ReturnSummary> ReturnAsync(P009Harness app, Guid request) =>
        (await app.Client.GetFromJsonAsync<ReturnDetail>($"{Returns}/{request}"))!.Return;

    private static async Task<(string Status, string? Resolution)> ReturnStateAsync(P009Harness app, Guid request)
    {
        var summary = await ReturnAsync(app, request);
        return (summary.Status, summary.Resolution);
    }

    private static async Task<OrderSummary> CreateOrderAsync(P009Harness app, Guid customer, OrderLineRequest[] lines)
    {
        await using var scope = app.Factory.Services.CreateAsyncScope();
        var result = await scope.ServiceProvider.GetRequiredService<ICommandHandler<CreateAdminOrder, OrderSummary>>()
            .Handle(new CreateAdminOrder(
                SalesChannel.ZaloPersonal, customer, app.OwnerId, true, OrderPaymentMethod.Cod, SampleContact,
                lines, null, null, null, null, 0L, SampleAttribution, null, null,
                ConfirmNow: true, CodCallConfirmed: true, ConfirmNote: "Test"), CancellationToken.None);
        Assert.True(result.IsSuccess, result.IsSuccess ? "" : result.Error.Code);
        return result.Value;
    }

    private static async Task PayAsync(P009Harness app, TestClock clock, OrderSummary order, long amountVnd)
    {
        using var payment = await PostIdempotentJsonAsync(app.Client, $"/api/v1/admin/orders/{order.Id}/payments",
            new { method = "bank_transfer", amountVnd, receivedAt = clock.UtcNow.ToString("O") }, Guid.NewGuid().ToString("D"));
        Assert.True(payment.StatusCode == HttpStatusCode.OK, await payment.Content.ReadAsStringAsync());
    }

    private static async Task<ShipmentDetailView> ShipAsync(P009Harness app, TestClock clock, OrderSummary order, long? shippingCostVnd = null)
    {
        clock.UtcNow = clock.UtcNow.AddMinutes(1);
        return await ReadAsync<ShipmentDetailView>(
            await PostAsync(app, $"/api/v1/admin/orders/{order.Id}/shipments", new { carrierName = "GHN", shippingCostVnd }), HttpStatusCode.Created);
    }

    private static async Task<ShipmentDetailView> EventAsync(P009Harness app, TestClock clock, Guid shipment, string status, string? note = null)
    {
        clock.UtcNow = clock.UtcNow.AddMinutes(1);
        return await ReadAsync<ShipmentDetailView>(await PostEventAsync(app, shipment, status, clock.UtcNow, note));
    }

    private static Task<HttpResponseMessage> PostEventAsync(
        P009Harness app, Guid shipment, string status, DateTimeOffset occurredAt, string? note = null, long? returnCostVnd = null) =>
        PostAsync(app, $"/api/v1/admin/shipments/{shipment}/events", new { status, occurredAt = occurredAt.ToString("O"), note, returnCostVnd });

    private static async Task<HttpResponseMessage> SendEventAsync(HttpClient client, Guid shipment, string status, DateTimeOffset occurredAt, string note)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/admin/shipments/{shipment}/events")
        {
            Content = JsonContent.Create(new { status, occurredAt = occurredAt.ToString("O"), note })
        };
        request.Headers.Add("X-CSRF-TOKEN", await GetCsrfTokenAsync(client));
        return await client.SendAsync(request);
    }

    private static Task<HttpResponseMessage> PostAsync(P009Harness app, string path, object body) => app.MutateAsync(HttpMethod.Post, path, body);

    private static async Task<T> ReadAsync<T>(HttpResponseMessage response, HttpStatusCode status = HttpStatusCode.OK)
    {
        using (response)
        {
            Assert.True(response.StatusCode == status, await response.Content.ReadAsStringAsync());
            return (await response.Content.ReadFromJsonAsync<T>(WebJson))!;
        }
    }

    private static async Task<string> SendAsCustomerAsync(HttpClient client, string csrfPath, string path, object body, HttpStatusCode status)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, path) { Content = JsonContent.Create(body) };
        request.Headers.Add("X-CSRF-TOKEN", (await client.GetFromJsonAsync<CsrfResponse>(csrfPath))!.Token);
        using var response = await client.SendAsync(request);
        var json = await response.Content.ReadAsStringAsync();
        Assert.True(response.StatusCode == status, json);
        return json;
    }

    private static async Task<AdminOrderDetailView> OrderAsync(P009Harness app, Guid order) =>
        (await app.Client.GetFromJsonAsync<AdminOrderDetailView>($"/api/v1/admin/orders/{order}", WebJson))!;

    private static async Task<PnlReportView> PnlAsync(P009Harness app, string from = "2026-12-01", string to = "2027-01-01") =>
        await ReadAsync<PnlReportView>(await app.Client.GetAsync($"/api/v1/admin/reports/pnl?from={from}&to={to}"));

    private static string ComparableReport(PnlReportView report) => JsonSerializer.Serialize(report with { GeneratedAtUtc = default }, WebJson);

    private static Task<int> OnHandAsync(P009Harness app, Guid variant) =>
        ScalarAsync<int>(app, $"SELECT on_hand FROM inventory.stock_levels WHERE variant_id='{variant}'");

    private static Task<int> ReservedAsync(P009Harness app, Guid variant) =>
        ScalarAsync<int>(app, $"SELECT reserved FROM inventory.stock_levels WHERE variant_id='{variant}'");

    private static Task<string> StatusAsync(P009Harness app, Guid shipment) =>
        ScalarAsync<string>(app, $"SELECT status FROM sales.shipments WHERE id='{shipment}'");

    private static Task<string> StockAsync(P009Harness app) =>
        ScalarAsync<string>(app, """
            SELECT jsonb_build_object(
                'levels', (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.variant_id) FROM inventory.stock_levels s),
                'movements', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM inventory.stock_movements m)
            )::text
            """);

    // The shipment, its history and the stock, to prove that a refused event left nothing behind.
    private static async Task<string> TraceAsync(P009Harness app, Guid shipment) =>
        await StockAsync(app) + await ScalarAsync<string>(app, $"""
            SELECT jsonb_build_object(
                'shipment', (SELECT to_jsonb(s) || jsonb_build_object('xmin', s.xmin::text) FROM sales.shipments s WHERE id='{shipment}'),
                'events', (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id) FROM sales.shipment_events e WHERE shipment_id='{shipment}')
            )::text
            """);

    private static async Task WaitForBlockedAsync(P009Harness app, int blockerPid, int expected)
    {
        await using var observer = new NpgsqlConnection(app.RuntimeConnection);
        await observer.OpenAsync();
        await using var command = new NpgsqlCommand("""
            WITH RECURSIVE waiting(pid) AS (
                SELECT @pid
                UNION
                SELECT a.pid FROM pg_stat_activity a JOIN waiting w ON w.pid=ANY(pg_blocking_pids(a.pid))
                WHERE a.datname=current_database()
            )
            SELECT count(*) FROM waiting WHERE pid<>@pid
            """, observer);
        command.Parameters.AddWithValue("pid", blockerPid);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        while ((long)(await command.ExecuteScalarAsync(timeout.Token))! < expected)
            await Task.Delay(50, timeout.Token);
    }
}
