using System.Collections.Concurrent;
using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging.Abstractions;
using Npgsql;
using NpgsqlTypes;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Crm;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Orders.Contracts;
using TeaPremium.Application.Outbox;
using TeaPremium.Application.Payments;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Crm;
using TeaPremium.Domain.Orders;
using TeaPremium.Infrastructure.Crm;
using TeaPremium.Infrastructure.Jobs;
using TeaPremium.Infrastructure.Notifications;
using TeaPremium.Infrastructure.Outbox;
using TeaPremium.Infrastructure.Persistence;
using static TeaPremium.IntegrationTests.AdminOrdersPricingSecurityAndBackfillTests;
using static TeaPremium.IntegrationTests.CustomersApiTests;
using static TeaPremium.IntegrationTests.OrderConcurrencyTests;
using static TeaPremium.IntegrationTests.PaymentRecordingAndIdempotencyTests;

namespace TeaPremium.IntegrationTests;

public sealed class CustomerInterestsAndStatsIntegrationTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private const string OrdersRoot = "/api/v1/admin/orders";
    private const string ReconciliationMarkers = "SELECT count(*) FROM platform.outbox_messages WHERE type='CustomerStatsReconciliationCompleted'";
    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    // I01: OrderDelivered normal + backfilled + per-line (+1, NOT * qty) + unit_price price_band + replay idempotency + ?interest filter
    [Fact]
    public async Task BrCrm08BrOrd09OrderDeliveredNormalAndBackfilledSyncStatsInterestsIdempotentlyAndFeedInterestFilters()
    {
        var clock = new ManualTimeClock(new(2026, 11, 20, 6, 0, 0, TimeSpan.Zero));
        await using var h = await P009Harness.CreateAsync(fixture, services =>
        {
            services.RemoveAll<TimeProvider>();
            services.RemoveAll<IClock>();
            services.AddSingleton<TimeProvider>(clock);
            services.AddSingleton<IClock>(clock);
        });
        await clock.SeedLocationsAsync(h);
        await h.LoginAsync();

        var cat = await SeedFullCatalogFixtureAsync(h, "i01", variant1PriceVnd: 1_500_000L, variant2PriceVnd: 10_000_000L);
        var customer = await CreateCustomerAsync(h, new { fullName = "Khách Đam Mê Tử Sa", phone = "0901777001" });

        // 1. Normal delivered order via Shipment: quantity=3 at unit_price=1_500_000 (line_total=4_500_000).
        // BR-CRM-08 MUST score +1 per order line (NOT +3) and use unit_price (1m_3m, NOT 3m_10m).
        using var createOrder1 = await PostIdempotentJsonAsync(h.Client, OrdersRoot, new
        {
            customerId = customer.Id,
            salesChannel = "zalo_personal",
            paymentMethod = "cod",
            lines = new[] { new { variantId = cat.Variant1Id, quantity = 3 } },
            shippingFeeVnd = 0L,
            shipping = DefaultShipping(),
            confirmNow = true,
            callConfirmed = true,
            callNote = "Khách chốt đơn"
        }, Guid.CreateVersion7().ToString("D"));
        Assert.Equal(HttpStatusCode.Created, createOrder1.StatusCode);
        var order1 = (await createOrder1.Content.ReadFromJsonAsync<AdminOrderCreatedView>(WebJson))!;

        clock.Advance(TimeSpan.FromHours(1));
        using var shipResp = await h.MutateAsync(HttpMethod.Post, $"{OrdersRoot}/{order1.Id}/shipments", new
        {
            carrierName = "GHN",
            trackingCode = "GHN-P211-001",
            shippingCostVnd = 30_000L
        });
        Assert.Equal(HttpStatusCode.Created, shipResp.StatusCode);
        var shipment = (await shipResp.Content.ReadFromJsonAsync<ShipmentDetailView>(WebJson))!;

        var order1DeliveredAt = clock.UtcNow.AddHours(2);
        clock.UtcNow = order1DeliveredAt;
        using var deliverResp = await h.MutateAsync(HttpMethod.Post, $"/api/v1/admin/shipments/{shipment.Id}/events", new
        {
            status = "delivered",
            occurredAt = order1DeliveredAt.ToString("O", CultureInfo.InvariantCulture)
        });
        Assert.Equal(HttpStatusCode.OK, deliverResp.StatusCode);

        await DrainOutboxAsync(h);

        var afterOrder1 = (await h.Client.GetFromJsonAsync<CustomerDetailView>($"{CustomersRoot}/{customer.Id}", WebJson))!;
        Assert.Equal(1, afterOrder1.Stats.DeliveredOrdersCount);
        Assert.Equal(4_500_000L, afterOrder1.Stats.LifetimeValueVnd);
        Assert.Equal(order1DeliveredAt.UtcDateTime, afterOrder1.Stats.FirstDeliveredAt);
        Assert.Equal(order1DeliveredAt.UtcDateTime, afterOrder1.Stats.LastDeliveredAt);

        var order1Interests = afterOrder1.Interests.Where(x => x.Source == CustomerRules.InterestSourceOrder).ToArray();
        Assert.Equal(5, order1Interests.Length);
        Assert.Equal(1, order1Interests.Single(x => x.InterestType == CustomerRules.InterestTypeMaterial && x.RefId == cat.MaterialId).Score);
        Assert.Equal(1, order1Interests.Single(x => x.InterestType == CustomerRules.InterestTypeArtisan && x.RefId == cat.ArtisanId).Score);
        Assert.Equal(1, order1Interests.Single(x => x.InterestType == CustomerRules.InterestTypeProductType && x.RefId == cat.ProductTypeId).Score);
        Assert.Equal(1, order1Interests.Single(x => x.InterestType == CustomerRules.InterestTypeCategory && x.RefId == cat.CategoryId).Score);
        Assert.Equal(1, order1Interests.Single(x => x.InterestType == CustomerRules.InterestTypePriceBand && x.PriceBand == CustomerRules.PriceBand1m3m).Score);

        // 2. Backfilled historical order (BR-ORD-09, ReasonCode="backfilled") with EARLIER deliveredAt and variant2 at 10_000_000 (over_10m).
        var backfilledDeliveredAt = new DateTimeOffset(2026, 10, 15, 4, 0, 0, TimeSpan.Zero);
        using var createBackfill = await PostIdempotentJsonAsync(h.Client, OrdersRoot, new
        {
            customerId = customer.Id,
            salesChannel = "in_person",
            paymentMethod = "cod",
            lines = new[] { new { variantId = cat.Variant2Id, quantity = 2 } },
            shippingFeeVnd = 0L,
            shipping = DefaultShipping(),
            isBackfilled = true,
            deliveredAt = backfilledDeliveredAt.ToString("O", CultureInfo.InvariantCulture)
        }, Guid.CreateVersion7().ToString("D"));
        Assert.Equal(HttpStatusCode.Created, createBackfill.StatusCode);
        var backfillOrder = (await createBackfill.Content.ReadFromJsonAsync<AdminOrderCreatedView>(WebJson))!;

        var backfillReason = await ScalarAsync<string>(h,
            $"SELECT payload->>'reasonCode' FROM platform.outbox_messages WHERE type='{OrderEventTypes.OrderDelivered}' AND payload->>'orderId'='{backfillOrder.Id}'");
        Assert.Equal(OrderDeliveredReasonCodes.Backfilled, backfillReason);

        await DrainOutboxAsync(h);

        var afterBackfill = (await h.Client.GetFromJsonAsync<CustomerDetailView>($"{CustomersRoot}/{customer.Id}", WebJson))!;
        Assert.Equal(2, afterBackfill.Stats.DeliveredOrdersCount);
        Assert.Equal(24_500_000L, afterBackfill.Stats.LifetimeValueVnd);
        Assert.Equal(backfilledDeliveredAt.UtcDateTime, afterBackfill.Stats.FirstDeliveredAt);
        Assert.Equal(order1DeliveredAt.UtcDateTime, afterBackfill.Stats.LastDeliveredAt);

        var afterBackfillInterests = afterBackfill.Interests.Where(x => x.Source == CustomerRules.InterestSourceOrder).ToArray();
        Assert.Equal(6, afterBackfillInterests.Length);
        Assert.Equal(2, afterBackfillInterests.Single(x => x.InterestType == CustomerRules.InterestTypeMaterial && x.RefId == cat.MaterialId).Score);
        Assert.Equal(2, afterBackfillInterests.Single(x => x.InterestType == CustomerRules.InterestTypeArtisan && x.RefId == cat.ArtisanId).Score);
        Assert.Equal(2, afterBackfillInterests.Single(x => x.InterestType == CustomerRules.InterestTypeProductType && x.RefId == cat.ProductTypeId).Score);
        Assert.Equal(2, afterBackfillInterests.Single(x => x.InterestType == CustomerRules.InterestTypeCategory && x.RefId == cat.CategoryId).Score);
        Assert.Equal(1, afterBackfillInterests.Single(x => x.InterestType == CustomerRules.InterestTypePriceBand && x.PriceBand == CustomerRules.PriceBand1m3m).Score);
        Assert.Equal(1, afterBackfillInterests.Single(x => x.InterestType == CustomerRules.InterestTypePriceBand && x.PriceBand == CustomerRules.PriceBandOver10m).Score);

        // 3. Replay OrderDelivered outbox message -> 100% idempotent, zero score inflation, zero spurious audit rows.
        var auditCountBeforeReplay = await ScalarAsync<long>(h,
            $"SELECT count(*) FROM platform.audit_logs WHERE entity_type IN ('crm.customers','crm.customer_interests')");
        var replayPayload = OrderOutboxMessage.Serialize(new OrderOutboxPayload(
            order1.Id, order1.Code, OrderStatus.Delivered, order1DeliveredAt));
        await InsertPendingOutboxAsync(h, OrderEventTypes.OrderDelivered, replayPayload, clock.UtcNow.UtcDateTime);
        await DrainOutboxAsync(h);

        var afterReplay = (await h.Client.GetFromJsonAsync<CustomerDetailView>($"{CustomersRoot}/{customer.Id}", WebJson))!;
        Assert.Equal(2, afterReplay.Stats.DeliveredOrdersCount);
        Assert.Equal(24_500_000L, afterReplay.Stats.LifetimeValueVnd);
        Assert.Equal(2, afterReplay.Interests.Single(x => x.InterestType == CustomerRules.InterestTypeMaterial && x.RefId == cat.MaterialId).Score);
        Assert.Equal(auditCountBeforeReplay, await ScalarAsync<long>(h,
            $"SELECT count(*) FROM platform.audit_logs WHERE entity_type IN ('crm.customers','crm.customer_interests')"));

        // 4. GET /api/v1/admin/customers?interest=... filter matches both material and price_band.
        var byMaterial = (await h.Client.GetFromJsonAsync<CatalogPage<CustomerSummaryView>>(
            $"{CustomersRoot}?interest=material:{cat.MaterialId}", WebJson))!;
        Assert.Single(byMaterial.Items);
        Assert.Equal(customer.Id, byMaterial.Items[0].Id);

        var byBand = (await h.Client.GetFromJsonAsync<CatalogPage<CustomerSummaryView>>(
            $"{CustomersRoot}?interest=price_band:over_10m", WebJson))!;
        Assert.Single(byBand.Items);
        Assert.Equal(customer.Id, byBand.Items[0].Id);
    }

    // I02: Commercial refund (adjustment/return) outbox vs overpayment ignored + BR-RET-04 removes order interests & preserves manual
    [Fact]
    public async Task BrRet04CommercialRefundsEnqueueOutboxRecomputeWhileOverpaymentIgnoredAndFullRefundPreservesManualInterests()
    {
        var clock = new ManualTimeClock(new(2026, 11, 21, 5, 0, 0, TimeSpan.Zero));
        await using var h = await P009Harness.CreateAsync(fixture, services =>
        {
            services.RemoveAll<TimeProvider>();
            services.RemoveAll<IClock>();
            services.AddSingleton<TimeProvider>(clock);
            services.AddSingleton<IClock>(clock);
        });
        await clock.SeedLocationsAsync(h);
        await h.LoginAsync();

        var cat = await SeedFullCatalogFixtureAsync(h, "i02", variant1PriceVnd: 2_000_000L, variant2PriceVnd: 500_000L);
        var customer = await CreateCustomerAsync(h, new { fullName = "Khách Hoàn Tiền", phone = "0901777002" });

        // Create bank_transfer order (total 2_000_000), record overpaid payment (2_500_000), deliver via shipment.
        using var createOrder = await PostIdempotentJsonAsync(h.Client, OrdersRoot, new
        {
            customerId = customer.Id,
            salesChannel = "zalo_personal",
            paymentMethod = "bank_transfer",
            lines = new[] { new { variantId = cat.Variant1Id, quantity = 1 } },
            shippingFeeVnd = 0L,
            shipping = DefaultShipping(),
            confirmNow = true
        }, Guid.CreateVersion7().ToString("D"));
        Assert.Equal(HttpStatusCode.Created, createOrder.StatusCode);
        var order = (await createOrder.Content.ReadFromJsonAsync<AdminOrderCreatedView>(WebJson))!;

        using var payResp = await PostIdempotentJsonAsync(h.Client, $"{OrdersRoot}/{order.Id}/payments", new
        {
            method = "bank_transfer",
            amountVnd = 2_500_000L,
            receivedAt = clock.UtcNow.ToString("O", CultureInfo.InvariantCulture),
            bankReference = "FT-P211-OVERPAY"
        }, Guid.CreateVersion7().ToString("D"));
        Assert.Equal(HttpStatusCode.OK, payResp.StatusCode);

        clock.Advance(TimeSpan.FromMinutes(30));
        using var shipResp = await h.MutateAsync(HttpMethod.Post, $"{OrdersRoot}/{order.Id}/shipments", new
        {
            carrierName = "GHN",
            trackingCode = "GHN-P211-002"
        });
        Assert.Equal(HttpStatusCode.Created, shipResp.StatusCode);
        var shipment = (await shipResp.Content.ReadFromJsonAsync<ShipmentDetailView>(WebJson))!;

        clock.Advance(TimeSpan.FromHours(1));
        using var delResp = await h.MutateAsync(HttpMethod.Post, $"/api/v1/admin/shipments/{shipment.Id}/events", new
        {
            status = "delivered",
            occurredAt = clock.UtcNow.ToString("O", CultureInfo.InvariantCulture)
        });
        Assert.Equal(HttpStatusCode.OK, delResp.StatusCode);
        await DrainOutboxAsync(h);

        // Add manual interests on the SAME material and price_band as the order -> must coexist and survive BR-RET-04!
        using var manualMatResp = await h.MutateAsync(HttpMethod.Post, $"{CustomersRoot}/{customer.Id}/interests", new
        {
            interestType = "material",
            refId = cat.MaterialId
        });
        Assert.Equal(HttpStatusCode.Created, manualMatResp.StatusCode);
        var manualMaterial = (await manualMatResp.Content.ReadFromJsonAsync<CustomerInterestView>(WebJson))!;

        using var manualBandResp = await h.MutateAsync(HttpMethod.Post, $"{CustomersRoot}/{customer.Id}/interests", new
        {
            interestType = "price_band",
            priceBand = "1m_3m"
        });
        Assert.Equal(HttpStatusCode.Created, manualBandResp.StatusCode);
        var manualBand = (await manualBandResp.Content.ReadFromJsonAsync<CustomerInterestView>(WebJson))!;

        // 1. Overpayment refund (500_000) -> MUST NOT enqueue CustomerStatsRecompute and MUST NOT reduce LTV!
        clock.Advance(TimeSpan.FromMinutes(10));
        using var overpayRefund = await PostIdempotentJsonAsync(h.Client, $"{OrdersRoot}/{order.Id}/refunds", new
        {
            kind = "overpayment",
            amountVnd = 500_000L,
            method = "bank_transfer",
            reason = "Hoàn phần chuyển thừa",
            refundedAt = clock.UtcNow.ToString("O", CultureInfo.InvariantCulture)
        }, Guid.CreateVersion7().ToString("D"));
        Assert.Equal(HttpStatusCode.OK, overpayRefund.StatusCode);
        Assert.Equal(0L, await ScalarAsync<long>(h,
            $"SELECT count(*) FROM platform.outbox_messages WHERE type='{CustomerStatsRecomputeMessage.MessageType}'"));

        // 2. Partial commercial adjustment refund (200_000) -> enqueues 1 CustomerStatsRecompute (zero PII) in SAME tx.
        clock.Advance(TimeSpan.FromMinutes(10));
        using var adjRefund = await PostIdempotentJsonAsync(h.Client, $"{OrdersRoot}/{order.Id}/refunds", new
        {
            kind = "adjustment",
            amountVnd = 200_000L,
            method = "bank_transfer",
            reason = "Giảm thiện chí cho khách 0901777002",
            refundedAt = clock.UtcNow.ToString("O", CultureInfo.InvariantCulture)
        }, Guid.CreateVersion7().ToString("D"));
        Assert.Equal(HttpStatusCode.OK, adjRefund.StatusCode);

        var adjPayload = await ScalarAsync<string>(h,
            $"SELECT payload::text FROM platform.outbox_messages WHERE type='{CustomerStatsRecomputeMessage.MessageType}' AND status='pending'");
        Assert.DoesNotContain("0901777002", adjPayload, StringComparison.Ordinal);
        Assert.DoesNotContain("thiện chí", adjPayload, StringComparison.Ordinal);
        Assert.True(CustomerStatsRecomputeMessage.TryParse(adjPayload, out var parsedAdj));
        Assert.Equal(CustomerStatsRecomputeReasonCodes.RefundAdjustment, parsedAdj.ReasonCode);

        await DrainOutboxAsync(h);

        var afterAdj = (await h.Client.GetFromJsonAsync<CustomerDetailView>($"{CustomersRoot}/{customer.Id}", WebJson))!;
        Assert.Equal(1, afterAdj.Stats.DeliveredOrdersCount);
        Assert.Equal(1_800_000L, afterAdj.Stats.LifetimeValueVnd);
        Assert.Equal(5, afterAdj.Interests.Count(x => x.Source == CustomerRules.InterestSourceOrder));
        Assert.Equal(2, afterAdj.Interests.Count(x => x.Source == CustomerRules.InterestSourceManual));

        // 3. Full return (100% line returned via resolved refund + remaining 1_800_000 goods refund -> total commercial goods = 2_000_000 == netMerch).
        var orderLineId = await ScalarAsync<Guid>(h, $"SELECT id FROM sales.order_lines WHERE order_id='{order.Id}'");
        var returnRequestId = Guid.CreateVersion7();
        await h.ExecuteAsync($"""
INSERT INTO sales.return_requests(id,code,order_id,reason,description,status,resolution,requested_at,decided_at,decided_by) VALUES
 ('{returnRequestId}','DT-261121-001','{order.Id}','defective','Nứt quai ấm','approved','refund',now(),now(),'{h.OwnerId}');
INSERT INTO sales.return_lines(id,return_request_id,order_line_id,quantity,restockable) VALUES
 ('{Guid.CreateVersion7()}','{returnRequestId}','{orderLineId}',1,false);
""");

        clock.Advance(TimeSpan.FromMinutes(10));
        using var fullReturnRefund = await PostIdempotentJsonAsync(h.Client, $"{OrdersRoot}/{order.Id}/refunds", new
        {
            kind = "return",
            returnRequestId,
            amountVnd = 1_800_000L,
            method = "bank_transfer",
            reason = "Hoàn đủ tiền hàng đổi trả toàn phần",
            refundedAt = clock.UtcNow.ToString("O", CultureInfo.InvariantCulture)
        }, Guid.CreateVersion7().ToString("D"));
        Assert.Equal(HttpStatusCode.OK, fullReturnRefund.StatusCode);

        var returnPayload = await ScalarAsync<string>(h,
            $"SELECT payload::text FROM platform.outbox_messages WHERE type='{CustomerStatsRecomputeMessage.MessageType}' AND status='pending'");
        Assert.True(CustomerStatsRecomputeMessage.TryParse(returnPayload, out var parsedReturn));
        Assert.Equal(new CustomerStatsRecomputePayload(order.Id, customer.Id, CustomerStatsRecomputeReasonCodes.RefundReturn), parsedReturn);
        Assert.Equal("resolved", await ScalarAsync<string>(h, $"SELECT status FROM sales.return_requests WHERE id='{returnRequestId}'"));
        await DrainOutboxAsync(h);

        // BR-RET-04: order excluded -> stats reset to 0/null, ALL source='order' interests removed, ALL source='manual' preserved!
        var afterFullReturn = (await h.Client.GetFromJsonAsync<CustomerDetailView>($"{CustomersRoot}/{customer.Id}", WebJson))!;
        Assert.Equal(0, afterFullReturn.Stats.DeliveredOrdersCount);
        Assert.Equal(0L, afterFullReturn.Stats.LifetimeValueVnd);
        Assert.Null(afterFullReturn.Stats.FirstDeliveredAt);
        Assert.Null(afterFullReturn.Stats.LastDeliveredAt);
        Assert.DoesNotContain(afterFullReturn.Interests, x => x.Source == CustomerRules.InterestSourceOrder);

        var remainingManual = afterFullReturn.Interests.Where(x => x.Source == CustomerRules.InterestSourceManual).ToArray();
        Assert.Equal(2, remainingManual.Length);
        Assert.Contains(remainingManual, x => x.Id == manualMaterial.Id);
        Assert.Contains(remainingManual, x => x.Id == manualBand.Id);
    }

    // I03: Merge + delayed outbox resolves target; Erase + delayed outbox NEVER recreates customer_interests (BR-CRM-11)
    [Fact]
    public async Task BrCrm05BrCrm11DelayedOutboxResolvesMergedTargetAndNeverRecreatesInterestsForErasedCustomer()
    {
        var clock = new ManualTimeClock(new(2026, 11, 22, 6, 0, 0, TimeSpan.Zero));
        await using var h = await P009Harness.CreateAsync(fixture, services =>
        {
            services.RemoveAll<TimeProvider>();
            services.RemoveAll<IClock>();
            services.AddSingleton<TimeProvider>(clock);
            services.AddSingleton<IClock>(clock);
        });
        await clock.SeedLocationsAsync(h);
        await h.LoginAsync();

        var cat = await SeedFullCatalogFixtureAsync(h, "i03", variant1PriceVnd: 1_200_000L, variant2PriceVnd: 4_000_000L);

        // --- Part A: Merge(A, B) with delayed OrderDelivered + delayed CustomerStatsRecompute originally queued for B ---
        var customerA = await CreateCustomerAsync(h, new { fullName = "Khách Đích A", phone = "0901777011" });
        var customerB = await CreateCustomerAsync(h, new { fullName = "Khách Nguồn B", phone = "0901777012" });

        // Backfill order on A and process its outbox immediately.
        var tA = new DateTimeOffset(2026, 11, 10, 5, 0, 0, TimeSpan.Zero);
        using var orderAResp = await PostIdempotentJsonAsync(h.Client, OrdersRoot, new
        {
            customerId = customerA.Id,
            salesChannel = "in_person",
            paymentMethod = "cod",
            lines = new[] { new { variantId = cat.Variant1Id, quantity = 1 } },
            shippingFeeVnd = 0L,
            shipping = DefaultShipping(),
            isBackfilled = true,
            deliveredAt = tA.ToString("O", CultureInfo.InvariantCulture)
        }, Guid.CreateVersion7().ToString("D"));
        Assert.Equal(HttpStatusCode.Created, orderAResp.StatusCode);
        await DrainOutboxAsync(h);

        // Backfill order on B — DO NOT process outbox yet (simulates delayed delivery)!
        var tB = new DateTimeOffset(2026, 11, 15, 5, 0, 0, TimeSpan.Zero);
        using var orderBResp = await PostIdempotentJsonAsync(h.Client, OrdersRoot, new
        {
            customerId = customerB.Id,
            salesChannel = "in_person",
            paymentMethod = "cod",
            lines = new[] { new { variantId = cat.Variant2Id, quantity = 1 } },
            shippingFeeVnd = 0L,
            shipping = DefaultShipping(),
            isBackfilled = true,
            deliveredAt = tB.ToString("O", CultureInfo.InvariantCulture)
        }, Guid.CreateVersion7().ToString("D"));
        Assert.Equal(HttpStatusCode.Created, orderBResp.StatusCode);
        var orderB = (await orderBResp.Content.ReadFromJsonAsync<AdminOrderCreatedView>(WebJson))!;

        // Also enqueue a delayed CustomerStatsRecompute referencing old customerB.Id.
        var staleRecomputePayload = CustomerStatsRecomputeMessage.Serialize(new CustomerStatsRecomputePayload(
            orderB.Id, customerB.Id, CustomerStatsRecomputeReasonCodes.RefundAdjustment));
        await InsertPendingOutboxAsync(h, CustomerStatsRecomputeMessage.MessageType, staleRecomputePayload, clock.UtcNow.UtcDateTime);

        // Merge B into A BEFORE outbox runs.
        using var mergeResp = await h.MutateAsync(HttpMethod.Post, $"{CustomersRoot}/{customerA.Id}/merge", new
        {
            mergeCustomerId = customerB.Id
        });
        Assert.Equal(HttpStatusCode.OK, mergeResp.StatusCode);

        // Now drain delayed outbox messages!
        await DrainOutboxAsync(h);

        var finalA = (await h.Client.GetFromJsonAsync<CustomerDetailView>($"{CustomersRoot}/{customerA.Id}", WebJson))!;
        Assert.Equal(2, finalA.Stats.DeliveredOrdersCount);
        Assert.Equal(5_200_000L, finalA.Stats.LifetimeValueVnd);
        Assert.Equal(tA.UtcDateTime, finalA.Stats.FirstDeliveredAt);
        Assert.Equal(tB.UtcDateTime, finalA.Stats.LastDeliveredAt);
        Assert.Equal(2, finalA.Interests.Single(x => x.InterestType == CustomerRules.InterestTypeMaterial && x.Source == CustomerRules.InterestSourceOrder).Score);
        Assert.Equal(1, finalA.Interests.Single(x => x.InterestType == CustomerRules.InterestTypePriceBand && x.PriceBand == CustomerRules.PriceBand1m3m).Score);
        Assert.Equal(1, finalA.Interests.Single(x => x.InterestType == CustomerRules.InterestTypePriceBand && x.PriceBand == CustomerRules.PriceBand3m10m).Score);

        // Stub B must have ZERO interests and zero stats.
        Assert.Equal(0L, await ScalarAsync<long>(h, $"SELECT count(*) FROM crm.customer_interests WHERE customer_id='{customerB.Id}'"));

        // --- Part B: Erase(E) with pending OrderDelivered + CustomerStatsRecompute -> NEVER recreates customer_interests! ---
        var customerE = await CreateCustomerAsync(h, new { fullName = "Khách Xóa Outbox", phone = "0901777013" });
        using var orderEResp = await PostIdempotentJsonAsync(h.Client, OrdersRoot, new
        {
            customerId = customerE.Id,
            salesChannel = "in_person",
            paymentMethod = "cod",
            lines = new[] { new { variantId = cat.Variant1Id, quantity = 1 } },
            shippingFeeVnd = 0L,
            shipping = DefaultShipping(),
            isBackfilled = true,
            deliveredAt = tA.ToString("O", CultureInfo.InvariantCulture)
        }, Guid.CreateVersion7().ToString("D"));
        Assert.Equal(HttpStatusCode.Created, orderEResp.StatusCode);
        var orderE = (await orderEResp.Content.ReadFromJsonAsync<AdminOrderCreatedView>(WebJson))!;

        await InsertPendingOutboxAsync(
            h,
            CustomerStatsRecomputeMessage.MessageType,
            CustomerStatsRecomputeMessage.Serialize(new CustomerStatsRecomputePayload(
                orderE.Id, customerE.Id, CustomerStatsRecomputeReasonCodes.RefundReturn)),
            clock.UtcNow.UtcDateTime);

        using var eraseResp = await h.MutateAsync(HttpMethod.Post, $"{CustomersRoot}/{customerE.Id}/erase", new
        {
            reason = "Khách yêu cầu xóa toàn bộ dữ liệu cá nhân",
            requestChannel = "phone"
        });
        Assert.Equal(HttpStatusCode.OK, eraseResp.StatusCode);

        // Drain delayed OrderDelivered + CustomerStatsRecompute outbox after Erase!
        await DrainOutboxAsync(h);

        Assert.Equal(0L, await ScalarAsync<long>(h, $"SELECT count(*) FROM crm.customer_interests WHERE customer_id='{customerE.Id}'"));
        Assert.Equal("erased", await ScalarAsync<string>(h, $"SELECT contact_status FROM crm.customers WHERE id='{customerE.Id}'"));
        Assert.Equal(0L, await ScalarAsync<long>(h, "SELECT count(*) FROM platform.outbox_messages WHERE status <> 'processed'"));
    }

    // I04: RecomputeCustomerStats.RunOnceAsync schedule (02:00 VN, max 1x/day), advisory lock, JobExecutionGuard, drift repair, manual preservation, erased/merged untouched
    [Fact]
    public async Task RecomputeCustomerStatsEnforces0200VietnamScheduleAdvisoryLockRepairsDriftPreservesManualAndSkipsErasedMerged()
    {
        // Start at 2026-11-26 18:59:59Z == 2026-11-27 01:59:59 Asia/Ho_Chi_Minh (1s before 02:00 VN).
        var clock = new ManualTimeClock(new(2026, 11, 26, 18, 59, 59, TimeSpan.Zero));
        await using var h = await P009Harness.CreateAsync(fixture, services =>
        {
            services.RemoveAll<TimeProvider>();
            services.RemoveAll<IClock>();
            services.AddSingleton<TimeProvider>(clock);
            services.AddSingleton<IClock>(clock);
        });
        await clock.SeedLocationsAsync(h);
        await h.LoginAsync();

        var cat = await SeedFullCatalogFixtureAsync(h, "i04", variant1PriceVnd: 1_500_000L, variant2PriceVnd: 3_500_000L);
        var drifted = await CreateCustomerAsync(h, new { fullName = "Khách Lệch Dữ Liệu", phone = "0901777021" });
        var erased = await CreateCustomerAsync(h, new { fullName = "Khách Đã Xóa", phone = "0901777022" });
        var keeper = await CreateCustomerAsync(h, new { fullName = "Khách Giữ Stub", phone = "0901777023" });
        var mergedStub = await CreateCustomerAsync(h, new { fullName = "Khách Đã Gộp", phone = "0901777024" });

        var orderTime = new DateTimeOffset(2026, 11, 20, 6, 0, 0, TimeSpan.Zero);
        using var orderResp = await PostIdempotentJsonAsync(h.Client, OrdersRoot, new
        {
            customerId = drifted.Id,
            salesChannel = "in_person",
            paymentMethod = "cod",
            lines = new[] { new { variantId = cat.Variant1Id, quantity = 2 } },
            shippingFeeVnd = 0L,
            shipping = DefaultShipping(),
            isBackfilled = true,
            deliveredAt = orderTime.ToString("O", CultureInfo.InvariantCulture)
        }, Guid.CreateVersion7().ToString("D"));
        Assert.Equal(HttpStatusCode.Created, orderResp.StatusCode);

        // Add manual interest on drifted customer that MUST be preserved by nightly reconciliation.
        using var manualResp = await h.MutateAsync(HttpMethod.Post, $"{CustomersRoot}/{drifted.Id}/interests", new
        {
            interestType = "price_band",
            priceBand = "over_10m"
        });
        Assert.Equal(HttpStatusCode.Created, manualResp.StatusCode);
        var manualRow = (await manualResp.Content.ReadFromJsonAsync<CustomerInterestView>(WebJson))!;

        // Erase customer 'erased' and merge 'mergedStub' -> 'keeper'.
        using var eraseResp = await h.MutateAsync(HttpMethod.Post, $"{CustomersRoot}/{erased.Id}/erase", new
        {
            reason = "Xóa trước khi chạy job đêm",
            requestChannel = "phone"
        });
        Assert.Equal(HttpStatusCode.OK, eraseResp.StatusCode);

        using var mergeResp = await h.MutateAsync(HttpMethod.Post, $"{CustomersRoot}/{keeper.Id}/merge", new
        {
            mergeCustomerId = mergedStub.Id
        });
        Assert.Equal(HttpStatusCode.OK, mergeResp.StatusCode);

        // Inject deliberate drift directly in DB: wrong stats, stale orphan order interest, wrong order score.
        var orphanInterestId = Guid.CreateVersion7();
        var wrongScoreInterestId = Guid.CreateVersion7();
        await h.ExecuteAsync($"""
DELETE FROM platform.outbox_messages;
UPDATE crm.customers
   SET delivered_orders_count = 99, lifetime_value_vnd = 12345, first_delivered_at = NULL, last_delivered_at = NULL
 WHERE id = '{drifted.Id}';
INSERT INTO crm.customer_interests(id,customer_id,interest_type,ref_id,price_band,source,score) VALUES
 ('{orphanInterestId}','{drifted.Id}','price_band',NULL,'under_1m','order',7),
 ('{wrongScoreInterestId}','{drifted.Id}','material','{cat.MaterialId}',NULL,'order',42);
""");

        using var job1 = CreateReconciliationJob(h, clock);
        using var job2 = CreateReconciliationJob(h, clock);

        // 1. Before 02:00 VN (01:59:59 VN): job acquires lock and returns cleanly WITHOUT mutating drifted row.
        Assert.True(await job1.RunOnceAsync());
        Assert.Equal(99, await ScalarAsync<int>(h, $"SELECT delivered_orders_count FROM crm.customers WHERE id='{drifted.Id}'"));

        // 2. Advance 1s -> exact 02:00:00 VN. Test 2-instance advisory lock contention while job1 holds lock!
        clock.Advance(TimeSpan.FromSeconds(1));

        const string markerCount = "SELECT count(*) FROM platform.outbox_messages WHERE type='CustomerStatsReconciliationCompleted'";
        // Fail the final write after customer, interest and audit changes have been flushed.
        await h.ExecuteAsync("""
            ALTER TABLE platform.outbox_messages ADD CONSTRAINT reject_reconciliation_marker
                CHECK (type <> 'CustomerStatsReconciliationCompleted');
            """);
        try
        {
            var failure = await Assert.ThrowsAsync<DbUpdateException>(() => job1.RunOnceAsync());
            var postgres = Assert.IsType<PostgresException>(failure.InnerException);
            Assert.Equal("reject_reconciliation_marker", postgres.ConstraintName);
            Assert.Equal(0L, await ScalarAsync<long>(h, markerCount));
            Assert.Equal(99, await ScalarAsync<int>(h, $"SELECT delivered_orders_count FROM crm.customers WHERE id='{drifted.Id}'"));
            Assert.Equal(42, await ScalarAsync<int>(h, $"SELECT score FROM crm.customer_interests WHERE id='{wrongScoreInterestId}'"));
            Assert.Equal(0L, await ScalarAsync<long>(h,
                $"SELECT count(*) FROM platform.audit_logs WHERE actor_type='system' AND entity_type='crm.customers' AND entity_id='{drifted.Id}'"));
        }
        finally
        {
            await h.ExecuteAsync("ALTER TABLE platform.outbox_messages DROP CONSTRAINT reject_reconciliation_marker;");
        }

        Task<bool> run1;
        await using (var blocker = new NpgsqlConnection(h.OwnerConnection))
        {
            await blocker.OpenAsync();
            await using var held = await blocker.BeginTransactionAsync();
            await using (var lockCmd = new NpgsqlCommand("LOCK TABLE crm.customers IN ACCESS EXCLUSIVE MODE", blocker, held))
                await lockCmd.ExecuteNonQueryAsync();

            run1 = job1.RunOnceAsync();
            await WaitUntilAsync(async () =>
            {
                await using var observer = new NpgsqlConnection(h.OwnerConnection);
                await observer.OpenAsync();
                await using var check = new NpgsqlCommand(
                    "SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND granted AND ((classid::bigint << 32) | (objid::bigint & 4294967295)) = @key",
                    observer);
                check.Parameters.Add("key", NpgsqlDbType.Bigint).Value = PeriodicJob.AdvisoryLockKey(RecomputeCustomerStats.JobName);
                return (long)(await check.ExecuteScalarAsync())! == 1L;
            });

            // Second instance cannot acquire lock while job1 owns it.
            Assert.False(await job2.RunOnceAsync());
            await held.RollbackAsync();
        }
        Assert.True(await run1);
        Assert.Equal(1L, await ScalarAsync<long>(h, markerCount + " AND status='processed' AND processed_at IS NOT NULL"));

        // Verify drifted customer is 100% repaired, orphan deleted, wrong score fixed to 1, manual interest preserved!
        var repaired = (await h.Client.GetFromJsonAsync<CustomerDetailView>($"{CustomersRoot}/{drifted.Id}", WebJson))!;
        Assert.Equal(1, repaired.Stats.DeliveredOrdersCount);
        Assert.Equal(3_000_000L, repaired.Stats.LifetimeValueVnd);
        Assert.Equal(orderTime.UtcDateTime, repaired.Stats.FirstDeliveredAt);
        Assert.Equal(orderTime.UtcDateTime, repaired.Stats.LastDeliveredAt);

        var repairedOrderInterests = repaired.Interests.Where(x => x.Source == CustomerRules.InterestSourceOrder).ToArray();
        Assert.Equal(5, repairedOrderInterests.Length);
        Assert.DoesNotContain(repairedOrderInterests, x => x.Id == orphanInterestId);
        Assert.Equal(1, repairedOrderInterests.Single(x => x.InterestType == CustomerRules.InterestTypeMaterial && x.RefId == cat.MaterialId).Score);
        Assert.Equal(1, repairedOrderInterests.Single(x => x.InterestType == CustomerRules.InterestTypePriceBand && x.PriceBand == CustomerRules.PriceBand1m3m).Score);

        var preservedManual = Assert.Single(repaired.Interests, x => x.Source == CustomerRules.InterestSourceManual);
        Assert.Equal(manualRow.Id, preservedManual.Id);

        // Erased and merged stub remained untouched (0 interests).
        Assert.Equal(0L, await ScalarAsync<long>(h, $"SELECT count(*) FROM crm.customer_interests WHERE customer_id='{erased.Id}'"));
        Assert.Equal(0L, await ScalarAsync<long>(h, $"SELECT count(*) FROM crm.customer_interests WHERE customer_id='{mergedStub.Id}'"));

        // System audit entries written for reconciliation with 0 PII.
        Assert.True(await ScalarAsync<long>(h,
            $"SELECT count(*) FROM platform.audit_logs WHERE actor_type='system' AND actor_id IS NULL AND entity_type='crm.customers' AND entity_id='{drifted.Id}'") >= 1L);
        Assert.True(await ScalarAsync<long>(h,
            $"SELECT count(*) FROM platform.audit_logs WHERE actor_type='system' AND actor_id IS NULL AND entity_type='crm.customer_interests'") >= 1L);

        // 3. A sequential second instance and a fresh instance must both honor the committed day.
        clock.Advance(TimeSpan.FromMinutes(5));
        await h.ExecuteAsync($"UPDATE crm.customers SET delivered_orders_count = 77 WHERE id = '{drifted.Id}'");
        Assert.True(await job2.RunOnceAsync());
        Assert.Equal(77, await ScalarAsync<int>(h, $"SELECT delivered_orders_count FROM crm.customers WHERE id='{drifted.Id}'"));
        using var restarted = CreateReconciliationJob(h, clock);
        Assert.True(await restarted.RunOnceAsync());
        Assert.Equal(77, await ScalarAsync<int>(h, $"SELECT delivered_orders_count FROM crm.customers WHERE id='{drifted.Id}'"));
        Assert.Equal(1L, await ScalarAsync<long>(h, markerCount));

        // 4. Vietnam midnight starts a new date but the job is due only at 02:00.
        clock.UtcNow = new DateTimeOffset(2026, 11, 27, 17, 0, 0, TimeSpan.Zero);
        Assert.True(await restarted.RunOnceAsync());
        Assert.Equal(77, await ScalarAsync<int>(h, $"SELECT delivered_orders_count FROM crm.customers WHERE id='{drifted.Id}'"));
        Assert.Equal(1L, await ScalarAsync<long>(h, markerCount));
        clock.UtcNow = new DateTimeOffset(2026, 11, 27, 19, 0, 0, TimeSpan.Zero); // 2026-11-28 02:00:00 VN
        Assert.True(await restarted.RunOnceAsync());
        Assert.Equal(1, await ScalarAsync<int>(h, $"SELECT delivered_orders_count FROM crm.customers WHERE id='{drifted.Id}'"));
        Assert.Equal(2L, await ScalarAsync<long>(h, markerCount));

        // A day with zero drift still records completion.
        clock.Advance(TimeSpan.FromDays(1));
        Assert.True(await job1.RunOnceAsync());
        Assert.True(await job2.RunOnceAsync());
        Assert.Equal(3L, await ScalarAsync<long>(h, markerCount));
    }

    [Fact]
    public async Task ReconciliationUsesPostLockBusinessDateAndKeepsItAcrossMidnight()
    {
        await using var h = await P009Harness.CreateAsync(fixture);
        await SeedAdminLocationsAsync(h);
        await h.LoginAsync();
        var customer = await CreateCustomerAsync(h, new { fullName = "Rollover test", phone = "0901777060" });
        await h.ExecuteAsync($"UPDATE crm.customers SET delivered_orders_count=99 WHERE id='{customer.Id}'");
        var storedCount = $"SELECT delivered_orders_count FROM crm.customers WHERE id='{customer.Id}'";
        var clock = new ManualTimeClock(new(2026, 11, 26, 16, 59, 59, TimeSpan.Zero));
        var sampled = new ConcurrentQueue<DateTimeOffset>();
        using var job1 = CreateReconciliationJob(h, clock, sampled.Enqueue);
        using var job2 = CreateReconciliationJob(h, clock);
        await using var blocker = new NpgsqlConnection(h.OwnerConnection);
        await blocker.OpenAsync();

        // The job is eligible at the previous day's 23:59:59 but waits for privacy coordination.
        Task<bool> run;
        await using (var held = await blocker.BeginTransactionAsync())
        {
            await using var command = new NpgsqlCommand("SELECT pg_catalog.pg_advisory_xact_lock(@key)", blocker, held);
            command.Parameters.AddWithValue("key", EfCustomerPrivacyStore.PrivacyAdvisoryLockKey);
            await command.ExecuteNonQueryAsync();
            run = job1.RunOnceAsync();
            await WaitUntilAsync(async () => await JobBlockerPidAsync(h) == blocker.ProcessID);
            Assert.False(await job2.RunOnceAsync());
            Assert.Empty(sampled);
            clock.Advance(TimeSpan.FromSeconds(1)); // Nov 27 00:00 VN, ineligible.
            await held.CommitAsync();
        }

        Assert.True(await run);
        Assert.Single(sampled);
        Assert.Equal(0L, await ScalarAsync<long>(h, ReconciliationMarkers));
        Assert.Equal(99, await ScalarAsync<int>(h, storedCount));

        // This time both advisory locks are acquired before midnight. Hold the first CRM read until midnight.
        clock.UtcNow = new(2026, 11, 27, 16, 59, 59, TimeSpan.Zero);
        var attributedTime = clock.UtcNow.UtcDateTime;
        await using (var held = await blocker.BeginTransactionAsync())
        {
            await using var command = new NpgsqlCommand("LOCK TABLE crm.customers IN ACCESS EXCLUSIVE MODE", blocker, held);
            await command.ExecuteNonQueryAsync();
            run = job1.RunOnceAsync();
            await WaitUntilAsync(async () => await JobBlockerPidAsync(h) == blocker.ProcessID);
            Assert.Equal(2, sampled.Count);
            Assert.False(await job2.RunOnceAsync());
            clock.Advance(TimeSpan.FromSeconds(1)); // Nov 28 00:00 VN, before job1 can commit.
            await held.CommitAsync();
        }

        Assert.True(await run);
        Assert.Equal(0, await ScalarAsync<int>(h, storedCount));
        Assert.Equal(attributedTime, await ScalarAsync<DateTime>(h,
            "SELECT occurred_at FROM platform.outbox_messages WHERE type='CustomerStatsReconciliationCompleted'"));

        Assert.True(await job2.RunOnceAsync());
        Assert.Equal(1L, await ScalarAsync<long>(h, ReconciliationMarkers));
        clock.Advance(TimeSpan.FromHours(2)); // Nov 28 02:00 VN, same calendar day as job1's commit.
        Assert.True(await job2.RunOnceAsync());
        using var restarted = CreateReconciliationJob(h, clock);
        Assert.True(await restarted.RunOnceAsync());
        Assert.Equal(2L, await ScalarAsync<long>(h, ReconciliationMarkers));
        Assert.Equal(2L, await ScalarAsync<long>(h, ReconciliationMarkers +
            " AND (occurred_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date IN ('2026-11-27', '2026-11-28')"));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task ReconciliationAndMergeSerializeBeforeLockingPairAndLowerReferrer(bool mergeFirst)
    {
        var clock = new ManualTimeClock(new(2026, 11, 27, 19, 0, 0, TimeSpan.Zero));
        await using var h = await P009Harness.CreateAsync(fixture);
        await SeedAdminLocationsAsync(h);
        await h.LoginAsync();
        var cat = await SeedFullCatalogFixtureAsync(h, "i07", 1_000_000L, 2_000_000L);
        var customers = new[]
        {
            await CreateCustomerAsync(h, new { fullName = "Test A", phone = "0901777061" }),
            await CreateCustomerAsync(h, new { fullName = "Test B", phone = "0901777062" }),
            await CreateCustomerAsync(h, new { fullName = "Test C", phone = "0901777063" })
        }.OrderBy(x => x.Id).ToArray();
        var low = customers[0].Id;
        var source = customers[1].Id;
        var target = customers[2].Id;
        await h.ExecuteAsync($"UPDATE crm.customers SET referred_by_customer_id='{source}' WHERE id='{low}'");
        await SeedPaidDeliveredOrderAsync(h, low, cat.ProductId, cat.Variant1Id, cat.Variant1Sku, 1_000_000L, "TP261120ML61");
        var sourceOrder = await SeedPaidDeliveredOrderAsync(h, source, cat.ProductId, cat.Variant2Id, cat.Variant2Sku, 2_000_000L, "TP261120ML62");
        using var manualResponse = await h.MutateAsync(HttpMethod.Post, $"{CustomersRoot}/{source}/interests",
            new { interestType = "price_band", priceBand = "over_10m" });
        Assert.Equal(HttpStatusCode.Created, manualResponse.StatusCode);
        var manualId = (await manualResponse.Content.ReadFromJsonAsync<CustomerInterestView>(WebJson))!.Id;

        using var job = CreateReconciliationJob(h, clock);
        await using var blocker = new NpgsqlConnection(h.OwnerConnection);
        await blocker.OpenAsync();
        Task<bool> reconcile;
        Task<HttpResponseMessage> merge;
        Task<HttpResponseMessage> MergeAsync() => h.MutateAsync(HttpMethod.Post,
            $"{CustomersRoot}/{target}/merge", new { mergeCustomerId = source });
        await using (var held = await blocker.BeginTransactionAsync())
        {
            await using var command = new NpgsqlCommand(
                "SELECT id FROM crm.customers WHERE id=@id FOR NO KEY UPDATE", blocker, held);
            command.Parameters.AddWithValue("id", source);
            await command.ExecuteScalarAsync();

            var privacyLock = AdvisoryLocksSql(EfCustomerPrivacyStore.PrivacyAdvisoryLockKey);
            if (mergeFirst)
            {
                merge = MergeAsync();
                var mergePid = 0;
                await WaitUntilAsync(async () => (mergePid = await ScalarAsync<int>(h,
                    $"SELECT COALESCE((SELECT pid {privacyLock} AND granted AND {blocker.ProcessID} = ANY(pg_blocking_pids(pid))), 0)")) > 0);
                reconcile = job.RunOnceAsync();
                await WaitUntilAsync(async () => await JobBlockerPidAsync(h) != 0);
                Assert.Equal(mergePid, await JobBlockerPidAsync(h));
            }
            else
            {
                reconcile = job.RunOnceAsync();
                await WaitUntilAsync(async () => await JobBlockerPidAsync(h) == blocker.ProcessID);
                merge = MergeAsync();
                await WaitUntilAsync(async () => await ScalarAsync<long>(h,
                    $"SELECT count(*) {privacyLock} AND NOT granted AND " +
                    $"(SELECT pid {AdvisoryLocksSql(PeriodicJob.AdvisoryLockKey(RecomputeCustomerStats.JobName))} AND granted) = ANY(pg_blocking_pids(pid))") == 1L);
            }

            await held.CommitAsync();
        }

        using var mergeResponse = await merge.WaitAsync(TimeSpan.FromSeconds(20));
        Assert.Equal(HttpStatusCode.OK, mergeResponse.StatusCode);
        Assert.True(await reconcile.WaitAsync(TimeSpan.FromSeconds(20)));
        Assert.Equal(target, await ScalarAsync<Guid>(h, $"SELECT referred_by_customer_id FROM crm.customers WHERE id='{low}'"));
        Assert.Equal(target, await ScalarAsync<Guid>(h, $"SELECT merged_into_customer_id FROM crm.customers WHERE id='{source}'"));
        Assert.Equal(target, await ScalarAsync<Guid>(h, $"SELECT customer_id FROM sales.orders WHERE id='{sourceOrder}'"));
        Assert.Equal(target, await ScalarAsync<Guid>(h, $"SELECT customer_id FROM crm.customer_interests WHERE id='{manualId}' AND source='manual'"));
        Assert.Equal(0L, await ScalarAsync<long>(h, $"SELECT count(*) FROM crm.customer_interests WHERE customer_id='{source}'"));
        Assert.Equal(1_000_000L, await ScalarAsync<long>(h, $"SELECT lifetime_value_vnd FROM crm.customers WHERE id='{low}'"));
        Assert.Equal(2_000_000L, await ScalarAsync<long>(h, $"SELECT lifetime_value_vnd FROM crm.customers WHERE id='{target}'"));
        Assert.Equal(5L, await ScalarAsync<long>(h, $"SELECT count(*) FROM crm.customer_interests WHERE customer_id='{target}' AND source='order' AND score=1"));
        Assert.Equal(1L, await ScalarAsync<long>(h, ReconciliationMarkers));
        Assert.True(await ScalarAsync<long>(h, $"SELECT count(*) FROM platform.audit_logs WHERE actor_type='system' AND entity_type='crm.customers' AND entity_id='{low}'") > 0);
        Assert.True(await ScalarAsync<long>(h, $"SELECT count(*) FROM platform.audit_logs WHERE actor_type='staff' AND entity_type='crm.customers' AND entity_id='{source}'") > 0);
    }

    [Fact]
    public async Task CustomerTimestampOnlySaveWithoutStatsAuthorizationBlocksKeyShare()
    {
        await using var h = await P009Harness.CreateAsync(fixture);
        await h.LoginAsync();
        var customer = await CreateCustomerAsync(h, new { fullName = "Audit lock", phone = "0901777065" });
        await using var scope = h.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        await using var tx = await db.Database.BeginTransactionAsync();
        var row = await db.Set<Customer>().SingleAsync(x => x.Id == customer.Id);
        row.UpdatedAt = row.UpdatedAt.AddSeconds(1);
        await db.SaveChangesAsync();

        Assert.False(await CanTakeCustomerKeyShareAsync(h.OwnerConnection, row.Id));
        await tx.RollbackAsync();
    }

    [Fact]
    public async Task ManualInterestAddressAndConsentKeepStrongCustomerAuditLock()
    {
        await using var h = await P009Harness.CreateAsync(fixture);
        await SeedAdminLocationsAsync(h);
        await h.LoginAsync();
        var customer = await CreateCustomerAsync(h, new { fullName = "CRM audit lock", phone = "0901777066" });
        var path = $"{CustomersRoot}/{customer.Id}";

        using var create = await AssertCustomerAuditWaitsForKeyShareAsync(h, customer.Id,
            () => h.MutateAsync(HttpMethod.Post, $"{path}/interests", new { interestType = "price_band", priceBand = "over_10m" }));
        Assert.Equal(HttpStatusCode.Created, create.StatusCode);
        var interest = (await create.Content.ReadFromJsonAsync<CustomerInterestView>(WebJson))!;

        using var delete = await AssertCustomerAuditWaitsForKeyShareAsync(h, customer.Id,
            () => SendDeleteWithCsrfAsync(h.Client, $"{path}/interests/{interest.Id}"));
        Assert.Equal(HttpStatusCode.NoContent, delete.StatusCode);

        using var address = await AssertCustomerAuditWaitsForKeyShareAsync(h, customer.Id,
            () => h.MutateAsync(HttpMethod.Post, $"{path}/addresses", new
            {
                receiverName = "Test receiver",
                receiverPhone = "0901777069",
                provinceCode = "79",
                wardNameText = "Phuong 1",
                addressLine = "1 Test Street"
            }));
        Assert.Equal(HttpStatusCode.Created, address.StatusCode);

        using var consent = await AssertCustomerAuditWaitsForKeyShareAsync(h, customer.Id,
            () => h.MutateAsync(HttpMethod.Put, $"{path}/consents", new
            {
                channel = "zalo_personal",
                purpose = "marketing_new_products",
                status = "granted",
                evidence = "Consent audit test"
            }));
        Assert.Equal(HttpStatusCode.OK, consent.StatusCode);
    }

    [Fact]
    public async Task CustomerStatsAuditAuthorizationIsPerSaveAndPerEntity()
    {
        await using var h = await P009Harness.CreateAsync(fixture);
        await h.LoginAsync();
        var customer = await CreateCustomerAsync(h, new { fullName = "Stats audit lock", phone = "0901777067" });
        var other = await CreateCustomerAsync(h, new { fullName = "Other audit lock", phone = "0901777068" });
        await using var scope = h.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var row = await db.Set<Customer>().SingleAsync(x => x.Id == customer.Id);
        var otherRow = await db.Set<Customer>().SingleAsync(x => x.Id == other.Id);

        await using (var tx = await db.Database.BeginTransactionAsync())
        {
            // An interest-only repair still needs to touch the customer before writing interests.
            row.UpdatedAt = row.UpdatedAt.AddSeconds(1);
            await db.SaveCustomerStatsAsync(row, CancellationToken.None);
            Assert.True(await CanTakeCustomerKeyShareAsync(h.OwnerConnection, row.Id));

            row.DeliveredOrdersCount = 1;
            otherRow.UpdatedAt = otherRow.UpdatedAt.AddSeconds(1);
            await db.SaveCustomerStatsAsync(row, CancellationToken.None);
            Assert.True(await CanTakeCustomerKeyShareAsync(h.OwnerConnection, row.Id));
            Assert.False(await CanTakeCustomerKeyShareAsync(h.OwnerConnection, otherRow.Id));

            // Same entity and transaction, but this SaveChanges is outside the opt-in.
            row.UpdatedAt = row.UpdatedAt.AddSeconds(1);
            await db.SaveChangesAsync();
            Assert.False(await CanTakeCustomerKeyShareAsync(h.OwnerConnection, row.Id));
            await tx.CommitAsync();
        }

        await using (var tx = await db.Database.BeginTransactionAsync())
        {
            row.DeliveredOrdersCount = 2;
            row.FullName = "Mixed audit lock";
            await db.SaveCustomerStatsAsync(row, CancellationToken.None);
            Assert.False(await CanTakeCustomerKeyShareAsync(h.OwnerConnection, row.Id));
            await tx.CommitAsync();
        }

        // Advance xmin outside this context, then force a real failed authorized write.
        await h.ExecuteAsync($"UPDATE crm.customers SET updated_at=updated_at+interval '1 second' WHERE id='{row.Id}'");
        await using (var tx = await db.Database.BeginTransactionAsync())
        {
            row.DeliveredOrdersCount = 3;
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => db.SaveCustomerStatsAsync(row, CancellationToken.None));
            await tx.RollbackAsync();
        }

        db.ChangeTracker.Clear();
        db.Attach(row);
        await db.Entry(row).ReloadAsync();
        await using (var tx = await db.Database.BeginTransactionAsync())
        {
            Assert.Equal(2, row.DeliveredOrdersCount);
            row.UpdatedAt = row.UpdatedAt.AddSeconds(1);
            await db.SaveChangesAsync();
            Assert.False(await CanTakeCustomerKeyShareAsync(h.OwnerConnection, row.Id));
            await tx.CommitAsync();
        }

        var options = new DbContextOptionsBuilder<AppDbContext>().UseNpgsql(h.OwnerConnection)
            .AddInterceptors(new AuditSaveChangesInterceptor(new ManualTimeClock(DateTimeOffset.UnixEpoch),
                new SystemAuditContext())).Options;
        await using var ownerDb = new AppDbContext(options);
        var deleted = await ownerDb.Set<Customer>().SingleAsync(x => x.Id == customer.Id);
        await using var deleteTx = await ownerDb.Database.BeginTransactionAsync();
        ownerDb.Remove(deleted);
        await AssertCustomerAuditWaitsForKeyShareAsync(h, deleted.Id, async () =>
        {
            await ownerDb.SaveCustomerStatsAsync(deleted, CancellationToken.None);
            return true;
        }, h.OwnerConnection);
        await deleteTx.RollbackAsync();
    }

    private static async Task<T> AssertCustomerAuditWaitsForKeyShareAsync<T>(
        P009Harness h, Guid customerId, Func<Task<T>> mutate, string? observerConnection = null)
    {
        await using var connection = new NpgsqlConnection(h.OwnerConnection);
        await connection.OpenAsync();
        await using var tx = await connection.BeginTransactionAsync();
        await using var command = new NpgsqlCommand("SELECT id FROM crm.customers WHERE id=@id FOR KEY SHARE", connection, tx);
        command.Parameters.AddWithValue("id", customerId);
        Assert.Equal(customerId, (Guid)(await command.ExecuteScalarAsync())!);
        // Read query text as the same DB role as the audited write.
        await using var observer = new NpgsqlConnection(observerConnection ?? h.RuntimeConnection);
        await observer.OpenAsync();
        await using var blocked = new NpgsqlCommand("""
            SELECT EXISTS (SELECT 1 FROM pg_stat_activity
                WHERE @pid = ANY(pg_blocking_pids(pid))
                  AND query LIKE 'SELECT 1 FROM "crm"."customers"%FOR UPDATE')
            """, observer);
        blocked.Parameters.AddWithValue("pid", connection.ProcessID);

        var mutation = mutate();
        var auditBlocked = false;
        try
        {
            await WaitUntilAsync(async () => mutation.IsCompleted || (auditBlocked = (bool)(await blocked.ExecuteScalarAsync())!));
        }
        finally
        {
            await tx.RollbackAsync();
        }

        var response = await mutation.WaitAsync(TimeSpan.FromSeconds(20));
        if (!auditBlocked)
        {
            if (response is IDisposable disposable)
                disposable.Dispose();
            Assert.Fail("The customer audit did not wait for the held KEY SHARE lock.");
        }
        return response;
    }

    private static async Task<bool> CanTakeCustomerKeyShareAsync(string connectionString, Guid customerId)
    {
        await using var connection = new NpgsqlConnection(connectionString);
        await connection.OpenAsync();
        await using var tx = await connection.BeginTransactionAsync();
        // Bound waits while PostgreSQL follows an updated tuple, as well as the initial NOWAIT check.
        await using var timeout = new NpgsqlCommand("SET LOCAL lock_timeout = '1s'", connection, tx);
        await timeout.ExecuteNonQueryAsync();
        await using var command = new NpgsqlCommand(
            "SELECT id FROM crm.customers WHERE id=@id FOR KEY SHARE NOWAIT", connection, tx);
        command.Parameters.AddWithValue("id", customerId);
        try
        {
            Assert.Equal(customerId, (Guid)(await command.ExecuteScalarAsync())!);
            return true;
        }
        catch (PostgresException ex) when (ex.SqlState == PostgresErrorCodes.LockNotAvailable)
        {
            return false;
        }
    }

    [Fact]
    public async Task ReconciliationAndReferrerPatchShareForeignKeyLockAndPreserveXminAndAudit()
    {
        var clock = new ManualTimeClock(new(2026, 11, 27, 19, 0, 0, TimeSpan.Zero));
        await using var h = await P009Harness.CreateAsync(fixture);
        await SeedAdminLocationsAsync(h);
        await h.LoginAsync();
        var customers = new[]
        {
            await CreateCustomerAsync(h, new { fullName = "Referrer A", phone = "0901777063" }),
            await CreateCustomerAsync(h, new { fullName = "Referrer B", phone = "0901777064" })
        }.OrderBy(x => x.Id).ToArray();
        var low = customers[0].Id;
        var high = customers[1].Id;
        const long patchBarrier = 2_110_202;
        await h.ExecuteAsync($"""
            UPDATE crm.customers SET delivered_orders_count=99,lifetime_value_vnd=123 WHERE id IN ('{low}','{high}');
            CREATE FUNCTION crm.test_p211_pause_referrer_patch() RETURNS trigger LANGUAGE plpgsql AS $body$
            BEGIN
                PERFORM pg_catalog.pg_advisory_xact_lock({patchBarrier}::bigint);
                RETURN NEW;
            END;
            $body$;
            CREATE TRIGGER test_p211_referrer_patch BEFORE UPDATE OF referred_by_customer_id ON crm.customers
                FOR EACH ROW WHEN (OLD.id = '{high}' AND OLD.referred_by_customer_id IS DISTINCT FROM NEW.referred_by_customer_id)
                EXECUTE FUNCTION crm.test_p211_pause_referrer_patch();
            """);
        var highBefore = (await h.Client.GetFromJsonAsync<CustomerDetailView>($"{CustomersRoot}/{high}", WebJson))!;
        using var manualResponse = await h.MutateAsync(HttpMethod.Post, $"{CustomersRoot}/{low}/interests",
            new { interestType = "price_band", priceBand = "over_10m" });
        Assert.Equal(HttpStatusCode.Created, manualResponse.StatusCode);
        var manualId = (await manualResponse.Content.ReadFromJsonAsync<CustomerInterestView>(WebJson))!.Id;

        using var job = CreateReconciliationJob(h, clock);
        await using var blocker = new NpgsqlConnection(h.OwnerConnection);
        await blocker.OpenAsync();
        Task<HttpResponseMessage> patch;
        Task<bool> reconcile;
        await using (var held = await blocker.BeginTransactionAsync())
        {
            await using var command = new NpgsqlCommand("SELECT pg_catalog.pg_advisory_xact_lock(@key)", blocker, held);
            command.Parameters.AddWithValue("key", patchBarrier);
            await command.ExecuteNonQueryAsync();
            patch = h.MutateAsync(HttpMethod.Patch, $"{CustomersRoot}/{high}",
                new { rowVersion = highBefore.RowVersion, referredByCustomerId = low });
            var patchPid = 0;
            await WaitUntilAsync(async () => (patchPid = await ScalarAsync<int>(h,
                $"SELECT COALESCE((SELECT pid {AdvisoryLocksSql(patchBarrier)} AND NOT granted AND {blocker.ProcessID} = ANY(pg_blocking_pids(pid))), 0)")) > 0);
            reconcile = job.RunOnceAsync();
            await WaitUntilAsync(async () => await JobBlockerPidAsync(h) == patchPid);
            await held.CommitAsync();
        }

        using var patchResponse = await patch.WaitAsync(TimeSpan.FromSeconds(20));
        Assert.Equal(HttpStatusCode.OK, patchResponse.StatusCode);
        var patched = (await patchResponse.Content.ReadFromJsonAsync<CustomerDetailView>(WebJson))!;
        Assert.NotEqual(highBefore.RowVersion, patched.RowVersion);
        // PATCH advanced B's xmin while the job waited. The existing optimistic write check rolls back the whole job.
        await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => reconcile.WaitAsync(TimeSpan.FromSeconds(20)));
        Assert.Equal(0L, await ScalarAsync<long>(h, ReconciliationMarkers));
        Assert.Equal(2L, await ScalarAsync<long>(h, $"SELECT count(*) FROM crm.customers WHERE id IN ('{low}','{high}') AND delivered_orders_count=99"));
        Assert.Equal(0L, await ScalarAsync<long>(h, $"SELECT count(*) FROM platform.audit_logs WHERE actor_type='system' AND entity_type='crm.customers' AND entity_id IN ('{low}','{high}')"));

        Assert.True(await job.RunOnceAsync());
        Assert.Equal(1L, await ScalarAsync<long>(h, ReconciliationMarkers));
        Assert.Equal(low, await ScalarAsync<Guid>(h, $"SELECT referred_by_customer_id FROM crm.customers WHERE id='{high}'"));
        Assert.Equal(2L, await ScalarAsync<long>(h, $"SELECT count(*) FROM crm.customers WHERE id IN ('{low}','{high}') AND delivered_orders_count=0 AND lifetime_value_vnd=0"));
        Assert.Equal(1L, await ScalarAsync<long>(h, $"SELECT count(*) FROM crm.customer_interests WHERE id='{manualId}' AND source='manual'"));
        Assert.Equal(1L, await ScalarAsync<long>(h, $$"""
            SELECT count(*) FROM platform.audit_logs WHERE actor_type='staff' AND entity_type='crm.customers' AND entity_id='{{high}}'
              AND changes #> '{referred_by_customer_id,before}' = 'null'::jsonb
              AND changes #>> '{referred_by_customer_id,after}' = '{{low}}'
            """));
        Assert.Equal(2L, await ScalarAsync<long>(h, $$"""
            SELECT count(*) FROM platform.audit_logs WHERE actor_type='system' AND entity_type='crm.customers' AND entity_id IN ('{{low}}','{{high}}')
              AND changes #>> '{delivered_orders_count,before}' = '99' AND changes #>> '{delivered_orders_count,after}' = '0'
              AND changes #>> '{lifetime_value_vnd,before}' = '123' AND changes #>> '{lifetime_value_vnd,after}' = '0'
            """));
    }

    [Fact]
    public async Task MergeOutboxAndNightlyJobShareDeliveredRefundAndReturnSemantics()
    {
        var clock = new ManualTimeClock(new(2026, 11, 27, 19, 0, 0, TimeSpan.Zero));
        await using var h = await P009Harness.CreateAsync(fixture);
        await SeedAdminLocationsAsync(h);
        await h.LoginAsync();
        var cat = await SeedFullCatalogFixtureAsync(h, "i08", 1_000_000L, 2_000_000L);
        var source = await CreateCustomerAsync(h, new { fullName = "Test source", phone = "0901777071" });
        var target = await CreateCustomerAsync(h, new { fullName = "Test target", phone = "0901777072" });
        using var manualResponse = await h.MutateAsync(HttpMethod.Post, $"{CustomersRoot}/{source.Id}/interests",
            new { interestType = "price_band", priceBand = "over_10m" });
        Assert.Equal(HttpStatusCode.Created, manualResponse.StatusCode);
        var manualId = (await manualResponse.Content.ReadFromJsonAsync<CustomerInterestView>(WebJson))!.Id;

        Task<Guid> SeedAsync(int suffix, long price) => SeedPaidDeliveredOrderAsync(
            h, source.Id, cat.ProductId, cat.Variant1Id, cat.Variant1Sku, price, $"TP261120SQ{suffix:D2}");
        var backfill = await SeedAsync(71, 1_000_000L);
        var partial = await SeedAsync(72, 2_000_000L);
        var full = await SeedAsync(73, 2_000_000L);
        var adjustment = await SeedAsync(74, 3_000_000L);
        var replacement = await SeedAsync(75, 6_000_000L);
        var zero = await SeedAsync(76, 1_000_000L);
        await h.ExecuteAsync($"""
            UPDATE sales.orders SET is_backfilled=true WHERE id='{backfill}';
            UPDATE sales.order_lines SET quantity=2, list_price_vnd=1000000, unit_price_vnd=1000000, returned_quantity=1 WHERE order_id='{partial}';
            DELETE FROM sales.payments WHERE order_id='{zero}';
            UPDATE sales.orders SET subtotal_vnd=0,total_vnd=0 WHERE id='{zero}';
            UPDATE sales.order_lines SET unit_price_vnd=0,line_total_vnd=0 WHERE order_id='{zero}';
            """);

        var partialReturn = await SeedResolvedReturnAsync(h, partial, "DT-261121-072", "refund");
        var fullReturn = await SeedResolvedReturnAsync(h, full, "DT-261121-073", "refund");
        await SeedResolvedReturnAsync(h, replacement, "DT-261121-075", "replacement");
        await SeedResolvedReturnAsync(h, zero, "DT-261121-076", "refund");
        await h.ExecuteAsync($"""
            INSERT INTO sales.refunds(id,order_id,return_request_id,kind,amount_vnd,method,reason,refunded_at,created_by) VALUES
              ('{Guid.CreateVersion7()}','{partial}','{partialReturn}','return',1000000,'cash','test',now(),'{h.OwnerId}'),
              ('{Guid.CreateVersion7()}','{full}','{fullReturn}','return',2000000,'cash','test',now(),'{h.OwnerId}'),
              ('{Guid.CreateVersion7()}','{adjustment}',NULL,'adjustment',300000,'cash','test',now(),'{h.OwnerId}'),
              ('{Guid.CreateVersion7()}','{adjustment}',NULL,'overpayment',800000,'cash','test',now(),'{h.OwnerId}');
            """);

        await using (var scope = h.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            await using var tx = await db.Database.BeginTransactionAsync();
            scope.ServiceProvider.GetRequiredService<ICustomerStatsRecomputeOutbox>().EnqueueForOrder(
                zero, source.Id, CustomerStatsRecomputeReasonCodes.ReturnResolved);
            await db.SaveChangesAsync();
            await tx.CommitAsync();
        }

        using var merge = await h.MutateAsync(HttpMethod.Post, $"{CustomersRoot}/{target.Id}/merge", new { mergeCustomerId = source.Id });
        Assert.Equal(HttpStatusCode.OK, merge.StatusCode);
        var merged = (await merge.Content.ReadFromJsonAsync<CustomerDetailView>(WebJson))!;
        Assert.Equal(4, merged.Stats.DeliveredOrdersCount);
        Assert.Equal(10_700_000L, merged.Stats.LifetimeValueVnd);
        Assert.Contains(merged.Interests, x => x.Id == manualId && x.Source == CustomerRules.InterestSourceManual);

        await h.ExecuteAsync($"UPDATE crm.customers SET delivered_orders_count=99,lifetime_value_vnd=1 WHERE id='{target.Id}'");
        await DrainOutboxAsync(h);
        var afterOutbox = (await h.Client.GetFromJsonAsync<CustomerDetailView>($"{CustomersRoot}/{target.Id}", WebJson))!;
        Assert.Equal(merged.Stats, afterOutbox.Stats);
        Assert.Equal(4, afterOutbox.Interests.Single(x => x.Source == "order" && x.RefId == cat.MaterialId).Score);
        Assert.Equal(2, afterOutbox.Interests.Single(x => x.Source == "order" && x.PriceBand == "1m_3m").Score);
        Assert.Equal(2, afterOutbox.Interests.Single(x => x.Source == "order" && x.PriceBand == "3m_10m").Score);
        Assert.DoesNotContain(afterOutbox.Interests, x => x.Source == "order" && x.PriceBand == "under_1m");

        await h.ExecuteAsync($"""
            UPDATE crm.customers SET lifetime_value_vnd=1 WHERE id='{target.Id}';
            UPDATE crm.customer_interests SET score=99 WHERE customer_id='{target.Id}' AND source='order';
            """);
        using var job = CreateReconciliationJob(h, clock);
        Assert.True(await job.RunOnceAsync());
        var repaired = (await h.Client.GetFromJsonAsync<CustomerDetailView>($"{CustomersRoot}/{target.Id}", WebJson))!;
        Assert.Equal(afterOutbox.Stats, repaired.Stats);
        Assert.Equal(afterOutbox.Interests.Select(x => (x.Id, x.Score)).OrderBy(x => x.Id),
            repaired.Interests.Select(x => (x.Id, x.Score)).OrderBy(x => x.Id));
        Assert.Contains(repaired.Interests, x => x.Id == manualId && x.Source == CustomerRules.InterestSourceManual);

        using var erase = await h.MutateAsync(HttpMethod.Post, $"{CustomersRoot}/{target.Id}/erase",
            new { reason = "Test shared query erase", requestChannel = "phone" });
        Assert.Equal(HttpStatusCode.OK, erase.StatusCode);
        await InsertPendingOutboxAsync(h, CustomerStatsRecomputeMessage.MessageType,
            CustomerStatsRecomputeMessage.Serialize(new(zero, source.Id, CustomerStatsRecomputeReasonCodes.ReturnResolved)),
            DateTime.UnixEpoch);
        await DrainOutboxAsync(h);
        clock.Advance(TimeSpan.FromDays(1));
        Assert.True(await job.RunOnceAsync());
        Assert.Equal(0L, await ScalarAsync<long>(h, $"SELECT count(*) FROM crm.customer_interests WHERE customer_id IN ('{target.Id}','{source.Id}')"));
    }

    // I05: POST/DELETE /api/v1/admin/customers/{id}/interests[/{iid}] full HTTP, RBAC, CSRF, validation, conflict, no-store & audit matrix (C3 = A)
    [Fact]
    public async Task BrCrm08ManualCustomerInterestsEndpointsEnforceValidationConflictImmutabilityRbacCsrfNoStoreAndAudit()
    {
        await using var h = await P009Harness.CreateAsync(fixture);
        await h.LoginAsync();

        var cat = await SeedFullCatalogFixtureAsync(h, "i05", variant1PriceVnd: 1_500_000L, variant2PriceVnd: 5_000_000L);
        var salesEmail = await CreateStaffAsync(h, "sales");
        var contentEmail = await CreateStaffAsync(h, "content");

        var customer = await CreateCustomerAsync(h, new { fullName = "Khách Sở Thích Thủ Công", phone = "0901777031" });
        var otherCustomer = await CreateCustomerAsync(h, new { fullName = "Khách Khác IDOR", phone = "0901777032" });
        var erasedCustomer = await CreateCustomerAsync(h, new { fullName = "Khách Xóa C3", phone = "0901777033" });
        var mergedCustomer = await CreateCustomerAsync(h, new { fullName = "Khách Gộp C3", phone = "0901777034" });

        // Pre-seed a source='order' interest on customer for (material, cat.MaterialId) to test coexistence + DELETE immutability!
        var orderInterestId = Guid.CreateVersion7();
        await h.ExecuteAsync($"""
INSERT INTO crm.customer_interests(id,customer_id,interest_type,ref_id,price_band,source,score) VALUES
 ('{orderInterestId}','{customer.Id}','material','{cat.MaterialId}',NULL,'order',3);
UPDATE crm.customers SET contact_status='erased', erased_at=now(), full_name='[Đã xóa]', phone_e164=NULL, zalo_name=NULL, search_text='' WHERE id='{erasedCustomer.Id}';
UPDATE crm.customers SET merged_into_customer_id='{otherCustomer.Id}', phone_e164=NULL WHERE id='{mergedCustomer.Id}';
""");

        // 1. Unauthenticated -> 401; content (lacks customers.write) -> 403; sales missing CSRF -> 400.
        using (var anonClient = h.Factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new("https://localhost"), AllowAutoRedirect = false }))
        {
            using var unauthPost = await anonClient.PostAsJsonAsync($"{CustomersRoot}/{customer.Id}/interests", new { interestType = "price_band", priceBand = "under_1m" });
            Assert.Equal(HttpStatusCode.Unauthorized, unauthPost.StatusCode);

            using var unauthDel = await anonClient.DeleteAsync($"{CustomersRoot}/{customer.Id}/interests/{orderInterestId}");
            Assert.Equal(HttpStatusCode.Unauthorized, unauthDel.StatusCode);
        }

        await h.LoginAsync(contentEmail, StaffNewPassword);
        using (var contentPost = await h.MutateAsync(HttpMethod.Post, $"{CustomersRoot}/{customer.Id}/interests", new { interestType = "price_band", priceBand = "under_1m" }))
            Assert.Equal(HttpStatusCode.Forbidden, contentPost.StatusCode);
        using (var contentDel = await SendDeleteWithCsrfAsync(h.Client, $"{CustomersRoot}/{customer.Id}/interests/{orderInterestId}"))
            Assert.Equal(HttpStatusCode.Forbidden, contentDel.StatusCode);

        // Login as sales (has customers.write).
        await h.LoginAsync(salesEmail, StaffNewPassword);
        using (var noCsrf = new HttpRequestMessage(HttpMethod.Post, $"{CustomersRoot}/{customer.Id}/interests")
        {
            Content = JsonContent.Create(new { interestType = "price_band", priceBand = "under_1m" })
        })
        using (var noCsrfResp = await h.Client.SendAsync(noCsrf))
            await AssertProblemAsync(noCsrfResp, HttpStatusCode.BadRequest, "csrf_invalid");

        // 2. Happy path for ALL 5 interest types (including material that ALREADY has source='order' -> coexistence allowed!).
        var createdIds = new List<Guid>();
        foreach (var (payload, expectedType, expectedRef, expectedBand) in new (object Payload, string Type, Guid? Ref, string? Band)[]
        {
            (new { interestType = "material", refId = cat.MaterialId, priceBand = (string?)null }, "material", cat.MaterialId, null),
            (new { interestType = "artisan", refId = cat.ArtisanId, priceBand = (string?)null }, "artisan", cat.ArtisanId, null),
            (new { interestType = "product_type", refId = cat.ProductTypeId, priceBand = (string?)null }, "product_type", cat.ProductTypeId, null),
            (new { interestType = "category", refId = cat.CategoryId, priceBand = (string?)null }, "category", cat.CategoryId, null),
            (new { interestType = "price_band", priceBand = "3m_10m" }, "price_band", null, "3m_10m")
        })
        {
            using var resp = await h.MutateAsync(HttpMethod.Post, $"{CustomersRoot}/{customer.Id}/interests", payload);
            Assert.Equal(HttpStatusCode.Created, resp.StatusCode);
            Assert.Equal("no-store", resp.Headers.CacheControl?.ToString());
            using var responseBody = JsonDocument.Parse(await resp.Content.ReadAsStringAsync());
            Assert.Equal(expectedBand is null ? JsonValueKind.Null : JsonValueKind.String,
                responseBody.RootElement.GetProperty("priceBand").ValueKind);
            var view = responseBody.RootElement.Deserialize<CustomerInterestView>(WebJson)!;
            Assert.Equal($"{CustomersRoot}/{customer.Id}/interests/{view.Id}", resp.Headers.Location?.ToString());
            Assert.Equal(expectedType, view.InterestType);
            Assert.Equal(expectedRef, view.RefId);
            Assert.Equal(expectedBand, view.PriceBand);
            Assert.Equal(CustomerRules.InterestSourceManual, view.Source);
            Assert.Equal(1, view.Score);
            createdIds.Add(view.Id);
        }

        // Duplicate manual material AND duplicate manual price_band -> 409 interest_already_exists!
        using (var dupMat = await h.MutateAsync(HttpMethod.Post, $"{CustomersRoot}/{customer.Id}/interests", new { interestType = "material", refId = cat.MaterialId }))
            await AssertProblemAsync(dupMat, HttpStatusCode.Conflict, "interest_already_exists");
        using (var dupBand = await h.MutateAsync(HttpMethod.Post, $"{CustomersRoot}/{customer.Id}/interests", new { interestType = "price_band", priceBand = "3m_10m" }))
            await AssertProblemAsync(dupBand, HttpStatusCode.Conflict, "interest_already_exists");

        // 3. Validation (400), strict JSON (400), non-JSON (415), non-existent catalog ref (400), 404/409 customer states.
        using (var missingRef = await h.MutateAsync(HttpMethod.Post, $"{CustomersRoot}/{customer.Id}/interests", new { interestType = "material", refId = Guid.CreateVersion7() }))
        {
            var problem = await AssertProblemAsync(missingRef, HttpStatusCode.BadRequest, "validation_failed");
            Assert.Contains("interest_reference_not_found", problem.GetProperty("errors").GetProperty("refId").EnumerateArray().Select(x => x.GetString()));
        }
        using (var badShape1 = await h.MutateAsync(HttpMethod.Post, $"{CustomersRoot}/{customer.Id}/interests", new { interestType = "price_band", refId = cat.MaterialId, priceBand = "under_1m" }))
            await AssertProblemAsync(badShape1, HttpStatusCode.BadRequest, "validation_failed");
        using (var badShape2 = await h.MutateAsync(HttpMethod.Post, $"{CustomersRoot}/{customer.Id}/interests", new { interestType = "material", priceBand = "under_1m" }))
            await AssertProblemAsync(badShape2, HttpStatusCode.BadRequest, "validation_failed");
        using (var nullBand = await h.MutateAsync(HttpMethod.Post, $"{CustomersRoot}/{customer.Id}/interests", new { interestType = "price_band", priceBand = (string?)null }))
            await AssertProblemAsync(nullBand, HttpStatusCode.BadRequest, "validation_failed");
        using (var unknownProp = await PostRawJsonAsync(h.Client, $"{CustomersRoot}/{customer.Id}/interests",
            """{"interestType":"price_band","priceBand":"under_1m","extra":"nope"}"""))
            await AssertProblemAsync(unknownProp, HttpStatusCode.BadRequest, "validation_failed");
        using (var dupKey = await PostRawJsonAsync(h.Client, $"{CustomersRoot}/{customer.Id}/interests",
            """{"interestType":"price_band","interestType":"price_band","priceBand":"under_1m"}"""))
            await AssertProblemAsync(dupKey, HttpStatusCode.BadRequest, "validation_failed");
        using (var nonJsonReq = new HttpRequestMessage(HttpMethod.Post, $"{CustomersRoot}/{customer.Id}/interests")
        {
            Content = new StringContent("plain", Encoding.UTF8, "text/plain")
        })
        {
            nonJsonReq.Headers.Add("X-CSRF-TOKEN", await GetCsrfTokenAsync(h.Client));
            using var nonJsonResp = await h.Client.SendAsync(nonJsonReq);
            await AssertProblemAsync(nonJsonResp, HttpStatusCode.UnsupportedMediaType, "unsupported_media_type");
        }

        using (var missingCust = await h.MutateAsync(HttpMethod.Post, $"{CustomersRoot}/{Guid.CreateVersion7()}/interests", new { interestType = "price_band", priceBand = "under_1m" }))
            await AssertProblemAsync(missingCust, HttpStatusCode.NotFound, "not_found");
        using (var erasedPost = await h.MutateAsync(HttpMethod.Post, $"{CustomersRoot}/{erasedCustomer.Id}/interests", new { interestType = "price_band", priceBand = "under_1m" }))
            await AssertProblemAsync(erasedPost, HttpStatusCode.Conflict, "customer_erased");
        using (var mergedPost = await h.MutateAsync(HttpMethod.Post, $"{CustomersRoot}/{mergedCustomer.Id}/interests", new { interestType = "price_band", priceBand = "under_1m" }))
        {
            var mergedProblem = await AssertProblemAsync(mergedPost, HttpStatusCode.Conflict, "customer_merged");
            Assert.Equal(otherCustomer.Id, mergedProblem.GetProperty("data").GetProperty("mergedIntoCustomerId").GetGuid());
        }
        using (var stalePost = await h.MutateAsync(HttpMethod.Post, $"{CustomersRoot}/{customer.Id}/interests", new
        {
            interestType = "price_band",
            priceBand = "under_1m",
            rowVersion = customer.RowVersion
        }))
            await AssertProblemAsync(stalePost, HttpStatusCode.Conflict, "concurrency_conflict");

        // 4. DELETE tests: order interest immutable (409), cross-customer IDOR (404), erased/merged (409), stale rv (409), manual delete (204 + no-store).
        using (var delOrder = await SendDeleteWithCsrfAsync(h.Client, $"{CustomersRoot}/{customer.Id}/interests/{orderInterestId}"))
            await AssertProblemAsync(delOrder, HttpStatusCode.Conflict, "order_interest_immutable");
        using (var delIdor = await SendDeleteWithCsrfAsync(h.Client, $"{CustomersRoot}/{otherCustomer.Id}/interests/{createdIds[0]}"))
            await AssertProblemAsync(delIdor, HttpStatusCode.NotFound, "not_found");
        using (var delErased = await SendDeleteWithCsrfAsync(h.Client, $"{CustomersRoot}/{erasedCustomer.Id}/interests/{createdIds[0]}"))
            await AssertProblemAsync(delErased, HttpStatusCode.Conflict, "customer_erased");
        using (var delMerged = await SendDeleteWithCsrfAsync(h.Client, $"{CustomersRoot}/{mergedCustomer.Id}/interests/{createdIds[0]}"))
            await AssertProblemAsync(delMerged, HttpStatusCode.Conflict, "customer_merged");
        using (var delStale = await h.MutateAsync(HttpMethod.Delete, $"{CustomersRoot}/{customer.Id}/interests/{createdIds[0]}", new { rowVersion = customer.RowVersion }))
            await AssertProblemAsync(delStale, HttpStatusCode.Conflict, "concurrency_conflict");

        // Delete with empty body (no Content-Type) -> 204 NoContent + Cache-Control: no-store.
        using (var delManualEmpty = await SendDeleteWithCsrfAsync(h.Client, $"{CustomersRoot}/{customer.Id}/interests/{createdIds[0]}"))
        {
            Assert.Equal(HttpStatusCode.NoContent, delManualEmpty.StatusCode);
            Assert.Equal("no-store", delManualEmpty.Headers.CacheControl?.ToString());
        }

        // Delete with current rowVersion JSON body -> 204 NoContent.
        var freshDetail = (await h.Client.GetFromJsonAsync<CustomerDetailView>($"{CustomersRoot}/{customer.Id}", WebJson))!;
        using (var delManualWithRv = await h.MutateAsync(HttpMethod.Delete, $"{CustomersRoot}/{customer.Id}/interests/{createdIds[1]}", new { rowVersion = freshDetail.RowVersion }))
            Assert.Equal(HttpStatusCode.NoContent, delManualWithRv.StatusCode);

        // Order interest row MUST still exist untouched.
        Assert.Equal(1L, await ScalarAsync<long>(h, $"SELECT count(*) FROM crm.customer_interests WHERE id='{orderInterestId}' AND source='order'"));

        // 5. Audit logs for create + delete on crm.customer_interests contain staff actor and ZERO customer PII.
        await using var db = h.OwnerContext();
        var interestAudits = await db.AuditLogs.AsNoTracking()
            .Where(x => x.EntityType == "crm.customer_interests" && (x.EntityId == createdIds[0] || x.EntityId == createdIds[1]))
            .ToArrayAsync();
        Assert.Equal(4, interestAudits.Length); // 2 creates + 2 deletes
        Assert.All(interestAudits, log =>
        {
            Assert.Equal("staff", log.ActorType);
            Assert.NotNull(log.ActorId);
            Assert.DoesNotContain("0901777031", log.Changes, StringComparison.Ordinal);
            Assert.DoesNotContain("Khách Sở Thích", log.Changes, StringComparison.Ordinal);
        });
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task RefundOutboxSucceedsOnFirstAttemptDuringMergeOrErase(bool merge)
    {
        var clock = new ManualTimeClock(new(2026, 11, 24, 6, 0, 0, TimeSpan.Zero));
        await using var h = await P009Harness.CreateAsync(fixture, services =>
        {
            services.RemoveAll<TimeProvider>();
            services.RemoveAll<IClock>();
            services.AddSingleton<TimeProvider>(clock);
            services.AddSingleton<IClock>(clock);
        });
        await clock.SeedLocationsAsync(h);
        await h.LoginAsync();

        var cat = await SeedFullCatalogFixtureAsync(h, "i06", 1_000_000L, 2_000_000L);
        var customer = await CreateCustomerAsync(h, new { fullName = "Race source", phone = "0901778061" });
        var target = merge
            ? await CreateCustomerAsync(h, new { fullName = "Race target", phone = "0901778062" })
            : customer;
        var orderId = await SeedPaidDeliveredOrderAsync(h, customer.Id, cat.ProductId,
            cat.Variant1Id, cat.Variant1Sku, 1_000_000L, "TP261124RA06");
        using var manualResponse = await h.MutateAsync(HttpMethod.Post, $"{CustomersRoot}/{customer.Id}/interests",
            new { interestType = "price_band", priceBand = "over_10m" });
        Assert.Equal(HttpStatusCode.Created, manualResponse.StatusCode);
        var manualId = (await manualResponse.Content.ReadFromJsonAsync<CustomerInterestView>(WebJson))!.Id;

        using var refundClient = h.Factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            BaseAddress = new("https://localhost"),
            AllowAutoRedirect = false
        });
        await LoginClientAsync(refundClient, "owner@example.test", P009Harness.Password);
        var csrfRefund = await GetCsrfTokenAsync(refundClient);
        Task<HttpResponseMessage> RefundAsync(long amount) => PostIdempotentJsonAsync(refundClient,
            $"{OrdersRoot}/{orderId}/refunds", new
            {
                kind = "adjustment",
                amountVnd = amount,
                method = "bank_transfer",
                reason = "Concurrency fixture",
                refundedAt = clock.UtcNow.ToString("O", CultureInfo.InvariantCulture)
            }, Guid.CreateVersion7().ToString("D"), csrfRefund);
        using var initialRefund = await RefundAsync(100_000L);
        Assert.Equal(HttpStatusCode.OK, initialRefund.StatusCode);
        var messageType = CustomerStatsRecomputeMessage.MessageType;
        var firstMessageId = await ScalarAsync<Guid>(h, $"""
            SELECT id FROM platform.outbox_messages WHERE type='{messageType}' AND status='pending'
              AND attempts=0 AND processed_at IS NULL AND last_error IS NULL AND available_at=occurred_at
            """);
        Assert.NotEqual(Guid.Empty, firstMessageId);

        await using var scope = h.Factory.Services.CreateAsyncScope();
        var services = scope.ServiceProvider;
        var db = services.GetRequiredService<AppDbContext>();
        var handlers = services.GetServices<IOutboxHandler>().ToArray();
        var handler = handlers.Single(x => x.MessageType == messageType);
        var probe = new OutboxAttemptProbe(handler, (NpgsqlConnection)db.Database.GetDbConnection());
        var processor = new OutboxBatchProcessor(db, clock, handlers.Select(x => ReferenceEquals(x, handler) ? probe : x),
            services.GetService<IOutboxDeadNotifier>());
        var processing = processor.ProcessAsync(1, CancellationToken.None);
        Task<HttpResponseMessage> privacy;
        int processed;
        try
        {
            var (handledId, handlerPid) = await probe.Applied.Task.WaitAsync(TimeSpan.FromSeconds(20));
            Assert.Equal(firstMessageId, handledId);
            privacy = merge
                ? h.MutateAsync(HttpMethod.Post, $"{CustomersRoot}/{target.Id}/merge", new { mergeCustomerId = customer.Id })
                : h.MutateAsync(HttpMethod.Post, $"{CustomersRoot}/{customer.Id}/erase",
                    new { reason = "Concurrency erase fixture", requestChannel = "phone" });
            var privacyLock = AdvisoryLocksSql(EfCustomerPrivacyStore.PrivacyAdvisoryLockKey);
            await WaitUntilAsync(async () => await ScalarAsync<long>(h,
                $"SELECT count(*) {privacyLock} AND granted AND {handlerPid} = ANY(pg_blocking_pids(pid))") == 1L);
            Assert.False(processing.IsCompleted);
            Assert.False(privacy.IsCompleted);

            // A separate refund can commit while privacy waits on the consumer's CRM row.
            using var concurrentRefund = await RefundAsync(50_000L).WaitAsync(TimeSpan.FromSeconds(20));
            Assert.Equal(HttpStatusCode.OK, concurrentRefund.StatusCode);
            Assert.Equal(2L, await ScalarAsync<long>(h, $"""
                SELECT count(*) FROM platform.outbox_messages WHERE type='{messageType}'
                  AND status='pending' AND attempts=0 AND last_error IS NULL
                """));
        }
        finally
        {
            probe.Release.TrySetResult();
            processed = await processing.WaitAsync(TimeSpan.FromSeconds(20));
        }

        Assert.Equal(1, processed);
        Assert.Equal(1, probe.InvocationCount);
        using var privacyResult = await privacy.WaitAsync(TimeSpan.FromSeconds(20));
        Assert.Equal(HttpStatusCode.OK, privacyResult.StatusCode);
        Assert.Equal(1L, await ScalarAsync<long>(h, $"""
            SELECT count(*) FROM platform.outbox_messages WHERE id='{firstMessageId}' AND status='processed'
              AND attempts=1 AND processed_at IS NOT NULL AND last_error IS NULL AND available_at=occurred_at
            """));
        Assert.Equal(1L, await ScalarAsync<long>(h, $$"""
            SELECT count(*) FROM platform.audit_logs WHERE actor_type='system'
              AND entity_type='crm.customers' AND entity_id='{{customer.Id}}'
              AND changes #>> '{lifetime_value_vnd,before}' = '0' AND changes #>> '{lifetime_value_vnd,after}' = '900000'
            """));
        Assert.Equal(1L, await ScalarAsync<long>(h, $"""
            SELECT count(*) FROM platform.audit_logs WHERE actor_type='staff' AND action='state_change'
              AND entity_type='crm.customers' AND entity_id='{target.Id}' AND changes->>'operation'='{(merge ? "merge" : "erase")}'
            """));

        await using var nextScope = h.Factory.Services.CreateAsyncScope();
        Assert.Equal(1, await nextScope.ServiceProvider.GetRequiredService<OutboxBatchProcessor>().ProcessAsync(1, CancellationToken.None));
        Assert.Equal(2L, await ScalarAsync<long>(h, $"""
            SELECT count(*) FROM platform.outbox_messages WHERE type='{messageType}' AND status='processed'
              AND attempts=1 AND processed_at IS NOT NULL AND last_error IS NULL AND available_at=occurred_at
            """));
        Assert.Equal(2L, await ScalarAsync<long>(h, $"SELECT count(*) FROM platform.outbox_messages WHERE type='{messageType}'"));

        if (merge)
        {
            Assert.Equal(target.Id, await ScalarAsync<Guid>(h, $"SELECT merged_into_customer_id FROM crm.customers WHERE id='{customer.Id}'"));
            Assert.Equal(target.Id, await ScalarAsync<Guid>(h, $"SELECT customer_id FROM sales.orders WHERE id='{orderId}'"));
            var after = (await h.Client.GetFromJsonAsync<CustomerDetailView>($"{CustomersRoot}/{target.Id}", WebJson))!;
            Assert.Equal(1, after.Stats.DeliveredOrdersCount);
            Assert.Equal(850_000L, after.Stats.LifetimeValueVnd);
            Assert.Equal(5, after.Interests.Count(x => x.Source == CustomerRules.InterestSourceOrder && x.Score == 1));
            Assert.Equal(manualId, Assert.Single(after.Interests, x => x.Source == CustomerRules.InterestSourceManual).Id);
        }
        else
        {
            Assert.Equal("erased", await ScalarAsync<string>(h, $"SELECT contact_status FROM crm.customers WHERE id='{customer.Id}'"));
            Assert.Equal(900_000L, await ScalarAsync<long>(h, $"SELECT lifetime_value_vnd FROM crm.customers WHERE id='{customer.Id}'"));
            Assert.Equal(0L, await ScalarAsync<long>(h,
                $"SELECT count(*) FROM platform.audit_logs WHERE actor_type='system' AND entity_type='crm.customers' AND entity_id='{customer.Id}' AND changes->'lifetime_value_vnd'->>'after'='850000'"));
        }

        Assert.Equal(0L, await ScalarAsync<long>(h, $"SELECT count(*) FROM crm.customer_interests WHERE customer_id='{customer.Id}'"));
    }

    private sealed class OutboxAttemptProbe(IOutboxHandler handler, NpgsqlConnection connection) : IOutboxHandler
    {
        public string MessageType => handler.MessageType;
        public TaskCompletionSource<(Guid MessageId, int BackendPid)> Applied { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Release { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public int InvocationCount { get; private set; }

        public async Task HandleAsync(Guid messageId, string payload, CancellationToken cancellationToken)
        {
            InvocationCount++;
            try
            {
                await handler.HandleAsync(messageId, payload, cancellationToken);
            }
            catch (Exception error)
            {
                Applied.TrySetException(error);
                throw;
            }

            // The real handler ran with the processor's transaction. Wait before it can commit.
            Applied.SetResult((messageId, connection.ProcessID));
            await Release.Task.WaitAsync(cancellationToken);
        }
    }

    // ---- Shared helpers ----

    private sealed record FullCatalogFixture(
        Guid ProductTypeId,
        Guid MaterialId,
        Guid ArtisanId,
        Guid CategoryId,
        Guid ProductId,
        Guid Variant1Id,
        string Variant1Sku,
        Guid Variant2Id,
        string Variant2Sku);

    private static int _catalogSeq = 5000;

    private static async Task<FullCatalogFixture> SeedFullCatalogFixtureAsync(
        P009Harness h,
        string suffix,
        long variant1PriceVnd,
        long variant2PriceVnd)
    {
        var productTypeId = Guid.CreateVersion7();
        var materialId = Guid.CreateVersion7();
        var artisanId = Guid.CreateVersion7();
        var categoryId = Guid.CreateVersion7();
        var productId = Guid.CreateVersion7();
        var variant1Id = Guid.CreateVersion7();
        var variant2Id = Guid.CreateVersion7();
        var seq1 = Interlocked.Increment(ref _catalogSeq);
        var seq2 = Interlocked.Increment(ref _catalogSeq);
        var sku1 = $"AM-ZN-{seq1:D4}";
        var sku2 = $"AM-ZN-{seq2:D4}";

        await h.ExecuteAsync($"""
INSERT INTO catalog.product_types(id,code,name)
VALUES ('{productTypeId}','teapot_{suffix}','Ấm trà {suffix}');
INSERT INTO catalog.materials(id,slug,name,kind,status,first_published_at)
VALUES ('{materialId}','chu-ne-{suffix}','Chu Nê {suffix}','clay','published',now());
INSERT INTO catalog.artisans(id,slug,name,status,first_published_at)
VALUES ('{artisanId}','nghe-nhan-{suffix}','Nghệ nhân {suffix}','published',now());
INSERT INTO catalog.categories(id,slug,name,status,first_published_at)
VALUES ('{categoryId}','am-tu-sa-{suffix}','Ấm Tử Sa {suffix}','visible',now());
INSERT INTO catalog.products(id,product_type_id,sku_base,slug,name,primary_category_id,material_id,artisan_id,status,published_at,description_word_count,search_text)
VALUES ('{productId}','{productTypeId}','{sku1}','am-p211-{suffix}','Ấm Tử Sa {suffix}','{categoryId}','{materialId}','{artisanId}','active',now(),200,'am tu sa {suffix}');
INSERT INTO catalog.variants(id,product_id,sku,name,position,status,price_vnd,is_unique_piece,low_stock_threshold) VALUES
 ('{variant1Id}','{productId}','{sku1}','180ml',0,'active',{variant1PriceVnd},false,1),
 ('{variant2Id}','{productId}','{sku2}','320ml',1,'active',{variant2PriceVnd},false,1);
INSERT INTO inventory.stock_levels(variant_id,on_hand,reserved,avg_cost_vnd) VALUES
 ('{variant1Id}',50,0,500000),
 ('{variant2Id}',50,0,2000000);
INSERT INTO inventory.stock_movements(id,variant_id,movement_type,quantity,unit_cost_vnd,on_hand_after,ref_type,actor_type,occurred_at) VALUES
 ('{Guid.CreateVersion7()}','{variant1Id}','opening',50,500000,50,'import','system',now()),
 ('{Guid.CreateVersion7()}','{variant2Id}','opening',50,2000000,50,'import','system',now());
""");

        return new FullCatalogFixture(
            productTypeId, materialId, artisanId, categoryId, productId,
            variant1Id, sku1, variant2Id, sku2);
    }

    private static async Task<Guid> SeedPaidDeliveredOrderAsync(
        P009Harness h,
        Guid customerId,
        Guid productId,
        Guid variantId,
        string sku,
        long unitPriceVnd,
        string orderCode)
    {
        var orderId = Guid.CreateVersion7();
        var lineId = Guid.CreateVersion7();
        await h.ExecuteAsync($"""
INSERT INTO sales.orders(id,code,origin,sales_channel,customer_id,status,payment_method,payment_status,
 contact_name,contact_phone,receiver_name,receiver_phone,province_code,province_name,ward_code,ward_name,address_line,
 subtotal_vnd,discount_vnd,shipping_fee_vnd,total_vnd,acquisition_source,is_first_purchase,placed_at,delivered_at) VALUES
 ('{orderId}','{orderCode}','admin','zalo_personal','{customerId}','delivered','bank_transfer','paid',
  'Khách Race','+84901778000','Người Nhận','+84901778000','79','TP HCM','79001','P1','10 Lê Lợi',
  {unitPriceVnd},0,0,{unitPriceVnd},'direct',true,'2026-11-20T01:00:00Z','2026-11-22T05:00:00Z');
INSERT INTO sales.order_lines(id,order_id,variant_id,product_id,sku,product_name,quantity,list_price_vnd,unit_price_vnd,price_source,line_total_vnd) VALUES
 ('{lineId}','{orderId}','{variantId}','{productId}','{sku}','Ấm Tử Sa',1,{unitPriceVnd},{unitPriceVnd},'list',{unitPriceVnd});
INSERT INTO sales.payments(id,order_id,method,provider,amount_vnd,status,received_at,confirmed_at) VALUES
 ('{Guid.CreateVersion7()}','{orderId}','bank_transfer','manual',{unitPriceVnd},'confirmed','2026-11-20T02:00:00Z','2026-11-20T02:00:00Z');
""");
        return orderId;
    }

    private static async Task DrainOutboxAsync(P009Harness h)
    {
        for (var i = 0; i < 10; i++)
        {
            await using var scope = h.Factory.Services.CreateAsyncScope();
            var processed = await scope.ServiceProvider.GetRequiredService<OutboxBatchProcessor>().ProcessAsync(50, CancellationToken.None);
            if (processed == 0)
            {
                break;
            }
        }
    }

    private static async Task<Guid> SeedResolvedReturnAsync(P009Harness h, Guid orderId, string code, string resolution)
    {
        var id = Guid.CreateVersion7();
        await h.ExecuteAsync($"""
            INSERT INTO sales.return_requests(id,code,order_id,reason,description,status,resolution,requested_at,decided_at,resolved_at,decided_by)
              VALUES ('{id}','{code}','{orderId}','defective','test','resolved','{resolution}',now(),now(),now(),'{h.OwnerId}');
            INSERT INTO sales.return_lines(id,return_request_id,order_line_id,quantity)
              SELECT '{Guid.CreateVersion7()}','{id}',id,1 FROM sales.order_lines WHERE order_id='{orderId}';
            """);
        return id;
    }

    private static async Task InsertPendingOutboxAsync(P009Harness h, string type, string payload, DateTime occurredAtUtc)
    {
        await using var conn = new NpgsqlConnection(h.OwnerConnection);
        await conn.OpenAsync();
        await using var cmd = new NpgsqlCommand(
            """
            INSERT INTO platform.outbox_messages(id, type, payload, occurred_at, available_at, attempts, status)
            VALUES (@id, @type, @payload::jsonb, @ts, @ts, 0, 'pending')
            """, conn);
        cmd.Parameters.AddWithValue("id", Guid.CreateVersion7());
        cmd.Parameters.AddWithValue("type", type);
        cmd.Parameters.AddWithValue("payload", payload);
        cmd.Parameters.AddWithValue("ts", occurredAtUtc);
        await cmd.ExecuteNonQueryAsync();
    }

    private static async Task<HttpResponseMessage> SendDeleteWithCsrfAsync(HttpClient client, string path)
    {
        var token = await GetCsrfTokenAsync(client);
        using var req = new HttpRequestMessage(HttpMethod.Delete, path);
        req.Headers.Add("X-CSRF-TOKEN", token);
        req.Headers.Add("X-Correlation-ID", "4b8f19d0-1a90-4a91-a211-94e162e59f99");
        return await client.SendAsync(req);
    }

    private static async Task WaitUntilAsync(Func<Task<bool>> predicate)
    {
        var deadline = DateTime.UtcNow.AddSeconds(10);
        while (DateTime.UtcNow < deadline)
        {
            if (await predicate())
            {
                return;
            }

            await Task.Delay(50);
        }

        Assert.Fail("Timed out waiting for advisory lock condition.");
    }

    private static RecomputeCustomerStats CreateReconciliationJob(
        P009Harness h, ManualTimeClock clock, Action<DateTimeOffset>? observeDatabaseTime = null)
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(
            new Dictionary<string, string?> { ["ConnectionStrings:Default"] = h.RuntimeConnection }).Build();
        return new RecomputeCustomerStats(h.Factory.Services.GetRequiredService<IServiceScopeFactory>(), config, clock,
            NullLogger<RecomputeCustomerStats>.Instance, databaseTime =>
            {
                observeDatabaseTime?.Invoke(databaseTime);
                return clock.UtcNow;
            });
    }

    private static string AdvisoryLocksSql(long key) => $"""
        FROM pg_catalog.pg_locks WHERE locktype='advisory' AND objsubid=1
          AND database=(SELECT oid FROM pg_catalog.pg_database WHERE datname=current_database())
          AND ((classid::bigint << 32) | objid::bigint) = {key.ToString(CultureInfo.InvariantCulture)}
        """;

    private static Task<int> JobBlockerPidAsync(P009Harness h) => ScalarAsync<int>(h,
        $"SELECT COALESCE((SELECT (pg_blocking_pids(pid))[1] {AdvisoryLocksSql(PeriodicJob.AdvisoryLockKey(RecomputeCustomerStats.JobName))} AND granted), 0)");

    private sealed class ManualTimeClock(DateTimeOffset startUtc) : TimeProvider, IClock
    {
        private readonly object _sync = new();
        private DateTimeOffset _utcNow = startUtc;
        private bool _useSystemTime;

        public DateTimeOffset UtcNow
        {
            get { lock (_sync) { return _useSystemTime ? System.GetUtcNow() : _utcNow; } }
            set { lock (_sync) { _utcNow = value; } }
        }

        public void Advance(TimeSpan delta)
        {
            lock (_sync) { _utcNow = _utcNow.Add(delta); }
        }

        public override DateTimeOffset GetUtcNow() => UtcNow;

        public async Task SeedLocationsAsync(P009Harness harness)
        {
            // The shared harness signs approval with the system clock.
            _useSystemTime = true;
            try
            {
                await SeedAdminLocationsAsync(harness);
            }
            finally
            {
                _useSystemTime = false;
            }
        }
    }
}
