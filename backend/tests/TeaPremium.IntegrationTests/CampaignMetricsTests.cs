using System.Data;
using System.Data.Common;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using TeaPremium.Application.Finance;
using TeaPremium.Application.Marketing;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Marketing;
using TeaPremium.Domain.Orders;
using TeaPremium.Infrastructure.Marketing;
using TeaPremium.Infrastructure.Persistence;
using static TeaPremium.IntegrationTests.AdminOrdersPricingSecurityAndBackfillTests;
using static TeaPremium.IntegrationTests.CustomersApiTests;
using static TeaPremium.IntegrationTests.OrderConcurrencyTests;
using PersistenceOrder = TeaPremium.Infrastructure.Persistence.Order;

namespace TeaPremium.IntegrationTests;

[System.Diagnostics.CodeAnalysis.SuppressMessage("Naming", "CA1707", Justification = "Preserve required BR/AC/GAP identifiers in test names.")]
public sealed class CampaignMetricsTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private const string CampaignsRoot = "/api/v1/admin/campaigns";
    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    private sealed class FixedClock(DateTimeOffset utcNow) : IClock
    {
        public DateTimeOffset UtcNow => utcNow;
    }

    private static readonly string[] CostGatedJsonKeys =
    [
        "soldCogsVnd",
        "returnRestockCogsVnd",
        "cogsVnd",
        "grossProfitVnd",
        "profitAfterMarketingVnd",
        "roiPercent",
        "missingOrderLineCostCount",
        "profitDefinitionNote",
        "profitWarningMessage"
    ];

    private static readonly string[] ForbiddenPiiJsonKeys =
    [
        "phone",
        "phoneE164",
        "email",
        "contactEmail",
        "fullName",
        "zaloName",
        "addressLine"
    ];

    [Fact]
    public async Task P504GapP508ZeroDriftMathBoundariesBackfilledRefundKindsC2MarkersAndPnlParity()
    {
        var now = new DateTimeOffset(2026, 12, 26, 4, 0, 0, TimeSpan.Zero);
        var clock = new FixedClock(now);
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions { Clock = clock });
        await app.LoginAsync();

        var (customerId, productId, variantId, _) = await SeedProductVariantAndCustomerAsync(
            app,
            isUniquePiece: false,
            onHand: 10,
            priceVnd: 1_000_000L,
            suffix: "p504a");
        var (_, productId2, variantId2, _) = await SeedProductVariantAndCustomerAsync(
            app,
            isUniquePiece: false,
            onHand: 10,
            priceVnd: 400_000L,
            suffix: "p504a2");

        var customer2Id = await SeedAdditionalCustomerAsync(app, "KH504002", "Khách B P504", "+84905111002");
        var customer3Id = await SeedAdditionalCustomerAsync(app, "KH504003", "Khách C P504", "+84905111003");

        // Create primary campaign with [2026-12-01T00:00:00Z, 2026-12-10T00:00:00Z] -> order window [2026-12-01, 2026-12-24).
        var startsAt = new DateTimeOffset(2026, 12, 1, 0, 0, 0, TimeSpan.Zero);
        var endsAt = new DateTimeOffset(2026, 12, 10, 0, 0, 0, TimeSpan.Zero);
        var camp1 = await CreateCampaignAsync(app, "p504-main-camp", "Chiến dịch chính P5-04", "zalo_personal", startsAt, endsAt, 2_000_000L);
        var campOther = await CreateCampaignAsync(app, "p504-other-camp", "Chiến dịch khác P5-04", "zalo_personal", startsAt, endsAt, 1_000_000L);

        var ownerStaffId = app.OwnerId;
        await using (var db = app.OwnerContext())
        {

            // 1. Seed 3 recipients (sent, selected, skipped) + tracking links + bot/human clicks.
            var link1 = new TrackingLink
            {
                Id = Guid.CreateVersion7(),
                Code = "P504Lk01",
                TargetPath = "/",
                CampaignId = camp1.Id,
                CustomerId = customerId,
                Channel = "zalo_personal",
                ClickCount = 2,
                CreatedBy = ownerStaffId,
                CreatedAt = startsAt.UtcDateTime
            };
            var link2 = new TrackingLink
            {
                Id = Guid.CreateVersion7(),
                Code = "P504Lk02",
                TargetPath = "/",
                CampaignId = camp1.Id,
                CustomerId = customer2Id,
                Channel = "zalo_personal",
                ClickCount = 0,
                CreatedBy = ownerStaffId,
                CreatedAt = startsAt.UtcDateTime
            };
            var link3 = new TrackingLink
            {
                Id = Guid.CreateVersion7(),
                Code = "P504Lk03",
                TargetPath = "/",
                CampaignId = camp1.Id,
                CustomerId = customer3Id,
                Channel = "zalo_personal",
                ClickCount = 0,
                CreatedBy = ownerStaffId,
                CreatedAt = startsAt.UtcDateTime
            };
            var linkStandalone = new TrackingLink
            {
                Id = Guid.CreateVersion7(),
                Code = "P504Lk04",
                TargetPath = "/",
                CampaignId = camp1.Id,
                CustomerId = null,
                Channel = "zalo_personal",
                ClickCount = 1,
                CreatedBy = ownerStaffId,
                CreatedAt = startsAt.UtcDateTime
            };

            db.Set<TrackingLink>().AddRange(link1, link2, link3, linkStandalone);

            db.Set<CampaignRecipient>().AddRange(
                new CampaignRecipient
                {
                    Id = Guid.CreateVersion7(),
                    CampaignId = camp1.Id,
                    CustomerId = customerId,
                    TrackingLinkId = link1.Id,
                    Status = "sent",
                    SentAt = startsAt.UtcDateTime.AddHours(1),
                    SentBy = ownerStaffId
                },
                new CampaignRecipient
                {
                    Id = Guid.CreateVersion7(),
                    CampaignId = camp1.Id,
                    CustomerId = customer2Id,
                    TrackingLinkId = link2.Id,
                    Status = "selected"
                },
                new CampaignRecipient
                {
                    Id = Guid.CreateVersion7(),
                    CampaignId = camp1.Id,
                    CustomerId = customer3Id,
                    TrackingLinkId = link3.Id,
                    Status = "skipped",
                    SkipReason = "Tạm hoãn"
                });

            // Recipient 1: 2 non-bot clicks + 1 bot click -> counts as 1 clicked recipient, 2 non-bot clicks.
            // Recipient 2: 1 bot click ONLY -> does NOT count as clicked recipient.
            // Standalone campaign link: 1 non-bot click -> enters totalNonBotClicksCount (total = 3), not clickedRecipientsCount.
            db.Set<LinkClick>().AddRange(
                new LinkClick { Id = Guid.CreateVersion7(), LinkId = link1.Id, VisitorId = Guid.NewGuid(), ClickedAt = startsAt.UtcDateTime.AddHours(2), IsBot = false },
                new LinkClick { Id = Guid.CreateVersion7(), LinkId = link1.Id, VisitorId = Guid.NewGuid(), ClickedAt = startsAt.UtcDateTime.AddHours(3), IsBot = false },
                new LinkClick { Id = Guid.CreateVersion7(), LinkId = link1.Id, VisitorId = Guid.NewGuid(), ClickedAt = startsAt.UtcDateTime.AddHours(4), IsBot = true },
                new LinkClick { Id = Guid.CreateVersion7(), LinkId = link2.Id, VisitorId = Guid.NewGuid(), ClickedAt = startsAt.UtcDateTime.AddHours(5), IsBot = true },
                new LinkClick { Id = Guid.CreateVersion7(), LinkId = linkStandalone.Id, VisitorId = Guid.NewGuid(), ClickedAt = startsAt.UtcDateTime.AddHours(6), IsBot = false });

            // 2. Seed orders testing every window & flag boundary.
            // Order A: 1 second BEFORE startsAt (2026-11-30T23:59:59Z), delivered 2026-12-01 08:00 VN -> EXCLUDED from campaign metrics & [2026-12-02, 2026-12-25) VN P&L.
            var orderBeforeStart = BuildOrder(
                "TP261130504A", customerId, camp1.Id, OrderStatus.Delivered,
                placedAtUtc: startsAt.UtcDateTime.AddSeconds(-1),
                deliveredAtUtc: new DateTime(2026, 12, 1, 1, 0, 0, DateTimeKind.Utc),
                subtotalVnd: 999_000L, discountVnd: 0L, shippingFeeVnd: 10_000L, isBackfilled: false);

            // Order B: EXACT startsAt (2026-12-01T00:00:00Z), delivered -> INCLUDED.
            // R1 = 2_000_000 - 200_000 = 1_800_000, S = 50_000.
            var orderAtStart = BuildOrder(
                "TP261201504B", customerId, camp1.Id, OrderStatus.Delivered,
                placedAtUtc: startsAt.UtcDateTime,
                deliveredAtUtc: new DateTime(2026, 12, 3, 5, 0, 0, DateTimeKind.Utc),
                subtotalVnd: 2_000_000L, discountVnd: 200_000L, shippingFeeVnd: 50_000L, isBackfilled: false);

            // Order C: 1 second BEFORE endsAt + 14d (2026-12-23T23:59:59Z), delivered -> INCLUDED.
            // R1 = 1_000_000, S = 30_000.
            var orderBeforeEndGrace = BuildOrder(
                "TP261223504C", customer2Id, camp1.Id, OrderStatus.Delivered,
                placedAtUtc: endsAt.UtcDateTime.AddDays(14).AddSeconds(-1),
                deliveredAtUtc: new DateTime(2026, 12, 24, 5, 0, 0, DateTimeKind.Utc),
                subtotalVnd: 1_000_000L, discountVnd: 0L, shippingFeeVnd: 30_000L, isBackfilled: false);

            // Order D: EXACT endsAt + 14d (2026-12-24T00:00:00Z), delivered -> EXCLUDED (half-open upper bound).
            var orderAtEndGrace = BuildOrder(
                "TP261224504D", customer3Id, camp1.Id, OrderStatus.Delivered,
                placedAtUtc: endsAt.UtcDateTime.AddDays(14),
                deliveredAtUtc: new DateTime(2026, 12, 25, 5, 0, 0, DateTimeKind.Utc),
                subtotalVnd: 777_000L, discountVnd: 0L, shippingFeeVnd: 20_000L, isBackfilled: false);

            // Order E: inside window, delivered, is_backfilled = true -> EXCLUDED.
            var orderBackfilled = BuildOrder(
                "TP261205504E", customerId, camp1.Id, OrderStatus.Delivered,
                placedAtUtc: new DateTime(2026, 12, 5, 10, 0, 0, DateTimeKind.Utc),
                deliveredAtUtc: new DateTime(2026, 12, 6, 10, 0, 0, DateTimeKind.Utc),
                subtotalVnd: 888_000L, discountVnd: 0L, shippingFeeVnd: 15_000L, isBackfilled: true);

            // Order F: inside window, NOT delivered (confirmed) -> counts in attributedOrdersCount, NOT delivered/revenue/COGS.
            var orderConfirmed = BuildOrder(
                "TP261206504F", customer2Id, camp1.Id, OrderStatus.Confirmed,
                placedAtUtc: new DateTime(2026, 12, 6, 10, 0, 0, DateTimeKind.Utc),
                deliveredAtUtc: null,
                subtotalVnd: 666_000L, discountVnd: 0L, shippingFeeVnd: 25_000L, isBackfilled: false);

            db.Set<PersistenceOrder>().AddRange(
                orderBeforeStart,
                orderAtStart,
                orderBeforeEndGrace,
                orderAtEndGrace,
                orderBackfilled,
                orderConfirmed);

            // Order lines for C1 & missingOrderLineCostCount.
            db.Set<OrderLine>().AddRange(
                BuildOrderLine(orderAtStart.Id, productId, variantId, "SKU-504-1", quantity: 2, unitPriceVnd: 800_000L, unitCostVnd: 400_000L), // C1 += 800_000
                BuildOrderLine(orderAtStart.Id, productId2, variantId2, "SKU-504-2", quantity: 1, unitPriceVnd: 400_000L, unitCostVnd: null),     // missingCost += 1
                BuildOrderLine(orderBeforeEndGrace.Id, productId, variantId, "SKU-504-3", quantity: 1, unitPriceVnd: 1_000_000L, unitCostVnd: 350_000L), // C1 += 350_000
                BuildOrderLine(orderConfirmed.Id, productId, variantId, "SKU-504-4", quantity: 1, unitPriceVnd: 666_000L, unitCostVnd: 200_000L), // undelivered -> excluded
                BuildOrderLine(orderBackfilled.Id, productId, variantId, "SKU-504-5", quantity: 1, unitPriceVnd: 888_000L, unitCostVnd: 300_000L)); // backfilled -> excluded

            // 3. Refunds on Order B: return + adjustment INCLUDED; overpayment + cancellation EXCLUDED (O3b).
            var retReq = new ReturnRequest
            {
                Id = Guid.CreateVersion7(),
                Code = "RT261205-504",
                OrderId = orderAtStart.Id,
                Reason = "damaged_in_transit",
                Description = "Vỡ nắp ấm",
                Status = "resolved",
                Resolution = "refund",
                RequestedAt = new DateTime(2026, 12, 4, 5, 0, 0, DateTimeKind.Utc),
                ResolvedAt = new DateTime(2026, 12, 5, 5, 0, 0, DateTimeKind.Utc),
                CreatedBy = ownerStaffId
            };
            db.Set<ReturnRequest>().Add(retReq);

            db.Set<Refund>().AddRange(
                BuildRefund(orderAtStart.Id, retReq.Id, RefundKind.Return, 300_000L, new DateTime(2026, 12, 5, 6, 0, 0, DateTimeKind.Utc), ownerStaffId),
                BuildRefund(orderAtStart.Id, null, RefundKind.Adjustment, 100_000L, new DateTime(2026, 12, 6, 6, 0, 0, DateTimeKind.Utc), ownerStaffId),
                BuildRefund(orderAtStart.Id, null, RefundKind.Overpayment, 500_000L, new DateTime(2026, 12, 7, 6, 0, 0, DateTimeKind.Utc), ownerStaffId),
                BuildRefund(orderAtStart.Id, null, RefundKind.Cancellation, 400_000L, new DateTime(2026, 12, 8, 6, 0, 0, DateTimeKind.Utc), ownerStaffId));

            // 4. Stock movements for C2 (GAP-P4-01 & G16):
            // Only return_restock + ref_type='return' + reason starting with 'return_receive_goods:' enters C2.
            var dummyShipmentId = Guid.CreateVersion7();
            db.Set<StockMovement>().AddRange(
                new StockMovement
                {
                    Id = Guid.CreateVersion7(),
                    VariantId = variantId,
                    MovementType = "return_restock",
                    Quantity = 1,
                    OnHandAfter = 11,
                    UnitCostVnd = 250_000L,
                    RefType = "return",
                    RefId = retReq.Id,
                    Reason = ReturnInventoryMarkers.ReceiveGoods(retReq.Id),
                    ActorType = "staff",
                    ActorId = ownerStaffId,
                    OccurredAt = new DateTime(2026, 12, 5, 7, 0, 0, DateTimeKind.Utc),
                    CreatedAt = new DateTime(2026, 12, 5, 7, 0, 0, DateTimeKind.Utc)
                },
                new StockMovement
                {
                    Id = Guid.CreateVersion7(),
                    VariantId = variantId,
                    MovementType = "return_restock",
                    Quantity = 1,
                    OnHandAfter = 12,
                    UnitCostVnd = 300_000L,
                    RefType = "return",
                    RefId = retReq.Id,
                    Reason = ReturnInventoryMarkers.ReplacementReturned(dummyShipmentId), // EXCLUDED (reverses F, never C2)
                    ActorType = "staff",
                    ActorId = ownerStaffId,
                    OccurredAt = new DateTime(2026, 12, 5, 8, 0, 0, DateTimeKind.Utc),
                    CreatedAt = new DateTime(2026, 12, 5, 8, 0, 0, DateTimeKind.Utc)
                },
                new StockMovement
                {
                    Id = Guid.CreateVersion7(),
                    VariantId = variantId,
                    MovementType = "return_restock",
                    Quantity = 1,
                    OnHandAfter = 13,
                    UnitCostVnd = 350_000L,
                    RefType = "order", // EXCLUDED (G16 failed order shipment restock)
                    RefId = orderAtStart.Id,
                    Reason = ReturnInventoryMarkers.ReceiveGoods(retReq.Id),
                    ActorType = "staff",
                    ActorId = ownerStaffId,
                    OccurredAt = new DateTime(2026, 12, 5, 9, 0, 0, DateTimeKind.Utc),
                    CreatedAt = new DateTime(2026, 12, 5, 9, 0, 0, DateTimeKind.Utc)
                });

            // 5. Expenses: campaign marketing included; other campaign & non-marketing excluded.
            db.Set<Expense>().AddRange(
                new Expense
                {
                    Id = Guid.CreateVersion7(),
                    Category = "marketing",
                    AmountVnd = 600_000L,
                    IncurredOn = new DateOnly(2026, 12, 2),
                    Channel = "zalo_personal",
                    CampaignId = camp1.Id,
                    Description = "Thiết kế hình ảnh chiến dịch",
                    CreatedBy = ownerStaffId,
                    CreatedAt = startsAt.UtcDateTime
                },
                new Expense
                {
                    Id = Guid.CreateVersion7(),
                    Category = "marketing",
                    AmountVnd = 400_000L,
                    IncurredOn = new DateOnly(2026, 12, 4),
                    Channel = "zalo_personal",
                    CampaignId = camp1.Id,
                    Description = "Quà tặng mẫu kèm chiến dịch",
                    CreatedBy = ownerStaffId,
                    CreatedAt = startsAt.UtcDateTime
                },
                new Expense
                {
                    Id = Guid.CreateVersion7(),
                    Category = "marketing",
                    AmountVnd = 500_000L,
                    IncurredOn = new DateOnly(2026, 12, 4),
                    Channel = "zalo_personal",
                    CampaignId = campOther.Id, // Other campaign -> excluded
                    Description = "Chiến dịch khác",
                    CreatedBy = ownerStaffId,
                    CreatedAt = startsAt.UtcDateTime
                },
                new Expense
                {
                    Id = Guid.CreateVersion7(),
                    Category = "fixed",
                    AmountVnd = 900_000L,
                    IncurredOn = new DateOnly(2026, 12, 1),
                    Channel = null,
                    CampaignId = null, // Non-marketing -> excluded
                    Description = "Thuê mặt bằng",
                    CreatedBy = ownerStaffId,
                    CreatedAt = startsAt.UtcDateTime
                });

            await db.SaveChangesAsync();
        }

        // Call GET /api/v1/admin/campaigns/{id}/metrics as owner (has marketing.write + costs.read).
        using var resp = await app.Client.GetAsync($"{CampaignsRoot}/{camp1.Id}/metrics");
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        Assert.True(resp.Headers.CacheControl?.NoStore);

        var rawJson = await resp.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(rawJson);
        foreach (var piiKey in ForbiddenPiiJsonKeys)
        {
            Assert.False(doc.RootElement.TryGetProperty(piiKey, out _), $"Metrics JSON must never contain PII key '{piiKey}'.");
        }

        var metrics = JsonSerializer.Deserialize<CampaignMetricsView>(rawJson, WebJson)!;
        Assert.Equal(camp1.Id, metrics.CampaignId);
        Assert.Equal("p504-main-camp", metrics.CampaignCode);
        Assert.Equal(startsAt, metrics.AttributionWindowStartsAt);
        Assert.Equal(endsAt.AddDays(14), metrics.AttributionWindowEndsAtExclusive);
        Assert.Equal(now, metrics.GeneratedAtUtc);

        // Funnel assertions
        Assert.Equal(3L, metrics.RecipientsCount);
        Assert.Equal(1L, metrics.SelectedRecipientsCount);
        Assert.Equal(1L, metrics.SentRecipientsCount);
        Assert.Equal(1L, metrics.SkippedRecipientsCount);
        Assert.Equal(1L, metrics.ClickedRecipientsCount);
        Assert.Equal(3L, metrics.TotalNonBotClicksCount);
        Assert.Equal(100.00m, metrics.ClickRatePercent);
        Assert.Equal(3L, metrics.AttributedOrdersCount); // B, C, F (excludes A, D, E)
        Assert.Equal(2L, metrics.DeliveredOrdersCount);  // B, C
        Assert.Equal(200.00m, metrics.ConversionRatePercent);

        // Zero-drift revenue & COGS & profit assertions
        Assert.Equal(2_800_000L, metrics.GrossMerchandiseVnd);    // 1_800_000 + 1_000_000
        Assert.Equal(80_000L, metrics.ShippingFeeRevenueVnd);     // 50_000 + 30_000
        Assert.Equal(400_000L, metrics.RefundsVnd);               // 300_000 (return) + 100_000 (adjustment)
        Assert.Equal(2_480_000L, metrics.NetRevenueVnd);          // 2_800_000 + 80_000 - 400_000
        Assert.Equal(1_000_000L, metrics.MarketingExpenseVnd);    // 600_000 + 400_000
        Assert.Equal(1_150_000L, metrics.SoldCogsVnd);            // 2*400_000 + 1*350_000
        Assert.Equal(250_000L, metrics.ReturnRestockCogsVnd);     // return_receive_goods:* only
        Assert.Equal(900_000L, metrics.CogsVnd);                  // 1_150_000 - 250_000
        Assert.Equal(1_580_000L, metrics.GrossProfitVnd);         // 2_480_000 - 900_000
        Assert.Equal(580_000L, metrics.ProfitAfterMarketingVnd);  // 1_580_000 - 1_000_000
        Assert.Equal(58.00m, metrics.RoiPercent);
        Assert.Equal(1L, metrics.MissingOrderLineCostCount);
        Assert.Equal(CampaignMetricsCalculator.ProfitDefinitionNote, metrics.ProfitDefinitionNote);
        Assert.Equal(CampaignMetricsCalculator.IncompleteProfitWarning, metrics.ProfitWarningMessage);

        // Cross-check parity with P&L report over [2026-12-02, 2026-12-25) VN calendar (covers delivered orders B & C, excludes A on Dec 1 VN and D on Dec 25 VN).
        using var pnlResp = await app.Client.GetAsync("/api/v1/admin/reports/pnl?from=2026-12-02&to=2026-12-25&includeBackfilled=false");
        Assert.Equal(HttpStatusCode.OK, pnlResp.StatusCode);
        var pnl = (await pnlResp.Content.ReadFromJsonAsync<PnlReportView>(WebJson))!;
        Assert.Equal(pnl.DeliveredOrdersCount, metrics.DeliveredOrdersCount);
        Assert.Equal(pnl.GrossMerchandiseVnd, metrics.GrossMerchandiseVnd);
        Assert.Equal(pnl.ShippingFeeRevenueVnd, metrics.ShippingFeeRevenueVnd);
        Assert.Equal(pnl.RefundsVnd, metrics.RefundsVnd);
        Assert.Equal(pnl.NetRevenueVnd, metrics.NetRevenueVnd);
        Assert.Equal(pnl.SoldCogsVnd, metrics.SoldCogsVnd);
        Assert.Equal(pnl.ReturnRestockCogsVnd, metrics.ReturnRestockCogsVnd);
        Assert.Equal(pnl.CogsVnd, metrics.CogsVnd);
        Assert.Equal(pnl.GrossProfitVnd, metrics.GrossProfitVnd);
        Assert.Equal(pnl.Completeness.MissingOrderLineCostCount, metrics.MissingOrderLineCostCount);
    }

    [Fact]
    public async Task P504GapP508NullStartsEndsBoundsNegativeProfitNegativeRoiZeroSpendAndCostsReadJsonOmission()
    {
        var clock = new FixedClock(new DateTimeOffset(2026, 12, 20, 8, 0, 0, TimeSpan.Zero));
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions { Clock = clock });
        await app.LoginAsync();

        var (customerId, productId, variantId, _) = await SeedProductVariantAndCustomerAsync(
            app,
            isUniquePiece: false,
            onHand: 10,
            priceVnd: 500_000L,
            suffix: "p504b");

        // 3 campaigns for null window boundaries:
        // 1) both null (unbounded), M = 0 -> roiPercent explicit null for owner
        var campBothNull = await CreateCampaignAsync(app, "p504-null-both", "Không giới hạn ngày", "zalo_personal", null, null, null);
        // 2) startsAt set, endsAt null (lower bound only), negative GP & negative profitAfterMarketing & negative ROI
        var startOnly = new DateTimeOffset(2026, 12, 10, 0, 0, 0, TimeSpan.Zero);
        var campStartOnly = await CreateCampaignAsync(app, "p504-start-only", "Chỉ có ngày bắt đầu", "zalo_personal", startOnly, null, 2_000_000L);
        // 3) startsAt null, endsAt set (upper bound +14d only)
        var endOnly = new DateTimeOffset(2026, 12, 5, 0, 0, 0, TimeSpan.Zero);
        var campEndOnly = await CreateCampaignAsync(app, "p504-end-only", "Chỉ có ngày kết thúc", "zalo_personal", null, endOnly, 500_000L);

        await using (var db = app.OwnerContext())
        {
            var ownerStaffId = app.OwnerId;

            // Campaign 1 (both null, M = 0): very old order + far future order included; backfilled excluded.
            var o1Old = BuildOrder("TP2501015041", customerId, campBothNull.Id, OrderStatus.Delivered,
                new DateTime(2025, 1, 1, 0, 0, 0, DateTimeKind.Utc), new DateTime(2025, 1, 2, 0, 0, 0, DateTimeKind.Utc),
                500_000L, 0L, 20_000L, isBackfilled: false);
            var o1Future = BuildOrder("TP2706015042", customerId, campBothNull.Id, OrderStatus.Delivered,
                new DateTime(2027, 6, 1, 0, 0, 0, DateTimeKind.Utc), new DateTime(2027, 6, 2, 0, 0, 0, DateTimeKind.Utc),
                300_000L, 0L, 0L, isBackfilled: false);
            var o1Backfill = BuildOrder("TP260601504B", customerId, campBothNull.Id, OrderStatus.Delivered,
                new DateTime(2026, 6, 1, 0, 0, 0, DateTimeKind.Utc), new DateTime(2026, 6, 2, 0, 0, 0, DateTimeKind.Utc),
                900_000L, 0L, 0L, isBackfilled: true);

            // Campaign 2 (startOnly, negative GP & negative profitAfterMarketing & negative ROI):
            var o2Before = BuildOrder("TP2612095040", customerId, campStartOnly.Id, OrderStatus.Delivered,
                startOnly.UtcDateTime.AddSeconds(-1), startOnly.UtcDateTime, 400_000L, 0L, 0L, isBackfilled: false);
            var o2In = BuildOrder("TP2612155041", customerId, campStartOnly.Id, OrderStatus.Delivered,
                startOnly.UtcDateTime.AddDays(5), startOnly.UtcDateTime.AddDays(6),
                500_000L, 0L, 0L, isBackfilled: false);

            // Campaign 3 (endOnly -> < 2026-12-19T00:00:00Z):
            var o3Old = BuildOrder("TP2405015041", customerId, campEndOnly.Id, OrderStatus.Delivered,
                new DateTime(2024, 5, 1, 0, 0, 0, DateTimeKind.Utc), new DateTime(2024, 5, 2, 0, 0, 0, DateTimeKind.Utc),
                700_000L, 0L, 0L, isBackfilled: false);
            var o3AfterGrace = BuildOrder("TP2612195042", customerId, campEndOnly.Id, OrderStatus.Delivered,
                endOnly.UtcDateTime.AddDays(14), endOnly.UtcDateTime.AddDays(15),
                700_000L, 0L, 0L, isBackfilled: false);

            db.Set<PersistenceOrder>().AddRange(o1Old, o1Future, o1Backfill, o2Before, o2In, o3Old, o3AfterGrace);
            db.Set<OrderLine>().AddRange(
                BuildOrderLine(o1Old.Id, productId, variantId, "SKU-N1", 1, 500_000L, 200_000L),
                BuildOrderLine(o1Future.Id, productId, variantId, "SKU-N2", 1, 300_000L, 100_000L),
                BuildOrderLine(o2In.Id, productId, variantId, "SKU-S1", 1, 500_000L, 700_000L), // C1 > R1 -> GP < 0
                BuildOrderLine(o3Old.Id, productId, variantId, "SKU-E1", 1, 700_000L, 300_000L));

            // Commercial refund of 200_000 on o2In -> NR = 300_000, C1 = 700_000, GP = -400_000.
            db.Set<Refund>().Add(BuildRefund(o2In.Id, null, RefundKind.Adjustment, 200_000L, startOnly.UtcDateTime.AddDays(7), ownerStaffId));

            // Marketing expense of 1_000_000 on campStartOnly -> profitAfterMarketingVnd = -1_400_000, ROI = -140.00%.
            db.Set<Expense>().Add(new Expense
            {
                Id = Guid.CreateVersion7(),
                Category = "marketing",
                AmountVnd = 1_000_000L,
                IncurredOn = new DateOnly(2026, 12, 12),
                Channel = "zalo_personal",
                CampaignId = campStartOnly.Id,
                Description = "Chi phí chạy quảng bá",
                CreatedBy = ownerStaffId,
                CreatedAt = startOnly.UtcDateTime
            });

            await db.SaveChangesAsync();
        }

        // 1) Anonymous -> 401 + no-store.
        using (var anonClient = app.Factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new("https://localhost"), AllowAutoRedirect = false }))
        {
            using var anonResp = await anonClient.GetAsync($"{CampaignsRoot}/{campBothNull.Id}/metrics");
            await AssertProblemAsync(anonResp, HttpStatusCode.Unauthorized, "unauthenticated");
            Assert.True(anonResp.Headers.CacheControl?.NoStore);
        }

        // 2) Unknown campaign -> 404 not_found.
        using (var notFoundResp = await app.Client.GetAsync($"{CampaignsRoot}/{Guid.NewGuid()}/metrics"))
        {
            await AssertProblemAsync(notFoundResp, HttpStatusCode.NotFound, "not_found");
        }

        // 3) content role (no marketing.write) -> 403 forbidden.
        var contentEmail = await CreateStaffAsync(app, "content");
        using (var contentClient = app.Factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new("https://localhost"), AllowAutoRedirect = false }))
        {
            await LoginClientAsync(contentClient, contentEmail, StaffNewPassword);
            using var resp = await contentClient.GetAsync($"{CampaignsRoot}/{campBothNull.Id}/metrics");
            await AssertProblemAsync(resp, HttpStatusCode.Forbidden, "forbidden");
        }

        // 4) Owner on campBothNull (M == 0): null bounds + explicit roiPercent: null in raw JSON.
        using (var resp = await app.Client.GetAsync($"{CampaignsRoot}/{campBothNull.Id}/metrics"))
        {
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
            var raw = await resp.Content.ReadAsStringAsync();
            using var doc = JsonDocument.Parse(raw);
            Assert.True(doc.RootElement.TryGetProperty("roiPercent", out var roiProp));
            Assert.Equal(JsonValueKind.Null, roiProp.ValueKind);

            var view = JsonSerializer.Deserialize<CampaignMetricsView>(raw, WebJson)!;
            Assert.Null(view.AttributionWindowStartsAt);
            Assert.Null(view.AttributionWindowEndsAtExclusive);
            Assert.Equal(2L, view.AttributedOrdersCount);
            Assert.Equal(2L, view.DeliveredOrdersCount);
            Assert.Equal(820_000L, view.NetRevenueVnd);
            Assert.Equal(300_000L, view.CogsVnd);
            Assert.Equal(520_000L, view.GrossProfitVnd);
            Assert.Equal(0L, view.MarketingExpenseVnd);
            Assert.Equal(520_000L, view.ProfitAfterMarketingVnd);
            Assert.Null(view.RoiPercent);
            Assert.Equal(0L, view.MissingOrderLineCostCount);
            Assert.Null(view.ProfitWarningMessage);
        }

        // 5) Owner on campStartOnly: negative GP, negative profitAfterMarketingVnd, negative ROI (NEVER clamped to 0).
        using (var resp = await app.Client.GetAsync($"{CampaignsRoot}/{campStartOnly.Id}/metrics"))
        {
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
            var view = (await resp.Content.ReadFromJsonAsync<CampaignMetricsView>(WebJson))!;
            Assert.Equal(startOnly, view.AttributionWindowStartsAt);
            Assert.Null(view.AttributionWindowEndsAtExclusive);
            Assert.Equal(1L, view.DeliveredOrdersCount);
            Assert.Equal(300_000L, view.NetRevenueVnd);
            Assert.Equal(700_000L, view.CogsVnd);
            Assert.Equal(-400_000L, view.GrossProfitVnd);
            Assert.Equal(1_000_000L, view.MarketingExpenseVnd);
            Assert.Equal(-1_400_000L, view.ProfitAfterMarketingVnd);
            Assert.Equal(-140.00m, view.RoiPercent);
        }

        // 6) Owner on campEndOnly: unbounded lower, upper bound endsAt + 14d exclusive.
        using (var resp = await app.Client.GetAsync($"{CampaignsRoot}/{campEndOnly.Id}/metrics"))
        {
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
            var view = (await resp.Content.ReadFromJsonAsync<CampaignMetricsView>(WebJson))!;
            Assert.Null(view.AttributionWindowStartsAt);
            Assert.Equal(endOnly.AddDays(14), view.AttributionWindowEndsAtExclusive);
            Assert.Equal(1L, view.DeliveredOrdersCount);
            Assert.Equal(700_000L, view.NetRevenueVnd);
            Assert.Equal(300_000L, view.CogsVnd);
            Assert.Equal(400_000L, view.GrossProfitVnd);
        }

        // 7) sales role (has marketing.write, LACKS costs.read): raw JSON MUST OMIT ALL cost/profit/ROI keys completely!
        var salesEmail = await CreateStaffAsync(app, "sales");
        using (var salesClient = app.Factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new("https://localhost"), AllowAutoRedirect = false }))
        {
            await LoginClientAsync(salesClient, salesEmail, StaffNewPassword);
            using var resp = await salesClient.GetAsync($"{CampaignsRoot}/{campStartOnly.Id}/metrics");
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
            Assert.True(resp.Headers.CacheControl?.NoStore);

            var rawSalesJson = await resp.Content.ReadAsStringAsync();
            using var doc = JsonDocument.Parse(rawSalesJson);
            foreach (var costKey in CostGatedJsonKeys)
            {
                Assert.False(
                    doc.RootElement.TryGetProperty(costKey, out _),
                    $"Caller lacking costs.read must NOT receive JSON property '{costKey}' (not even 0 or null). Raw: {rawSalesJson}");
            }

            foreach (var piiKey in ForbiddenPiiJsonKeys)
            {
                Assert.False(doc.RootElement.TryGetProperty(piiKey, out _), $"Sales metrics JSON must never contain PII '{piiKey}'.");
            }

            // Public funnel, revenue & marketing spend fields are still returned accurately.
            Assert.Equal(1L, doc.RootElement.GetProperty("deliveredOrdersCount").GetInt64());
            Assert.Equal(300_000L, doc.RootElement.GetProperty("netRevenueVnd").GetInt64());
            Assert.Equal(1_000_000L, doc.RootElement.GetProperty("marketingExpenseVnd").GetInt64());
        }
    }

    [Fact]
    public async Task P504GapP508RepeatableReadSnapshotIsolationPreventsMidQueryPhantomOrders()
    {
        var now = new DateTimeOffset(2026, 12, 15, 8, 0, 0, TimeSpan.Zero);
        var clock = new FixedClock(now);
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions { Clock = clock });
        await app.LoginAsync();

        var (customerId, productId, variantId, _) = await SeedProductVariantAndCustomerAsync(
            app,
            isUniquePiece: false,
            onHand: 10,
            priceVnd: 1_000_000L,
            suffix: "p504rr");

        var camp = await CreateCampaignAsync(app, "p504-rr-snap", "Chiến dịch RepeatableRead", "zalo_personal", null, null, null);

        await using (var db = app.OwnerContext())
        {
            var initialOrder = BuildOrder(
                "TP261215RR01", customerId, camp.Id, OrderStatus.Delivered,
                new DateTime(2026, 12, 15, 1, 0, 0, DateTimeKind.Utc),
                new DateTime(2026, 12, 15, 2, 0, 0, DateTimeKind.Utc),
                1_000_000L, 0L, 0L, isBackfilled: false);
            db.Set<PersistenceOrder>().Add(initialOrder);
            db.Set<OrderLine>().Add(BuildOrderLine(initialOrder.Id, productId, variantId, "SKU-RR-1", 1, 1_000_000L, 400_000L));
            await db.SaveChangesAsync();
        }

        var interceptor = new RepeatableReadProbeInterceptor(async ct =>
        {
            // Commit a concurrent delivered order on an independent DB connection AFTER the snapshot transaction started!
            await using var writerDb = app.OwnerContext();
            var phantomOrder = BuildOrder(
                "TP261215RR02", customerId, camp.Id, OrderStatus.Delivered,
                new DateTime(2026, 12, 15, 3, 0, 0, DateTimeKind.Utc),
                new DateTime(2026, 12, 15, 4, 0, 0, DateTimeKind.Utc),
                2_000_000L, 0L, 0L, isBackfilled: false);
            writerDb.Set<PersistenceOrder>().Add(phantomOrder);
            writerDb.Set<OrderLine>().Add(BuildOrderLine(phantomOrder.Id, productId, variantId, "SKU-RR-2", 1, 2_000_000L, 700_000L));
            await writerDb.SaveChangesAsync(ct);
        });

        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseNpgsql(app.RuntimeConnection)
            .AddInterceptors(interceptor)
            .Options;

        CampaignMetricsView? firstSnapshot;
        await using (var probedDb = new AppDbContext(options))
        {
            var query = new EfCampaignMetricsQuery(probedDb);
            firstSnapshot = await query.GetAsync(camp.Id, canReadCosts: true, now, CancellationToken.None);
        }

        Assert.NotNull(firstSnapshot);
        Assert.Equal(IsolationLevel.RepeatableRead, interceptor.ObservedIsolationLevel);
        Assert.True(interceptor.SawReadOnlyTransactionCommand, "Expected SET TRANSACTION READ ONLY inside RepeatableRead snapshot.");
        Assert.True(interceptor.InjectedConcurrentCommit, "Probe must inject concurrent order commit mid-snapshot.");

        // Inside the first RepeatableRead snapshot, the concurrently committed phantom order MUST NOT be visible!
        Assert.Equal(1L, firstSnapshot!.DeliveredOrdersCount);
        Assert.Equal(1_000_000L, firstSnapshot.NetRevenueVnd);
        Assert.Equal(400_000L, firstSnapshot.CogsVnd);
        Assert.Equal(600_000L, firstSnapshot.GrossProfitVnd);

        // A brand-new snapshot after commit sees both orders.
        await using (var freshDb = app.OwnerContext())
        {
            var query = new EfCampaignMetricsQuery(freshDb);
            var secondSnapshot = await query.GetAsync(camp.Id, canReadCosts: true, now, CancellationToken.None);
            Assert.NotNull(secondSnapshot);
            Assert.Equal(2L, secondSnapshot!.DeliveredOrdersCount);
            Assert.Equal(3_000_000L, secondSnapshot.NetRevenueVnd);
            Assert.Equal(1_100_000L, secondSnapshot.CogsVnd);
        }
    }

    private sealed class RepeatableReadProbeInterceptor(Func<CancellationToken, Task> injectConcurrentWriteAsync)
        : DbCommandInterceptor, IDbTransactionInterceptor
    {
        public IsolationLevel? ObservedIsolationLevel { get; private set; }
        public bool SawReadOnlyTransactionCommand { get; private set; }
        public bool InjectedConcurrentCommit { get; private set; }
        private bool _sawCampaignHeaderSelect;

        public ValueTask<InterceptionResult<DbTransaction>> TransactionStartingAsync(
            DbConnection connection,
            TransactionStartingEventData eventData,
            InterceptionResult<DbTransaction> result,
            CancellationToken cancellationToken = default)
        {
            ObservedIsolationLevel = eventData.IsolationLevel;
            return ValueTask.FromResult(result);
        }

        public InterceptionResult<DbTransaction> TransactionStarting(
            DbConnection connection,
            TransactionStartingEventData eventData,
            InterceptionResult<DbTransaction> result)
        {
            ObservedIsolationLevel = eventData.IsolationLevel;
            return result;
        }

        public override ValueTask<InterceptionResult<int>> NonQueryExecutingAsync(
            DbCommand command,
            CommandEventData eventData,
            InterceptionResult<int> result,
            CancellationToken cancellationToken = default)
        {
            if (command.CommandText.Contains("SET TRANSACTION READ ONLY", StringComparison.OrdinalIgnoreCase))
            {
                SawReadOnlyTransactionCommand = true;
            }

            return ValueTask.FromResult(result);
        }

        public override async ValueTask<DbDataReader> ReaderExecutedAsync(
            DbCommand command,
            CommandExecutedEventData eventData,
            DbDataReader result,
            CancellationToken cancellationToken = default)
        {
            // Trigger concurrent commit immediately after the first SELECT (campaign header) establishes the RepeatableRead snapshot.
            if (!_sawCampaignHeaderSelect && command.CommandText.Contains("campaigns", StringComparison.OrdinalIgnoreCase))
            {
                _sawCampaignHeaderSelect = true;
                await injectConcurrentWriteAsync(cancellationToken);
                InjectedConcurrentCommit = true;
            }

            return result;
        }
    }

    private static async Task<CampaignDetailView> CreateCampaignAsync(
        P009Harness app,
        string code,
        string name,
        string channel,
        DateTimeOffset? startsAt,
        DateTimeOffset? endsAt,
        long? budgetVnd)
    {
        using var resp = await app.MutateAsync(HttpMethod.Post, CampaignsRoot, new
        {
            code,
            name,
            kind = "new_arrival",
            channel,
            startsAt,
            endsAt,
            budgetVnd
        });
        Assert.Equal(HttpStatusCode.Created, resp.StatusCode);
        return (await resp.Content.ReadFromJsonAsync<CampaignDetailView>(WebJson))!;
    }

    private static async Task<Guid> SeedAdditionalCustomerAsync(P009Harness app, string code, string fullName, string phoneE164)
    {
        var id = Guid.CreateVersion7();
        await using var db = app.OwnerContext();
        db.Set<Customer>().Add(new Customer
        {
            Id = id,
            Code = code,
            FullName = fullName,
            PhoneE164 = phoneE164,
            CustomerGroup = "retail",
            Origin = "web",
            AcquisitionSource = "direct",
            ContactStatus = "active",
            SearchText = fullName.ToLowerInvariant(),
            CreatedAt = DateTime.SpecifyKind(new DateTime(2026, 11, 1), DateTimeKind.Utc),
            UpdatedAt = DateTime.SpecifyKind(new DateTime(2026, 11, 1), DateTimeKind.Utc)
        });
        await db.SaveChangesAsync();
        return id;
    }

    private static PersistenceOrder BuildOrder(
        string code,
        Guid customerId,
        Guid campaignId,
        string status,
        DateTime placedAtUtc,
        DateTime? deliveredAtUtc,
        long subtotalVnd,
        long discountVnd,
        long shippingFeeVnd,
        bool isBackfilled)
    {
        var totalVnd = subtotalVnd - discountVnd + shippingFeeVnd;
        return new PersistenceOrder
        {
            Id = Guid.CreateVersion7(),
            Code = code,
            Origin = "admin",
            SalesChannel = "zalo_personal",
            CustomerId = customerId,
            Status = status,
            PaymentMethod = "bank_transfer",
            PaymentStatus = status == OrderStatus.Delivered ? "paid" : "unpaid",
            PaymentDueAt = isBackfilled ? null : placedAtUtc.AddHours(24),
            ContactName = "Khách Thử P504",
            ContactPhone = "+84905111099",
            ReceiverName = "Khách Thử P504",
            ReceiverPhone = "+84905111099",
            ProvinceCode = "01",
            ProvinceName = "Hà Nội",
            WardName = "Ba Đình",
            AddressLine = "12 Hoàng Diệu",
            SubtotalVnd = subtotalVnd,
            DiscountVnd = discountVnd,
            ShippingFeeVnd = shippingFeeVnd,
            TotalVnd = totalVnd,
            AcquisitionSource = "zalo_personal",
            IsFirstPurchase = false,
            CampaignId = campaignId,
            PlacedAt = placedAtUtc,
            DeliveredAt = deliveredAtUtc,
            IsBackfilled = isBackfilled,
            CreatedAt = placedAtUtc,
            UpdatedAt = deliveredAtUtc ?? placedAtUtc
        };
    }

    private static OrderLine BuildOrderLine(
        Guid orderId,
        Guid productId,
        Guid variantId,
        string sku,
        int quantity,
        long unitPriceVnd,
        long? unitCostVnd) => new()
        {
            Id = Guid.CreateVersion7(),
            OrderId = orderId,
            VariantId = variantId,
            ProductId = productId,
            Sku = sku,
            ProductName = "Ấm Tử Sa Thử P504",
            Quantity = quantity,
            ListPriceVnd = unitPriceVnd,
            UnitPriceVnd = unitPriceVnd,
            PriceSource = "list",
            LineTotalVnd = quantity * unitPriceVnd,
            UnitCostVnd = unitCostVnd,
            ReturnedQuantity = 0
        };

    private static Refund BuildRefund(
        Guid orderId,
        Guid? returnRequestId,
        string kind,
        long amountVnd,
        DateTime refundedAtUtc,
        Guid staffId) => new()
        {
            Id = Guid.CreateVersion7(),
            OrderId = orderId,
            ReturnRequestId = returnRequestId,
            Kind = kind,
            AmountVnd = amountVnd,
            ShippingAmountVnd = 0L,
            Method = "bank_transfer",
            Reason = $"Refund {kind}",
            RefundedAt = refundedAtUtc,
            CreatedBy = staffId,
            CreatedAt = refundedAtUtc
        };
}
