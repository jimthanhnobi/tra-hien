using TeaPremium.Domain.Finance;

namespace TeaPremium.UnitTests.Finance;

public sealed class ProductSlowStockCustomerCalculatorTests
{
    [Fact]
    public void BrFin07LargestRemainderAllocatesExactDiscountWithCanonicalUuidTieBreakAndZeroRoundingLoss()
    {
        // Canonical PostgreSQL UUID ordering: id1 < id2 < id3.
        // Intentionally pass unsorted order (id3, id1, id2) to prove deterministic canonical UUID tie-break!
        var id1 = Guid.Parse("01960000-0000-7000-8000-000000000001");
        var id2 = Guid.Parse("01960000-0000-7000-8000-000000000002");
        var id3 = Guid.Parse("01960000-0000-7000-8000-000000000003");

        // 3 equal lines of 100_000 VND (subtotal 300_000), discount 100 VND -> 33.333... each -> 34, 33, 33 (id1 wins tie!).
        var equalAlloc = ProductReportCalculator.AllocateOrderDiscount(
            100L,
            [
                (id3, 1, 100_000L, 60_000L),
                (id1, 1, 100_000L, 120_000L), // Unit cost > line R1 -> negative line_GP preserved signed!
                (id2, 1, 100_000L, null)
            ]);

        Assert.Equal(3, equalAlloc.Count);
        Assert.Equal(id1, equalAlloc[0].OrderLineId);
        Assert.Equal(34L, equalAlloc[0].AllocatedDiscountVnd);
        Assert.Equal(99_966L, equalAlloc[0].LineNetRevenueVnd);
        Assert.Equal(120_000L, equalAlloc[0].SoldCogsVnd);
        Assert.Equal(-20_034L, equalAlloc[0].LineGrossProfitVnd); // Signed, NOT clamped to 0!
        Assert.False(equalAlloc[0].HasMissingCost);

        Assert.Equal(id2, equalAlloc[1].OrderLineId);
        Assert.Equal(33L, equalAlloc[1].AllocatedDiscountVnd);
        Assert.Equal(99_967L, equalAlloc[1].LineNetRevenueVnd);
        Assert.Equal(0L, equalAlloc[1].SoldCogsVnd);
        Assert.Equal(99_967L, equalAlloc[1].LineGrossProfitVnd);
        Assert.True(equalAlloc[1].HasMissingCost);

        Assert.Equal(id3, equalAlloc[2].OrderLineId);
        Assert.Equal(33L, equalAlloc[2].AllocatedDiscountVnd);
        Assert.Equal(99_967L, equalAlloc[2].LineNetRevenueVnd);
        Assert.Equal(60_000L, equalAlloc[2].SoldCogsVnd);
        Assert.Equal(39_967L, equalAlloc[2].LineGrossProfitVnd);
        Assert.False(equalAlloc[2].HasMissingCost);

        Assert.Equal(100L, equalAlloc.Sum(x => x.AllocatedDiscountVnd));
        Assert.Equal(299_900L, equalAlloc.Sum(x => x.LineNetRevenueVnd));

        // Unequal remainders: 10_000, 20_000, 70_000 (subtotal 100_000), discount 17:
        // floors = 1 (rem 70k), 3 (rem 40k), 11 (rem 90k); sum = 15, remaining = 2 -> id3 & id1 receive +1.
        var unequalAlloc = ProductReportCalculator.AllocateOrderDiscount(
            17L,
            [
                (id1, 1, 10_000L, 5_000L),
                (id2, 2, 20_000L, 5_000L),
                (id3, 1, 70_000L, 30_000L)
            ]);
        Assert.Equal(2L, unequalAlloc[0].AllocatedDiscountVnd);
        Assert.Equal(3L, unequalAlloc[1].AllocatedDiscountVnd);
        Assert.Equal(12L, unequalAlloc[2].AllocatedDiscountVnd);
        Assert.Equal(17L, unequalAlloc.Sum(x => x.AllocatedDiscountVnd));
        Assert.Equal(99_983L, unequalAlloc.Sum(x => x.LineNetRevenueVnd));

        // Large VND values verifying Int128 intermediate multiplication never overflows.
        var hugeAlloc = ProductReportCalculator.AllocateOrderDiscount(
            1_000_000_001L,
            [
                (id1, 1, 9_000_000_000L, 4_000_000_000L),
                (id2, 1, 9_000_000_000L, 4_000_000_000L),
                (id3, 1, 9_000_000_000L, 4_000_000_000L)
            ]);
        Assert.Equal(1_000_000_001L, hugeAlloc.Sum(x => x.AllocatedDiscountVnd));
        Assert.Equal(25_999_999_999L, hugeAlloc.Sum(x => x.LineNetRevenueVnd));
        Assert.Equal(333_333_334L, hugeAlloc[0].AllocatedDiscountVnd);
        Assert.Equal(333_333_334L, hugeAlloc[1].AllocatedDiscountVnd);
        Assert.Equal(333_333_333L, hugeAlloc[2].AllocatedDiscountVnd);

        // Zero discount and 100% discount edge cases.
        var zeroDisc = ProductReportCalculator.AllocateOrderDiscount(0L, [(id1, 1, 50_000L, 10_000L)]);
        Assert.Equal(0L, zeroDisc[0].AllocatedDiscountVnd);
        Assert.Equal(50_000L, zeroDisc[0].LineNetRevenueVnd);

        var fullDisc = ProductReportCalculator.AllocateOrderDiscount(50_000L, [(id1, 1, 50_000L, 10_000L)]);
        Assert.Equal(50_000L, fullDisc[0].AllocatedDiscountVnd);
        Assert.Equal(0L, fullDisc[0].LineNetRevenueVnd);
        Assert.Equal(-10_000L, fullDisc[0].LineGrossProfitVnd);
    }

    [Fact]
    public void BrFin07ProductReportReconcilesAllFourDimensionsAndGroupsNullMaterialArtisanIntoUnclassified()
    {
        var typeTeapot = Guid.Parse("01960000-0000-7000-8000-000000000101");
        var typeCup = Guid.Parse("01960000-0000-7000-8000-000000000102");
        var matClay = Guid.Parse("01960000-0000-7000-8000-000000000201");
        var artChu = Guid.Parse("01960000-0000-7000-8000-000000000301");

        var prodA = Guid.Parse("01960000-0000-7000-8000-000000000401");
        var prodB = Guid.Parse("01960000-0000-7000-8000-000000000402"); // NULL material & NULL artisan!

        var order1 = Guid.Parse("01960000-0000-7000-8000-000000000501");
        var order2 = Guid.Parse("01960000-0000-7000-8000-000000000502");

        var orders = new ProductReportOrderInput[]
        {
            new(order1, 300_000L, 100L), // R1 = 299_900
            new(order2, 500_000L, 0L)    // R1 = 500_000 -> total P&L.R1 = 799_900
        };

        var lines = new ProductReportOrderLineInput[]
        {
            new(Guid.Parse("01960000-0000-7000-8000-000000000601"), order1, prodA, "AM-ZN-0001", "Ấm Tử Sa", typeTeapot, "am_tra", "Ấm trà", matClay, "chu-ne", "Chu Nê", artChu, "chu-ban", "Chu Bân", 1, 100_000L, 60_000L),
            new(Guid.Parse("01960000-0000-7000-8000-000000000602"), order1, prodA, "AM-ZN-0001", "Ấm Tử Sa", typeTeapot, "am_tra", "Ấm trà", matClay, "chu-ne", "Chu Nê", artChu, "chu-ban", "Chu Bân", 1, 100_000L, 120_000L),
            new(Guid.Parse("01960000-0000-7000-8000-000000000603"), order1, prodB, "CH-XX-0002", "Chén Mộc", typeCup, "chen_tra", "Chén trà", null, null, null, null, null, null, 2, 100_000L, 30_000L),
            new(Guid.Parse("01960000-0000-7000-8000-000000000604"), order2, prodB, "CH-XX-0002", "Chén Mộc", typeCup, "chen_tra", "Chén trà", null, null, null, null, null, null, 5, 500_000L, null)
        };

        // Expected P&L.R1 = 799_900, P&L.C1 = 60_000 + 120_000 + 60_000 = 240_000, line_GP = 559_900, missingCostLines = 1
        foreach (var groupBy in ProductReportGroupBy.All)
        {
            var result = ProductReportCalculator.Calculate(groupBy, ProductReportSortBy.Revenue, orders, lines);

            Assert.Equal(2L, result.Totals.DeliveredOrdersCount);
            Assert.Equal(9L, result.Totals.QuantitySold);
            Assert.Equal(800_000L, result.Totals.GrossLineTotalVnd);
            Assert.Equal(100L, result.Totals.AllocatedDiscountVnd);
            Assert.Equal(799_900L, result.Totals.LineNetRevenueVnd);
            Assert.Equal(240_000L, result.Totals.SoldCogsVnd);
            Assert.Equal(559_900L, result.Totals.LineGrossProfitVnd);
            Assert.Equal(1L, result.Totals.MissingCostLinesCount);

            // Row sums MUST equal Totals 100% in every dimension!
            Assert.Equal(result.Totals.QuantitySold, result.Items.Sum(x => x.QuantitySold));
            Assert.Equal(result.Totals.GrossLineTotalVnd, result.Items.Sum(x => x.GrossLineTotalVnd));
            Assert.Equal(result.Totals.AllocatedDiscountVnd, result.Items.Sum(x => x.AllocatedDiscountVnd));
            Assert.Equal(result.Totals.LineNetRevenueVnd, result.Items.Sum(x => x.LineNetRevenueVnd));
            Assert.Equal(result.Totals.SoldCogsVnd, result.Items.Sum(x => x.SoldCogsVnd));
            Assert.Equal(result.Totals.LineGrossProfitVnd, result.Items.Sum(x => x.LineGrossProfitVnd));
            Assert.Equal(result.Totals.MissingCostLinesCount, result.Items.Sum(x => x.MissingCostLinesCount));

            if (groupBy is ProductReportGroupBy.Material or ProductReportGroupBy.Artisan)
            {
                var unclassified = Assert.Single(result.Items, x => x.Key == ProductReportCalculator.UnclassifiedKey);
                Assert.Null(unclassified.GroupId);
                Assert.Null(unclassified.Code);
                Assert.Equal(ProductReportCalculator.UnclassifiedName, unclassified.Name);
                Assert.Equal(2L, unclassified.OrdersCount);
                Assert.Equal(7L, unclassified.QuantitySold);
                Assert.Equal(599_967L, unclassified.LineNetRevenueVnd);
            }
        }

        // Verify distinct OrdersCount for prodA (2 lines on 1 order -> OrdersCount = 1, not 2!).
        var byProduct = ProductReportCalculator.Calculate(ProductReportGroupBy.Product, ProductReportSortBy.Profit, orders, lines);
        var prodARow = Assert.Single(byProduct.Items, x => x.GroupId == prodA);
        Assert.Equal(1L, prodARow.OrdersCount);
        Assert.Equal(2L, prodARow.QuantitySold);
        Assert.Equal(199_933L, prodARow.LineNetRevenueVnd);
        Assert.Equal(180_000L, prodARow.SoldCogsVnd);
        Assert.Equal(19_933L, prodARow.LineGrossProfitVnd);
        Assert.Equal(prodB, byProduct.Items[0].GroupId); // Higher GP first when sortBy=profit
    }

    [Fact]
    public void BrFin07SlowStockFallbackChainRetainsInactiveVariantsAndTracksMissingAvgCost()
    {
        var nowUtc = new DateTimeOffset(2026, 11, 25, 12, 0, 0, TimeSpan.Zero);
        var now = nowUtc.UtcDateTime;

        var vOldSale = Guid.Parse("01960000-0000-7000-8000-000000000701");
        var vRecentReceipt = Guid.Parse("01960000-0000-7000-8000-000000000702");
        var vOldOpening = Guid.Parse("01960000-0000-7000-8000-000000000703");
        var vInactiveOld = Guid.Parse("01960000-0000-7000-8000-000000000704");
        var vMissingCost = Guid.Parse("01960000-0000-7000-8000-000000000705");
        var vExactCutoff = Guid.Parse("01960000-0000-7000-8000-000000000706");
        var vJustInside = Guid.Parse("01960000-0000-7000-8000-000000000707");
        var vZeroStock = Guid.Parse("01960000-0000-7000-8000-000000000708");

        var pId = Guid.Parse("01960000-0000-7000-8000-000000000801");

        var candidates = new SlowStockCandidateInput[]
        {
            // Included: last_sale_at (110d ago) wins even though receipt was 5d ago!
            new(vOldSale, pId, "SKU-1", "Ấm A", "180ml", "Ấm trà", "Chu Nê", "Chu Bân", "active", "active", false, 3, 1, 500_000L, now.AddDays(-110), now.AddDays(-5), now.AddDays(-200)),
            // Excluded: never sold, received 10d ago (avoids false positive on newly stocked item!)
            new(vRecentReceipt, pId, "SKU-2", "Ấm B", null, "Ấm trà", null, null, "active", "active", false, 5, 0, 200_000L, null, now.AddDays(-10), now.AddDays(-200)),
            // Included: never sold, opening 95d ago
            new(vOldOpening, pId, "SKU-3", "Ấm C", null, "Ấm trà", null, null, "active", "active", false, 2, 0, 300_000L, null, now.AddDays(-95), now.AddDays(-200)),
            // Included: inactive variant with on_hand > 0, falls back to variant.created_at (120d ago)
            new(vInactiveOld, pId, "SKU-4", "Ấm D", null, "Ấm trà", null, null, "archived", "inactive", true, 4, 0, 100_000L, null, null, now.AddDays(-120)),
            // Included: missing avg_cost_vnd -> inventoryValueVnd=null, missingAvgCostCount=1
            new(vMissingCost, pId, "SKU-5", "Ấm E", null, "Ấm trà", null, null, "active", "active", false, 2, 0, null, null, null, now.AddDays(-100)),
            // Included: exact boundary == cutoff (90d ago)
            new(vExactCutoff, pId, "SKU-6", "Ấm F", null, "Ấm trà", null, null, "active", "active", false, 1, 0, 50_000L, null, null, now.AddDays(-90)),
            // Excluded: 90d - 1s ago (> cutoff)
            new(vJustInside, pId, "SKU-7", "Ấm G", null, "Ấm trà", null, null, "active", "active", false, 1, 0, 50_000L, null, null, now.AddDays(-90).AddSeconds(1)),
            // Excluded: on_hand == 0
            new(vZeroStock, pId, "SKU-8", "Ấm H", null, "Ấm trà", null, null, "active", "active", false, 0, 0, 50_000L, now.AddDays(-300), null, now.AddDays(-400))
        };

        var result = SlowStockCalculator.Calculate(90, nowUtc, candidates);

        Assert.Equal(90, result.DaysThreshold);
        Assert.Equal(now.AddDays(-90), result.CutoffUtc);
        Assert.Equal(5L, result.TotalSlowVariantsCount);
        Assert.Equal(12L, result.TotalOnHandQuantity);
        Assert.Equal(2_550_000L, result.TotalInventoryValueVnd); // 1.5M + 600k + 400k + 50k
        Assert.Equal(1L, result.MissingAvgCostCount);
        Assert.True(result.HasIncompleteValuation);
        Assert.NotNull(result.WarningMessage);

        // Verify deterministic ordering by InventoryValueVnd DESC, then oldest ReferenceActivityAtUtc ASC.
        Assert.Equal([vOldSale, vOldOpening, vInactiveOld, vExactCutoff, vMissingCost], result.Items.Select(x => x.VariantId).ToArray());

        var inactiveRow = Assert.Single(result.Items, x => x.VariantId == vInactiveOld);
        Assert.Equal("inactive", inactiveRow.VariantStatus);
        Assert.Equal(ProductReportCalculator.UnclassifiedName, inactiveRow.MaterialName);
        Assert.Equal(ProductReportCalculator.UnclassifiedName, inactiveRow.ArtisanName);
        Assert.Equal(120, inactiveRow.DaysWithoutSale);

        var missingCostRow = Assert.Single(result.Items, x => x.VariantId == vMissingCost);
        Assert.Null(missingCostRow.AvgCostVnd);
        Assert.Null(missingCostRow.InventoryValueVnd);

        // Validate days bounds.
        Assert.False(SlowStockCalculator.IsValidDays(0));
        Assert.False(SlowStockCalculator.IsValidDays(-1));
        Assert.False(SlowStockCalculator.IsValidDays(3651));
        Assert.True(SlowStockCalculator.IsValidDays(1));
        Assert.True(SlowStockCalculator.IsValidDays(90));
        Assert.True(SlowStockCalculator.IsValidDays(3650));
    }

    [Fact]
    public void BrFin06CustomerReportEnforcesMutuallyExclusivePartitionBrRet04BackfillAndHalfUpAov()
    {
        var fromUtc = new DateTime(2026, 10, 31, 17, 0, 0, DateTimeKind.Utc); // 2026-11-01 00:00 VN
        var toUtc = new DateTime(2026, 11, 30, 17, 0, 0, DateTimeKind.Utc);   // 2026-12-01 00:00 VN

        var custLegacy = Guid.Parse("01960000-0000-7000-8000-000000000901");
        var custPriorBackfill = Guid.Parse("01960000-0000-7000-8000-000000000902");
        var custPriorRet04 = Guid.Parse("01960000-0000-7000-8000-000000000903");
        var custNewTwoOrders = Guid.Parse("01960000-0000-7000-8000-000000000904");
        var custMerged = Guid.Parse("01960000-0000-7000-8000-000000000905");
        var custDecOnly = Guid.Parse("01960000-0000-7000-8000-000000000906");

        var customers = new CustomerReportCustomerInput[]
        {
            new(custLegacy, HadLegacyPurchase: true, IsMerged: false),
            new(custPriorBackfill, HadLegacyPurchase: false, IsMerged: false),
            new(custPriorRet04, HadLegacyPurchase: false, IsMerged: false),
            new(custNewTwoOrders, HadLegacyPurchase: false, IsMerged: false),
            new(custMerged, HadLegacyPurchase: true, IsMerged: true),
            new(custDecOnly, HadLegacyPurchase: false, IsMerged: false)
        };

        var excludedOctOrder = Guid.Parse("01960000-0000-7000-8000-000000000951");
        var orders = new CustomerReportOrderInput[]
        {
            // Prior orders (< fromUtc)
            new(Guid.NewGuid(), custPriorBackfill, 1_000_000L, 0L, 1_000_000L, fromUtc.AddDays(-20), IsBackfilled: true),
            new(excludedOctOrder, custPriorRet04, 800_000L, 0L, 800_000L, fromUtc.AddDays(-10), IsBackfilled: false),

            // Period orders in [fromUtc, toUtc)
            new(Guid.NewGuid(), custLegacy, 1_000_000L, 0L, 1_000_000L, fromUtc.AddDays(1), IsBackfilled: false),
            new(Guid.NewGuid(), custPriorBackfill, 2_000_000L, 0L, 2_000_000L, fromUtc.AddDays(2), IsBackfilled: false),
            new(Guid.NewGuid(), custPriorRet04, 1_500_000L, 0L, 1_500_000L, fromUtc.AddDays(3), IsBackfilled: false),
            new(Guid.NewGuid(), custNewTwoOrders, 500_000L, 0L, 500_000L, fromUtc.AddDays(4), IsBackfilled: false),
            new(Guid.NewGuid(), custNewTwoOrders, 500_003L, 0L, 500_003L, fromUtc.AddDays(5), IsBackfilled: false),

            // Next period (>= toUtc) -> must be ignored!
            new(Guid.NewGuid(), custDecOnly, 9_000_000L, 0L, 9_000_000L, toUtc, IsBackfilled: false)
        };

        var metrics = CustomerReportCalculator.Calculate(
            fromUtc,
            toUtc,
            includeBackfilled: false,
            customers,
            orders,
            new HashSet<Guid> { excludedOctOrder });

        // Active: 4 (custLegacy, custPriorBackfill, custPriorRet04, custNewTwoOrders)
        // Returning: 2 (custLegacy via had_legacy_purchase, custPriorBackfill via prior backfilled order)
        // New: 2 (custPriorRet04 because prior order excluded by BR-RET-04, custNewTwoOrders)
        Assert.Equal(4L, metrics.ActiveCustomersCount);
        Assert.Equal(2L, metrics.ReturningCustomersCount);
        Assert.Equal(2L, metrics.NewCustomersCount);
        Assert.Equal(metrics.ActiveCustomersCount, metrics.NewCustomersCount + metrics.ReturningCustomersCount);

        // Period orders & R1 partition:
        Assert.Equal(5L, metrics.DeliveredOrdersCount);
        Assert.Equal(2L, metrics.ReturningCustomerOrdersCount);
        Assert.Equal(3L, metrics.NewCustomerOrdersCount);
        Assert.Equal(5_500_003L, metrics.GrossMerchandiseVnd);
        Assert.Equal(3_000_000L, metrics.ReturningCustomerGrossMerchandiseVnd);
        Assert.Equal(2_500_003L, metrics.NewCustomerGrossMerchandiseVnd);
        // 5_500_003 / 5 = 1_100_000.6 -> half-up = 1_100_001!
        Assert.Equal(1_100_001L, metrics.AverageOrderValueVnd);

        // Repeat rate as of < toUtc (custMerged excluded, custDecOnly excluded):
        // With >= 1 valid purchase: 4 (custLegacy=2, custPriorBackfill=2, custPriorRet04=1, custNewTwoOrders=2)
        // Repeat (>= 2): 3 (custLegacy, custPriorBackfill, custNewTwoOrders) -> 3/4 = 75.00%
        Assert.Equal(4L, metrics.CustomersWithPurchasesCount);
        Assert.Equal(3L, metrics.RepeatCustomersCount);
        Assert.Equal(75m, metrics.RepeatPurchaseRatePercent);

        // Verify half-up rounding helper explicitly.
        Assert.Equal(3L, CustomerReportCalculator.RoundHalfUpDivide(5L, 2L));
        Assert.Equal(2L, CustomerReportCalculator.RoundHalfUpDivide(4L, 2L));
        Assert.Equal(0L, CustomerReportCalculator.RoundHalfUpDivide(1L, 3L));
        Assert.Equal(1L, CustomerReportCalculator.RoundHalfUpDivide(2L, 3L));
    }

    [Fact]
    public void ProductReportCalculatorRejectsSignedOverflowWithCheckedArithmetic()
    {
        var id1 = Guid.Parse("01960000-0000-7000-8000-000000000011");
        var id2 = Guid.Parse("01960000-0000-7000-8000-000000000012");

        Assert.Throws<OverflowException>(() =>
            ProductReportCalculator.AllocateOrderDiscount(
                0L,
                [
                    (id1, 1, long.MaxValue, 0L),
                    (id2, 1, 1L, 0L)
                ]));
    }
}
