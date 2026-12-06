using TeaPremium.Domain.Finance;

namespace TeaPremium.UnitTests.Finance;

public sealed class ChannelAndCashflowCalculatorTests
{
    [Fact]
    public void BrFin05ChannelReportReconcilesSalesChannelAndAcquisitionSourceWithPnlAndUnmappedMarketing()
    {
        var ordersBySales = new ChannelOrderAggregate[]
        {
            new("web", 2, 3_000_000L, 60_000L),
            new("zalo_personal", 1, 1_800_000L, 20_000L)
        };
        var refundsBySales = new ChannelAmountAggregate[]
        {
            new("web", 300_000L),
            new("phone", 250_000L) // Prior-period order refunded in current period -> 0 orders, negative NR preserved!
        };
        var soldCogsBySales = new ChannelAmountAggregate[]
        {
            new("web", 1_500_000L),
            new("zalo_personal", 1_000_000L)
        };
        var restockBySales = new ChannelAmountAggregate[]
        {
            new("phone", 400_000L) // Negative COGS (-400_000) preserved without clamping!
        };
        var marketing = new ChannelAmountAggregate[]
        {
            new("web", 200_000L),
            new("facebook", 350_000L),   // Valid sales_channel with 0 orders -> negative profitAfterMarketingVnd!
            new("google_ads", 450_000L), // Not in sales_channel -> unmappedMarketingVnd
            new("sms", 100_000L),        // Not in sales_channel -> unmappedMarketingVnd
            new(null, 50_000L),          // Null channel -> unmappedMarketingVnd
            new("   ", 25_000L)          // Blank channel -> merged into null unmappedMarketingVnd (75_000)
        };

        var salesReport = ChannelReportCalculator.Calculate(
            ChannelReportDimension.SalesChannel,
            ordersBySales,
            refundsBySales,
            soldCogsBySales,
            restockBySales,
            marketing);

        // Totals must match P&L exactly:
        // R1 = 4_800_000, S = 80_000, RF = 550_000 -> NR = 4_330_000
        // C1 = 2_500_000, C2 = 400_000 -> COGS = 2_100_000 -> GP = 2_230_000
        // M total = 200k + 350k + 450k + 100k + 50k + 25k = 1_175_000
        // Mapped M (web + facebook) = 550_000; Unmapped M (google_ads + sms + null) = 625_000
        Assert.Equal(ChannelReportDimension.SalesChannel, salesReport.By);
        Assert.Equal(3L, salesReport.Totals.DeliveredOrdersCount);
        Assert.Equal(4_330_000L, salesReport.Totals.NetRevenueVnd);
        Assert.Equal(2_100_000L, salesReport.Totals.CogsVnd);
        Assert.Equal(2_230_000L, salesReport.Totals.GrossProfitVnd);
        Assert.Equal(550_000L, salesReport.Totals.MappedMarketingExpenseVnd);
        Assert.Equal(625_000L, salesReport.UnmappedMarketingVnd);
        Assert.Equal(625_000L, salesReport.Totals.UnmappedMarketingVnd);
        Assert.Equal(1_175_000L, salesReport.Totals.TotalMarketingExpenseVnd);
        Assert.Equal(1_055_000L, salesReport.Totals.ProfitAfterMarketingVnd);

        // Verify exact row sums match Totals.
        Assert.Equal(salesReport.Totals.NetRevenueVnd, salesReport.Items.Sum(x => x.NetRevenueVnd));
        Assert.Equal(salesReport.Totals.CogsVnd, salesReport.Items.Sum(x => x.CogsVnd));
        Assert.Equal(salesReport.Totals.GrossProfitVnd, salesReport.Items.Sum(x => x.GrossProfitVnd));
        Assert.Equal(salesReport.Totals.TotalMarketingExpenseVnd, salesReport.Items.Sum(x => x.MarketingExpenseVnd) + salesReport.UnmappedMarketingVnd);

        // Check phone row (negative NR and negative COGS preserved without clamping).
        var phoneRow = Assert.Single(salesReport.Items, x => x.Key == "phone");
        Assert.Equal(0L, phoneRow.DeliveredOrdersCount);
        Assert.Equal(-250_000L, phoneRow.NetRevenueVnd);
        Assert.Equal(-400_000L, phoneRow.CogsVnd);
        Assert.Equal(150_000L, phoneRow.GrossProfitVnd);
        Assert.Equal(0L, phoneRow.MarketingExpenseVnd);
        Assert.Equal(150_000L, phoneRow.ProfitAfterMarketingVnd);

        // Check facebook marketing-only row (0 orders, negative profitAfterMarketingVnd).
        var fbRow = Assert.Single(salesReport.Items, x => x.Key == "facebook");
        Assert.Equal(0L, fbRow.DeliveredOrdersCount);
        Assert.Equal(0L, fbRow.NetRevenueVnd);
        Assert.Equal(350_000L, fbRow.MarketingExpenseVnd);
        Assert.Equal(-350_000L, fbRow.ProfitAfterMarketingVnd);

        // Unmapped breakdown preserves channels and merges null/whitespace into a single null entry.
        Assert.Collection(
            salesReport.UnmappedMarketingBreakdown,
            e =>
            {
                Assert.Equal("google_ads", e.Channel);
                Assert.Equal(450_000L, e.MarketingExpenseVnd);
            },
            e =>
            {
                Assert.Equal("sms", e.Channel);
                Assert.Equal(100_000L, e.MarketingExpenseVnd);
            },
            e =>
            {
                Assert.Null(e.Channel);
                Assert.Equal(75_000L, e.MarketingExpenseVnd);
            });

        // Acquisition source view of the exact same economic data:
        // google_ads + facebook are mapped; web + sms + null are unmapped!
        var sourceReport = ChannelReportCalculator.Calculate(
            ChannelReportDimension.AcquisitionSource,
            [new("google_ads", 2, 3_000_000L, 60_000L), new(null, 1, 1_800_000L, 20_000L)],
            [new("google_ads", 300_000L), new("", 250_000L)],
            [new("google_ads", 1_500_000L), new("  ", 1_000_000L)],
            [new(null, 400_000L)],
            marketing);

        // AC-P4-03: exact same NR, COGS, GP, and Total M across both dimensions.
        Assert.Equal(salesReport.Totals.NetRevenueVnd, sourceReport.Totals.NetRevenueVnd);
        Assert.Equal(salesReport.Totals.CogsVnd, sourceReport.Totals.CogsVnd);
        Assert.Equal(salesReport.Totals.GrossProfitVnd, sourceReport.Totals.GrossProfitVnd);
        Assert.Equal(salesReport.Totals.TotalMarketingExpenseVnd, sourceReport.Totals.TotalMarketingExpenseVnd);

        // Null/empty/whitespace order keys grouped deterministically into "unknown".
        var unknownRow = Assert.Single(sourceReport.Items, x => x.Key == ChannelReportCalculator.UnknownKey);
        Assert.Equal(1L, unknownRow.DeliveredOrdersCount);
        Assert.Equal(1_570_000L, unknownRow.NetRevenueVnd); // 1_800_000 + 20_000 - 250_000
        Assert.Equal(600_000L, unknownRow.CogsVnd);          // 1_000_000 - 400_000
        Assert.Equal(970_000L, unknownRow.GrossProfitVnd);

        // In acquisition_source: facebook (350k) + google_ads (450k) = 800k mapped; web (200k) + sms (100k) + null (75k) = 375k unmapped.
        Assert.Equal(800_000L, sourceReport.Totals.MappedMarketingExpenseVnd);
        Assert.Equal(375_000L, sourceReport.UnmappedMarketingVnd);
    }

    [Fact]
    public void BrFin05ChannelReportChecksOverflowAndInvalidDimension()
    {
        Assert.Throws<ArgumentOutOfRangeException>(() => ChannelReportCalculator.Calculate(
            "invalid_dimension", [], [], [], [], []));

        Assert.Throws<OverflowException>(() => ChannelReportCalculator.Calculate(
            ChannelReportDimension.SalesChannel,
            [new("web", 1, long.MaxValue, 1L)],
            [], [], [], []));

        Assert.Throws<OverflowException>(() => ChannelReportCalculator.Calculate(
            ChannelReportDimension.SalesChannel,
            [], [], [], [],
            [new("google_ads", long.MaxValue), new("sms", 1L)]));
    }

    [Fact]
    public void BrFin04CashflowCalculatorComputesSignedNetCashflowWithoutDeductingExpenses()
    {
        var inputs = new CashflowInputs(
            BankTransferInflowVnd: 3_000_000L,
            BankTransferPaymentsCount: 2L,
            CashInflowVnd: 500_000L,
            CashPaymentsCount: 1L,
            CodSettlementGrossVnd: 2_030_000L,
            CodSettlementFeeVnd: 22_000L,
            CodSettlementNetReceivedVnd: 2_008_000L,
            CodSettlementsCount: 1L,
            RefundsBankTransferVnd: 850_000L,
            RefundsCashVnd: 150_000L,
            RefundsOverpaymentVnd: 200_000L,
            RefundsReturnVnd: 450_000L,
            RefundsCancellationVnd: 250_000L,
            RefundsAdjustmentVnd: 100_000L,
            RefundsCount: 4L,
            PendingCodAmountVnd: 1_250_000L,
            PendingCodPaymentsCount: 2L,
            ExpensesInPeriodVnd: 4_000_000L);

        var result = CashflowCalculator.Calculate(inputs);

        // Inflow = 3_000_000 + 500_000 + 2_008_000 = 5_508_000
        // Outflow = 850_000 + 150_000 = 1_000_000
        // Net = 4_508_000 (ExpensesInPeriodVnd = 4_000_000 MUST NOT be subtracted!)
        Assert.Equal(5_508_000L, result.TotalCashInflowVnd);
        Assert.Equal(1_000_000L, result.TotalCashOutflowVnd);
        Assert.Equal(4_508_000L, result.NetCashflowVnd);
        Assert.Equal(1_250_000L, result.PendingCodAmountVnd);
        Assert.Equal(4_000_000L, result.ExpensesInPeriodVnd);
    }

    [Fact]
    public void BrFin04CashflowCalculatorPreservesNegativeNetCashflowAndChecksOverflowAndMismatch()
    {
        var negative = CashflowCalculator.Calculate(new CashflowInputs(
            BankTransferInflowVnd: 100_000L,
            BankTransferPaymentsCount: 1L,
            CashInflowVnd: 0L,
            CashPaymentsCount: 0L,
            CodSettlementGrossVnd: 0L,
            CodSettlementFeeVnd: 0L,
            CodSettlementNetReceivedVnd: 0L,
            CodSettlementsCount: 0L,
            RefundsBankTransferVnd: 600_000L,
            RefundsCashVnd: 0L,
            RefundsOverpaymentVnd: 0L,
            RefundsReturnVnd: 600_000L,
            RefundsCancellationVnd: 0L,
            RefundsAdjustmentVnd: 0L,
            RefundsCount: 1L,
            PendingCodAmountVnd: 0L,
            PendingCodPaymentsCount: 0L,
            ExpensesInPeriodVnd: 0L));

        Assert.Equal(-500_000L, negative.NetCashflowVnd);

        Assert.Throws<OverflowException>(() => CashflowCalculator.Calculate(new CashflowInputs(
            BankTransferInflowVnd: long.MaxValue,
            BankTransferPaymentsCount: 1L,
            CashInflowVnd: 1L,
            CashPaymentsCount: 1L,
            CodSettlementGrossVnd: 0L,
            CodSettlementFeeVnd: 0L,
            CodSettlementNetReceivedVnd: 0L,
            CodSettlementsCount: 0L,
            RefundsBankTransferVnd: 0L,
            RefundsCashVnd: 0L,
            RefundsOverpaymentVnd: 0L,
            RefundsReturnVnd: 0L,
            RefundsCancellationVnd: 0L,
            RefundsAdjustmentVnd: 0L,
            RefundsCount: 0L,
            PendingCodAmountVnd: 0L,
            PendingCodPaymentsCount: 0L,
            ExpensesInPeriodVnd: 0L)));

        Assert.Throws<InvalidOperationException>(() => CashflowCalculator.Calculate(new CashflowInputs(
            BankTransferInflowVnd: 0L,
            BankTransferPaymentsCount: 0L,
            CashInflowVnd: 0L,
            CashPaymentsCount: 0L,
            CodSettlementGrossVnd: 0L,
            CodSettlementFeeVnd: 0L,
            CodSettlementNetReceivedVnd: 0L,
            CodSettlementsCount: 0L,
            RefundsBankTransferVnd: 100_000L,
            RefundsCashVnd: 0L,
            RefundsOverpaymentVnd: 50_000L,
            RefundsReturnVnd: 0L,
            RefundsCancellationVnd: 0L,
            RefundsAdjustmentVnd: 0L,
            RefundsCount: 1L,
            PendingCodAmountVnd: 0L,
            PendingCodPaymentsCount: 0L,
            ExpensesInPeriodVnd: 0L)));
    }
}
