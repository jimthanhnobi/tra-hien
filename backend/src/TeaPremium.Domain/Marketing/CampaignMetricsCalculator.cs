namespace TeaPremium.Domain.Marketing;

/// <summary>
/// Half-open order attribution window for BR-MKT-10 / GAP-P5-08:
/// [starts_at ?? -infinity, ends_at + 14 days ?? +infinity).
/// </summary>
public readonly record struct CampaignAttributionWindow(
    DateTimeOffset? StartsAtInclusive,
    DateTimeOffset? EndsAtExclusive);

/// <summary>
/// Signed VND and funnel inputs for BR-MKT-10 / GAP-P5-08 campaign effectiveness metrics.
/// All financial arithmetic uses checked signed <see cref="long"/> (never Money, never clamped at 0).
/// </summary>
public sealed record CampaignMetricsInputs(
    long RecipientsCount,
    long SelectedRecipientsCount,
    long SentRecipientsCount,
    long SkippedRecipientsCount,
    long ClickedRecipientsCount,
    long TotalNonBotClicksCount,
    long AttributedOrdersCount,
    long DeliveredOrdersCount,
    long GrossMerchandiseVnd,
    long ShippingFeeRevenueVnd,
    long RefundsVnd,
    long MarketingExpenseVnd,
    bool IncludeCosts,
    long SoldCogsVnd = 0L,
    long ReturnRestockCogsVnd = 0L,
    long MissingOrderLineCostCount = 0L);

/// <summary>
/// Calculated BR-MKT-10 / GAP-P5-08 campaign metrics result.
/// Cost/profit/ROI fields are populated ONLY when <see cref="CampaignMetricsInputs.IncludeCosts"/> is true.
/// </summary>
public sealed record CampaignMetricsResult(
    long RecipientsCount,
    long SelectedRecipientsCount,
    long SentRecipientsCount,
    long SkippedRecipientsCount,
    long ClickedRecipientsCount,
    long TotalNonBotClicksCount,
    decimal? ClickRatePercent,
    long AttributedOrdersCount,
    long DeliveredOrdersCount,
    decimal? ConversionRatePercent,
    long GrossMerchandiseVnd,
    long ShippingFeeRevenueVnd,
    long RefundsVnd,
    long NetRevenueVnd,
    long MarketingExpenseVnd,
    long? SoldCogsVnd,
    long? ReturnRestockCogsVnd,
    long? CogsVnd,
    long? GrossProfitVnd,
    long? ProfitAfterMarketingVnd,
    decimal? RoiPercent,
    long? MissingOrderLineCostCount,
    string? ProfitDefinitionNote,
    string? ProfitWarningMessage);

/// <summary>
/// Pure deterministic calculator for P5-04 campaign effectiveness metrics (BR-MKT-10, GAP-P5-08).
/// Maintains 100% mathematical zero-drift parity with P4-02 (P&amp;L) and P4-03 (Channels).
/// </summary>
public static class CampaignMetricsCalculator
{
    public const int AttributionWindowGraceDays = 14;

    public const string ProfitDefinitionNote =
        "Lãi sau marketing (GP - M); chưa trừ chi phí vận hành (F) và chi phí cố định/khác (X).";

    public const string IncompleteProfitWarning = "Lãi chưa chính xác";

    private static readonly DateTimeOffset MaxAddableEndsAt =
        DateTimeOffset.MaxValue.AddDays(-AttributionWindowGraceDays);

    /// <summary>
    /// Computes the half-open attribution window [starts_at ?? -infinity, ends_at + 14 days ?? +infinity).
    /// </summary>
    public static CampaignAttributionWindow ResolveAttributionWindow(
        DateTimeOffset? startsAt,
        DateTimeOffset? endsAt)
    {
        DateTimeOffset? endsExclusive = endsAt is { } end && end <= MaxAddableEndsAt
            ? end.AddDays(AttributionWindowGraceDays)
            : null;

        return new CampaignAttributionWindow(startsAt, endsExclusive);
    }

    /// <summary>
    /// Computes half-open UTC bounds for EF Core queries against timestamp with time zone columns.
    /// </summary>
    public static (DateTime? StartsAtUtc, DateTime? EndsAtExclusiveUtc) ResolveUtcAttributionBounds(
        DateTime? startsAtUtc,
        DateTime? endsAtUtc)
    {
        DateTime? start = startsAtUtc.HasValue
            ? DateTime.SpecifyKind(startsAtUtc.Value, DateTimeKind.Utc)
            : null;

        DateTime? endExclusive = null;
        if (endsAtUtc.HasValue)
        {
            var normalizedEnd = DateTime.SpecifyKind(endsAtUtc.Value, DateTimeKind.Utc);
            if (normalizedEnd <= DateTime.MaxValue.AddDays(-AttributionWindowGraceDays))
            {
                endExclusive = normalizedEnd.AddDays(AttributionWindowGraceDays);
            }
        }

        return (start, endExclusive);
    }

    public static CampaignMetricsResult Calculate(CampaignMetricsInputs inputs)
    {
        ArgumentNullException.ThrowIfNull(inputs);

        ArgumentOutOfRangeException.ThrowIfNegative(inputs.RecipientsCount);
        ArgumentOutOfRangeException.ThrowIfNegative(inputs.SelectedRecipientsCount);
        ArgumentOutOfRangeException.ThrowIfNegative(inputs.SentRecipientsCount);
        ArgumentOutOfRangeException.ThrowIfNegative(inputs.SkippedRecipientsCount);
        ArgumentOutOfRangeException.ThrowIfNegative(inputs.ClickedRecipientsCount);
        ArgumentOutOfRangeException.ThrowIfNegative(inputs.TotalNonBotClicksCount);
        ArgumentOutOfRangeException.ThrowIfNegative(inputs.AttributedOrdersCount);
        ArgumentOutOfRangeException.ThrowIfNegative(inputs.DeliveredOrdersCount);
        ArgumentOutOfRangeException.ThrowIfNegative(inputs.MarketingExpenseVnd);
        ArgumentOutOfRangeException.ThrowIfNegative(inputs.MissingOrderLineCostCount);

        checked
        {
            var netRevenueVnd = inputs.GrossMerchandiseVnd
                + inputs.ShippingFeeRevenueVnd
                - inputs.RefundsVnd;

            decimal? clickRatePercent = inputs.SentRecipientsCount > 0
                ? Math.Round(
                    (decimal)inputs.ClickedRecipientsCount * 100m / inputs.SentRecipientsCount,
                    2,
                    MidpointRounding.AwayFromZero)
                : null;

            decimal? conversionRatePercent = inputs.ClickedRecipientsCount > 0
                ? Math.Round(
                    (decimal)inputs.DeliveredOrdersCount * 100m / inputs.ClickedRecipientsCount,
                    2,
                    MidpointRounding.AwayFromZero)
                : null;

            if (!inputs.IncludeCosts)
            {
                return new CampaignMetricsResult(
                    RecipientsCount: inputs.RecipientsCount,
                    SelectedRecipientsCount: inputs.SelectedRecipientsCount,
                    SentRecipientsCount: inputs.SentRecipientsCount,
                    SkippedRecipientsCount: inputs.SkippedRecipientsCount,
                    ClickedRecipientsCount: inputs.ClickedRecipientsCount,
                    TotalNonBotClicksCount: inputs.TotalNonBotClicksCount,
                    ClickRatePercent: clickRatePercent,
                    AttributedOrdersCount: inputs.AttributedOrdersCount,
                    DeliveredOrdersCount: inputs.DeliveredOrdersCount,
                    ConversionRatePercent: conversionRatePercent,
                    GrossMerchandiseVnd: inputs.GrossMerchandiseVnd,
                    ShippingFeeRevenueVnd: inputs.ShippingFeeRevenueVnd,
                    RefundsVnd: inputs.RefundsVnd,
                    NetRevenueVnd: netRevenueVnd,
                    MarketingExpenseVnd: inputs.MarketingExpenseVnd,
                    SoldCogsVnd: null,
                    ReturnRestockCogsVnd: null,
                    CogsVnd: null,
                    GrossProfitVnd: null,
                    ProfitAfterMarketingVnd: null,
                    RoiPercent: null,
                    MissingOrderLineCostCount: null,
                    ProfitDefinitionNote: null,
                    ProfitWarningMessage: null);
            }

            var cogsVnd = inputs.SoldCogsVnd - inputs.ReturnRestockCogsVnd;
            var grossProfitVnd = netRevenueVnd - cogsVnd;
            var profitAfterMarketingVnd = grossProfitVnd - inputs.MarketingExpenseVnd;

            decimal? roiPercent = inputs.MarketingExpenseVnd > 0
                ? Math.Round(
                    (decimal)profitAfterMarketingVnd * 100m / inputs.MarketingExpenseVnd,
                    2,
                    MidpointRounding.AwayFromZero)
                : null;

            var warningMessage = inputs.MissingOrderLineCostCount > 0
                ? IncompleteProfitWarning
                : null;

            return new CampaignMetricsResult(
                RecipientsCount: inputs.RecipientsCount,
                SelectedRecipientsCount: inputs.SelectedRecipientsCount,
                SentRecipientsCount: inputs.SentRecipientsCount,
                SkippedRecipientsCount: inputs.SkippedRecipientsCount,
                ClickedRecipientsCount: inputs.ClickedRecipientsCount,
                TotalNonBotClicksCount: inputs.TotalNonBotClicksCount,
                ClickRatePercent: clickRatePercent,
                AttributedOrdersCount: inputs.AttributedOrdersCount,
                DeliveredOrdersCount: inputs.DeliveredOrdersCount,
                ConversionRatePercent: conversionRatePercent,
                GrossMerchandiseVnd: inputs.GrossMerchandiseVnd,
                ShippingFeeRevenueVnd: inputs.ShippingFeeRevenueVnd,
                RefundsVnd: inputs.RefundsVnd,
                NetRevenueVnd: netRevenueVnd,
                MarketingExpenseVnd: inputs.MarketingExpenseVnd,
                SoldCogsVnd: inputs.SoldCogsVnd,
                ReturnRestockCogsVnd: inputs.ReturnRestockCogsVnd,
                CogsVnd: cogsVnd,
                GrossProfitVnd: grossProfitVnd,
                ProfitAfterMarketingVnd: profitAfterMarketingVnd,
                RoiPercent: roiPercent,
                MissingOrderLineCostCount: inputs.MissingOrderLineCostCount,
                ProfitDefinitionNote: ProfitDefinitionNote,
                ProfitWarningMessage: warningMessage);
        }
    }
}
