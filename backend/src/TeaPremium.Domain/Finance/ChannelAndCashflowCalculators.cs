using TeaPremium.Domain.Orders;

namespace TeaPremium.Domain.Finance;

/// <summary>
/// Valid grouping dimensions for BR-FIN-05 channel/source reporting (P4-03, GAP-P4-02/05).
/// </summary>
public static class ChannelReportDimension
{
    public const string SalesChannel = "sales_channel";
    public const string AcquisitionSource = "acquisition_source";

    public static readonly IReadOnlyList<string> All =
    [
        SalesChannel,
        AcquisitionSource
    ];

    public static bool IsValid(string? value) =>
        value is SalesChannel or AcquisitionSource;

    /// <summary>
    /// Determines whether an expense channel key maps directly to a valid key of the active dimension.
    /// Non-matching keys (e.g. google_ads/sms/email/offline on sales_channel; web/sms/email on acquisition_source)
    /// and null/blank keys enter unmappedMarketingVnd (GAP-P4-05).
    /// </summary>
    public static bool IsMappedExpenseChannel(string dimension, string? channel) =>
        dimension switch
        {
            SalesChannel => Orders.SalesChannel.IsValid(channel),
            AcquisitionSource => OrderAcquisitionSource.IsValid(channel),
            _ => throw new ArgumentOutOfRangeException(nameof(dimension), dimension, "Unsupported channel report dimension.")
        };
}

public sealed record ChannelOrderAggregate(
    string? Key,
    long DeliveredOrdersCount,
    long GrossMerchandiseVnd,
    long ShippingFeeRevenueVnd);

public sealed record ChannelAmountAggregate(
    string? Key,
    long AmountVnd);

public sealed record ChannelMetricRow(
    string Key,
    long DeliveredOrdersCount,
    long GrossMerchandiseVnd,
    long ShippingFeeRevenueVnd,
    long RefundsVnd,
    long NetRevenueVnd,
    long SoldCogsVnd,
    long ReturnRestockCogsVnd,
    long CogsVnd,
    long GrossProfitVnd,
    long MarketingExpenseVnd,
    long ProfitAfterMarketingVnd);

public sealed record UnmappedMarketingEntry(
    string? Channel,
    long MarketingExpenseVnd);

public sealed record ChannelReportTotals(
    long DeliveredOrdersCount,
    long GrossMerchandiseVnd,
    long ShippingFeeRevenueVnd,
    long RefundsVnd,
    long NetRevenueVnd,
    long SoldCogsVnd,
    long ReturnRestockCogsVnd,
    long CogsVnd,
    long GrossProfitVnd,
    long MappedMarketingExpenseVnd,
    long UnmappedMarketingVnd,
    long TotalMarketingExpenseVnd,
    long ProfitAfterMarketingVnd);

public sealed record ChannelReportResult(
    string By,
    IReadOnlyList<ChannelMetricRow> Items,
    long UnmappedMarketingVnd,
    IReadOnlyList<UnmappedMarketingEntry> UnmappedMarketingBreakdown,
    ChannelReportTotals Totals);

/// <summary>
/// Pure deterministic BR-FIN-05 channel/acquisition-source report calculator (P4-03, GAP-P4-02/05/08, AC-P4-03).
/// Uses checked signed long arithmetic without clamping &lt; 0.
/// Preserves exact parity: sum(NR) == P&amp;L.NR, sum(COGS) == P&amp;L.COGS, sum(M_mapped) + unmappedMarketingVnd == P&amp;L.M.
/// </summary>
public static class ChannelReportCalculator
{
    public const string UnknownKey = "unknown";

    public const string ProfitDefinitionNote =
        "Lãi sau marketing (GP - M); chưa trừ chi phí vận hành (F) và chi phí cố định/khác (X). " +
        "Không cộng gộp báo cáo kênh bán với báo cáo nguồn khách.";

    public static string NormalizeOrderDimensionKey(string? raw) =>
        string.IsNullOrWhiteSpace(raw) ? UnknownKey : raw.Trim();

    public static ChannelReportResult Calculate(
        string dimension,
        IReadOnlyList<ChannelOrderAggregate> orders,
        IReadOnlyList<ChannelAmountAggregate> refunds,
        IReadOnlyList<ChannelAmountAggregate> soldCogs,
        IReadOnlyList<ChannelAmountAggregate> returnRestockCogs,
        IReadOnlyList<ChannelAmountAggregate> marketingExpenses)
    {
        if (!ChannelReportDimension.IsValid(dimension))
            throw new ArgumentOutOfRangeException(nameof(dimension), dimension, "Unsupported channel report dimension.");

        ArgumentNullException.ThrowIfNull(orders);
        ArgumentNullException.ThrowIfNull(refunds);
        ArgumentNullException.ThrowIfNull(soldCogs);
        ArgumentNullException.ThrowIfNull(returnRestockCogs);
        ArgumentNullException.ThrowIfNull(marketingExpenses);

        var buckets = new Dictionary<string, MutableBucket>(StringComparer.Ordinal);
        var unmappedByChannel = new Dictionary<string, long>(StringComparer.Ordinal);
        long unmappedNullChannelVnd = 0L;
        bool hasUnmappedNullChannel = false;

        MutableBucket GetOrAdd(string key)
        {
            if (!buckets.TryGetValue(key, out var bucket))
            {
                bucket = new MutableBucket();
                buckets[key] = bucket;
            }
            return bucket;
        }

        checked
        {
            foreach (var row in orders)
            {
                var bucket = GetOrAdd(NormalizeOrderDimensionKey(row.Key));
                bucket.DeliveredOrdersCount += row.DeliveredOrdersCount;
                bucket.GrossMerchandiseVnd += row.GrossMerchandiseVnd;
                bucket.ShippingFeeRevenueVnd += row.ShippingFeeRevenueVnd;
            }

            foreach (var row in refunds)
            {
                var bucket = GetOrAdd(NormalizeOrderDimensionKey(row.Key));
                bucket.RefundsVnd += row.AmountVnd;
            }

            foreach (var row in soldCogs)
            {
                var bucket = GetOrAdd(NormalizeOrderDimensionKey(row.Key));
                bucket.SoldCogsVnd += row.AmountVnd;
            }

            foreach (var row in returnRestockCogs)
            {
                var bucket = GetOrAdd(NormalizeOrderDimensionKey(row.Key));
                bucket.ReturnRestockCogsVnd += row.AmountVnd;
            }

            foreach (var row in marketingExpenses)
            {
                var normalizedChannel = string.IsNullOrWhiteSpace(row.Key) ? null : row.Key.Trim();
                if (normalizedChannel is not null
                    && ChannelReportDimension.IsMappedExpenseChannel(dimension, normalizedChannel))
                {
                    var bucket = GetOrAdd(normalizedChannel);
                    bucket.MarketingExpenseVnd += row.AmountVnd;
                }
                else if (normalizedChannel is null)
                {
                    hasUnmappedNullChannel = true;
                    unmappedNullChannelVnd += row.AmountVnd;
                }
                else
                {
                    unmappedByChannel[normalizedChannel] =
                        unmappedByChannel.TryGetValue(normalizedChannel, out var existing)
                            ? existing + row.AmountVnd
                            : row.AmountVnd;
                }
            }

            var items = new List<ChannelMetricRow>(buckets.Count);
            long totalOrders = 0L;
            long totalR1 = 0L;
            long totalS = 0L;
            long totalRf = 0L;
            long totalNr = 0L;
            long totalC1 = 0L;
            long totalC2 = 0L;
            long totalCogs = 0L;
            long totalGp = 0L;
            long totalMappedM = 0L;

            foreach (var (key, bucket) in buckets)
            {
                var nr = PnlCalculator.CalculateNetRevenue(
                    bucket.GrossMerchandiseVnd,
                    bucket.ShippingFeeRevenueVnd,
                    bucket.RefundsVnd);
                var cogs = bucket.SoldCogsVnd - bucket.ReturnRestockCogsVnd;
                var gp = nr - cogs;
                var profitAfterMarketing = gp - bucket.MarketingExpenseVnd;

                items.Add(new ChannelMetricRow(
                    Key: key,
                    DeliveredOrdersCount: bucket.DeliveredOrdersCount,
                    GrossMerchandiseVnd: bucket.GrossMerchandiseVnd,
                    ShippingFeeRevenueVnd: bucket.ShippingFeeRevenueVnd,
                    RefundsVnd: bucket.RefundsVnd,
                    NetRevenueVnd: nr,
                    SoldCogsVnd: bucket.SoldCogsVnd,
                    ReturnRestockCogsVnd: bucket.ReturnRestockCogsVnd,
                    CogsVnd: cogs,
                    GrossProfitVnd: gp,
                    MarketingExpenseVnd: bucket.MarketingExpenseVnd,
                    ProfitAfterMarketingVnd: profitAfterMarketing));

                totalOrders += bucket.DeliveredOrdersCount;
                totalR1 += bucket.GrossMerchandiseVnd;
                totalS += bucket.ShippingFeeRevenueVnd;
                totalRf += bucket.RefundsVnd;
                totalNr += nr;
                totalC1 += bucket.SoldCogsVnd;
                totalC2 += bucket.ReturnRestockCogsVnd;
                totalCogs += cogs;
                totalGp += gp;
                totalMappedM += bucket.MarketingExpenseVnd;
            }

            items.Sort(static (a, b) =>
            {
                var cmp = b.NetRevenueVnd.CompareTo(a.NetRevenueVnd);
                if (cmp != 0) return cmp;
                cmp = b.MarketingExpenseVnd.CompareTo(a.MarketingExpenseVnd);
                if (cmp != 0) return cmp;
                return StringComparer.Ordinal.Compare(a.Key, b.Key);
            });

            var unmappedEntries = new List<UnmappedMarketingEntry>(
                unmappedByChannel.Count + (hasUnmappedNullChannel ? 1 : 0));
            long unmappedTotal = 0L;

            foreach (var (channel, amount) in unmappedByChannel)
            {
                unmappedEntries.Add(new UnmappedMarketingEntry(channel, amount));
                unmappedTotal += amount;
            }

            if (hasUnmappedNullChannel)
            {
                unmappedEntries.Add(new UnmappedMarketingEntry(null, unmappedNullChannelVnd));
                unmappedTotal += unmappedNullChannelVnd;
            }

            unmappedEntries.Sort(static (a, b) =>
            {
                var cmp = b.MarketingExpenseVnd.CompareTo(a.MarketingExpenseVnd);
                if (cmp != 0) return cmp;
                if (a.Channel is null && b.Channel is null) return 0;
                if (a.Channel is null) return 1;
                if (b.Channel is null) return -1;
                return StringComparer.Ordinal.Compare(a.Channel, b.Channel);
            });

            var totalMarketing = totalMappedM + unmappedTotal;
            var totalProfitAfterMarketing = totalGp - totalMarketing;

            return new ChannelReportResult(
                By: dimension,
                Items: items,
                UnmappedMarketingVnd: unmappedTotal,
                UnmappedMarketingBreakdown: unmappedEntries,
                Totals: new ChannelReportTotals(
                    DeliveredOrdersCount: totalOrders,
                    GrossMerchandiseVnd: totalR1,
                    ShippingFeeRevenueVnd: totalS,
                    RefundsVnd: totalRf,
                    NetRevenueVnd: totalNr,
                    SoldCogsVnd: totalC1,
                    ReturnRestockCogsVnd: totalC2,
                    CogsVnd: totalCogs,
                    GrossProfitVnd: totalGp,
                    MappedMarketingExpenseVnd: totalMappedM,
                    UnmappedMarketingVnd: unmappedTotal,
                    TotalMarketingExpenseVnd: totalMarketing,
                    ProfitAfterMarketingVnd: totalProfitAfterMarketing));
        }
    }

    private sealed class MutableBucket
    {
        public long DeliveredOrdersCount;
        public long GrossMerchandiseVnd;
        public long ShippingFeeRevenueVnd;
        public long RefundsVnd;
        public long SoldCogsVnd;
        public long ReturnRestockCogsVnd;
        public long MarketingExpenseVnd;
    }
}

/// <summary>
/// Signed VND inputs for the BR-FIN-04 / GAP-P4-11 cashflow calculation.
/// Excludes sales.payments with method='cod' to prevent COD double-counting against sales.cod_settlements.net_received_vnd.
/// </summary>
public sealed record CashflowInputs(
    long BankTransferInflowVnd,
    long BankTransferPaymentsCount,
    long CashInflowVnd,
    long CashPaymentsCount,
    long CodSettlementGrossVnd,
    long CodSettlementFeeVnd,
    long CodSettlementNetReceivedVnd,
    long CodSettlementsCount,
    long RefundsBankTransferVnd,
    long RefundsCashVnd,
    long RefundsOverpaymentVnd,
    long RefundsReturnVnd,
    long RefundsCancellationVnd,
    long RefundsAdjustmentVnd,
    long RefundsCount,
    long PendingCodAmountVnd,
    long PendingCodPaymentsCount,
    long ExpensesInPeriodVnd);

public sealed record CashflowMetrics(
    long BankTransferInflowVnd,
    long BankTransferPaymentsCount,
    long CashInflowVnd,
    long CashPaymentsCount,
    long CodSettlementGrossVnd,
    long CodSettlementFeeVnd,
    long CodSettlementNetReceivedVnd,
    long CodSettlementsCount,
    long TotalCashInflowVnd,
    long TotalCashOutflowVnd,
    long NetCashflowVnd,
    long PendingCodAmountVnd,
    long PendingCodPaymentsCount,
    long ExpensesInPeriodVnd,
    long RefundsBankTransferVnd,
    long RefundsCashVnd,
    long RefundsOverpaymentVnd,
    long RefundsReturnVnd,
    long RefundsCancellationVnd,
    long RefundsAdjustmentVnd,
    long RefundsCount);

/// <summary>
/// Pure deterministic BR-FIN-04 cashflow calculator (P4-03, GAP-P4-08, GAP-P4-11).
/// Uses checked signed long arithmetic without clamping NetCashflowVnd &lt; 0.
/// Never subtracts finance.expenses from NetCashflowVnd (kept separate as reference ExpensesInPeriodVnd).
/// </summary>
public static class CashflowCalculator
{
    public static CashflowMetrics Calculate(CashflowInputs inputs)
    {
        ArgumentNullException.ThrowIfNull(inputs);

        checked
        {
            var totalInflow = inputs.BankTransferInflowVnd
                + inputs.CashInflowVnd
                + inputs.CodSettlementNetReceivedVnd;

            var refundsByMethod = inputs.RefundsBankTransferVnd + inputs.RefundsCashVnd;
            var refundsByKind = inputs.RefundsOverpaymentVnd
                + inputs.RefundsReturnVnd
                + inputs.RefundsCancellationVnd
                + inputs.RefundsAdjustmentVnd;

            if (refundsByMethod != refundsByKind)
            {
                throw new InvalidOperationException(
                    $"Cashflow refund totals by method ({refundsByMethod}) and by kind ({refundsByKind}) do not reconcile.");
            }

            var netCashflow = totalInflow - refundsByMethod;

            return new CashflowMetrics(
                BankTransferInflowVnd: inputs.BankTransferInflowVnd,
                BankTransferPaymentsCount: inputs.BankTransferPaymentsCount,
                CashInflowVnd: inputs.CashInflowVnd,
                CashPaymentsCount: inputs.CashPaymentsCount,
                CodSettlementGrossVnd: inputs.CodSettlementGrossVnd,
                CodSettlementFeeVnd: inputs.CodSettlementFeeVnd,
                CodSettlementNetReceivedVnd: inputs.CodSettlementNetReceivedVnd,
                CodSettlementsCount: inputs.CodSettlementsCount,
                TotalCashInflowVnd: totalInflow,
                TotalCashOutflowVnd: refundsByMethod,
                NetCashflowVnd: netCashflow,
                PendingCodAmountVnd: inputs.PendingCodAmountVnd,
                PendingCodPaymentsCount: inputs.PendingCodPaymentsCount,
                ExpensesInPeriodVnd: inputs.ExpensesInPeriodVnd,
                RefundsBankTransferVnd: inputs.RefundsBankTransferVnd,
                RefundsCashVnd: inputs.RefundsCashVnd,
                RefundsOverpaymentVnd: inputs.RefundsOverpaymentVnd,
                RefundsReturnVnd: inputs.RefundsReturnVnd,
                RefundsCancellationVnd: inputs.RefundsCancellationVnd,
                RefundsAdjustmentVnd: inputs.RefundsAdjustmentVnd,
                RefundsCount: inputs.RefundsCount);
        }
    }
}
