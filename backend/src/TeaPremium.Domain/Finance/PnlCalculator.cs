namespace TeaPremium.Domain.Finance;

/// <summary>
/// Signed VND inputs for the BR-FIN-02 Profit &amp; Loss formula (GAP-P4-01 / GAP-P4-08).
/// All arithmetic uses checked signed <see cref="long"/> — never Money or clamping at 0.
/// </summary>
public sealed record PnlInputs(
    long GrossMerchandiseVnd,
    long ShippingFeeRevenueVnd,
    long RefundsVnd,
    long SoldCogsVnd,
    long ReturnRestockCogsVnd,
    long ShipmentShippingCostVnd,
    long ShipmentReturnCostVnd,
    long CodSettlementFeesVnd,
    long ReplacementOutCostVnd,
    long ReplacementReturnedCostVnd,
    long DamageMovementCostVnd,
    long AdjustmentStocktakeNetCostVnd,
    long LostShipmentNetCostVnd,
    long CostCorrectionNetVnd,
    long OperatingExpensesVnd,
    long MarketingExpenseVnd,
    long FixedAndOtherExpenseVnd);

/// <summary>
/// Full BR-FIN-02 Profit &amp; Loss line items (R1, S, RF, NR, C1, C2, COGS, GP, F, CM1, M, CM2, X, NP).
/// Signed values are preserved without clamping (COGS, F, GP, CM1, CM2, NP may legitimately be negative in a single period).
/// </summary>
public sealed record PnlMetrics(
    long GrossMerchandiseVnd,
    long ShippingFeeRevenueVnd,
    long RefundsVnd,
    long NetRevenueVnd,
    long SoldCogsVnd,
    long ReturnRestockCogsVnd,
    long CogsVnd,
    long GrossProfitVnd,
    long OperatingCostVnd,
    long ContributionMargin1Vnd,
    long MarketingExpenseVnd,
    long ContributionMargin2Vnd,
    long FixedAndOtherExpenseVnd,
    long NetProfitVnd);

/// <summary>
/// Evaluated BR-FIN-03 + G16 data completeness state for a reporting period.
/// </summary>
public sealed record FinanceCompletenessState(
    bool IsComplete,
    string? WarningMessage,
    IReadOnlyList<string> Warnings,
    long MissingOrderLineCostCount,
    long MissingMovementCostCount,
    long MissingShippingCostCount,
    long UnsettledCodOrdersCount,
    long StaleShippingOrdersCount,
    long UnreturnedFailedShipmentsCount);

/// <summary>
/// Pure deterministic financial calculations shared across Phase 4 reports (BR-FIN-02, BR-FIN-03, GAP-P4-01, GAP-P4-08).
/// </summary>
public static class PnlCalculator
{
    public const string IncompleteProfitWarning = "Lãi chưa chính xác";
    public const string UnreturnedFailedShipmentsWarning = "Có vận đơn giao thất bại chưa xác nhận hoàn về kho. Giá vốn số hàng này chưa có trong báo cáo.";
    public const int StaleShippingDaysThreshold = 10;

    public static long CalculateNetRevenue(long grossMerchandiseVnd, long shippingFeeRevenueVnd, long refundsVnd) =>
        checked(grossMerchandiseVnd + shippingFeeRevenueVnd - refundsVnd);

    /// <summary>
    /// Computes the signed operating cost contribution for inventory movements entering F:
    /// replacement_out (qty &lt; 0 -&gt; positive cost), damage (qty &lt; 0 -&gt; positive cost),
    /// adjustment/stocktake (qty &lt; 0 -&gt; positive cost, qty &gt; 0 -&gt; negative cost),
    /// and replacement_returned:* return_restock (qty &gt; 0 -&gt; negative cost reversing replacement_out).
    /// </summary>
    public static long CalculateMovementOperatingCost(int quantity, long unitCostVnd)
    {
        if (quantity == 0)
            throw new ArgumentOutOfRangeException(nameof(quantity), "Movement quantity cannot be zero.");
        if (unitCostVnd < 0)
            throw new ArgumentOutOfRangeException(nameof(unitCostVnd), "Unit cost cannot be negative.");

        return checked(-(long)quantity * unitCostVnd);
    }

    /// <summary>
    /// Computes C2 return restock cost for return_receive_goods:* movements (quantity &gt; 0).
    /// </summary>
    public static long CalculateReturnRestockCogs(int quantity, long unitCostVnd)
    {
        if (quantity <= 0)
            throw new ArgumentOutOfRangeException(nameof(quantity), "Return restock quantity must be positive.");
        if (unitCostVnd < 0)
            throw new ArgumentOutOfRangeException(nameof(unitCostVnd), "Unit cost cannot be negative.");

        return checked((long)quantity * unitCostVnd);
    }

    public static PnlMetrics Calculate(PnlInputs inputs)
    {
        ArgumentNullException.ThrowIfNull(inputs);

        checked
        {
            var r1 = inputs.GrossMerchandiseVnd;
            var s = inputs.ShippingFeeRevenueVnd;
            var rf = inputs.RefundsVnd;
            var nr = CalculateNetRevenue(r1, s, rf);

            var c1 = inputs.SoldCogsVnd;
            var c2 = inputs.ReturnRestockCogsVnd;
            var cogs = c1 - c2;

            var gp = nr - cogs;

            var replacementNet = inputs.ReplacementOutCostVnd - inputs.ReplacementReturnedCostVnd;
            var f = inputs.ShipmentShippingCostVnd
                + inputs.ShipmentReturnCostVnd
                + inputs.CodSettlementFeesVnd
                + replacementNet
                + inputs.DamageMovementCostVnd
                + inputs.AdjustmentStocktakeNetCostVnd
                + inputs.LostShipmentNetCostVnd
                + inputs.CostCorrectionNetVnd
                + inputs.OperatingExpensesVnd;

            var cm1 = gp - f;
            var m = inputs.MarketingExpenseVnd;
            var cm2 = cm1 - m;
            var x = inputs.FixedAndOtherExpenseVnd;
            var np = cm2 - x;

            return new PnlMetrics(
                GrossMerchandiseVnd: r1,
                ShippingFeeRevenueVnd: s,
                RefundsVnd: rf,
                NetRevenueVnd: nr,
                SoldCogsVnd: c1,
                ReturnRestockCogsVnd: c2,
                CogsVnd: cogs,
                GrossProfitVnd: gp,
                OperatingCostVnd: f,
                ContributionMargin1Vnd: cm1,
                MarketingExpenseVnd: m,
                ContributionMargin2Vnd: cm2,
                FixedAndOtherExpenseVnd: x,
                NetProfitVnd: np);
        }
    }

    /// <summary>
    /// Evaluates BR-FIN-03 core completeness indicators and supplementary G16 warning.
    /// Any core count &gt; 0 sets <see cref="FinanceCompletenessState.IsComplete"/> to false
    /// and sets <see cref="FinanceCompletenessState.WarningMessage"/> to "Lãi chưa chính xác".
    /// </summary>
    public static FinanceCompletenessState EvaluateCompleteness(
        long missingOrderLineCostCount,
        long missingMovementCostCount,
        long missingShippingCostCount,
        long unsettledCodOrdersCount,
        long staleShippingOrdersCount,
        long unreturnedFailedShipmentsCount)
    {
        ArgumentOutOfRangeException.ThrowIfNegative(missingOrderLineCostCount);
        ArgumentOutOfRangeException.ThrowIfNegative(missingMovementCostCount);
        ArgumentOutOfRangeException.ThrowIfNegative(missingShippingCostCount);
        ArgumentOutOfRangeException.ThrowIfNegative(unsettledCodOrdersCount);
        ArgumentOutOfRangeException.ThrowIfNegative(staleShippingOrdersCount);
        ArgumentOutOfRangeException.ThrowIfNegative(unreturnedFailedShipmentsCount);

        var isComplete = missingOrderLineCostCount == 0
            && missingMovementCostCount == 0
            && missingShippingCostCount == 0
            && unsettledCodOrdersCount == 0
            && staleShippingOrdersCount == 0;

        var warningMessage = isComplete ? null : IncompleteProfitWarning;
        var warnings = new List<string>(2);
        if (!isComplete)
            warnings.Add(IncompleteProfitWarning);
        if (unreturnedFailedShipmentsCount > 0)
            warnings.Add(UnreturnedFailedShipmentsWarning);

        return new FinanceCompletenessState(
            IsComplete: isComplete,
            WarningMessage: warningMessage,
            Warnings: warnings,
            MissingOrderLineCostCount: missingOrderLineCostCount,
            MissingMovementCostCount: missingMovementCostCount,
            MissingShippingCostCount: missingShippingCostCount,
            UnsettledCodOrdersCount: unsettledCodOrdersCount,
            StaleShippingOrdersCount: staleShippingOrdersCount,
            UnreturnedFailedShipmentsCount: unreturnedFailedShipmentsCount);
    }
}
