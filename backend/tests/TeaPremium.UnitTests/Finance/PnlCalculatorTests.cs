using TeaPremium.Domain.Finance;

namespace TeaPremium.UnitTests.Finance;

public sealed class PnlCalculatorTests
{
    [Fact]
    public void CalculateMatchesHandVerifiedSpreadsheetAcrossAllFourteenLines()
    {
        var inputs = new PnlInputs(
            GrossMerchandiseVnd: 4_800_000L,
            ShippingFeeRevenueVnd: 80_000L,
            RefundsVnd: 550_000L,
            SoldCogsVnd: 2_500_000L,
            ReturnRestockCogsVnd: 400_000L,
            ShipmentShippingCostVnd: 110_000L,
            ShipmentReturnCostVnd: 25_000L,
            CodSettlementFeesVnd: 22_000L,
            ReplacementOutCostVnd: 700_000L,
            ReplacementReturnedCostVnd: 350_000L,
            DamageMovementCostVnd: 180_000L,
            AdjustmentStocktakeNetCostVnd: 200_000L,
            LostShipmentNetCostVnd: 0L,
            CostCorrectionNetVnd: 0L,
            OperatingExpensesVnd: 160_000L,
            MarketingExpenseVnd: 500_000L,
            FixedAndOtherExpenseVnd: 1_120_000L);

        var result = PnlCalculator.Calculate(inputs);

        Assert.Equal(4_800_000L, result.GrossMerchandiseVnd);    // R1
        Assert.Equal(80_000L, result.ShippingFeeRevenueVnd);     // S
        Assert.Equal(550_000L, result.RefundsVnd);               // RF
        Assert.Equal(4_330_000L, result.NetRevenueVnd);          // NR = R1 + S - RF
        Assert.Equal(2_500_000L, result.SoldCogsVnd);            // C1
        Assert.Equal(400_000L, result.ReturnRestockCogsVnd);     // C2
        Assert.Equal(2_100_000L, result.CogsVnd);                // COGS = C1 - C2
        Assert.Equal(2_230_000L, result.GrossProfitVnd);         // GP = NR - COGS
        Assert.Equal(1_047_000L, result.OperatingCostVnd);       // F
        Assert.Equal(1_183_000L, result.ContributionMargin1Vnd); // CM1 = GP - F
        Assert.Equal(500_000L, result.MarketingExpenseVnd);      // M
        Assert.Equal(683_000L, result.ContributionMargin2Vnd);   // CM2 = CM1 - M
        Assert.Equal(1_120_000L, result.FixedAndOtherExpenseVnd);// X
        Assert.Equal(-437_000L, result.NetProfitVnd);            // NP = CM2 - X
    }

    [Fact]
    public void CalculatePreservesNegativeCogsNegativeOperatingCostAndNegativeNetRevenueWithoutClamping()
    {
        // Single period with prior-period return restock (C2 > C1) and prior-period replacement return (F < 0).
        var inputs = new PnlInputs(
            GrossMerchandiseVnd: 100_000L,
            ShippingFeeRevenueVnd: 0L,
            RefundsVnd: 500_000L,
            SoldCogsVnd: 50_000L,
            ReturnRestockCogsVnd: 650_000L,
            ShipmentShippingCostVnd: 20_000L,
            ShipmentReturnCostVnd: 0L,
            CodSettlementFeesVnd: 0L,
            ReplacementOutCostVnd: 0L,
            ReplacementReturnedCostVnd: 350_000L,
            DamageMovementCostVnd: 0L,
            AdjustmentStocktakeNetCostVnd: -100_000L,
            LostShipmentNetCostVnd: 0L,
            CostCorrectionNetVnd: 0L,
            OperatingExpensesVnd: 0L,
            MarketingExpenseVnd: 0L,
            FixedAndOtherExpenseVnd: 0L);

        var result = PnlCalculator.Calculate(inputs);

        Assert.Equal(-400_000L, result.NetRevenueVnd);           // NR < 0
        Assert.Equal(-600_000L, result.CogsVnd);                 // COGS = 50k - 650k = -600k (NOT clamped!)
        Assert.Equal(200_000L, result.GrossProfitVnd);           // GP = -400k - (-600k) = +200k
        Assert.Equal(-430_000L, result.OperatingCostVnd);        // F = 20k - 350k - 100k = -430k (NOT clamped!)
        Assert.Equal(630_000L, result.ContributionMargin1Vnd);   // CM1 = 200k - (-430k) = +630k
        Assert.Equal(630_000L, result.ContributionMargin2Vnd);
        Assert.Equal(630_000L, result.NetProfitVnd);
    }

    [Theory]
    [InlineData(900_000L, 0L)]
    [InlineData(-900_000L, 0L)]
    [InlineData(0L, 70_000L)]
    [InlineData(0L, -70_000L)]
    [InlineData(900_000L, -70_000L)]
    public void LostShipmentsAndCostCorrectionsEnterOperatingCostWithTheirSign(long lostShipmentNet, long costCorrectionNet)
    {
        var without = new PnlInputs(
            GrossMerchandiseVnd: 2_000_000L,
            ShippingFeeRevenueVnd: 0L,
            RefundsVnd: 0L,
            SoldCogsVnd: 800_000L,
            ReturnRestockCogsVnd: 0L,
            ShipmentShippingCostVnd: 30_000L,
            ShipmentReturnCostVnd: 0L,
            CodSettlementFeesVnd: 0L,
            ReplacementOutCostVnd: 0L,
            ReplacementReturnedCostVnd: 0L,
            DamageMovementCostVnd: 0L,
            AdjustmentStocktakeNetCostVnd: 0L,
            LostShipmentNetCostVnd: 0L,
            CostCorrectionNetVnd: 0L,
            OperatingExpensesVnd: 0L,
            MarketingExpenseVnd: 100_000L,
            FixedAndOtherExpenseVnd: 200_000L);

        var result = PnlCalculator.Calculate(without with
        {
            LostShipmentNetCostVnd = lostShipmentNet,
            CostCorrectionNetVnd = costCorrectionNet
        });

        var added = lostShipmentNet + costCorrectionNet;
        Assert.Equal(2_000_000L, result.NetRevenueVnd);
        Assert.Equal(800_000L, result.CogsVnd);
        Assert.Equal(1_200_000L, result.GrossProfitVnd);
        Assert.Equal(30_000L + added, result.OperatingCostVnd);
        Assert.Equal(1_170_000L - added, result.ContributionMargin1Vnd);
        Assert.Equal(1_070_000L - added, result.ContributionMargin2Vnd);
        Assert.Equal(870_000L - added, result.NetProfitVnd);
    }

    [Fact]
    public void CalculateUsesCheckedLongAndThrowsOverflowExceptionOnBoundsBreach()
    {
        var overflowRevenue = new PnlInputs(
            GrossMerchandiseVnd: long.MaxValue,
            ShippingFeeRevenueVnd: 1L,
            RefundsVnd: 0L,
            SoldCogsVnd: 0L,
            ReturnRestockCogsVnd: 0L,
            ShipmentShippingCostVnd: 0L,
            ShipmentReturnCostVnd: 0L,
            CodSettlementFeesVnd: 0L,
            ReplacementOutCostVnd: 0L,
            ReplacementReturnedCostVnd: 0L,
            DamageMovementCostVnd: 0L,
            AdjustmentStocktakeNetCostVnd: 0L,
            LostShipmentNetCostVnd: 0L,
            CostCorrectionNetVnd: 0L,
            OperatingExpensesVnd: 0L,
            MarketingExpenseVnd: 0L,
            FixedAndOtherExpenseVnd: 0L);

        Assert.Throws<OverflowException>(() => PnlCalculator.Calculate(overflowRevenue));

        var overflowOperatingCost = overflowRevenue with
        {
            GrossMerchandiseVnd = 0L,
            ShippingFeeRevenueVnd = 0L,
            ShipmentShippingCostVnd = long.MaxValue,
            OperatingExpensesVnd = 1L
        };

        Assert.Throws<OverflowException>(() => PnlCalculator.Calculate(overflowOperatingCost));
        Assert.Throws<OverflowException>(() => PnlCalculator.CalculateMovementOperatingCost(-2, long.MaxValue));
        Assert.Throws<OverflowException>(() => PnlCalculator.CalculateReturnRestockCogs(2, long.MaxValue));
    }

    [Fact]
    public void MovementHelpersHandleSignedDirectionsAndRejectInvalidInputs()
    {
        // Outbound cost (qty < 0 -> positive operating cost): replacement_out, damage, negative adjustment/stocktake.
        Assert.Equal(700_000L, PnlCalculator.CalculateMovementOperatingCost(-2, 350_000L));
        // Inbound reversal/surplus (qty > 0 -> negative operating cost): replacement_returned:*, positive adjustment/stocktake.
        Assert.Equal(-350_000L, PnlCalculator.CalculateMovementOperatingCost(1, 350_000L));
        // C2 return_receive_goods:* (qty > 0 -> positive restock COGS reduction).
        Assert.Equal(800_000L, PnlCalculator.CalculateReturnRestockCogs(2, 400_000L));

        Assert.Throws<ArgumentOutOfRangeException>(() => PnlCalculator.CalculateMovementOperatingCost(0, 100_000L));
        Assert.Throws<ArgumentOutOfRangeException>(() => PnlCalculator.CalculateMovementOperatingCost(-1, -1L));
        Assert.Throws<ArgumentOutOfRangeException>(() => PnlCalculator.CalculateReturnRestockCogs(0, 100_000L));
        Assert.Throws<ArgumentOutOfRangeException>(() => PnlCalculator.CalculateReturnRestockCogs(-1, 100_000L));
        Assert.Throws<ArgumentOutOfRangeException>(() => PnlCalculator.CalculateReturnRestockCogs(1, -1L));
    }

    [Theory]
    [InlineData(1, 0, 0, 0, 0)]
    [InlineData(0, 1, 0, 0, 0)]
    [InlineData(0, 0, 1, 0, 0)]
    [InlineData(0, 0, 0, 1, 0)]
    [InlineData(0, 0, 0, 0, 1)]
    public void EvaluateCompletenessFlagsInaccurateProfitWhenAnyCoreCountIsPositive(
        long missingOrderLine,
        long missingMovement,
        long missingShipping,
        long unsettledCod,
        long staleShipping)
    {
        var state = PnlCalculator.EvaluateCompleteness(
            missingOrderLine,
            missingMovement,
            missingShipping,
            unsettledCod,
            staleShipping,
            unreturnedFailedShipmentsCount: 0);

        Assert.False(state.IsComplete);
        Assert.Equal(PnlCalculator.IncompleteProfitWarning, state.WarningMessage);
        Assert.Equal([PnlCalculator.IncompleteProfitWarning], state.Warnings);
    }

    [Fact]
    public void EvaluateCompletenessKeepsIsCompleteTrueWhenOnlySupplementaryG16IndicatorIsPositive()
    {
        var clean = PnlCalculator.EvaluateCompleteness(0, 0, 0, 0, 0, 0);
        Assert.True(clean.IsComplete);
        Assert.Null(clean.WarningMessage);
        Assert.Empty(clean.Warnings);

        var supplementaryOnly = PnlCalculator.EvaluateCompleteness(0, 0, 0, 0, 0, 2);
        Assert.True(supplementaryOnly.IsComplete);
        Assert.Null(supplementaryOnly.WarningMessage);
        Assert.Equal(2L, supplementaryOnly.UnreturnedFailedShipmentsCount);
        Assert.Equal([PnlCalculator.UnreturnedFailedShipmentsWarning], supplementaryOnly.Warnings);

        var both = PnlCalculator.EvaluateCompleteness(0, 0, 1, 0, 0, 1);
        Assert.False(both.IsComplete);
        Assert.Equal(PnlCalculator.IncompleteProfitWarning, both.WarningMessage);
        Assert.Equal([PnlCalculator.IncompleteProfitWarning, PnlCalculator.UnreturnedFailedShipmentsWarning], both.Warnings);

        Assert.Throws<ArgumentOutOfRangeException>(() => PnlCalculator.EvaluateCompleteness(-1, 0, 0, 0, 0, 0));
    }
}
