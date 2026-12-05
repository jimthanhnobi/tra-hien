using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using TeaPremium.Api.Iam;
using TeaPremium.Application.Inventory;
using TeaPremium.Application.Media;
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

public sealed partial class ReturnsApiTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private const string Returns = "/api/v1/admin/returns";
    private sealed class TestClock : TimeProvider, IClock
    {
        public DateTimeOffset UtcNow { get; set; } = new(2026, 12, 2, 8, 0, 0, TimeSpan.Zero);
        public override DateTimeOffset GetUtcNow() => UtcNow;
    }

    [Fact]
    public async Task BrRet01EvidenceBoundaryAndPermissions()
    {
        var clock = new TestClock();
        await using var app = await OpenAsync(clock);
        var (_, _, order, _) = await DeliveredAsync(app, clock, "retevd");
        var sales = await CreateStaffAsync(app, "sales");
        var content = await CreateStaffAsync(app, "content");
        var evidence = Guid.CreateVersion7();
        var publicAsset = Guid.CreateVersion7();
        await app.ExecuteAsync($"""
            INSERT INTO media.assets(id, storage_key, mime_type, byte_size, purpose, created_by)
            VALUES ('{evidence}','private-test-evidence','video/quicktime',52428800,'evidence','{app.OwnerId}'),
                   ('{publicAsset}','public-test-asset','image/png',1000,'catalog','{app.OwnerId}');
            UPDATE sales.orders SET delivered_at = '{clock.UtcNow.AddDays(-7):O}' WHERE id = '{order.Id}';
            """);

        foreach (var reason in new[] { ReturnReason.DamagedInTransit, ReturnReason.Defective, ReturnReason.WrongItem })
        {
            using var missing = await Post(app, Returns, NewReturn(order, reason: reason));
            await AssertProblemAsync(missing, HttpStatusCode.UnprocessableEntity, "return_evidence_required");
        }
        using (var wrongPurpose = await Post(app, Returns, NewReturn(order, evidence: [publicAsset], overrideReason: "Owner")))
            await AssertProblemAsync(wrongPurpose, HttpStatusCode.UnprocessableEntity, "invalid_return_evidence");
        using (var noCsrf = await app.Client.PostAsJsonAsync(Returns, NewReturn(order, evidence: [evidence])))
            await AssertProblemAsync(noCsrf, HttpStatusCode.BadRequest, "csrf_invalid");

        await app.LoginAsync(sales, StaffNewPassword);
        using (var unauthorizedAsset = await Post(app, Returns, NewReturn(order, evidence: [evidence])))
            await AssertProblemAsync(unauthorizedAsset, HttpStatusCode.UnprocessableEntity, "invalid_return_evidence");
        using (var unauthorizedOverride = await Post(app, Returns, NewReturn(order, overrideReason: "Sales")))
            await AssertProblemAsync(unauthorizedOverride, HttpStatusCode.Forbidden, "forbidden");

        await app.LoginAsync();
        var result = await Read<ReturnSummary>(await Post(app, Returns, NewReturn(order, evidence: [evidence])), HttpStatusCode.Created);
        await app.LoginAsync(sales, StaffNewPassword);
        using (var detailResponse = await app.Client.GetAsync($"{Returns}/{result.Id}"))
        {
            Assert.True(detailResponse.Headers.CacheControl?.NoStore);
            var body = await detailResponse.Content.ReadAsStringAsync();
            Assert.DoesNotContain("storageKey", body, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("unitCost", body, StringComparison.OrdinalIgnoreCase);
            var detail = (await detailResponse.Content.ReadFromJsonAsync<ReturnDetail>())!;
            var signed = Assert.Single(detail.Evidence);
            Assert.Equal(evidence, signed.Id);
            Assert.Equal(clock.UtcNow.AddMinutes(10), signed.ExpiresAt);
            Assert.Contains("method=GET", signed.Url);
        }
        var page = (await app.Client.GetFromJsonAsync<ReturnPage>($"{Returns}?orderId={order.Id}"))!;
        Assert.Equal(result, Assert.Single(page.Items));
        await app.LoginAsync(content, StaffNewPassword);
        using var denied = await app.Client.GetAsync($"{Returns}/{result.Id}");
        Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);

        await app.LoginAsync();
        clock.UtcNow = clock.UtcNow.AddSeconds(1);
        using (var late = await Post(app, Returns, NewReturn(order, evidence: [evidence])))
            await AssertProblemAsync(late, HttpStatusCode.UnprocessableEntity, "return_window_expired");
        var overridden = await Read<ReturnSummary>(await Post(app, Returns, NewReturn(order, overrideReason: "Ngoại lệ ca kiểm thử")), HttpStatusCode.Created);
        var rejected = await Read<ReturnSummary>(await Post(app, $"{Returns}/{overridden.Id}/reject",
            new { overridden.RowVersion, note = "Không đủ thông tin" }), HttpStatusCode.OK);
        var saved = (await app.Client.GetFromJsonAsync<ReturnDetail>($"{Returns}/{rejected.Id}"))!;
        Assert.Contains("Ngoại lệ ca kiểm thử", saved.DecisionNote);
        Assert.Contains("Không đủ thông tin", saved.DecisionNote);
        var visibleAudit = await ScalarAsync<string>(app,
            $"SELECT string_agg(changes::text,' ') FROM platform.audit_logs WHERE entity_id='{overridden.Id}'");
        Assert.DoesNotContain("Ngoại lệ ca kiểm thử", visibleAudit);
        Assert.DoesNotContain("Không đủ thông tin", visibleAudit);
    }

    [Fact]
    public async Task BrRet01SerializesRequestQuantitiesAndRejectReleasesThem()
    {
        var clock = new TestClock();
        await using var app = await OpenAsync(clock);
        var (variant, _, order, _) = await DeliveredAsync(app, clock, "retqty");
        var customer = await ScalarAsync<Guid>(app, $"SELECT customer_id FROM sales.orders WHERE id='{order.Id}'");
        var other = await DeliverExistingAsync(app, clock, customer, variant, quantity: 1);
        var firstLine = order.Lines[0].Id;
        using (var duplicate = await Post(app, Returns, NewReturn(order, lines: [new(firstLine, 1), new(firstLine, 1)], overrideReason: "Test")))
            await AssertProblemAsync(duplicate, HttpStatusCode.BadRequest, "validation_failed");
        using (var foreign = await Post(app, Returns, NewReturn(order, lines: [new(other.Lines[0].Id, 1)], overrideReason: "Test")))
            await AssertProblemAsync(foreign, HttpStatusCode.UnprocessableEntity, "return_line_order_mismatch");

        var duplicateBody = NewReturn(order, quantity: 2, overrideReason: "Test");
        var requests = await Task.WhenAll(Post(app, Returns, duplicateBody), Post(app, Returns, duplicateBody));
        using var created = Assert.Single(requests, x => x.StatusCode == HttpStatusCode.Created);
        using var competing = Assert.Single(requests, x => x.StatusCode != HttpStatusCode.Created);
        await AssertProblemAsync(competing, HttpStatusCode.Conflict, "return_quantity_exceeded");
        var result = (await created.Content.ReadFromJsonAsync<ReturnSummary>())!;
        var page = (await app.Client.GetFromJsonAsync<ReturnPage>($"{Returns}?orderId={order.Id}&status=requested"))!;
        Assert.Equal(result.Id, Assert.Single(page.Items).Id); // Lookup after uncertain create before retrying.

        await Read<ReturnSummary>(await Post(app, $"{Returns}/{result.Id}/reject", new { result.RowVersion, note = "Test" }), HttpStatusCode.OK);
        var retryBody = NewReturn(order, overrideReason: "Test");
        var first = await Read<ReturnSummary>(await Post(app, Returns, retryBody), HttpStatusCode.Created);
        var second = await Read<ReturnSummary>(await Post(app, Returns, retryBody), HttpStatusCode.Created);
        Assert.NotEqual(first.Id, second.Id); // Create intentionally has no [idem] contract.
        using (var blocked = await Post(app, Returns, retryBody))
            await AssertProblemAsync(blocked, HttpStatusCode.Conflict, "return_quantity_exceeded");
        await app.ExecuteAsync($"UPDATE sales.orders SET is_backfilled = true WHERE id = '{other.Id}'");
        using var backfill = await Post(app, Returns, NewReturn(other, overrideReason: "Test"));
        await AssertProblemAsync(backfill, HttpStatusCode.UnprocessableEntity, "backfilled_order_immutable");
    }

    [Fact]
    public async Task BrRet02ReceiveGoodsAndZeroResolveApplyExactlyOnce()
    {
        var clock = new TestClock();
        await using var app = await OpenAsync(clock);
        var (variant, _, order, _) = await DeliveredAsync(app, clock, "retzero", discount: 200_000);
        var sales = await CreateStaffAsync(app, "sales");
        var request = await CreateAsync(app, order);
        await app.LoginAsync(sales, StaffNewPassword);
        var approved = await ApproveAsync(app, order, request, ReturnResolution.Refund, restockable: true);
        Assert.Equal(0, await ReturnedQuantity(app, order));
        Assert.Equal(0L, await Refunds(app, order));
        using (var denied = await Post(app, $"{Returns}/{request.Id}/resolve", new { approved.RowVersion }))
            await AssertProblemAsync(denied, HttpStatusCode.Forbidden, "forbidden");

        var receives = await Task.WhenAll(
            Post(app, $"{Returns}/{request.Id}/receive-goods", new { approved.RowVersion }),
            Post(app, $"{Returns}/{request.Id}/receive-goods", new { approved.RowVersion }));
        var received = await Read<ReturnSummary>(Assert.Single(receives, x => x.StatusCode == HttpStatusCode.OK), HttpStatusCode.OK);
        using (var stale = Assert.Single(receives, x => x.StatusCode != HttpStatusCode.OK))
            await AssertProblemAsync(stale, HttpStatusCode.Conflict, "concurrency_conflict");
        using (var repeated = await Post(app, $"{Returns}/{request.Id}/receive-goods", new { received.RowVersion }))
            await AssertProblemAsync(repeated, HttpStatusCode.Conflict, "return_goods_already_received");
        Assert.Equal(50_000L, await ScalarAsync<long>(app,
            $"SELECT unit_cost_vnd FROM inventory.stock_movements WHERE ref_id='{request.Id}' AND reason='return_receive_goods:{request.Id}'"));
        Assert.Equal(3, await OnHand(app, variant));

        await app.LoginAsync();
        using (var noCsrf = await app.Client.PostAsJsonAsync($"{Returns}/{request.Id}/resolve", new { received.RowVersion }))
            await AssertProblemAsync(noCsrf, HttpStatusCode.BadRequest, "csrf_invalid");
        var attempts = await Task.WhenAll(Post(app, $"{Returns}/{request.Id}/resolve", new { received.RowVersion }),
            Post(app, $"{Returns}/{request.Id}/resolve", new { received.RowVersion }));
        var resolved = await Read<ReturnSummary>(Assert.Single(attempts, x => x.StatusCode == HttpStatusCode.OK), HttpStatusCode.OK);
        using (var stale = Assert.Single(attempts, x => x.StatusCode != HttpStatusCode.OK))
            await AssertProblemAsync(stale, HttpStatusCode.Conflict, "concurrency_conflict");
        using (var repeated = await Post(app, $"{Returns}/{request.Id}/resolve", new { resolved.RowVersion }))
            await AssertProblemAsync(repeated, HttpStatusCode.Conflict, "invalid_return_status");
        Assert.Equal(ReturnRequestStatus.Resolved, resolved.Status);
        Assert.Equal(1, await ReturnedQuantity(app, order));
        Assert.Equal(0L, await Refunds(app, order));
        Assert.Equal(1L, await ScalarAsync<long>(app,
            $"SELECT count(*) FROM platform.outbox_messages WHERE type='{CustomerStatsRecomputeMessage.MessageType}' AND payload->>'reasonCode'='return_resolved' AND payload->>'orderId'='{order.Id}'"));
        Assert.Equal(1L, await ScalarAsync<long>(app,
            $"SELECT count(*) FROM platform.audit_logs WHERE entity_id='{request.Id}' AND changes #>> '{{status,after}}'='resolved'"));
    }

    [Theory]
    [InlineData(0L, 0L)]
    [InlineData(200_000L, 30_000L)]
    public async Task BrRet03ZeroResolveRequiresNoGoodsOrEligibleShippingEntitlement(long discount, long shipping)
    {
        var clock = new TestClock();
        await using var app = await OpenAsync(clock);
        var (_, _, order, _) = await DeliveredAsync(app, clock, "retnet", discount, shipping);
        var request = await CreateAsync(app, order, quantity: 2);
        var approved = await ApproveAsync(app, order, request, ReturnResolution.Refund);
        using (var blocked = await Post(app, $"{Returns}/{request.Id}/resolve", new { approved.RowVersion }))
            await AssertProblemAsync(blocked, HttpStatusCode.UnprocessableEntity, "return_refund_required");
        using (var noRestock = await Post(app, $"{Returns}/{request.Id}/receive-goods", new { approved.RowVersion }))
            await AssertProblemAsync(noRestock, HttpStatusCode.UnprocessableEntity, "no_restockable_lines");
        Assert.Equal(0, await ReturnedQuantity(app, order));
        Assert.Equal(0L, await Refunds(app, order));
    }

    [Fact]
    public async Task ReplacementReplayDoesNotResendAndReturnedUsesCostOfExactShipment()
    {
        var clock = new TestClock();
        await using var app = await OpenAsync(clock);
        var (variant, _, order, _) = await DeliveredAsync(app, clock, "retrep");
        var request = await CreateAsync(app, order);
        var approval = await ApproveAsync(app, order, request, ReturnResolution.Replacement, restockable: true);
        var fakeMarker = $"return_receive_goods:{request.Id}";
        var shipmentBody = new { approval.RowVersion, carrierName = "Carrier", note = fakeMarker };
        var path = $"{Returns}/{request.Id}/shipments";
        var requests = await Task.WhenAll(Post(app, path, shipmentBody), Post(app, path, shipmentBody));
        var sent = await Read<ReplacementShipmentCreated>(Assert.Single(requests, x => x.StatusCode == HttpStatusCode.Created), HttpStatusCode.Created);
        using (var stale = Assert.Single(requests, x => x.StatusCode != HttpStatusCode.Created))
            await AssertProblemAsync(stale, HttpStatusCode.Conflict, "concurrency_conflict");
        Assert.Equal(0, sent.Shipment.CodAmountVnd);
        Assert.False(string.IsNullOrEmpty(sent.Shipment.RowVersion));
        var shipmentPath = $"/api/v1/admin/shipments/{sent.Shipment.Id}";
        using var patch = await app.MutateAsync(HttpMethod.Patch, shipmentPath,
            new { sent.Shipment.RowVersion, trackingCode = "REPLACEMENT-TRACK" });
        var patchedShipment = await Read<ShipmentDetailView>(patch, HttpStatusCode.OK);
        Assert.NotEqual(sent.Shipment.RowVersion, patchedShipment.RowVersion);
        Assert.Equal(sent.Shipment.OrderRowVersion, patchedShipment.OrderRowVersion);
        using (var stalePatch = await app.MutateAsync(HttpMethod.Patch, shipmentPath,
            new { sent.Shipment.RowVersion, trackingCode = (string?)null }))
            await AssertProblemAsync(stalePatch, HttpStatusCode.Conflict, "concurrency_conflict");

        Assert.Equal(1, await OnHand(app, variant));
        Assert.Equal(50_000L, await ScalarAsync<long>(app,
            $"SELECT unit_cost_vnd FROM inventory.stock_movements WHERE ref_id='{request.Id}' AND reason='replacement_shipment:{sent.Shipment.Id}'"));
        Assert.Equal(0L, await ScalarAsync<long>(app,
            $"SELECT count(*) FROM inventory.stock_movements WHERE ref_id='{request.Id}' AND reason='{fakeMarker}'"));
        using (var open = await Post(app, path, new { sent.RowVersion, carrierName = "Carrier" }))
            await AssertProblemAsync(open, HttpStatusCode.Conflict, "replacement_shipment_pending");

        await Event(app, clock, sent.Shipment.Id, ShipmentStatus.Failed, $"replacement_returned:{sent.Shipment.Id}");
        var switchBody = new { sent.RowVersion, resolution = "refund", lines = Array.Empty<ReturnApprovalLine>(), note = "Switch" };
        using (var failed = await Post(app, $"{Returns}/{request.Id}/approve", switchBody))
            await AssertProblemAsync(failed, HttpStatusCode.Conflict, "replacement_shipment_pending");
        // A terminal shipment alone does not authorize a resend if the issue has no reversal.
        await app.ExecuteAsync($"UPDATE sales.shipments SET status='returned', returned_at=failed_at WHERE id='{sent.Shipment.Id}'");
        using (var incomplete = await Post(app, path, new { sent.RowVersion, carrierName = "Carrier" }))
            await AssertProblemAsync(incomplete, HttpStatusCode.Conflict, "replacement_shipment_pending");
        await app.ExecuteAsync($"UPDATE sales.shipments SET status='failed', returned_at=NULL WHERE id='{sent.Shipment.Id}'");
        await app.ExecuteAsync($"UPDATE inventory.stock_levels SET avg_cost_vnd=70000 WHERE variant_id='{variant}'");
        await Event(app, clock, sent.Shipment.Id, ShipmentStatus.Returned, "Returned");
        using (var replay = await Post(app, path, shipmentBody))
            await AssertProblemAsync(replay, HttpStatusCode.Conflict, "concurrency_conflict");
        Assert.Equal(2, await OnHand(app, variant));
        Assert.Equal(50_000L, await ScalarAsync<long>(app,
            $"SELECT unit_cost_vnd FROM inventory.stock_movements WHERE ref_id='{request.Id}' AND reason='replacement_returned:{sent.Shipment.Id}'"));
        Assert.Equal(60_000L, await ScalarAsync<long>(app, $"SELECT avg_cost_vnd FROM inventory.stock_levels WHERE variant_id='{variant}'"));

        using (var stale = await Post(app, path, new { sent.RowVersion, carrierName = "Carrier" }))
            await AssertProblemAsync(stale, HttpStatusCode.Conflict, "concurrency_conflict");
        var current = (await app.Client.GetFromJsonAsync<ReturnDetail>($"{Returns}/{request.Id}"))!.Return;
        var competing = await Task.WhenAll(Post(app, path, new { current.RowVersion, carrierName = "Carrier" }),
            Post(app, $"{Returns}/{request.Id}/approve", new { current.RowVersion, switchBody.resolution, switchBody.lines, switchBody.note }));
        using var winner = Assert.Single(competing, x => x.IsSuccessStatusCode);
        using var loser = Assert.Single(competing, x => !x.IsSuccessStatusCode);
        await AssertProblemAsync(loser, HttpStatusCode.Conflict, "concurrency_conflict");
        if (winner.StatusCode == HttpStatusCode.Created)
        {
            var resent = (await winner.Content.ReadFromJsonAsync<ReplacementShipmentCreated>())!;
            Assert.Equal(60_000L, await ScalarAsync<long>(app,
                $"SELECT unit_cost_vnd FROM inventory.stock_movements WHERE ref_id='{request.Id}' AND reason='replacement_shipment:{resent.Shipment.Id}'"));
            await Event(app, clock, resent.Shipment.Id, ShipmentStatus.Delivered);
            Assert.Equal(1, await ReturnedQuantity(app, order));
        }
        else
        {
            var detail = (await app.Client.GetFromJsonAsync<ReturnDetail>($"{Returns}/{request.Id}"))!;
            Assert.Equal(ReturnResolution.Refund, detail.Return.Resolution);
            Assert.True(Assert.Single(detail.Lines).Restockable);
            Assert.Equal(0, await ReturnedQuantity(app, order));
        }

        Assert.Equal(OrderStatus.Delivered, await ScalarAsync<string>(app, $"SELECT status FROM sales.orders WHERE id='{order.Id}'"));
        Assert.Equal(1L, await ScalarAsync<long>(app, $"SELECT count(*) FROM sales.payments WHERE order_id='{order.Id}' AND status='awaiting_settlement'"));
    }

    [Fact]
    public async Task SwitchToRefundRequiresNoteRetainsRestockFlagAndMakesRefundPending()
    {
        var clock = new TestClock();
        await using var app = await OpenAsync(clock);
        var (_, _, order, _) = await DeliveredAsync(app, clock, "retsw");
        var request = await CreateAsync(app, order);
        var approved = await ApproveAsync(app, order, request, ReturnResolution.Replacement, restockable: true);
        var approvalPath = $"{Returns}/{request.Id}/approve";
        var changedFlag = new[] { new ReturnApprovalLine(order.Lines[0].Id, false) };
        using (var noNote = await Post(app, approvalPath, new { approved.RowVersion, resolution = "refund", lines = changedFlag }))
            await AssertProblemAsync(noNote, HttpStatusCode.BadRequest, "validation_failed");
        using (var forged = await Post(app, $"{Returns}/{request.Id}/shipments",
            new { approved.RowVersion, carrierName = "Carrier", reason = $"replacement_returned:{Guid.NewGuid()}" }))
            await AssertProblemAsync(forged, HttpStatusCode.BadRequest, "validation_failed");

        var switched = await Read<ReturnSummary>(await Post(app, approvalPath,
            new { approved.RowVersion, resolution = "refund", lines = changedFlag, note = "Switch" }), HttpStatusCode.OK);
        Assert.Equal(ReturnRequestStatus.Approved, switched.Status);
        Assert.Equal(ReturnResolution.Refund, switched.Resolution);
        var detail = (await app.Client.GetFromJsonAsync<ReturnDetail>($"{Returns}/{request.Id}"))!;
        Assert.True(Assert.Single(detail.Lines).Restockable);
        Assert.Equal(0L, await Refunds(app, order));
        Assert.Equal(0, await ReturnedQuantity(app, order));
        var orderDetail = (await app.Client.GetFromJsonAsync<AdminOrderDetailView>($"/api/v1/admin/orders/{order.Id}"))!;
        Assert.True(orderDetail.NeedsRefund);
    }

    [Fact]
    public async Task ReplacementStockFailureRollsBackShipmentAndCompetingOrdersCannotOversell()
    {
        var clock = new TestClock();
        await using var app = await OpenAsync(clock);
        var (variant, _, order, _) = await DeliveredAsync(app, clock, "retstk");
        var customer = await ScalarAsync<Guid>(app, $"SELECT customer_id FROM sales.orders WHERE id='{order.Id}'");
        var second = await DeliverExistingAsync(app, clock, customer, variant, quantity: 1);
        var firstReturn = await CreateAsync(app, order);
        var secondReturn = await CreateAsync(app, second);
        firstReturn = await ApproveAsync(app, order, firstReturn, ReturnResolution.Replacement);
        secondReturn = await ApproveAsync(app, second, secondReturn, ReturnResolution.Replacement);
        Assert.Equal(1, await OnHand(app, variant));

        await app.ExecuteAsync($"UPDATE catalog.variants SET status='inactive' WHERE id='{variant}'");
        using (var inactive = await Post(app, $"{Returns}/{firstReturn.Id}/shipments", new { firstReturn.RowVersion, carrierName = "Carrier" }))
            await AssertProblemAsync(inactive, HttpStatusCode.UnprocessableEntity, "replacement_variant_inactive");
        Assert.Equal(0L, await ScalarAsync<long>(app, "SELECT count(*) FROM sales.shipments WHERE purpose='replacement'"));
        await app.ExecuteAsync($"UPDATE catalog.variants SET status='active' WHERE id='{variant}'");

        var attempts = await Task.WhenAll(
            Post(app, $"{Returns}/{firstReturn.Id}/shipments", new { firstReturn.RowVersion, carrierName = "Carrier" }),
            Post(app, $"{Returns}/{secondReturn.Id}/shipments", new { secondReturn.RowVersion, carrierName = "Carrier" }));
        var sent = await Read<ReplacementShipmentCreated>(Assert.Single(attempts, x => x.StatusCode == HttpStatusCode.Created), HttpStatusCode.Created);
        using (var outOfStock = Assert.Single(attempts, x => x.StatusCode != HttpStatusCode.Created))
            await AssertProblemAsync(outOfStock, HttpStatusCode.Conflict, "out_of_stock");
        Assert.Equal(0, await OnHand(app, variant));
        Assert.Equal(1L, await ScalarAsync<long>(app, "SELECT count(*) FROM sales.shipments WHERE purpose='replacement'"));
        Assert.Equal(1L, await ScalarAsync<long>(app, "SELECT count(*) FROM inventory.stock_movements WHERE movement_type='replacement_out'"));

        await Event(app, clock, sent.Shipment.Id, ShipmentStatus.Delivered);
        var winningOrder = sent.Shipment.OrderId == order.Id ? order : second;
        Assert.Equal(1, await ReturnedQuantity(app, winningOrder));
        using var duplicateDelivery = await Post(app, $"/api/v1/admin/shipments/{sent.Shipment.Id}/events",
            new { status = ShipmentStatus.Delivered, occurredAt = clock.UtcNow.ToString("O") });
        await AssertProblemAsync(duplicateDelivery, HttpStatusCode.Conflict, "invalid_status_transition");
        Assert.Equal(1, await ReturnedQuantity(app, winningOrder));
    }

    [Fact]
    public async Task BrSeo21ReplacementReversalDoesNotEraseOriginalSoldEvidence()
    {
        var clock = new TestClock();
        await using var app = await OpenAsync(clock);
        var (variant, product, order, _) = await DeliveredAsync(app, clock, "retsold", unique: true);
        Assert.True(await IsSold(app, variant));
        Assert.True(await ScalarAsync<bool>(app, $"SELECT sold_out_at IS NOT NULL FROM catalog.products WHERE id='{product}'"));
        var request = await CreateAsync(app, order);
        var approved = await ApproveAsync(app, order, request, ReturnResolution.Replacement);
        // Simulate a separately replenished piece. It is unrelated to the original commercial sale.
        await app.ExecuteAsync($"UPDATE inventory.stock_levels SET on_hand=1 WHERE variant_id='{variant}'");
        var sent = await Read<ReplacementShipmentCreated>(await Post(app, $"{Returns}/{request.Id}/shipments",
            new { approved.RowVersion, carrierName = "Carrier" }), HttpStatusCode.Created);
        await Event(app, clock, sent.Shipment.Id, ShipmentStatus.Failed, "Failed");
        var priorInvalidations = await ScalarAsync<long>(app,
            "SELECT count(*) FROM platform.outbox_messages WHERE type='StorefrontInvalidate' AND payload::text LIKE '%retsold%'");
        await Event(app, clock, sent.Shipment.Id, ShipmentStatus.Returned, "Returned");
        Assert.False(await ScalarAsync<bool>(app, $"SELECT sold_out_at IS NOT NULL FROM catalog.products WHERE id='{product}'"));
        Assert.True(await ScalarAsync<long>(app,
            "SELECT count(*) FROM platform.outbox_messages WHERE type='StorefrontInvalidate' AND payload::text LIKE '%retsold%'") > priorInvalidations);
        var customer = await ScalarAsync<Guid>(app, $"SELECT customer_id FROM sales.orders WHERE id='{order.Id}'");
        await CreateAdminOrderAsync(app, customer, variant, quantity: 1);
        Assert.True(await IsSold(app, variant));
    }

    [Fact]
    public async Task BrSeo21ReceivingOriginalReopensUniqueStockAndReplacementOutDoesNotCountAsSale()
    {
        var clock = new TestClock();
        await using var app = await OpenAsync(clock);
        var (variant, product, order, _) = await DeliveredAsync(app, clock, "retorig", unique: true);
        var request = await CreateAsync(app, order);
        request = await ApproveAsync(app, order, request, ReturnResolution.Replacement, restockable: true);
        Assert.True(await IsSold(app, variant));

        request = await Read<ReturnSummary>(await Post(app, $"{Returns}/{request.Id}/receive-goods",
            new { request.RowVersion }), HttpStatusCode.OK);
        Assert.Equal(1, await OnHand(app, variant));
        Assert.False(await ScalarAsync<bool>(app, $"SELECT sold_out_at IS NOT NULL FROM catalog.products WHERE id='{product}'"));

        await app.ExecuteAsync($"UPDATE inventory.stock_levels SET avg_cost_vnd=NULL WHERE variant_id='{variant}'");
        var sent = await Read<ReplacementShipmentCreated>(await Post(app, $"{Returns}/{request.Id}/shipments",
            new { request.RowVersion, carrierName = "Carrier" }), HttpStatusCode.Created);
        Assert.Equal(0, await OnHand(app, variant));
        Assert.False(await IsSold(app, variant));
        await Event(app, clock, sent.Shipment.Id, ShipmentStatus.Failed, "Failed");
        await Event(app, clock, sent.Shipment.Id, ShipmentStatus.Returned, "Returned");
        Assert.Equal(1, await OnHand(app, variant));
        Assert.Equal(2L, await ScalarAsync<long>(app, $"""
            SELECT count(*) FROM inventory.stock_movements
            WHERE ref_id='{request.Id}' AND unit_cost_vnd IS NULL
            AND reason IN ('replacement_shipment:{sent.Shipment.Id}','replacement_returned:{sent.Shipment.Id}')
            """));
    }

    [Fact]
    public async Task BrRet02ZeroGiftCountsTowardShippingAndPositiveRefundUsesSettledGross()
    {
        var clock = new TestClock();
        await using var app = await OpenAsync(clock);
        var (customer, _, paidVariant, _) = await SeedProductVariantAndCustomerAsync(app, false, 5, 100_000L, "retpaid");
        var giftVariant = await AddProductAndVariantAsync(app, false, 5, 100_000L, "retgift");
        OrderSummary order;
        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var create = scope.ServiceProvider.GetRequiredService<ICommandHandler<CreateAdminOrder, OrderSummary>>();
            var result = await create.Handle(new CreateAdminOrder(
                SalesChannel.ZaloPersonal, customer, app.OwnerId, true, OrderPaymentMethod.Cod, SampleContact,
                [new(paidVariant, 1), new(giftVariant, 1, 0L, "Gift")], null, null, null, null,
                30_000L, SampleAttribution, null, null, ConfirmNow: true, CodCallConfirmed: true, ConfirmNote: "Test"), default);
            Assert.True(result.IsSuccess, result.IsSuccess ? "" : result.Error.Code);
            order = result.Value;
        }

        var shipment = await Read<ShipmentDetailView>(
            await Post(app, $"/api/v1/admin/orders/{order.Id}/shipments", new { carrierName = "Carrier" }), HttpStatusCode.Created);
        await Event(app, clock, shipment.Id, ShipmentStatus.Delivered);
        var giftLine = order.Lines.Single(l => l.VariantId == giftVariant).Id;
        var paidLine = order.Lines.Single(l => l.VariantId == paidVariant).Id;
        var gift = await Read<ReturnSummary>(await Post(app, Returns,
            NewReturn(order, lines: [new(giftLine, 1)], overrideReason: "Test")), HttpStatusCode.Created);
        gift = await Read<ReturnSummary>(await Post(app, $"{Returns}/{gift.Id}/approve",
            new { gift.RowVersion, resolution = "refund", lines = new[] { new ReturnApprovalLine(giftLine, false) } }), HttpStatusCode.OK);
        await Read<ReturnSummary>(await Post(app, $"{Returns}/{gift.Id}/resolve", new { gift.RowVersion }), HttpStatusCode.OK);

        var paid = await Read<ReturnSummary>(await Post(app, Returns,
            NewReturn(order, lines: [new(paidLine, 1)], overrideReason: "Test")), HttpStatusCode.Created);
        paid = await Read<ReturnSummary>(await Post(app, $"{Returns}/{paid.Id}/approve",
            new { paid.RowVersion, resolution = "refund", lines = new[] { new ReturnApprovalLine(paidLine, false) } }), HttpStatusCode.OK);

        var path = $"/api/v1/admin/orders/{order.Id}/refunds";
        var refund = new
        {
            kind = "return",
            amountVnd = 130_000L,
            shippingAmountVnd = 30_000L,
            method = "cash",
            reason = "Return",
            returnRequestId = paid.Id,
            refundedAt = clock.UtcNow.ToString("O")
        };
        using (var beforeSettlement = await PostIdempotentJsonAsync(app.Client, path, refund, Guid.NewGuid().ToString("D")))
            await AssertProblemAsync(beforeSettlement, HttpStatusCode.UnprocessableEntity, "refund_exceeds_net_paid");

        var paymentId = await ScalarAsync<Guid>(app, $"SELECT id FROM sales.payments WHERE order_id='{order.Id}'");
        using (var settled = await PostIdempotentJsonAsync(app.Client, "/api/v1/admin/cod-settlements", new
        {
            carrierName = "Carrier",
            paymentIds = new[] { paymentId },
            feeVnd = 10_000L,
            settledAt = clock.UtcNow.ToString("O")
        }, Guid.NewGuid().ToString("D")))
            Assert.True(settled.StatusCode == HttpStatusCode.Created, await settled.Content.ReadAsStringAsync());

        var key = Guid.NewGuid().ToString("D");
        var recorded = await Read<RefundRecordedView>(await PostIdempotentJsonAsync(app.Client, path, refund, key), HttpStatusCode.OK);
        var replayed = await Read<RefundRecordedView>(await PostIdempotentJsonAsync(app.Client, path, refund, key), HttpStatusCode.OK);
        Assert.Equal(recorded, replayed);
        Assert.Equal(OrderPaymentStatus.Refunded, recorded.OrderPaymentStatus);
        Assert.False(recorded.NeedsRefund);
        Assert.Equal(1L, await Refunds(app, order));
        Assert.Equal(2L, await ScalarAsync<long>(app,
            $"SELECT count(*) FROM sales.order_lines WHERE order_id='{order.Id}' AND returned_quantity=1"));
        Assert.Equal(120_000L, await ScalarAsync<long>(app,
            $"SELECT net_received_vnd FROM sales.cod_settlements WHERE id=(SELECT cod_settlement_id FROM sales.payments WHERE id='{paymentId}')"));
    }

    [Fact]
    public async Task AdjustmentExhaustingGoodsEntitlementAllowsZeroResolve()
    {
        var clock = new TestClock();
        await using var app = await OpenAsync(clock);
        var (_, _, order, _) = await DeliveredAsync(app, clock, "retadj");
        var orderPath = $"/api/v1/admin/orders/{order.Id}";
        using (var payment = await PostIdempotentJsonAsync(app.Client, orderPath + "/payments", new
        {
            method = "cash",
            amountVnd = 200_000L,
            receivedAt = clock.UtcNow.ToString("O")
        }, Guid.NewGuid().ToString("D")))
            Assert.Equal(HttpStatusCode.OK, payment.StatusCode);
        using (var adjustment = await PostIdempotentJsonAsync(app.Client, orderPath + "/refunds", new
        {
            kind = "adjustment",
            method = "cash",
            amountVnd = 200_000L,
            reason = "Adjustment",
            refundedAt = clock.UtcNow.ToString("O")
        }, Guid.NewGuid().ToString("D")))
            Assert.True(adjustment.StatusCode == HttpStatusCode.OK, await adjustment.Content.ReadAsStringAsync());

        var request = await CreateAsync(app, order, quantity: 2);
        request = await ApproveAsync(app, order, request, ReturnResolution.Refund);
        await Read<ReturnSummary>(await Post(app, $"{Returns}/{request.Id}/resolve", new { request.RowVersion }), HttpStatusCode.OK);
        Assert.Equal(2, await ReturnedQuantity(app, order));
        Assert.Equal(1L, await Refunds(app, order));
    }

    [Fact]
    public async Task CreateReturnRequiresOneKeyAndReplaysConcurrentRequestsWithinRetention()
    {
        var clock = new TestClock();
        await using var app = await OpenAsync(clock, services =>
            services.PostConfigure<CookieAuthenticationOptions>(AdminSecurity.Scheme, options => options.TimeProvider = clock));
        var (variant, _, order, _) = await DeliveredAsync(app, clock, "idemreturn");
        var customer = await ScalarAsync<Guid>(app, $"SELECT customer_id FROM sales.orders WHERE id='{order.Id}'");
        var otherOrder = await DeliverExistingAsync(app, clock, customer, variant, 2);
        var payload = NewReturn(order, overrideReason: "Synthetic owner only");
        var key = Guid.NewGuid().ToString("D");
        var csrf = await GetCsrfTokenAsync(app.Client);

        using (var missing = await PostIdempotentJsonAsync(app.Client, Returns, payload, null, csrf))
            await AssertProblemAsync(missing, HttpStatusCode.BadRequest, "validation_failed");
        using (var invalid = await PostIdempotentJsonAsync(app.Client, Returns, payload, "invalid", csrf))
            await AssertProblemAsync(invalid, HttpStatusCode.BadRequest, "validation_failed");
        using (var request = new HttpRequestMessage(HttpMethod.Post, Returns) { Content = JsonContent.Create(payload) })
        {
            request.Headers.Add("Idempotency-Key", new[] { key, key });
            request.Headers.Add("X-CSRF-TOKEN", csrf);
            using var duplicate = await app.Client.SendAsync(request);
            await AssertProblemAsync(duplicate, HttpStatusCode.BadRequest, "validation_failed");
        }

        using var deniedCsrf = await PostIdempotentJsonAsync(app.Client, Returns, payload, key, "incorrect");
        Assert.Equal(HttpStatusCode.BadRequest, deniedCsrf.StatusCode);
        var replies = await Task.WhenAll(Enumerable.Range(0, 4).Select(_ =>
            PostIdempotentJsonAsync(app.Client, Returns, payload, key, csrf)));
        byte[] bytes;
        Guid id;
        try
        {
            Assert.All(replies, reply => Assert.Equal(HttpStatusCode.Created, reply.StatusCode));
            bytes = await replies[0].Content.ReadAsByteArrayAsync();
            using var json = System.Text.Json.JsonDocument.Parse(bytes);
            id = json.RootElement.GetProperty("id").GetGuid();
            Assert.Equal(9, json.RootElement.EnumerateObject().Count());
            foreach (var reply in replies)
            {
                Assert.Equal(bytes, await reply.Content.ReadAsByteArrayAsync());
                Assert.Equal($"{Returns}/{id:D}", reply.Headers.Location?.OriginalString);
            }
        }
        finally { foreach (var reply in replies) reply.Dispose(); }

        Assert.Equal(1L, await ScalarAsync<long>(app, $"SELECT count(*) FROM sales.return_requests WHERE order_id='{order.Id}'"));
        var stored = await ScalarAsync<string>(app,
            $"SELECT response_body->>'bodyBase64' FROM platform.idempotency_keys WHERE key='{key}'");
        Assert.Equal(bytes, Convert.FromBase64String(stored));
        using (var changed = await PostIdempotentJsonAsync(app.Client, Returns, NewReturn(otherOrder, overrideReason: "Synthetic owner only"), key, csrf))
            await AssertProblemAsync(changed, HttpStatusCode.Conflict, "idempotency_key_reused");
        using (var changed = await PostIdempotentJsonAsync(app.Client, Returns, NewReturn(order, 2, overrideReason: "Synthetic owner only"), key, csrf))
            await AssertProblemAsync(changed, HttpStatusCode.Conflict, "idempotency_key_reused");

        clock.UtcNow = clock.UtcNow.AddHours(47);
        await app.LoginAsync();
        using (var replay = await PostIdempotentJsonAsync(app.Client, Returns, payload, key))
        {
            Assert.Equal(HttpStatusCode.Created, replay.StatusCode);
            Assert.Equal(bytes, await replay.Content.ReadAsByteArrayAsync());
        }
        clock.UtcNow = clock.UtcNow.AddHours(2);
        await app.LoginAsync();
        using (var expired = await PostIdempotentJsonAsync(app.Client, Returns, payload, key))
        {
            Assert.Equal(HttpStatusCode.Created, expired.StatusCode);
            Assert.NotEqual($"{Returns}/{id:D}", expired.Headers.Location?.OriginalString);
        }
        using var overLimit = await PostIdempotentJsonAsync(app.Client, Returns, payload, Guid.NewGuid().ToString("D"));
        await AssertProblemAsync(overLimit, HttpStatusCode.Conflict, "return_quantity_exceeded");
    }

    private async Task<P009Harness> OpenAsync(TestClock clock, Microsoft.EntityFrameworkCore.Diagnostics.IInterceptor? interceptor = null)
    {
        var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions
        {
            Clock = clock,
            MediaStorage = new FakeMediaStorage(),
            DbInterceptors = interceptor is null ? null : [interceptor]
        });
        await app.LoginAsync();
        return app;
    }

    private async Task<P009Harness> OpenAsync(TestClock clock, Action<IServiceCollection> configure)
    {
        var app = await P009Harness.CreateAsync(fixture, services =>
        {
            services.RemoveAll<IClock>();
            services.AddSingleton<IClock>(clock);
            services.RemoveAll<IMediaStorage>();
            services.AddSingleton<IMediaStorage, FakeMediaStorage>();
            configure(services);
        });
        await app.LoginAsync();
        return app;
    }

    private static async Task<(Guid Variant, Guid Product, OrderSummary Order, Guid Shipment)> DeliveredAsync(
        P009Harness app, TestClock clock, string suffix, long discount = 0, long shipping = 0, bool unique = false)
    {
        var (customer, product, variant, _) = await SeedProductVariantAndCustomerAsync(app, unique,
            onHand: unique ? 1 : 4, priceVnd: 100_000L, suffix: suffix, avgCostVnd: 50_000L);
        var order = await DeliverExistingAsync(app, clock, customer, variant, unique ? 1 : 2, discount, shipping);
        return (variant, product, order, await ScalarAsync<Guid>(app, $"SELECT id FROM sales.shipments WHERE order_id='{order.Id}'"));
    }

    private static async Task<OrderSummary> DeliverExistingAsync(
        P009Harness app, TestClock clock, Guid customer, Guid variant, int quantity, long discount = 0, long shipping = 0)
    {
        var order = await CreateAdminOrderAsync(app, customer, variant, quantity, OrderPaymentMethod.Cod,
            manualDiscountVnd: discount, discountNote: discount > 0 ? "Test" : null, overrideShippingFeeVnd: shipping, confirmNow: true);
        var shipment = await Read<ShipmentDetailView>(
            await Post(app, $"/api/v1/admin/orders/{order.Id}/shipments", new { carrierName = "Carrier" }), HttpStatusCode.Created);
        await Event(app, clock, shipment.Id, ShipmentStatus.Delivered);
        return order;
    }

    private static Task<HttpResponseMessage> Post(P009Harness app, string path, object body) =>
        path == Returns
            ? PostIdempotentJsonAsync(app.Client, path, body, Guid.NewGuid().ToString("D"))
            : app.MutateAsync(HttpMethod.Post, path, body);

    private static async Task<T> Read<T>(HttpResponseMessage response, HttpStatusCode status)
    {
        using (response)
        {
            Assert.True(response.StatusCode == status, await response.Content.ReadAsStringAsync());
            return (await response.Content.ReadFromJsonAsync<T>())!;
        }
    }

    private static object NewReturn(OrderSummary order, int quantity = 1,
        string reason = ReturnReason.Defective, Guid[]? evidence = null, string? overrideReason = null, ReturnRequestedLine[]? lines = null) =>
        new
        {
            orderId = order.Id,
            reason,
            description = "Phiếu kiểm thử",
            lines = lines ?? [new(order.Lines[0].Id, quantity)],
            evidenceAssetIds = evidence ?? [],
            overrideReason
        };

    private static async Task<ReturnSummary> CreateAsync(P009Harness app, OrderSummary order, int quantity = 1) =>
        await Read<ReturnSummary>(await Post(app, Returns, NewReturn(order, quantity, overrideReason: "Test")), HttpStatusCode.Created);

    private static async Task<ReturnSummary> ApproveAsync(
        P009Harness app, OrderSummary order, ReturnSummary request, string resolution, bool restockable = false) =>
        await Read<ReturnSummary>(await Post(app, $"{Returns}/{request.Id}/approve",
            new { request.RowVersion, resolution, lines = new[] { new ReturnApprovalLine(order.Lines[0].Id, restockable) } }), HttpStatusCode.OK);

    private static async Task Event(P009Harness app, TestClock clock, Guid shipment, string status, string? note = null)
    {
        clock.UtcNow = clock.UtcNow.AddMinutes(1);
        await Read<ShipmentDetailView>(await Post(app, $"/api/v1/admin/shipments/{shipment}/events",
            new { status, occurredAt = clock.UtcNow.ToString("O"), note }), HttpStatusCode.OK);
    }

    private static Task<int> OnHand(P009Harness app, Guid variant) =>
        ScalarAsync<int>(app, $"SELECT on_hand FROM inventory.stock_levels WHERE variant_id='{variant}'");

    private static Task<int> ReturnedQuantity(P009Harness app, OrderSummary order) =>
        ScalarAsync<int>(app, $"SELECT returned_quantity FROM sales.order_lines WHERE id='{order.Lines[0].Id}'");

    private static Task<long> Refunds(P009Harness app, OrderSummary order) =>
        ScalarAsync<long>(app, $"SELECT count(*) FROM sales.refunds WHERE order_id='{order.Id}'");

    private static async Task<bool> IsSold(P009Harness app, Guid variant)
    {
        await using var scope = app.Factory.Services.CreateAsyncScope();
        var reader = scope.ServiceProvider.GetRequiredService<ICatalogInventoryRead>();
        return (await reader.SoldUniqueVariantIdsAsync([variant], default)).Contains(variant);
    }
}
