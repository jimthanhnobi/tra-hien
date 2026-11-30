using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Payments;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Orders;
using TeaPremium.Infrastructure.Persistence;
using PersistenceOrder = TeaPremium.Infrastructure.Persistence.Order;
using PersistenceShipment = TeaPremium.Infrastructure.Persistence.Shipment;
using static TeaPremium.IntegrationTests.CustomersApiTests;
using static TeaPremium.IntegrationTests.OrderConcurrencyTests;
using static TeaPremium.IntegrationTests.PaymentRecordingAndIdempotencyTests;

namespace TeaPremium.IntegrationTests;

public sealed class CodSettlementsApiTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    private sealed class AdjustableClock(DateTimeOffset start) : IClock
    {
        public DateTimeOffset UtcNow { get; set; } = start;
    }

    private sealed record DeliveredCodFixture(
        OrderSummary Order,
        ShipmentDetailView Shipment,
        Guid PaymentId,
        long CodAmountVnd,
        DateTimeOffset DeliveredAt);

    private static async Task<DeliveredCodFixture> CreateDeliveredCodOrderAsync(
        P009Harness app,
        AdjustableClock clock,
        Guid customerId,
        Guid variantId,
        int quantity,
        long shippingFeeVnd,
        string carrierName,
        string trackingCode,
        long? shippingCostVnd,
        long? priorBankDepositVnd = null)
    {
        var order = await CreateAdminOrderAsync(
            app,
            customerId,
            variantId,
            quantity: quantity,
            paymentMethod: OrderPaymentMethod.Cod,
            overrideShippingFeeVnd: shippingFeeVnd,
            confirmNow: true);

        if (priorBankDepositVnd is > 0)
        {
            using var depositResp = await PostIdempotentJsonAsync(
                app.Client,
                $"/api/v1/admin/orders/{order.Id}/payments",
                new
                {
                    method = "bank_transfer",
                    amountVnd = priorBankDepositVnd.Value,
                    receivedAt = clock.UtcNow.ToString("O")
                },
                Guid.CreateVersion7().ToString("D"));
            Assert.Equal(HttpStatusCode.OK, depositResp.StatusCode);
        }

        clock.UtcNow = clock.UtcNow.AddMinutes(1);
        using var shipResp = await app.MutateAsync(
            HttpMethod.Post,
            $"/api/v1/admin/orders/{order.Id}/shipments",
            new
            {
                carrierName,
                trackingCode,
                shippingCostVnd
            });
        Assert.Equal(HttpStatusCode.Created, shipResp.StatusCode);
        var shipment = (await shipResp.Content.ReadFromJsonAsync<ShipmentDetailView>(WebJson))!;

        clock.UtcNow = clock.UtcNow.AddMinutes(5);
        var deliveredAt = clock.UtcNow;
        using var deliverResp = await app.MutateAsync(
            HttpMethod.Post,
            $"/api/v1/admin/shipments/{shipment.Id}/events",
            new
            {
                status = "delivered",
                occurredAt = deliveredAt.ToString("O"),
                note = "Giao thanh cong"
            });
        Assert.Equal(HttpStatusCode.OK, deliverResp.StatusCode);
        var deliveredShipment = (await deliverResp.Content.ReadFromJsonAsync<ShipmentDetailView>(WebJson))!;

        var paymentId = await ScalarAsync<Guid>(
            app,
            $"SELECT id FROM sales.payments WHERE order_id = '{order.Id}' AND method = 'cod' AND status = 'awaiting_settlement'");

        return new DeliveredCodFixture(order, deliveredShipment, paymentId, shipment.CodAmountVnd, deliveredAt);
    }

    // AC-P2-07 & BR-PAY-05 & BR-PAY-06 & BR-FIN-02 & FR-PLT-01
    [Fact]
    public async Task AcP207BrPay05SettleThreeDeliveredCodOrdersWithFeeUpdatesPaymentsOrdersAuditAndBlocksVoid()
    {
        var clock = new AdjustableClock(new(2026, 11, 27, 2, 0, 0, TimeSpan.Zero));
        await using var app = await P009Harness.CreateAsync(fixture, services =>
        {
            services.RemoveAll<IClock>();
            services.AddSingleton<IClock>(clock);
        });
        await app.LoginAsync();

        var (customerId, _, variantId, _) = await SeedProductVariantAndCustomerAsync(
            app, isUniquePiece: false, onHand: 30, priceVnd: 500_000L, suffix: "cod1");

        var d1 = await CreateDeliveredCodOrderAsync(app, clock, customerId, variantId, quantity: 1, shippingFeeVnd: 30_000L, "GHN", "GHN-AC-01", 25_000L);
        var d2 = await CreateDeliveredCodOrderAsync(app, clock, customerId, variantId, quantity: 2, shippingFeeVnd: 0L, "GHN", "GHN-AC-02", 28_000L);
        var d3 = await CreateDeliveredCodOrderAsync(app, clock, customerId, variantId, quantity: 3, shippingFeeVnd: 0L, "GHN", "GHN-AC-03", 31_000L);

        var expectedGross = d1.CodAmountVnd + d2.CodAmountVnd + d3.CodAmountVnd; // 530k + 1,000k + 1,500k = 3,030,000
        Assert.Equal(3_030_000L, expectedGross);

        // Verify GET awaiting?type=cod&carrier=ghn returns all 3 payments before settlement.
        using (var awaitingBefore = await app.Client.GetAsync("/api/v1/admin/payments/awaiting?type=cod&carrier=ghn"))
        {
            Assert.Equal(HttpStatusCode.OK, awaitingBefore.StatusCode);
            var page = (await awaitingBefore.Content.ReadFromJsonAsync<AwaitingPaymentsPage>(WebJson))!;
            Assert.Equal(3L, page.TotalItems);
            Assert.Equal(expectedGross, page.TotalAmountVnd);
        }

        clock.UtcNow = clock.UtcNow.AddHours(3);
        var settleNow = clock.UtcNow;
        var settledAtVn = settleNow.AddMinutes(-10).ToOffset(TimeSpan.FromHours(7));
        var settledAtUtc = settledAtVn.ToUniversalTime();

        // Pass paymentIds in arbitrary unsorted order and carrierName with whitespace + lowercase.
        using var resp = await PostIdempotentJsonAsync(
            app.Client,
            "/api/v1/admin/cod-settlements",
            new
            {
                carrierName = "  ghn  ",
                reference = "  COD-GHN-261127-01  ",
                settledAt = settledAtVn.ToString("O"),
                paymentIds = new[] { d3.PaymentId, d1.PaymentId, d2.PaymentId },
                feeVnd = 15_000L
            },
            Guid.CreateVersion7().ToString("D"));

        Assert.Equal(HttpStatusCode.Created, resp.StatusCode);
        var rawBody = await resp.Content.ReadAsStringAsync();
        Assert.DoesNotContain("cost", rawBody, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("profit", rawBody, StringComparison.OrdinalIgnoreCase);

        var view = JsonSerializer.Deserialize<CodSettlementCreatedView>(rawBody, WebJson)!;
        Assert.NotEqual(Guid.Empty, view.SettlementId);
        Assert.Equal(settledAtUtc, view.SettledAt);
        Assert.Equal(expectedGross, view.GrossCodVnd);
        Assert.Equal(15_000L, view.FeeVnd);
        Assert.Equal(expectedGross - 15_000L, view.NetReceivedVnd);
        Assert.Equal(3, view.SettledPaymentCount);
        Assert.Equal(3, view.AffectedOrderCount);
        Assert.Equal(settleNow, view.CreatedAt);
        Assert.Equal(3, view.Payments.Count);
        Assert.All(view.Payments, item =>
        {
            Assert.Equal(PaymentRecordStatus.Confirmed, item.PaymentStatus);
            Assert.Equal(settledAtUtc, item.ReceivedAt);
            Assert.Equal(settleNow, item.ConfirmedAt);
            Assert.Equal(OrderStatus.Delivered, item.OrderStatus);
            Assert.Equal(OrderPaymentStatus.Paid, item.OrderPaymentStatus);
            Assert.False(string.IsNullOrWhiteSpace(item.OrderRowVersion));
        });

        // Verify DB rows: cod_settlements, payments (amount_vnd unchanged!), orders (paid + updated_at), shipments (costs untouched!).
        await using (var db = app.OwnerContext())
        {
            var settlement = await db.Set<CodSettlement>().AsNoTracking().SingleAsync(x => x.Id == view.SettlementId);
            Assert.Equal("ghn", settlement.CarrierName);
            Assert.Equal("COD-GHN-261127-01", settlement.Reference);
            Assert.Null(settlement.Note);
            Assert.Equal(settledAtUtc.UtcDateTime, settlement.SettledAt);
            Assert.Equal(expectedGross, settlement.GrossCodVnd);
            Assert.Equal(15_000L, settlement.FeeVnd);
            Assert.Equal(expectedGross - 15_000L, settlement.NetReceivedVnd);
            Assert.Equal(app.OwnerId, settlement.CreatedBy);
            Assert.Equal(settleNow.UtcDateTime, settlement.CreatedAt);

            foreach (var d in new[] { d1, d2, d3 })
            {
                var p = await db.Set<Payment>().AsNoTracking().SingleAsync(x => x.Id == d.PaymentId);
                Assert.Equal(d.CodAmountVnd, p.AmountVnd); // Fee MUST NOT reduce customer paid amount!
                Assert.Equal(PaymentRecordStatus.Confirmed, p.Status);
                Assert.Equal(settledAtUtc.UtcDateTime, p.ReceivedAt);
                Assert.Equal(settleNow.UtcDateTime, p.ConfirmedAt);
                Assert.Equal(app.OwnerId, p.ConfirmedBy);
                Assert.Equal(view.SettlementId, p.CodSettlementId);

                var o = await db.Set<PersistenceOrder>().AsNoTracking().SingleAsync(x => x.Id == d.Order.Id);
                Assert.Equal(OrderPaymentStatus.Paid, o.PaymentStatus);
                Assert.Equal(settleNow.UtcDateTime, o.UpdatedAt);

                var s = await db.Set<PersistenceShipment>().AsNoTracking().SingleAsync(x => x.Id == d.Shipment.Id);
                Assert.Equal(d.Shipment.ShippingCostVnd, s.ShippingCostVnd); // BR-FIN-02: shipment cost untouched!
                Assert.Null(s.ReturnCostVnd);
            }

            // Atomic audit logs for sales.cod_settlements, sales.payments (3), and sales.orders (3).
            var settlementAudit = await db.AuditLogs.AsNoTracking()
                .SingleAsync(x => x.EntityType == "sales.cod_settlements" && x.EntityId == view.SettlementId && x.Action == "create");
            using (var doc = JsonDocument.Parse(settlementAudit.Changes))
            {
                var root = doc.RootElement;
                Assert.Equal(expectedGross, root.GetProperty("gross_cod_vnd").GetProperty("after").GetInt64());
                Assert.Equal(15_000L, root.GetProperty("fee_vnd").GetProperty("after").GetInt64());
                Assert.Equal(expectedGross - 15_000L, root.GetProperty("net_received_vnd").GetProperty("after").GetInt64());
                Assert.Equal(app.OwnerId.ToString("D"), root.GetProperty("created_by").GetProperty("after").GetString());
                Assert.Equal(JsonValueKind.String, root.GetProperty("settled_at").GetProperty("after").ValueKind);
                Assert.Equal(JsonValueKind.String, root.GetProperty("created_at").GetProperty("after").ValueKind);
                Assert.Equal("[redacted]", root.GetProperty("carrier_name").GetProperty("after").GetString());
                Assert.Equal("[redacted]", root.GetProperty("reference").GetProperty("after").GetString());
                Assert.Equal(JsonValueKind.Null, root.GetProperty("note").GetProperty("after").ValueKind);
            }

            var paymentAuditCount = await db.AuditLogs.AsNoTracking()
                .CountAsync(x => x.EntityType == "sales.payments"
                    && x.Action == "update"
                    && (x.EntityId == d1.PaymentId || x.EntityId == d2.PaymentId || x.EntityId == d3.PaymentId));
            Assert.Equal(3, paymentAuditCount);

            var orderIds = new[] { d1.Order.Id, d2.Order.Id, d3.Order.Id };
            var orderUpdateAudits = await db.AuditLogs.AsNoTracking()
                .Where(x => x.EntityType == "sales.orders"
                    && x.Action == "update"
                    && x.EntityId != null
                    && orderIds.Contains(x.EntityId.Value))
                .Select(x => x.Changes)
                .ToArrayAsync();
            var orderPaymentAuditCount = orderUpdateAudits.Count(c => c.Contains("\"payment_status\"", StringComparison.Ordinal));
            Assert.Equal(3, orderPaymentAuditCount);
        }

        // GET awaiting?type=cod no longer returns the settled payments.
        using (var awaitingAfter = await app.Client.GetAsync("/api/v1/admin/payments/awaiting?type=cod"))
        {
            Assert.Equal(HttpStatusCode.OK, awaitingAfter.StatusCode);
            var page = (await awaitingAfter.Content.ReadFromJsonAsync<AwaitingPaymentsPage>(WebJson))!;
            Assert.Equal(0L, page.TotalItems);
            Assert.Equal(0L, page.TotalAmountVnd);
            Assert.Empty(page.CodItems);
        }

        // BR-PAY-06: settled COD payments remain strictly unvoidable (409 payment_settled_cod).
        using (var voidResp = await app.MutateAsync(
            HttpMethod.Post,
            $"/api/v1/admin/payments/{d1.PaymentId}/void",
            new { reason = "Thu void COD da doi soat" }))
        {
            await AssertProblemAsync(voidResp, HttpStatusCode.Conflict, "payment_settled_cod");
        }

        Assert.Equal("confirmed", await ScalarAsync<string>(app, $"SELECT status FROM sales.payments WHERE id = '{d1.PaymentId}'"));
        Assert.Equal("paid", await ScalarAsync<string>(app, $"SELECT payment_status FROM sales.orders WHERE id = '{d1.Order.Id}'"));
    }

    // Boundary fees (0, == gross, > gross), partial bank transfer + COD, and multiple COD payments on the same order.
    [Fact]
    public async Task BrPay05BoundaryFeesPartialBankDepositAndMultipleCodPaymentsOnSameOrder()
    {
        var clock = new AdjustableClock(new(2026, 11, 27, 2, 0, 0, TimeSpan.Zero));
        await using var app = await P009Harness.CreateAsync(fixture, services =>
        {
            services.RemoveAll<IClock>();
            services.AddSingleton<IClock>(clock);
        });
        await app.LoginAsync();

        var (customerId, _, variantId, _) = await SeedProductVariantAndCustomerAsync(
            app, isUniquePiece: false, onHand: 20, priceVnd: 500_000L, suffix: "cod2");

        // 1. feeVnd == 0 -> net == gross.
        var dZeroFee = await CreateDeliveredCodOrderAsync(app, clock, customerId, variantId, 1, 0L, "GHTK", "GHTK-001", 20_000L);
        clock.UtcNow = clock.UtcNow.AddMinutes(30);
        using (var zeroFeeResp = await PostIdempotentJsonAsync(app.Client, "/api/v1/admin/cod-settlements", new
        {
            carrierName = "GHTK",
            settledAt = clock.UtcNow.ToString("O"),
            paymentIds = new[] { dZeroFee.PaymentId },
            feeVnd = 0L
        }, Guid.CreateVersion7().ToString("D")))
        {
            Assert.Equal(HttpStatusCode.Created, zeroFeeResp.StatusCode);
            var dto = (await zeroFeeResp.Content.ReadFromJsonAsync<CodSettlementCreatedView>(WebJson))!;
            Assert.Equal(500_000L, dto.GrossCodVnd);
            Assert.Equal(0L, dto.FeeVnd);
            Assert.Equal(500_000L, dto.NetReceivedVnd);
        }

        // 2. feeVnd > gross -> 422 fee_exceeds_gross_cod (0 rows written), then feeVnd == gross -> 201 net == 0!
        var dExactFee = await CreateDeliveredCodOrderAsync(app, clock, customerId, variantId, 1, 0L, "GHTK", "GHTK-002", 20_000L);
        clock.UtcNow = clock.UtcNow.AddMinutes(30);
        using (var overFeeResp = await PostIdempotentJsonAsync(app.Client, "/api/v1/admin/cod-settlements", new
        {
            carrierName = "GHTK",
            settledAt = clock.UtcNow.ToString("O"),
            paymentIds = new[] { dExactFee.PaymentId },
            feeVnd = 500_001L
        }, Guid.CreateVersion7().ToString("D")))
        {
            await AssertProblemAsync(overFeeResp, HttpStatusCode.UnprocessableEntity, "fee_exceeds_gross_cod");
        }
        Assert.Equal("awaiting_settlement", await ScalarAsync<string>(app, $"SELECT status FROM sales.payments WHERE id = '{dExactFee.PaymentId}'"));

        using (var exactFeeResp = await PostIdempotentJsonAsync(app.Client, "/api/v1/admin/cod-settlements", new
        {
            carrierName = "GHTK",
            settledAt = clock.UtcNow.ToString("O"),
            paymentIds = new[] { dExactFee.PaymentId },
            feeVnd = 500_000L
        }, Guid.CreateVersion7().ToString("D")))
        {
            Assert.Equal(HttpStatusCode.Created, exactFeeResp.StatusCode);
            var dto = (await exactFeeResp.Content.ReadFromJsonAsync<CodSettlementCreatedView>(WebJson))!;
            Assert.Equal(500_000L, dto.GrossCodVnd);
            Assert.Equal(500_000L, dto.FeeVnd);
            Assert.Equal(0L, dto.NetReceivedVnd);
            Assert.Equal(OrderPaymentStatus.Paid, Assert.Single(dto.Payments).OrderPaymentStatus);
        }

        // 3. Order with prior partial bank transfer (200k deposit on 530k order -> 330k COD) transitions partially_paid -> paid!
        var dPartialDeposit = await CreateDeliveredCodOrderAsync(
            app, clock, customerId, variantId, 1, 30_000L, "ViettelPost", "VTP-001", 22_000L, priorBankDepositVnd: 200_000L);
        Assert.Equal(330_000L, dPartialDeposit.CodAmountVnd);
        Assert.Equal("partially_paid", await ScalarAsync<string>(app, $"SELECT payment_status FROM sales.orders WHERE id = '{dPartialDeposit.Order.Id}'"));

        clock.UtcNow = clock.UtcNow.AddMinutes(30);
        using (var partialResp = await PostIdempotentJsonAsync(app.Client, "/api/v1/admin/cod-settlements", new
        {
            carrierName = "ViettelPost",
            settledAt = clock.UtcNow.ToString("O"),
            paymentIds = new[] { dPartialDeposit.PaymentId },
            feeVnd = 5_000L
        }, Guid.CreateVersion7().ToString("D")))
        {
            Assert.Equal(HttpStatusCode.Created, partialResp.StatusCode);
            var dto = (await partialResp.Content.ReadFromJsonAsync<CodSettlementCreatedView>(WebJson))!;
            Assert.Equal(330_000L, dto.GrossCodVnd);
            Assert.Equal(325_000L, dto.NetReceivedVnd);
            Assert.Equal(OrderPaymentStatus.Paid, Assert.Single(dto.Payments).OrderPaymentStatus);
        }
        Assert.Equal("paid", await ScalarAsync<string>(app, $"SELECT payment_status FROM sales.orders WHERE id = '{dPartialDeposit.Order.Id}'"));

        // 4. Multiple COD awaiting_settlement payments on the SAME delivered order settled together -> 1 order updated, 2 payments confirmed.
        var dMulti = await CreateDeliveredCodOrderAsync(app, clock, customerId, variantId, 2, 0L, "GHN", "GHN-MULTI-1", 30_000L);
        // Split COD awaiting amount into two awaiting_settlement COD payments (600k + 400k = 1,000k).
        var secondCodPaymentId = Guid.CreateVersion7();
        await app.ExecuteAsync($"""
UPDATE sales.payments SET amount_vnd = 600000 WHERE id = '{dMulti.PaymentId}';
INSERT INTO sales.payments(id,order_id,method,provider,amount_vnd,status,created_by,created_at)
VALUES ('{secondCodPaymentId}','{dMulti.Order.Id}','cod','manual',400000,'awaiting_settlement','{app.OwnerId}',now());
""");

        clock.UtcNow = clock.UtcNow.AddMinutes(30);
        using (var multiResp = await PostIdempotentJsonAsync(app.Client, "/api/v1/admin/cod-settlements", new
        {
            carrierName = "GHN",
            settledAt = clock.UtcNow.ToString("O"),
            paymentIds = new[] { secondCodPaymentId, dMulti.PaymentId },
            feeVnd = 10_000L
        }, Guid.CreateVersion7().ToString("D")))
        {
            Assert.Equal(HttpStatusCode.Created, multiResp.StatusCode);
            var dto = (await multiResp.Content.ReadFromJsonAsync<CodSettlementCreatedView>(WebJson))!;
            Assert.Equal(1_000_000L, dto.GrossCodVnd);
            Assert.Equal(990_000L, dto.NetReceivedVnd);
            Assert.Equal(2, dto.SettledPaymentCount);
            Assert.Equal(1, dto.AffectedOrderCount);
            Assert.All(dto.Payments, p => Assert.Equal(OrderPaymentStatus.Paid, p.OrderPaymentStatus));
        }
        Assert.Equal("paid", await ScalarAsync<string>(app, $"SELECT payment_status FROM sales.orders WHERE id = '{dMulti.Order.Id}'"));
    }

    [Theory]
    [InlineData(0L, 0L, HttpStatusCode.Created)]
    [InlineData(1L, 0L, HttpStatusCode.UnprocessableEntity)]
    [InlineData(1L, 2L, HttpStatusCode.UnprocessableEntity)]
    public async Task BrPay05ValidatesProjectedConfirmedTotalPerOrder(
        long confirmedIncrement,
        long extraConfirmed,
        HttpStatusCode expectedStatus)
    {
        var clock = new AdjustableClock(new(2026, 11, 27, 2, 0, 0, TimeSpan.Zero));
        await using var app = await P009Harness.CreateAsync(fixture, services =>
        {
            services.RemoveAll<IClock>();
            services.AddSingleton<IClock>(clock);
        });
        await app.LoginAsync();

        var (customerId, _, variantId, _) = await SeedProductVariantAndCustomerAsync(
            app, isUniquePiece: false, onHand: 10, priceVnd: 500_000L, suffix: "codrange");
        var valid = await CreateDeliveredCodOrderAsync(app, clock, customerId, variantId, 1, 0L, "GHN", "RANGE-1", 20_000L);
        var boundary = await CreateDeliveredCodOrderAsync(app, clock, customerId, variantId, 1, 0L, "GHN", "RANGE-2", 20_000L);

        // Use fixture rows to place the existing and selected amounts at the bigint boundary independently.
        var otherSelectedId = Guid.CreateVersion7();
        var priorConfirmed = long.MaxValue - 2 + confirmedIncrement;
        await app.ExecuteAsync($"""
UPDATE sales.payments SET amount_vnd = 1 WHERE id = '{boundary.PaymentId}';
INSERT INTO sales.payments(id,order_id,method,provider,amount_vnd,status,created_by,created_at)
VALUES ('{otherSelectedId}','{boundary.Order.Id}','cod','manual',1,'awaiting_settlement','{app.OwnerId}',now());
INSERT INTO sales.payments(id,order_id,method,provider,amount_vnd,status,received_at,created_by,created_at,confirmed_by,confirmed_at)
VALUES ('{Guid.CreateVersion7()}','{boundary.Order.Id}','cash','manual',{priorConfirmed},'confirmed',now(),'{app.OwnerId}',now(),'{app.OwnerId}',now());
""");
        if (extraConfirmed > 0)
        {
            await app.ExecuteAsync($"""
INSERT INTO sales.payments(id,order_id,method,provider,amount_vnd,status,received_at,created_by,created_at,confirmed_by,confirmed_at)
VALUES ('{Guid.CreateVersion7()}','{boundary.Order.Id}','cash','manual',{extraConfirmed},'confirmed',now(),'{app.OwnerId}',now(),'{app.OwnerId}',now());
""");
        }

        var key = Guid.CreateVersion7();
        var paymentIds = new[] { otherSelectedId, valid.PaymentId, boundary.PaymentId };
        var orderIds = new[] { valid.Order.Id, boundary.Order.Id };
        await using var db = app.OwnerContext();
        var orders = db.Set<PersistenceOrder>().AsNoTracking().Where(o => orderIds.Contains(o.Id))
            .OrderBy(o => o.Id).Select(o => new { o.Version, o.PaymentStatus, o.UpdatedAt });
        var initialOrders = await orders.ToArrayAsync();
        var initialAuditCount = await db.AuditLogs.CountAsync();
        var selected = db.Set<Payment>().AsNoTracking().Where(p => paymentIds.Contains(p.Id));

        using var response = await PostIdempotentJsonAsync(
            app.Client, "/api/v1/admin/cod-settlements",
            new { carrierName = "GHN", settledAt = clock.UtcNow.ToString("O"), paymentIds, feeVnd = 1L },
            key.ToString("D"));

        if (expectedStatus == HttpStatusCode.UnprocessableEntity)
        {
            await AssertProblemAsync(response, expectedStatus, "confirmed_payment_total_out_of_range");
            Assert.False(await db.Set<CodSettlement>().AnyAsync());
            var payments = await selected.ToArrayAsync();
            Assert.Equal(3, payments.Length);
            Assert.All(payments, payment =>
            {
                Assert.Equal(PaymentRecordStatus.AwaitingSettlement, payment.Status);
                Assert.Equal(payment.Id == valid.PaymentId ? valid.CodAmountVnd : 1L, payment.AmountVnd);
                Assert.Null(payment.CodSettlementId);
                Assert.Null(payment.ReceivedAt);
                Assert.Null(payment.ConfirmedAt);
                Assert.Null(payment.ConfirmedBy);
            });
            Assert.Equal(initialOrders, await orders.ToArrayAsync());
            Assert.Equal(initialAuditCount, await db.AuditLogs.CountAsync());
            Assert.False(await db.IdempotencyKeys.AnyAsync(row => row.Key == key));
            return;
        }

        Assert.Equal(expectedStatus, response.StatusCode);
        var result = (await response.Content.ReadFromJsonAsync<CodSettlementCreatedView>(WebJson))!;
        Assert.Equal(valid.CodAmountVnd + 2L, result.GrossCodVnd);
        Assert.Equal(1L, result.FeeVnd);
        Assert.Equal(valid.CodAmountVnd + 1L, result.NetReceivedVnd);
        Assert.Equal(3, result.SettledPaymentCount);
        Assert.Equal(2, result.AffectedOrderCount);
        Assert.All(result.Payments, payment =>
        {
            Assert.Equal(PaymentRecordStatus.Confirmed, payment.PaymentStatus);
            Assert.Equal(OrderPaymentStatus.Paid, payment.OrderPaymentStatus);
        });
        Assert.Equal(long.MaxValue, await ScalarAsync<long>(app, $"""
SELECT SUM(amount_vnd)::bigint FROM sales.payments WHERE order_id = '{boundary.Order.Id}' AND status = 'confirmed'
"""));
    }

    // Input validation, ineligible payments, mixed-carrier atomic rollback, timestamp bounds, and shipment selection.
    [Fact]
    public async Task BrPay05ValidationCarrierMismatchTimestampConsistencyAndAtomicRollback()
    {
        var clock = new AdjustableClock(new(2026, 11, 27, 2, 0, 0, TimeSpan.Zero));
        await using var app = await P009Harness.CreateAsync(fixture, services =>
        {
            services.RemoveAll<IClock>();
            services.AddSingleton<IClock>(clock);
        });
        await app.LoginAsync();

        var (customerId, _, variantId, _) = await SeedProductVariantAndCustomerAsync(
            app, isUniquePiece: false, onHand: 30, priceVnd: 400_000L, suffix: "cod3");

        var dGhn1 = await CreateDeliveredCodOrderAsync(app, clock, customerId, variantId, 1, 0L, "GHN", "GHN-V-1", 25_000L);
        var dGhn2 = await CreateDeliveredCodOrderAsync(app, clock, customerId, variantId, 1, 0L, "GHN", "GHN-V-2", 25_000L);
        var dGhtk = await CreateDeliveredCodOrderAsync(app, clock, customerId, variantId, 1, 0L, "GHTK", "GHTK-V-1", 25_000L);

        clock.UtcNow = clock.UtcNow.AddHours(1);
        var validSettledAt = clock.UtcNow.ToString("O");

        // 1. Strict JSON & validation -> 400 validation_failed.
        using (var emptyIds = await PostIdempotentJsonAsync(app.Client, "/api/v1/admin/cod-settlements", new
        {
            carrierName = "GHN",
            settledAt = validSettledAt,
            paymentIds = Array.Empty<Guid>(),
            feeVnd = 0L
        }, Guid.CreateVersion7().ToString("D")))
            await AssertProblemAsync(emptyIds, HttpStatusCode.BadRequest, "validation_failed");

        using (var dupIds = await PostIdempotentJsonAsync(app.Client, "/api/v1/admin/cod-settlements", new
        {
            carrierName = "GHN",
            settledAt = validSettledAt,
            paymentIds = new[] { dGhn1.PaymentId, dGhn1.PaymentId },
            feeVnd = 0L
        }, Guid.CreateVersion7().ToString("D")))
            await AssertProblemAsync(dupIds, HttpStatusCode.BadRequest, "validation_failed");

        using (var emptyGuid = await PostIdempotentJsonAsync(app.Client, "/api/v1/admin/cod-settlements", new
        {
            carrierName = "GHN",
            settledAt = validSettledAt,
            paymentIds = new[] { Guid.Empty },
            feeVnd = 0L
        }, Guid.CreateVersion7().ToString("D")))
            await AssertProblemAsync(emptyGuid, HttpStatusCode.BadRequest, "validation_failed");

        using (var tooManyIds = await PostIdempotentJsonAsync(app.Client, "/api/v1/admin/cod-settlements", new
        {
            carrierName = "GHN",
            settledAt = validSettledAt,
            paymentIds = Enumerable.Range(0, CodSettlementCalculator.MaxPaymentIds + 1).Select(_ => Guid.CreateVersion7()).ToArray(),
            feeVnd = 0L
        }, Guid.CreateVersion7().ToString("D")))
            await AssertProblemAsync(tooManyIds, HttpStatusCode.BadRequest, "validation_failed");

        using (var negFee = await PostIdempotentJsonAsync(app.Client, "/api/v1/admin/cod-settlements", new
        {
            carrierName = "GHN",
            settledAt = validSettledAt,
            paymentIds = new[] { dGhn1.PaymentId },
            feeVnd = -1L
        }, Guid.CreateVersion7().ToString("D")))
            await AssertProblemAsync(negFee, HttpStatusCode.BadRequest, "validation_failed");

        using (var blankCarrier = await PostIdempotentJsonAsync(app.Client, "/api/v1/admin/cod-settlements", new
        {
            carrierName = "   ",
            settledAt = validSettledAt,
            paymentIds = new[] { dGhn1.PaymentId },
            feeVnd = 0L
        }, Guid.CreateVersion7().ToString("D")))
            await AssertProblemAsync(blankCarrier, HttpStatusCode.BadRequest, "validation_failed");

        // Offsetless settledAt -> 400 validation_failed.
        using (var noOffset = await PostRawJsonAsync(
            app.Client,
            "/api/v1/admin/cod-settlements",
            $$"""{"carrierName":"GHN","settledAt":"2026-11-27T08:00:00","paymentIds":["{{dGhn1.PaymentId}}"],"feeVnd":0}""",
            Guid.CreateVersion7().ToString("D")))
            await AssertProblemAsync(noOffset, HttpStatusCode.BadRequest, "validation_failed");

        // Client-supplied grossCodVnd (unmapped member) -> 400 validation_failed.
        using (var clientGross = await PostRawJsonAsync(
            app.Client,
            "/api/v1/admin/cod-settlements",
            $$"""{"carrierName":"GHN","settledAt":"{{validSettledAt}}","paymentIds":["{{dGhn1.PaymentId}}"],"feeVnd":0,"grossCodVnd":999999}""",
            Guid.CreateVersion7().ToString("D")))
            await AssertProblemAsync(clientGross, HttpStatusCode.BadRequest, "validation_failed");

        // note is an unmapped member of the COD settlement request.
        using (var unknownNote = await PostIdempotentJsonAsync(app.Client, "/api/v1/admin/cod-settlements", new
        {
            carrierName = "GHN",
            settledAt = validSettledAt,
            paymentIds = new[] { dGhn1.PaymentId },
            feeVnd = 0L,
            note = "Extra field"
        }, Guid.CreateVersion7().ToString("D")))
            await AssertProblemAsync(unknownNote, HttpStatusCode.BadRequest, "validation_failed");

        // Duplicate JSON property -> 400 validation_failed.
        using (var dupProp = await PostRawJsonAsync(
            app.Client,
            "/api/v1/admin/cod-settlements",
            $$"""{"carrierName":"GHN","settledAt":"{{validSettledAt}}","paymentIds":["{{dGhn1.PaymentId}}"],"feeVnd":0,"feeVnd":1000}""",
            Guid.CreateVersion7().ToString("D")))
            await AssertProblemAsync(dupProp, HttpStatusCode.BadRequest, "validation_failed");

        // String feeVnd -> 400 validation_failed (strict numbers).
        using (var strFee = await PostRawJsonAsync(
            app.Client,
            "/api/v1/admin/cod-settlements",
            $$"""{"carrierName":"GHN","settledAt":"{{validSettledAt}}","paymentIds":["{{dGhn1.PaymentId}}"],"feeVnd":"15000"}""",
            Guid.CreateVersion7().ToString("D")))
            await AssertProblemAsync(strFee, HttpStatusCode.BadRequest, "validation_failed");

        // 2. Missing payment ID -> 404 not_found.
        using (var missing = await PostIdempotentJsonAsync(app.Client, "/api/v1/admin/cod-settlements", new
        {
            carrierName = "GHN",
            settledAt = validSettledAt,
            paymentIds = new[] { dGhn1.PaymentId, Guid.CreateVersion7() },
            feeVnd = 0L
        }, Guid.CreateVersion7().ToString("D")))
            await AssertProblemAsync(missing, HttpStatusCode.NotFound, "not_found");

        // 3. Mixed carriers (2 GHN + 1 GHTK) -> 422 carrier_mismatch AND atomic rollback (0 settlements, 0 mutated payments/orders/audits)!
        using (var mixed = await PostIdempotentJsonAsync(app.Client, "/api/v1/admin/cod-settlements", new
        {
            carrierName = "GHN",
            settledAt = validSettledAt,
            paymentIds = new[] { dGhn1.PaymentId, dGhn2.PaymentId, dGhtk.PaymentId },
            feeVnd = 5_000L
        }, Guid.CreateVersion7().ToString("D")))
            await AssertProblemAsync(mixed, HttpStatusCode.UnprocessableEntity, "carrier_mismatch");

        Assert.Equal(0L, await ScalarAsync<long>(app, "SELECT count(*) FROM sales.cod_settlements"));
        Assert.Equal(0L, await ScalarAsync<long>(app, "SELECT count(*) FROM platform.audit_logs WHERE entity_type = 'sales.cod_settlements'"));
        Assert.Equal(3L, await ScalarAsync<long>(app, "SELECT count(*) FROM sales.payments WHERE status = 'awaiting_settlement' AND cod_settlement_id IS NULL"));
        Assert.Equal(3L, await ScalarAsync<long>(app, $"SELECT count(*) FROM sales.orders WHERE id IN ('{dGhn1.Order.Id}','{dGhn2.Order.Id}','{dGhtk.Order.Id}') AND payment_status = 'unpaid'"));

        // 4. Timestamp bounds: future -> 422 settled_at_in_future; before order delivered_at -> 422 settled_at_before_delivery.
        using (var futureResp = await PostIdempotentJsonAsync(app.Client, "/api/v1/admin/cod-settlements", new
        {
            carrierName = "GHN",
            settledAt = clock.UtcNow.AddMinutes(1).ToString("O"),
            paymentIds = new[] { dGhn1.PaymentId },
            feeVnd = 0L
        }, Guid.CreateVersion7().ToString("D")))
            await AssertProblemAsync(futureResp, HttpStatusCode.UnprocessableEntity, "settled_at_in_future");

        using (var beforeDeliveryResp = await PostIdempotentJsonAsync(app.Client, "/api/v1/admin/cod-settlements", new
        {
            carrierName = "GHN",
            settledAt = dGhn2.DeliveredAt.AddSeconds(-1).ToString("O"),
            paymentIds = new[] { dGhn1.PaymentId, dGhn2.PaymentId },
            feeVnd = 0L
        }, Guid.CreateVersion7().ToString("D")))
            await AssertProblemAsync(beforeDeliveryResp, HttpStatusCode.UnprocessableEntity, "settled_at_before_delivery");

        // Shipment delivered_at later than order delivered_at -> also rejected as 422 settled_at_before_delivery!
        var laterShipmentDeliveredAt = dGhn1.DeliveredAt.AddMinutes(20);
        await app.ExecuteAsync($"UPDATE sales.shipments SET delivered_at = '{laterShipmentDeliveredAt:O}' WHERE id = '{dGhn1.Shipment.Id}'");
        using (var beforeShipDelivery = await PostIdempotentJsonAsync(app.Client, "/api/v1/admin/cod-settlements", new
        {
            carrierName = "GHN",
            settledAt = dGhn1.DeliveredAt.AddMinutes(10).ToString("O"),
            paymentIds = new[] { dGhn1.PaymentId },
            feeVnd = 0L
        }, Guid.CreateVersion7().ToString("D")))
            await AssertProblemAsync(beforeShipDelivery, HttpStatusCode.UnprocessableEntity, "settled_at_before_delivery");
        await app.ExecuteAsync($"UPDATE sales.shipments SET delivered_at = '{dGhn1.DeliveredAt:O}' WHERE id = '{dGhn1.Shipment.Id}'");

        // 5. Non-COD payment -> 422 payment_not_cod; voided COD -> 409 payment_not_awaiting_settlement;
        //    confirmed-unsettled COD -> 409 payment_not_awaiting_settlement; already-settled COD -> 409 payment_already_settled.
        var bankOrder = await CreateAdminOrderAsync(app, customerId, variantId, 1, OrderPaymentMethod.BankTransfer, overrideShippingFeeVnd: 0L);
        using var bankPayResp = await PostIdempotentJsonAsync(app.Client, $"/api/v1/admin/orders/{bankOrder.Id}/payments", new
        {
            method = "bank_transfer",
            amountVnd = 400_000L,
            receivedAt = clock.UtcNow.ToString("O")
        }, Guid.CreateVersion7().ToString("D"));
        var bankPay = (await bankPayResp.Content.ReadFromJsonAsync<PaymentRecordedView>(WebJson))!;

        using (var nonCodResp = await PostIdempotentJsonAsync(app.Client, "/api/v1/admin/cod-settlements", new
        {
            carrierName = "GHN",
            settledAt = validSettledAt,
            paymentIds = new[] { bankPay.PaymentId },
            feeVnd = 0L
        }, Guid.CreateVersion7().ToString("D")))
            await AssertProblemAsync(nonCodResp, HttpStatusCode.UnprocessableEntity, "payment_not_cod");

        // Void dGhn2 -> 409 payment_not_awaiting_settlement.
        using (var vResp = await app.MutateAsync(HttpMethod.Post, $"/api/v1/admin/payments/{dGhn2.PaymentId}/void", new { reason = "Huy COD chua doi soat" }))
            Assert.Equal(HttpStatusCode.OK, vResp.StatusCode);
        using (var voidedResp = await PostIdempotentJsonAsync(app.Client, "/api/v1/admin/cod-settlements", new
        {
            carrierName = "GHN",
            settledAt = validSettledAt,
            paymentIds = new[] { dGhn2.PaymentId },
            feeVnd = 0L
        }, Guid.CreateVersion7().ToString("D")))
            await AssertProblemAsync(voidedResp, HttpStatusCode.Conflict, "payment_not_awaiting_settlement");

        // Confirmed COD without cod_settlement_id -> 409 payment_not_awaiting_settlement.
        var manualConfirmedCodId = Guid.CreateVersion7();
        await app.ExecuteAsync($"""
INSERT INTO sales.payments(id,order_id,method,provider,amount_vnd,status,received_at,created_by,created_at,confirmed_by,confirmed_at)
VALUES ('{manualConfirmedCodId}','{dGhn1.Order.Id}','cod','manual',100000,'confirmed',now(),'{app.OwnerId}',now(),'{app.OwnerId}',now());
""");
        using (var alreadyConfirmedResp = await PostIdempotentJsonAsync(app.Client, "/api/v1/admin/cod-settlements", new
        {
            carrierName = "GHN",
            settledAt = validSettledAt,
            paymentIds = new[] { manualConfirmedCodId },
            feeVnd = 0L
        }, Guid.CreateVersion7().ToString("D")))
            await AssertProblemAsync(alreadyConfirmedResp, HttpStatusCode.Conflict, "payment_not_awaiting_settlement");

        // 6. Backfilled order -> 422 backfilled_order_immutable; non-delivered order -> 422 order_not_delivered.
        var backfillOrder = await CreateAdminOrderAsync(app, customerId, variantId, 1, OrderPaymentMethod.Cod, overrideShippingFeeVnd: 0L);
        var backfillPayId = Guid.CreateVersion7();
        await app.ExecuteAsync($"""
UPDATE sales.orders SET is_backfilled = true, status = 'delivered', delivered_at = '{dGhn1.DeliveredAt:O}', payment_status = 'unpaid' WHERE id = '{backfillOrder.Id}';
INSERT INTO sales.shipments(id,order_id,purpose,provider,carrier_name,status,cod_amount_vnd,delivered_at,created_at)
VALUES ('{Guid.CreateVersion7()}','{backfillOrder.Id}','order','manual','GHN','delivered',400000,'{dGhn1.DeliveredAt:O}',now());
INSERT INTO sales.payments(id,order_id,method,provider,amount_vnd,status,created_by,created_at)
VALUES ('{backfillPayId}','{backfillOrder.Id}','cod','manual',400000,'awaiting_settlement','{app.OwnerId}',now());
""");
        using (var bfResp = await PostIdempotentJsonAsync(app.Client, "/api/v1/admin/cod-settlements", new
        {
            carrierName = "GHN",
            settledAt = validSettledAt,
            paymentIds = new[] { backfillPayId },
            feeVnd = 0L
        }, Guid.CreateVersion7().ToString("D")))
            await AssertProblemAsync(bfResp, HttpStatusCode.UnprocessableEntity, "backfilled_order_immutable");

        var shippingOrder = await CreateAdminOrderAsync(app, customerId, variantId, 1, OrderPaymentMethod.Cod, overrideShippingFeeVnd: 0L, confirmNow: true);
        var shippingPayId = Guid.CreateVersion7();
        await app.ExecuteAsync($"""
INSERT INTO sales.payments(id,order_id,method,provider,amount_vnd,status,created_by,created_at)
VALUES ('{shippingPayId}','{shippingOrder.Id}','cod','manual',400000,'awaiting_settlement','{app.OwnerId}',now());
""");
        using (var notDeliveredResp = await PostIdempotentJsonAsync(app.Client, "/api/v1/admin/cod-settlements", new
        {
            carrierName = "GHN",
            settledAt = validSettledAt,
            paymentIds = new[] { shippingPayId },
            feeVnd = 0L
        }, Guid.CreateVersion7().ToString("D")))
            await AssertProblemAsync(notDeliveredResp, HttpStatusCode.UnprocessableEntity, "order_not_delivered");

        // 7. Order with older failed shipment (OldCarrier) + delivered order shipment (GHN) + replacement delivered shipment (ReplCarrier):
        //    only the latest purpose='order' AND status='delivered' shipment carrier (GHN) matches!
        var retReqId = Guid.CreateVersion7();
        await app.ExecuteAsync($"""
INSERT INTO sales.shipments(id,order_id,purpose,provider,carrier_name,status,cod_amount_vnd,created_at,failed_at)
VALUES ('{Guid.CreateVersion7()}','{dGhn1.Order.Id}','order','manual','OldCarrier','failed',400000,'{dGhn1.DeliveredAt.AddDays(-2):O}','{dGhn1.DeliveredAt.AddDays(-1):O}');
INSERT INTO sales.return_requests(id,code,order_id,reason,description,status,resolution,requested_at,decided_by,decided_at,created_by)
VALUES ('{retReqId}','DT-261127-901','{dGhn1.Order.Id}','damaged_in_transit','Doi hang','approved','replacement',now(),'{app.OwnerId}',now(),'{app.OwnerId}');
INSERT INTO sales.shipments(id,order_id,purpose,return_request_id,provider,carrier_name,status,cod_amount_vnd,created_at,delivered_at)
VALUES ('{Guid.CreateVersion7()}','{dGhn1.Order.Id}','replacement','{retReqId}','manual','ReplCarrier','delivered',0,'{dGhn1.DeliveredAt.AddMinutes(1):O}','{dGhn1.DeliveredAt.AddMinutes(2):O}');
""");
        using (var wrongOld = await PostIdempotentJsonAsync(app.Client, "/api/v1/admin/cod-settlements", new
        {
            carrierName = "OldCarrier",
            settledAt = validSettledAt,
            paymentIds = new[] { dGhn1.PaymentId },
            feeVnd = 0L
        }, Guid.CreateVersion7().ToString("D")))
            await AssertProblemAsync(wrongOld, HttpStatusCode.UnprocessableEntity, "carrier_mismatch");

        using (var wrongRepl = await PostIdempotentJsonAsync(app.Client, "/api/v1/admin/cod-settlements", new
        {
            carrierName = "ReplCarrier",
            settledAt = validSettledAt,
            paymentIds = new[] { dGhn1.PaymentId },
            feeVnd = 0L
        }, Guid.CreateVersion7().ToString("D")))
            await AssertProblemAsync(wrongRepl, HttpStatusCode.UnprocessableEntity, "carrier_mismatch");

        // Settle dGhn1 cleanly with GHN -> 201, then attempt settling dGhn1 again -> 409 payment_already_settled!
        using (var okSettle = await PostIdempotentJsonAsync(app.Client, "/api/v1/admin/cod-settlements", new
        {
            carrierName = "GHN",
            settledAt = validSettledAt,
            paymentIds = new[] { dGhn1.PaymentId },
            feeVnd = 5_000L
        }, Guid.CreateVersion7().ToString("D")))
            Assert.Equal(HttpStatusCode.Created, okSettle.StatusCode);

        using (var secondSettle = await PostIdempotentJsonAsync(app.Client, "/api/v1/admin/cod-settlements", new
        {
            carrierName = "GHN",
            settledAt = validSettledAt,
            paymentIds = new[] { dGhn1.PaymentId },
            feeVnd = 5_000L
        }, Guid.CreateVersion7().ToString("D")))
            await AssertProblemAsync(secondSettle, HttpStatusCode.Conflict, "payment_already_settled");
    }

    // Security, RBAC (owner/sales/content), CSRF, Idempotency replay/reuse, no GET route, and ZERO PII in idempotency & audit (NFR-04).
    [Fact]
    public async Task BrPay05AuthorizationCsrfIdempotencyReplayAndZeroPiiInIdempotencyAndAudit()
    {
        var clock = new AdjustableClock(new(2026, 11, 27, 2, 0, 0, TimeSpan.Zero));
        await using var app = await P009Harness.CreateAsync(fixture, services =>
        {
            services.RemoveAll<IClock>();
            services.AddSingleton<IClock>(clock);
        });

        // 1. Plain HTTP -> 400 https_required; unauthenticated -> 401 unauthenticated.
        using (var httpClient = app.Factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            BaseAddress = new("http://localhost"),
            AllowAutoRedirect = false
        }))
        {
            using var plainResp = await httpClient.PostAsJsonAsync("/api/v1/admin/cod-settlements", new { });
            await AssertProblemAsync(plainResp, HttpStatusCode.BadRequest, "https_required");
        }

        using (var anonResp = await app.Client.PostAsJsonAsync("/api/v1/admin/cod-settlements", new { }))
            await AssertProblemAsync(anonResp, HttpStatusCode.Unauthorized, "unauthenticated");

        await app.LoginAsync();
        var salesEmail = await CreateStaffAsync(app, "sales");
        var contentEmail = await CreateStaffAsync(app, "content");

        const string secretDriverCarrier = "Xe Om Anh Hung 0909888777";
        const string secretReference = "COD-REF-0909888777-ANH-HUNG";

        var (customerId, _, variantId, _) = await SeedProductVariantAndCustomerAsync(
            app, isUniquePiece: false, onHand: 10, priceVnd: 600_000L, suffix: "cod4");
        var dSales = await CreateDeliveredCodOrderAsync(app, clock, customerId, variantId, 1, 0L, secretDriverCarrier, "DRV-001", 15_000L);
        var dOwner = await CreateDeliveredCodOrderAsync(app, clock, customerId, variantId, 1, 0L, "GHN", "GHN-OWN-1", 25_000L);

        clock.UtcNow = clock.UtcNow.AddMinutes(30);
        var settledAtStr = clock.UtcNow.ToString("O");

        // 2. ASSUMPTION-P209-02 = A: GET /api/v1/admin/cod-settlements MUST NOT exist (405 Method Not Allowed).
        using (var getResp = await app.Client.GetAsync("/api/v1/admin/cod-settlements"))
            Assert.Equal(HttpStatusCode.MethodNotAllowed, getResp.StatusCode);

        // 3. Missing CSRF -> 400 csrf_invalid; wrong Content-Type -> 415 unsupported_media_type; missing/invalid Idempotency-Key -> 400 validation_failed.
        using (var noCsrf = new HttpRequestMessage(HttpMethod.Post, "/api/v1/admin/cod-settlements") { Content = JsonContent.Create(new { }) })
        {
            noCsrf.Headers.Add("Idempotency-Key", Guid.CreateVersion7().ToString("D"));
            using var r = await app.Client.SendAsync(noCsrf);
            await AssertProblemAsync(r, HttpStatusCode.BadRequest, "csrf_invalid");
        }

        var ownerCsrf = await GetCsrfTokenAsync(app.Client);
        using (var wrongCt = new HttpRequestMessage(HttpMethod.Post, "/api/v1/admin/cod-settlements")
        {
            Content = new StringContent("plain text", Encoding.UTF8, "text/plain")
        })
        {
            wrongCt.Headers.Add("X-CSRF-TOKEN", ownerCsrf);
            wrongCt.Headers.Add("Idempotency-Key", Guid.CreateVersion7().ToString("D"));
            using var r = await app.Client.SendAsync(wrongCt);
            await AssertProblemAsync(r, HttpStatusCode.UnsupportedMediaType, "unsupported_media_type");
        }

        using (var missingKey = await PostIdempotentJsonAsync(app.Client, "/api/v1/admin/cod-settlements", new
        {
            carrierName = "GHN",
            settledAt = settledAtStr,
            paymentIds = new[] { dOwner.PaymentId },
            feeVnd = 0L
        }, idempotencyKey: null, ownerCsrf))
            await AssertProblemAsync(missingKey, HttpStatusCode.BadRequest, "validation_failed");

        using (var badKey = await PostIdempotentJsonAsync(app.Client, "/api/v1/admin/cod-settlements", new
        {
            carrierName = "GHN",
            settledAt = settledAtStr,
            paymentIds = new[] { dOwner.PaymentId },
            feeVnd = 0L
        }, idempotencyKey: "not-a-guid", ownerCsrf))
            await AssertProblemAsync(badKey, HttpStatusCode.BadRequest, "validation_failed");

        // 4. Content role -> 403 forbidden.
        await app.LoginAsync(contentEmail, StaffNewPassword);
        using (var contentResp = await PostIdempotentJsonAsync(app.Client, "/api/v1/admin/cod-settlements", new
        {
            carrierName = secretDriverCarrier,
            settledAt = settledAtStr,
            paymentIds = new[] { dSales.PaymentId },
            feeVnd = 0L
        }, Guid.CreateVersion7().ToString("D")))
            await AssertProblemAsync(contentResp, HttpStatusCode.Forbidden, "forbidden");

        // 5. Sales role (payments.write) -> 201 Created + Idempotency replay + 409 reuse + ZERO PII check!
        await app.LoginAsync(salesEmail, StaffNewPassword);
        var idemKey = Guid.CreateVersion7().ToString("D");
        var payload = new
        {
            carrierName = secretDriverCarrier,
            reference = secretReference,
            settledAt = settledAtStr,
            paymentIds = new[] { dSales.PaymentId },
            feeVnd = 10_000L
        };

        using var firstResp = await PostIdempotentJsonAsync(app.Client, "/api/v1/admin/cod-settlements", payload, idemKey);
        Assert.Equal(HttpStatusCode.Created, firstResp.StatusCode);
        var firstRaw = await firstResp.Content.ReadAsStringAsync();
        var firstDto = JsonSerializer.Deserialize<CodSettlementCreatedView>(firstRaw, WebJson)!;
        Assert.Equal(600_000L, firstDto.GrossCodVnd);
        Assert.Equal(10_000L, firstDto.FeeVnd);
        Assert.Equal(590_000L, firstDto.NetReceivedVnd);

        // Replay with same Idempotency-Key + same body -> identical 201 byte-for-byte, still 1 settlement row.
        using var replayResp = await PostIdempotentJsonAsync(app.Client, "/api/v1/admin/cod-settlements", payload, idemKey);
        Assert.Equal(HttpStatusCode.Created, replayResp.StatusCode);
        Assert.Equal(firstRaw, await replayResp.Content.ReadAsStringAsync());
        Assert.Equal(1L, await ScalarAsync<long>(app, "SELECT count(*) FROM sales.cod_settlements"));

        // Same Idempotency-Key + different payload -> 409 idempotency_key_reused.
        using (var reuseResp = await PostIdempotentJsonAsync(app.Client, "/api/v1/admin/cod-settlements", new
        {
            carrierName = secretDriverCarrier,
            reference = secretReference,
            settledAt = settledAtStr,
            paymentIds = new[] { dSales.PaymentId },
            feeVnd = 20_000L
        }, idemKey))
            await AssertProblemAsync(reuseResp, HttpStatusCode.Conflict, "idempotency_key_reused");

        // NFR-04: Verify ZERO PII in HTTP response, decoded platform.idempotency_keys.response_body, AND platform.audit_logs.
        var sensitiveTokens = new[] { "0909888777", "Anh Hung", "COD-REF-" };
        foreach (var token in sensitiveTokens)
            Assert.DoesNotContain(token, firstRaw, StringComparison.OrdinalIgnoreCase);

        await using (var db = app.OwnerContext())
        {
            var storedKey = await db.IdempotencyKeys.AsNoTracking().SingleAsync(x => x.Key == Guid.Parse(idemKey));
            Assert.NotNull(storedKey.ResponseBody);
            using var envelope = JsonDocument.Parse(storedKey.ResponseBody!);
            var decodedBody = Encoding.UTF8.GetString(Convert.FromBase64String(envelope.RootElement.GetProperty("bodyBase64").GetString()!));
            Assert.Equal(firstRaw, decodedBody);
            foreach (var token in sensitiveTokens)
            {
                Assert.DoesNotContain(token, storedKey.ResponseBody!, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain(token, decodedBody, StringComparison.OrdinalIgnoreCase);
            }

            var allAuditChanges = await db.AuditLogs.AsNoTracking()
                .Where(x => x.EntityType == "sales.cod_settlements" && x.EntityId == firstDto.SettlementId)
                .Select(x => x.Changes)
                .SingleAsync();
            foreach (var token in sensitiveTokens)
                Assert.DoesNotContain(token, allAuditChanges, StringComparison.OrdinalIgnoreCase);
        }

        // 6. Owner role also succeeds with 201 Created.
        await app.LoginAsync();
        using var ownerResp = await PostIdempotentJsonAsync(app.Client, "/api/v1/admin/cod-settlements", new
        {
            carrierName = "GHN",
            settledAt = settledAtStr,
            paymentIds = new[] { dOwner.PaymentId },
            feeVnd = 5_000L
        }, Guid.CreateVersion7().ToString("D"));
        Assert.Equal(HttpStatusCode.Created, ownerResp.StatusCode);
    }

    // Real PG17 Concurrency: overlapping batches in opposite order AND settlement vs void race -> 0 deadlocks (40P01), 0 HTTP 500.
    [Fact]
    public async Task BrPay05ConcurrentOverlappingOppositeOrderSettlementsAndVoidRaceZeroDeadlocks()
    {
        var clock = new AdjustableClock(new(2026, 11, 27, 2, 0, 0, TimeSpan.Zero));
        await using var app = await P009Harness.CreateAsync(fixture, services =>
        {
            services.RemoveAll<IClock>();
            services.AddSingleton<IClock>(clock);
        });
        await app.LoginAsync();

        var (customerId, _, variantId, _) = await SeedProductVariantAndCustomerAsync(
            app, isUniquePiece: false, onHand: 30, priceVnd: 500_000L, suffix: "codc");

        var d1 = await CreateDeliveredCodOrderAsync(app, clock, customerId, variantId, 1, 0L, "GHN", "GHN-C-1", 25_000L);
        var d2 = await CreateDeliveredCodOrderAsync(app, clock, customerId, variantId, 1, 0L, "GHN", "GHN-C-2", 25_000L);
        var d3 = await CreateDeliveredCodOrderAsync(app, clock, customerId, variantId, 1, 0L, "GHN", "GHN-C-3", 25_000L);
        var d4 = await CreateDeliveredCodOrderAsync(app, clock, customerId, variantId, 1, 0L, "GHN", "GHN-C-4", 25_000L);

        var dA = await CreateDeliveredCodOrderAsync(app, clock, customerId, variantId, 1, 0L, "GHTK", "GHTK-C-A", 20_000L);
        var dB = await CreateDeliveredCodOrderAsync(app, clock, customerId, variantId, 1, 0L, "GHTK", "GHTK-C-B", 20_000L);
        var dVoidRace = await CreateDeliveredCodOrderAsync(app, clock, customerId, variantId, 1, 0L, "ViettelPost", "VTP-C-1", 20_000L);

        clock.UtcNow = clock.UtcNow.AddHours(1);
        var settledAtStr = clock.UtcNow.ToString("O");

        // Race 1: Two concurrent overlapping batches in opposite order: [p1, p2, p3] vs [p4, p3, p2, p1].
        var clients = new List<(HttpClient Client, string Csrf)>();
        try
        {
            for (var i = 0; i < 6; i++)
            {
                var c = app.Factory.CreateClient(new WebApplicationFactoryClientOptions
                {
                    BaseAddress = new("https://localhost"),
                    AllowAutoRedirect = false
                });
                await LoginClientAsync(c, "owner@example.test", P009Harness.Password);
                var csrf = await GetCsrfTokenAsync(c);
                clients.Add((c, csrf));
            }

            {
                var gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
                var ready = 0;
                var batches = new[]
                {
                    new[] { d1.PaymentId, d2.PaymentId, d3.PaymentId },
                    new[] { d4.PaymentId, d3.PaymentId, d2.PaymentId, d1.PaymentId }
                };

                var tasks = Enumerable.Range(0, 2).Select(i => Task.Run(async () =>
                {
                    if (Interlocked.Increment(ref ready) == 2) gate.TrySetResult();
                    await gate.Task;
                    using var resp = await PostIdempotentJsonAsync(
                        clients[i].Client,
                        "/api/v1/admin/cod-settlements",
                        new
                        {
                            carrierName = "GHN",
                            settledAt = settledAtStr,
                            paymentIds = batches[i],
                            feeVnd = 10_000L
                        },
                        Guid.CreateVersion7().ToString("D"),
                        clients[i].Csrf);
                    return (Index: i, resp.StatusCode, Body: await resp.Content.ReadAsStringAsync());
                })).ToArray();

                var results = await Task.WhenAll(tasks);
                Assert.DoesNotContain(results, r => (int)r.StatusCode >= 500);
                var winner = Assert.Single(results, r => r.StatusCode == HttpStatusCode.Created);
                var loser = Assert.Single(results, r => r.StatusCode == HttpStatusCode.Conflict);
                using (var loserDoc = JsonDocument.Parse(loser.Body))
                    Assert.Equal("payment_already_settled", loserDoc.RootElement.GetProperty("code").GetString());

                var winnerDto = JsonSerializer.Deserialize<CodSettlementCreatedView>(winner.Body, WebJson)!;
                Assert.Equal(1L, await ScalarAsync<long>(app, "SELECT count(*) FROM sales.cod_settlements WHERE carrier_name = 'GHN'"));
                Assert.Equal(winnerDto.SettledPaymentCount, (int)await ScalarAsync<long>(app, $"SELECT count(*) FROM sales.payments WHERE cod_settlement_id = '{winnerDto.SettlementId}' AND status = 'confirmed'"));

                if (winner.Index == 0)
                {
                    // [p1, p2, p3] won -> p4 MUST remain untouched awaiting_settlement (atomic rollback of loser).
                    Assert.Equal("awaiting_settlement", await ScalarAsync<string>(app, $"SELECT status FROM sales.payments WHERE id = '{d4.PaymentId}'"));
                    Assert.Equal("unpaid", await ScalarAsync<string>(app, $"SELECT payment_status FROM sales.orders WHERE id = '{d4.Order.Id}'"));
                }
                else
                {
                    // [p4, p3, p2, p1] won -> all 4 confirmed & paid.
                    Assert.Equal(4, winnerDto.SettledPaymentCount);
                    Assert.Equal("paid", await ScalarAsync<string>(app, $"SELECT payment_status FROM sales.orders WHERE id = '{d4.Order.Id}'"));
                }
            }

            // Race 2: 6 concurrent workers alternating [pA, pB] and [pB, pA] in opposite order -> exact 1 x 201 and 5 x 409, 0 deadlocks!
            {
                var gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
                var ready = 0;
                var tasks = Enumerable.Range(0, 6).Select(i => Task.Run(async () =>
                {
                    if (Interlocked.Increment(ref ready) == 6) gate.TrySetResult();
                    await gate.Task;
                    var ids = i % 2 == 0
                        ? new[] { dA.PaymentId, dB.PaymentId }
                        : new[] { dB.PaymentId, dA.PaymentId };
                    using var resp = await PostIdempotentJsonAsync(
                        clients[i].Client,
                        "/api/v1/admin/cod-settlements",
                        new
                        {
                            carrierName = "GHTK",
                            settledAt = settledAtStr,
                            paymentIds = ids,
                            feeVnd = 5_000L
                        },
                        Guid.CreateVersion7().ToString("D"),
                        clients[i].Csrf);
                    return (resp.StatusCode, Body: await resp.Content.ReadAsStringAsync());
                })).ToArray();

                var results = await Task.WhenAll(tasks);
                Assert.DoesNotContain(results, r => (int)r.StatusCode >= 500);
                Assert.Equal(1, results.Count(r => r.StatusCode == HttpStatusCode.Created));
                Assert.Equal(5, results.Count(r => r.StatusCode == HttpStatusCode.Conflict));
                Assert.All(results.Where(r => r.StatusCode == HttpStatusCode.Conflict), r =>
                {
                    using var doc = JsonDocument.Parse(r.Body);
                    Assert.Equal("payment_already_settled", doc.RootElement.GetProperty("code").GetString());
                });
                Assert.Equal(1L, await ScalarAsync<long>(app, "SELECT count(*) FROM sales.cod_settlements WHERE carrier_name = 'GHTK'"));
            }

            // Race 3: Concurrent COD settlement vs VoidPayment on the exact same payment -> 1 wins, 1 returns 409, 0 deadlocks!
            {
                var gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
                var ready = 0;

                var settleTask = Task.Run(async () =>
                {
                    if (Interlocked.Increment(ref ready) == 2) gate.TrySetResult();
                    await gate.Task;
                    using var resp = await PostIdempotentJsonAsync(
                        clients[0].Client,
                        "/api/v1/admin/cod-settlements",
                        new
                        {
                            carrierName = "ViettelPost",
                            settledAt = settledAtStr,
                            paymentIds = new[] { dVoidRace.PaymentId },
                            feeVnd = 0L
                        },
                        Guid.CreateVersion7().ToString("D"),
                        clients[0].Csrf);
                    return (resp.StatusCode, Body: await resp.Content.ReadAsStringAsync());
                });

                var voidTask = Task.Run(async () =>
                {
                    if (Interlocked.Increment(ref ready) == 2) gate.TrySetResult();
                    await gate.Task;
                    using var req = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/admin/payments/{dVoidRace.PaymentId}/void")
                    {
                        Content = JsonContent.Create(new { reason = "Concurrent void vs COD settlement" })
                    };
                    req.Headers.Add("X-CSRF-TOKEN", clients[1].Csrf);
                    using var resp = await clients[1].Client.SendAsync(req);
                    return (resp.StatusCode, Body: await resp.Content.ReadAsStringAsync());
                });

                var settleRes = await settleTask;
                var voidRes = await voidTask;

                Assert.True((int)settleRes.StatusCode < 500, settleRes.Body);
                Assert.True((int)voidRes.StatusCode < 500, voidRes.Body);

                if (settleRes.StatusCode == HttpStatusCode.Created)
                {
                    Assert.Equal(HttpStatusCode.Conflict, voidRes.StatusCode);
                    using var doc = JsonDocument.Parse(voidRes.Body);
                    Assert.Equal("payment_settled_cod", doc.RootElement.GetProperty("code").GetString());
                    Assert.Equal("confirmed", await ScalarAsync<string>(app, $"SELECT status FROM sales.payments WHERE id = '{dVoidRace.PaymentId}'"));
                }
                else
                {
                    Assert.Equal(HttpStatusCode.Conflict, settleRes.StatusCode);
                    Assert.Equal(HttpStatusCode.OK, voidRes.StatusCode);
                    using var doc = JsonDocument.Parse(settleRes.Body);
                    Assert.Equal("payment_not_awaiting_settlement", doc.RootElement.GetProperty("code").GetString());
                    Assert.Equal("voided", await ScalarAsync<string>(app, $"SELECT status FROM sales.payments WHERE id = '{dVoidRace.PaymentId}'"));
                }
            }
        }
        finally
        {
            foreach (var (c, _) in clients)
                c.Dispose();
        }
    }
}
