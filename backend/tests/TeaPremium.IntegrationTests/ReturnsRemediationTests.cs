using System.Net;
using System.Net.Http.Json;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using TeaPremium.Application.Crm;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Orders.Contracts;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Orders;
using TeaPremium.Infrastructure.Outbox;
using static TeaPremium.IntegrationTests.CustomersApiTests;
using static TeaPremium.IntegrationTests.OrderConcurrencyTests;
using static TeaPremium.IntegrationTests.PaymentRecordingAndIdempotencyTests;

namespace TeaPremium.IntegrationTests;

public sealed partial class ReturnsApiTests
{
    [Fact]
    public async Task ZeroResolveRollsBackAfterReturnCounterAndAuditWritesWhenOutboxInsertFails()
    {
        var clock = new TestClock();
        await using var app = await OpenAsync(clock);
        var (_, _, order, _) = await DeliveredAsync(app, clock, "r1zero", discount: 200_000);
        var request = await ApproveAsync(app, order, await CreateAsync(app, order, quantity: 2), ReturnResolution.Refund);
        await app.ExecuteAsync($$"""
            CREATE SEQUENCE public.test_r1_zero_reached;
            GRANT USAGE ON SEQUENCE public.test_r1_zero_reached TO tp_app;
            CREATE FUNCTION public.test_r1_zero_fail() RETURNS trigger LANGUAGE plpgsql AS $fault$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM sales.return_requests WHERE id='{{request.Id}}'
                        AND status='resolved' AND resolved_at IS NOT NULL)
                    OR NOT EXISTS (SELECT 1 FROM sales.order_lines WHERE id='{{order.Lines[0].Id}}' AND returned_quantity=2)
                    OR NOT EXISTS (SELECT 1 FROM platform.audit_logs WHERE entity_id='{{request.Id}}'
                        AND changes #>> '{status,after}'='resolved') THEN
                    RAISE EXCEPTION 'outbox insert did not follow resolution writes';
                END IF;
                PERFORM nextval('public.test_r1_zero_reached');
                RAISE EXCEPTION 'test F1a outbox insert failure';
            END;
            $fault$;
            CREATE TRIGGER test_r1_zero_fail AFTER INSERT ON platform.outbox_messages
            FOR EACH ROW WHEN (NEW.type='CustomerStatsRecompute'
                AND NEW.payload->>'reasonCode'='return_resolved' AND NEW.payload->>'orderId'='{{order.Id}}')
            EXECUTE FUNCTION public.test_r1_zero_fail();
            """);

        var path = $"{Returns}/{request.Id}/resolve";
        var idem = Guid.NewGuid();
        using (var faulted = await PostIdempotentJsonAsync(app.Client, path, new { request.RowVersion }, idem.ToString("D")))
            Assert.Equal(HttpStatusCode.InternalServerError, faulted.StatusCode);

        // Sequence advancement survives rollback and happens only after all three checks in the trigger.
        Assert.True(await ScalarAsync<bool>(app, "SELECT is_called FROM public.test_r1_zero_reached"));
        var afterFailure = (await app.Client.GetFromJsonAsync<ReturnDetail>($"{Returns}/{request.Id}"))!.Return;
        Assert.Equal(request, afterFailure);
        Assert.Null(afterFailure.ResolvedAt);
        Assert.True(await ScalarAsync<bool>(app, $"SELECT status='approved' AND resolved_at IS NULL FROM sales.return_requests WHERE id='{request.Id}'"));
        Assert.Equal(0, await ReturnedQuantity(app, order));
        Assert.Equal(0L, await ResolutionAuditCount(app, request.Id));
        Assert.Equal(0L, await ZeroEventCount(app, order.Id));
        Assert.Equal(0L, await Refunds(app, order));
        Assert.Equal(0L, await ScalarAsync<long>(app, $"SELECT count(*) FROM platform.idempotency_keys WHERE key='{idem}'"));
        Assert.Equal(OrderStatus.Delivered, await ScalarAsync<string>(app, $"SELECT status FROM sales.orders WHERE id='{order.Id}'"));

        await app.ExecuteAsync("DROP TRIGGER test_r1_zero_fail ON platform.outbox_messages");
        var resolved = await Read<ReturnSummary>(
            await PostIdempotentJsonAsync(app.Client, path, new { request.RowVersion }, idem.ToString("D")), HttpStatusCode.OK);
        Assert.Equal(ReturnRequestStatus.Resolved, resolved.Status);
        Assert.NotNull(resolved.ResolvedAt);
        using (var replay = await PostIdempotentJsonAsync(app.Client, path, new { request.RowVersion }, idem.ToString("D")))
            await AssertProblemAsync(replay, HttpStatusCode.Conflict, "concurrency_conflict");
        Assert.Equal(2, await ReturnedQuantity(app, order));
        Assert.Equal(1L, await ResolutionAuditCount(app, request.Id));
        Assert.Equal(1L, await ZeroEventCount(app, order.Id));
        Assert.Equal(0L, await Refunds(app, order));
        Assert.Equal(0L, await ScalarAsync<long>(app, $"SELECT count(*) FROM platform.idempotency_keys WHERE key='{idem}'"));
    }

    [Fact]
    public async Task SecondReplacementVariantFailureRollsBackFirstStockWriteAndShipment()
    {
        var clock = new TestClock();
        await using var app = await OpenAsync(clock);
        var (customer, _, firstSeed, _) = await SeedProductVariantAndCustomerAsync(app, false, 2, 100_000, "r1mult", avgCostVnd: 51_000);
        var secondSeed = await AddProductAndVariantAsync(app, false, 2, 100_000, "r1multb", avgCostVnd: 83_000);
        var order = await DeliverRemediationOrderAsync(app, clock, customer, firstSeed, secondSeed);
        var request = await Read<ReturnSummary>(await Post(app, Returns,
            NewReturn(order, overrideReason: "Test", lines: order.Lines.Select(x => new ReturnRequestedLine(x.Id, 1)).ToArray())),
            HttpStatusCode.Created);
        request = await Read<ReturnSummary>(await Post(app, $"{Returns}/{request.Id}/approve", new
        {
            request.RowVersion,
            resolution = ReturnResolution.Replacement,
            lines = order.Lines.Select(x => new ReturnApprovalLine(x.Id, false)).ToArray()
        }), HttpStatusCode.OK);
        var sorted = new[] { firstSeed, secondSeed }.Order().ToArray();
        var before = await ReplacementSnapshotAsync(app, request.Id);
        await app.ExecuteAsync($$"""
            CREATE SEQUENCE public.test_r1_stock_reached;
            GRANT USAGE ON SEQUENCE public.test_r1_stock_reached TO tp_app;
            CREATE FUNCTION public.test_r1_stock_fail() RETURNS trigger LANGUAGE plpgsql AS $fault$
            BEGIN
                IF OLD.on_hand <> 1 OR NEW.on_hand <> 0
                    OR NOT EXISTS (SELECT 1 FROM inventory.stock_levels WHERE variant_id='{{sorted[0]}}' AND on_hand=0)
                    OR NOT EXISTS (
                        SELECT 1 FROM sales.shipments s JOIN sales.shipment_events e ON e.shipment_id=s.id
                        WHERE s.return_request_id='{{request.Id}}' AND s.purpose='replacement' AND e.status='created'
                    ) THEN
                    RAISE EXCEPTION 'second update did not follow the first stock and shipment writes';
                END IF;
                PERFORM nextval('public.test_r1_stock_reached');
                RAISE EXCEPTION 'test F1b second variant failure';
            END;
            $fault$;
            CREATE TRIGGER test_r1_stock_fail BEFORE UPDATE OF on_hand ON inventory.stock_levels
            FOR EACH ROW WHEN (NEW.variant_id='{{sorted[1]}}') EXECUTE FUNCTION public.test_r1_stock_fail();
            """);

        var path = $"{Returns}/{request.Id}/shipments";
        var body = new { request.RowVersion, carrierName = "Carrier", trackingCode = "R1-ROLLBACK" };
        using (var faulted = await Post(app, path, body))
            Assert.Equal(HttpStatusCode.InternalServerError, faulted.StatusCode);
        Assert.True(await ScalarAsync<bool>(app, "SELECT is_called FROM public.test_r1_stock_reached"));
        Assert.Equal(before, await ReplacementSnapshotAsync(app, request.Id));

        await app.ExecuteAsync("DROP TRIGGER test_r1_stock_fail ON inventory.stock_levels");
        var sent = await Read<ReplacementShipmentCreated>(await Post(app, path, body), HttpStatusCode.Created);
        Assert.NotEqual(request.RowVersion, sent.RowVersion);
        Assert.Equal(1L, await ScalarAsync<long>(app, $"SELECT count(*) FROM sales.shipments WHERE return_request_id='{request.Id}'"));
        Assert.Equal(1L, await ScalarAsync<long>(app, $"SELECT count(*) FROM sales.shipment_events WHERE shipment_id='{sent.Shipment.Id}' AND status='created'"));
        Assert.Equal(2L, await ScalarAsync<long>(app, $"""
            SELECT count(*) FROM inventory.stock_movements WHERE ref_id='{request.Id}' AND ref_type='return'
                AND movement_type='replacement_out' AND reason='replacement_shipment:{sent.Shipment.Id}'
            """));
        foreach (var (variant, cost) in new[] { (firstSeed, 51_000L), (secondSeed, 83_000L) })
        {
            Assert.Equal(0, await OnHand(app, variant));
            Assert.Equal(cost, await ScalarAsync<long>(app, $"""
                SELECT unit_cost_vnd FROM inventory.stock_movements
                WHERE variant_id='{variant}' AND ref_id='{request.Id}' AND quantity=-1 AND on_hand_after=0
                """));
        }
    }

    [Theory]
    [InlineData("13500", 13500L)]
    [InlineData("null", null)]
    public async Task ReplacementShippingCostAcceptsIntegerAndNullButRejectsNumericString(string jsonValue, long? expected)
    {
        var clock = new TestClock();
        await using var app = await OpenAsync(clock);
        var (_, _, order, _) = await DeliveredAsync(app, clock, "r1cost");
        var request = await ApproveAsync(app, order, await CreateAsync(app, order), ReturnResolution.Replacement);
        var path = $"{Returns}/{request.Id}/shipments";
        string Body(string value) => $$"""{"rowVersion":"{{request.RowVersion}}","carrierName":"Carrier","shippingCostVnd":{{value}}}""";

        using (var invalid = await PostRawJsonAsync(app.Client, path, Body("\"13500\"")))
            await AssertProblemAsync(invalid, HttpStatusCode.BadRequest, "validation_failed");
        Assert.Equal(0L, await ScalarAsync<long>(app, $"SELECT count(*) FROM sales.shipments WHERE return_request_id='{request.Id}'"));

        var sent = await Read<ReplacementShipmentCreated>(await PostRawJsonAsync(app.Client, path, Body(jsonValue)), HttpStatusCode.Created);
        Assert.Equal(expected, sent.Shipment.ShippingCostVnd);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task ConcurrentZeroAndPositiveRefundCanResolveOnlyOnce(bool zeroEligible)
    {
        var clock = new TestClock();
        await using var app = await OpenAsync(clock);
        var (_, _, order, _) = await DeliveredAsync(app, clock, "r1race", discount: zeroEligible ? 200_000 : 0);
        var orderPath = $"/api/v1/admin/orders/{order.Id}";
        using (var payment = await PostIdempotentJsonAsync(app.Client, orderPath + "/payments", new
        {
            method = "cash",
            amountVnd = 100_000L,
            receivedAt = clock.UtcNow.ToString("O")
        }, Guid.NewGuid().ToString("D")))
            Assert.Equal(HttpStatusCode.OK, payment.StatusCode);

        var request = await ApproveAsync(app, order, await CreateAsync(app, order, quantity: 2), ReturnResolution.Refund);
        var positiveKey = Guid.NewGuid().ToString("D");
        await using var blocker = new NpgsqlConnection(app.RuntimeConnection);
        await blocker.OpenAsync();
        await using var transaction = await blocker.BeginTransactionAsync();
        await LockRowAsync(blocker, transaction, $"SELECT id FROM sales.orders WHERE id='{order.Id}' FOR UPDATE");
        var zeroTask = Post(app, $"{Returns}/{request.Id}/resolve", new { request.RowVersion });
        var positiveTask = PostIdempotentJsonAsync(app.Client, orderPath + "/refunds", new
        {
            kind = "return",
            method = "cash",
            amountVnd = 100_000L,
            reason = "Test competing refund",
            returnRequestId = request.Id,
            refundedAt = clock.UtcNow.ToString("O")
        }, positiveKey);

        var bothBlocked = await WaitForTwoBlockedRequestsAsync(app, blocker.ProcessID);
        await transaction.RollbackAsync();
        using var zero = await zeroTask;
        using var positive = await positiveTask;
        Assert.True(bothBlocked, "Both API requests must contend for the order lock before either can resolve.");
        if (zeroEligible)
        {
            Assert.Equal(HttpStatusCode.OK, zero.StatusCode);
            if (positive.StatusCode == HttpStatusCode.Conflict)
                await AssertProblemAsync(positive, HttpStatusCode.Conflict, "invalid_return_status");
            else
                await AssertProblemAsync(positive, HttpStatusCode.UnprocessableEntity, "refund_exceeds_return_lines");
        }
        else
        {
            Assert.Equal(HttpStatusCode.OK, positive.StatusCode);
            if (zero.StatusCode == HttpStatusCode.Conflict)
                await AssertProblemAsync(zero, HttpStatusCode.Conflict, "concurrency_conflict");
            else
                await AssertProblemAsync(zero, HttpStatusCode.UnprocessableEntity, "return_refund_required");
        }

        var resolved = (await app.Client.GetFromJsonAsync<ReturnDetail>($"{Returns}/{request.Id}"))!.Return;
        Assert.Equal(ReturnRequestStatus.Resolved, resolved.Status);
        Assert.Equal(2, await ReturnedQuantity(app, order));
        Assert.Equal(1L, await ResolutionAuditCount(app, request.Id));
        Assert.Equal(zeroEligible ? 0L : 1L, await Refunds(app, order));
        Assert.Equal(zeroEligible ? 1L : 0L, await ZeroEventCount(app, order.Id));
        Assert.Equal(zeroEligible ? 0L : 1L, await ScalarAsync<long>(app,
            $"SELECT count(*) FROM platform.idempotency_keys WHERE key='{positiveKey}'"));
        if (!zeroEligible)
            Assert.Equal(100_000L, await ScalarAsync<long>(app, $"SELECT amount_vnd FROM sales.refunds WHERE return_request_id='{request.Id}'"));
    }

    [Fact]
    public async Task ReplacementAndAdminReservationCompeteForTheLastAvailableUnit()
    {
        var clock = new TestClock();
        await using var app = await OpenAsync(clock);
        var (variant, product, order, _) = await DeliveredAsync(app, clock, "r1stock");
        var customer = await ScalarAsync<Guid>(app, $"SELECT customer_id FROM sales.orders WHERE id='{order.Id}'");
        await CreateAdminOrderAsync(app, customer, variant, quantity: 1, paymentMethod: OrderPaymentMethod.Cod);
        var approved = await ApproveAsync(app, order, await CreateAsync(app, order), ReturnResolution.Replacement);
        Assert.Equal(2, await OnHand(app, variant));
        Assert.Equal(1, await ScalarAsync<int>(app, $"SELECT on_hand-reserved FROM inventory.stock_levels WHERE variant_id='{variant}'"));

        await using var blocker = new NpgsqlConnection(app.RuntimeConnection);
        await blocker.OpenAsync();
        await using var transaction = await blocker.BeginTransactionAsync();
        await LockRowAsync(blocker, transaction, $"SELECT id FROM catalog.products WHERE id='{product}' FOR NO KEY UPDATE");
        await using var scope = app.Factory.Services.CreateAsyncScope();
        var create = scope.ServiceProvider.GetRequiredService<ICommandHandler<CreateAdminOrder, OrderSummary>>();
        var reservation = create.Handle(new CreateAdminOrder(
            SalesChannel.ZaloPersonal, customer, app.OwnerId, true, OrderPaymentMethod.Cod, SampleContact,
            [new(variant, 1)], null, null, null, null, 0, SampleAttribution, null, null,
            ConfirmNow: false), default);
        var replacement = Post(app, $"{Returns}/{approved.Id}/shipments", new { approved.RowVersion, carrierName = "Carrier" });

        var bothBlocked = await WaitForTwoBlockedRequestsAsync(app, blocker.ProcessID);
        await transaction.RollbackAsync();
        var reserved = await reservation;
        using var shipped = await replacement;
        Assert.True(bothBlocked, "The reservation and replacement must both contend on the same product lock.");
        Assert.NotEqual(reserved.IsSuccess, shipped.StatusCode == HttpStatusCode.Created);
        if (reserved.IsSuccess)
            await AssertProblemAsync(shipped, HttpStatusCode.Conflict, "out_of_stock");
        else
        {
            Assert.Equal("out_of_stock", reserved.Error.Code);
            Assert.Equal(HttpStatusCode.Created, shipped.StatusCode);
        }

        Assert.Equal(reserved.IsSuccess ? 2 : 1, await OnHand(app, variant));
        Assert.Equal(reserved.IsSuccess ? 2 : 1, await ScalarAsync<int>(app, $"SELECT reserved FROM inventory.stock_levels WHERE variant_id='{variant}'"));
        Assert.Equal(reserved.IsSuccess ? 2L : 1L, await ScalarAsync<long>(app, $"""
            SELECT count(*) FROM inventory.reservations WHERE variant_id='{variant}' AND status='active' AND quantity=1
            """));
        Assert.Equal(reserved.IsSuccess ? 0L : 1L, await ScalarAsync<long>(app, $"""
            SELECT count(*) FROM inventory.stock_movements m
            JOIN sales.shipments s ON s.return_request_id=m.ref_id AND m.reason=('replacement_shipment:' || s.id::text)
            WHERE m.variant_id='{variant}' AND m.ref_id='{approved.Id}' AND m.ref_type='return'
                AND m.movement_type='replacement_out' AND m.quantity=-1 AND m.on_hand_after=1
            """));
        Assert.Equal(reserved.IsSuccess ? 0L : 1L, await ScalarAsync<long>(app,
            $"SELECT count(*) FROM sales.shipments WHERE return_request_id='{approved.Id}' AND purpose='replacement'"));
        Assert.Equal(0, await ReturnedQuantity(app, order));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ZeroResolveEventUsesCurrentCustomerAfterMergeAndErase(bool eraseBeforeConsumption)
    {
        const string customers = "/api/v1/admin/customers";
        var clock = new TestClock();
        await using var app = await OpenAsync(clock);
        var (_, _, order, _) = await DeliveredAsync(app, clock, "r1crm", discount: 200_000);
        var source = await ScalarAsync<Guid>(app, $"SELECT customer_id FROM sales.orders WHERE id='{order.Id}'");
        var target = await CreateCustomerAsync(app, new { fullName = "Test target", phone = "0901777093" });
        var manual = await Read<CustomerInterestView>(await Post(app, $"{customers}/{source}/interests",
            new { interestType = "price_band", priceBand = "over_10m" }), HttpStatusCode.Created);

        await RunOutboxBatchAsync(app);
        Assert.Equal(1, await ScalarAsync<int>(app, $"SELECT delivered_orders_count FROM crm.customers WHERE id='{source}'"));
        var request = await ApproveAsync(app, order, await CreateAsync(app, order, quantity: 2), ReturnResolution.Refund);
        await Read<ReturnSummary>(await Post(app, $"{Returns}/{request.Id}/resolve", new { request.RowVersion }), HttpStatusCode.OK);
        var predicate = ZeroEventPredicate(order.Id);
        var messageId = await ScalarAsync<Guid>(app, $"SELECT id FROM platform.outbox_messages WHERE {predicate} AND status='pending'");
        var payload = await ScalarAsync<string>(app, $"SELECT payload::text FROM platform.outbox_messages WHERE id='{messageId}'");
        Assert.True(CustomerStatsRecomputeMessage.TryParse(payload, out var parsed));
        Assert.Equal(new CustomerStatsRecomputePayload(order.Id, source, CustomerStatsRecomputeReasonCodes.ReturnResolved), parsed);

        var merged = await Read<CustomerDetailView>(await Post(app, $"{customers}/{target.Id}/merge", new { mergeCustomerId = source }),
            HttpStatusCode.OK);
        Assert.Contains(merged.Interests, interest => interest.Id == manual.Id && interest.Source == "manual");
        Assert.Equal(target.Id, await ScalarAsync<Guid>(app, $"SELECT customer_id FROM sales.orders WHERE id='{order.Id}'"));
        Assert.Equal(source.ToString("D"), await ScalarAsync<string>(app, $"SELECT payload->>'customerId' FROM platform.outbox_messages WHERE id='{messageId}'"));
        if (eraseBeforeConsumption)
        {
            using var erased = await Post(app, $"{customers}/{target.Id}/erase", new { reason = "Test erasure", requestChannel = "phone" });
            Assert.True(erased.StatusCode == HttpStatusCode.OK, await erased.Content.ReadAsStringAsync());
        }
        else
        {
            // Demonstrate that processing the real event, rather than the earlier merge, repairs the target's statistics.
            await app.ExecuteAsync($"UPDATE crm.customers SET delivered_orders_count=99,lifetime_value_vnd=123 WHERE id='{target.Id}'");
        }

        // Leave only the real zero-resolution event due for this consumer run.
        await app.ExecuteAsync($"""
            UPDATE platform.outbox_messages SET available_at=available_at + INTERVAL '1 day'
            WHERE id<>'{messageId}' AND status='pending'
            """);
        Assert.Equal(1, await RunOutboxBatchAsync(app));
        Assert.Equal(1L, await ScalarAsync<long>(app, $"SELECT count(*) FROM platform.outbox_messages WHERE id='{messageId}' AND status='processed' AND attempts=1"));
        Assert.Equal(2L, await ScalarAsync<long>(app, $"""
            SELECT count(*) FROM crm.customers WHERE id IN ('{source}','{target.Id}')
                AND delivered_orders_count=0 AND lifetime_value_vnd=0
            """));
        Assert.Equal(0L, await ScalarAsync<long>(app, $"""
            SELECT count(*) FROM crm.customer_interests WHERE customer_id IN ('{source}','{target.Id}') AND source='order'
            """));
        Assert.Equal(eraseBeforeConsumption ? 0L : 1L, await ScalarAsync<long>(app, $"""
            SELECT count(*) FROM crm.customer_interests WHERE id='{manual.Id}' AND customer_id='{target.Id}' AND source='manual'
            """));
        if (eraseBeforeConsumption)
            Assert.Equal(2L, await ScalarAsync<long>(app, $"""
                SELECT count(*) FROM crm.customers WHERE id IN ('{source}','{target.Id}')
                    AND contact_status='erased' AND phone_e164 IS NULL AND zalo_name IS NULL
                """));
        Assert.Equal(0L, await Refunds(app, order));
    }

    private static async Task LockRowAsync(NpgsqlConnection connection, NpgsqlTransaction transaction, string sql)
    {
        await using var command = new NpgsqlCommand(sql, connection, transaction);
        Assert.IsType<Guid>(await command.ExecuteScalarAsync());
    }

    private static async Task<bool> WaitForTwoBlockedRequestsAsync(P009Harness app, int blockerPid)
    {
        await using var observer = new NpgsqlConnection(app.RuntimeConnection);
        await observer.OpenAsync();
        await using var command = new NpgsqlCommand("""
            WITH RECURSIVE descendants(pid) AS (
                SELECT @pid
                UNION
                SELECT a.pid FROM pg_stat_activity a JOIN descendants d ON d.pid=ANY(pg_blocking_pids(a.pid))
                WHERE a.datname=current_database()
            )
            SELECT count(*) FROM descendants WHERE pid<>@pid
            """, observer);
        command.Parameters.AddWithValue("pid", blockerPid);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        try
        {
            while (!timeout.IsCancellationRequested)
            {
                if (await command.ExecuteScalarAsync(timeout.Token) is long count && count >= 2)
                    return true;
                await Task.Delay(50, timeout.Token);
            }
        }
        catch (OperationCanceledException) when (timeout.IsCancellationRequested)
        {
            return false;
        }

        return false;
    }

    private static async Task<int> RunOutboxBatchAsync(P009Harness app)
    {
        await using var scope = app.Factory.Services.CreateAsyncScope();
        return await scope.ServiceProvider.GetRequiredService<OutboxBatchProcessor>().ProcessAsync(50, default);
    }

    private static Task<long> ResolutionAuditCount(P009Harness app, Guid requestId) =>
        ScalarAsync<long>(app, $$"""
            SELECT count(*) FROM platform.audit_logs WHERE entity_type='sales.return_requests' AND entity_id='{{requestId}}'
                AND changes #>> '{status,after}'='resolved'
            """);

    private static Task<long> ZeroEventCount(P009Harness app, Guid orderId) =>
        ScalarAsync<long>(app, $"SELECT count(*) FROM platform.outbox_messages WHERE {ZeroEventPredicate(orderId)}");

    private static string ZeroEventPredicate(Guid orderId) =>
        $"type='CustomerStatsRecompute' AND payload->>'reasonCode'='return_resolved' AND payload->>'orderId'='{orderId}'";

    private static Task<string> ReplacementSnapshotAsync(P009Harness app, Guid requestId) =>
        ScalarAsync<string>(app, $"""
            SELECT jsonb_build_object(
                'stock', (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.variant_id) FROM inventory.stock_levels s),
                'ledger', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM inventory.stock_movements m),
                'shipments', (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM sales.shipments s),
                'events', (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id) FROM sales.shipment_events e),
                'return', (SELECT to_jsonb(r) || jsonb_build_object('xmin',r.xmin::text) FROM sales.return_requests r WHERE id='{requestId}'),
                'audit', (SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM platform.audit_logs a),
                'outbox', (SELECT jsonb_agg(to_jsonb(o) ORDER BY o.id) FROM platform.outbox_messages o),
                'products', (SELECT jsonb_agg(jsonb_build_array(id,sold_out_at) ORDER BY id) FROM catalog.products)
            )::text
            """);

    private static async Task<OrderSummary> DeliverRemediationOrderAsync(
        P009Harness app, TestClock clock, Guid customerId, Guid firstVariant, Guid secondVariant)
    {
        await using var scope = app.Factory.Services.CreateAsyncScope();
        var create = scope.ServiceProvider.GetRequiredService<ICommandHandler<CreateAdminOrder, OrderSummary>>();
        var created = await create.Handle(new CreateAdminOrder(
            SalesChannel.ZaloPersonal, customerId, app.OwnerId, true, OrderPaymentMethod.Cod, SampleContact,
            [new(firstVariant, 1), new(secondVariant, 1)], null, null, null, null, 0,
            SampleAttribution, null, null, ConfirmNow: true, CodCallConfirmed: true, ConfirmNote: "Test"), default);
        Assert.True(created.IsSuccess, created.IsSuccess ? "" : created.Error.Code);
        var shipment = await Read<ShipmentDetailView>(
            await Post(app, $"/api/v1/admin/orders/{created.Value.Id}/shipments", new { carrierName = "Carrier" }), HttpStatusCode.Created);
        await Event(app, clock, shipment.Id, ShipmentStatus.Delivered);
        return created.Value;
    }
}
