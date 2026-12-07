using TeaPremium.Application.Marketing;
using TeaPremium.Domain.Marketing;

namespace TeaPremium.UnitTests;

public sealed class CampaignMetricsCalculatorTests
{
    [Fact]
    public void ResolveAttributionWindowHandlesNullBoundsAndExact14DayGrace()
    {
        var bothNull = CampaignMetricsCalculator.ResolveAttributionWindow(null, null);
        Assert.Null(bothNull.StartsAtInclusive);
        Assert.Null(bothNull.EndsAtExclusive);

        var start = new DateTimeOffset(2026, 12, 1, 0, 0, 0, TimeSpan.Zero);
        var end = new DateTimeOffset(2026, 12, 10, 23, 59, 59, TimeSpan.Zero);

        var onlyStart = CampaignMetricsCalculator.ResolveAttributionWindow(start, null);
        Assert.Equal(start, onlyStart.StartsAtInclusive);
        Assert.Null(onlyStart.EndsAtExclusive);

        var onlyEnd = CampaignMetricsCalculator.ResolveAttributionWindow(null, end);
        Assert.Null(onlyEnd.StartsAtInclusive);
        Assert.Equal(end.AddDays(14), onlyEnd.EndsAtExclusive);

        var bothSet = CampaignMetricsCalculator.ResolveAttributionWindow(start, end);
        Assert.Equal(start, bothSet.StartsAtInclusive);
        Assert.Equal(new DateTimeOffset(2026, 12, 24, 23, 59, 59, TimeSpan.Zero), bothSet.EndsAtExclusive);

        // Overflow guard near DateTimeOffset.MaxValue returns null upper bound instead of throwing.
        var maxEnd = CampaignMetricsCalculator.ResolveAttributionWindow(start, DateTimeOffset.MaxValue.AddDays(-5));
        Assert.Equal(start, maxEnd.StartsAtInclusive);
        Assert.Null(maxEnd.EndsAtExclusive);
    }

    [Fact]
    public void ResolveUtcAttributionBoundsNormalizesKindAndAdds14Days()
    {
        var start = new DateTime(2026, 12, 1, 10, 0, 0, DateTimeKind.Unspecified);
        var end = new DateTime(2026, 12, 5, 10, 0, 0, DateTimeKind.Unspecified);

        var (s, e) = CampaignMetricsCalculator.ResolveUtcAttributionBounds(start, end);
        Assert.Equal(DateTimeKind.Utc, s!.Value.Kind);
        Assert.Equal(DateTimeKind.Utc, e!.Value.Kind);
        Assert.Equal(new DateTime(2026, 12, 19, 10, 0, 0, DateTimeKind.Utc), e.Value);

        var (sNull, eNull) = CampaignMetricsCalculator.ResolveUtcAttributionBounds(null, null);
        Assert.Null(sNull);
        Assert.Null(eNull);
    }

    [Fact]
    public void CalculateComputesZeroDriftPositiveMetricsAndRoiWithHalfUpRounding()
    {
        var result = CampaignMetricsCalculator.Calculate(new CampaignMetricsInputs(
            RecipientsCount: 10,
            SelectedRecipientsCount: 1,
            SentRecipientsCount: 8,
            SkippedRecipientsCount: 1,
            ClickedRecipientsCount: 3,
            TotalNonBotClicksCount: 7,
            AttributedOrdersCount: 4,
            DeliveredOrdersCount: 2,
            GrossMerchandiseVnd: 5_000_000L,
            ShippingFeeRevenueVnd: 100_000L,
            RefundsVnd: 300_000L,
            MarketingExpenseVnd: 1_000_000L,
            IncludeCosts: true,
            SoldCogsVnd: 2_600_000L,
            ReturnRestockCogsVnd: 200_000L,
            MissingOrderLineCostCount: 0L));

        Assert.Equal(37.5m, result.ClickRatePercent);
        Assert.Equal(66.67m, result.ConversionRatePercent);
        Assert.Equal(4_800_000L, result.NetRevenueVnd);
        Assert.Equal(2_400_000L, result.CogsVnd);
        Assert.Equal(2_400_000L, result.GrossProfitVnd);
        Assert.Equal(1_400_000L, result.ProfitAfterMarketingVnd);
        Assert.Equal(140.00m, result.RoiPercent);
        Assert.Equal(0L, result.MissingOrderLineCostCount);
        Assert.Equal(CampaignMetricsCalculator.ProfitDefinitionNote, result.ProfitDefinitionNote);
        Assert.Null(result.ProfitWarningMessage);
    }

    [Fact]
    public void CalculatePreservesSignedNegativeProfitAndNegativeRoiWithoutClampingAndSetsWarningOnMissingCosts()
    {
        var result = CampaignMetricsCalculator.Calculate(new CampaignMetricsInputs(
            RecipientsCount: 5,
            SelectedRecipientsCount: 0,
            SentRecipientsCount: 5,
            SkippedRecipientsCount: 0,
            ClickedRecipientsCount: 2,
            TotalNonBotClicksCount: 2,
            AttributedOrdersCount: 1,
            DeliveredOrdersCount: 1,
            GrossMerchandiseVnd: 1_000_000L,
            ShippingFeeRevenueVnd: 0L,
            RefundsVnd: 1_200_000L,
            MarketingExpenseVnd: 800_000L,
            IncludeCosts: true,
            SoldCogsVnd: 500_000L,
            ReturnRestockCogsVnd: 100_000L,
            MissingOrderLineCostCount: 2L));

        Assert.Equal(-200_000L, result.NetRevenueVnd);
        Assert.Equal(400_000L, result.CogsVnd);
        Assert.Equal(-600_000L, result.GrossProfitVnd);
        Assert.Equal(-1_400_000L, result.ProfitAfterMarketingVnd);
        Assert.Equal(-175.00m, result.RoiPercent);
        Assert.Equal(2L, result.MissingOrderLineCostCount);
        Assert.Equal(CampaignMetricsCalculator.IncompleteProfitWarning, result.ProfitWarningMessage);
    }

    [Fact]
    public void CalculateReturnsNullRoiWhenMarketingExpenseIsZeroAndOmitsCostFieldsWhenIncludeCostsIsFalse()
    {
        var zeroSpendWithCosts = CampaignMetricsCalculator.Calculate(new CampaignMetricsInputs(
            RecipientsCount: 2,
            SelectedRecipientsCount: 0,
            SentRecipientsCount: 0,
            SkippedRecipientsCount: 2,
            ClickedRecipientsCount: 0,
            TotalNonBotClicksCount: 0,
            AttributedOrdersCount: 1,
            DeliveredOrdersCount: 1,
            GrossMerchandiseVnd: 900_000L,
            ShippingFeeRevenueVnd: 30_000L,
            RefundsVnd: 0L,
            MarketingExpenseVnd: 0L,
            IncludeCosts: true,
            SoldCogsVnd: 400_000L,
            ReturnRestockCogsVnd: 0L,
            MissingOrderLineCostCount: 0L));

        Assert.Null(zeroSpendWithCosts.ClickRatePercent);
        Assert.Null(zeroSpendWithCosts.ConversionRatePercent);
        Assert.Equal(530_000L, zeroSpendWithCosts.ProfitAfterMarketingVnd);
        Assert.Null(zeroSpendWithCosts.RoiPercent);

        var withoutCosts = CampaignMetricsCalculator.Calculate(new CampaignMetricsInputs(
            RecipientsCount: 2,
            SelectedRecipientsCount: 0,
            SentRecipientsCount: 2,
            SkippedRecipientsCount: 0,
            ClickedRecipientsCount: 1,
            TotalNonBotClicksCount: 1,
            AttributedOrdersCount: 1,
            DeliveredOrdersCount: 1,
            GrossMerchandiseVnd: 900_000L,
            ShippingFeeRevenueVnd: 30_000L,
            RefundsVnd: 0L,
            MarketingExpenseVnd: 200_000L,
            IncludeCosts: false,
            SoldCogsVnd: 400_000L,
            ReturnRestockCogsVnd: 50_000L,
            MissingOrderLineCostCount: 3L));

        Assert.Equal(930_000L, withoutCosts.NetRevenueVnd);
        Assert.Equal(200_000L, withoutCosts.MarketingExpenseVnd);
        Assert.Null(withoutCosts.SoldCogsVnd);
        Assert.Null(withoutCosts.ReturnRestockCogsVnd);
        Assert.Null(withoutCosts.CogsVnd);
        Assert.Null(withoutCosts.GrossProfitVnd);
        Assert.Null(withoutCosts.ProfitAfterMarketingVnd);
        Assert.Null(withoutCosts.RoiPercent);
        Assert.Null(withoutCosts.MissingOrderLineCostCount);
        Assert.Null(withoutCosts.ProfitDefinitionNote);
        Assert.Null(withoutCosts.ProfitWarningMessage);

        // Verify WithoutCostFields projection physically has no cost properties.
        var propNames = typeof(CampaignMetricsWithoutCostsView).GetProperties().Select(p => p.Name).ToHashSet(StringComparer.Ordinal);
        foreach (var forbidden in new[]
        {
            nameof(CampaignMetricsView.SoldCogsVnd),
            nameof(CampaignMetricsView.ReturnRestockCogsVnd),
            nameof(CampaignMetricsView.CogsVnd),
            nameof(CampaignMetricsView.GrossProfitVnd),
            nameof(CampaignMetricsView.ProfitAfterMarketingVnd),
            nameof(CampaignMetricsView.RoiPercent),
            nameof(CampaignMetricsView.MissingOrderLineCostCount),
            nameof(CampaignMetricsView.ProfitDefinitionNote),
            nameof(CampaignMetricsView.ProfitWarningMessage)
        })
        {
            Assert.DoesNotContain(forbidden, propNames);
        }
    }

    [Fact]
    public void CalculateUsesCheckedArithmeticOnLongOverflow()
    {
        Assert.Throws<OverflowException>(() => CampaignMetricsCalculator.Calculate(new CampaignMetricsInputs(
            RecipientsCount: 1,
            SelectedRecipientsCount: 0,
            SentRecipientsCount: 1,
            SkippedRecipientsCount: 0,
            ClickedRecipientsCount: 1,
            TotalNonBotClicksCount: 1,
            AttributedOrdersCount: 1,
            DeliveredOrdersCount: 1,
            GrossMerchandiseVnd: long.MaxValue,
            ShippingFeeRevenueVnd: 1L,
            RefundsVnd: 0L,
            MarketingExpenseVnd: 0L,
            IncludeCosts: true)));
    }
}
