using System.Text;
using System.Xml;

namespace TeaPremium.Domain.Finance;

/// <summary>
/// Pure domain constants, anti-formula-injection sanitization, and signed checked long reconciliation
/// for BR-FIN-08 / Q6 / O3b monthly and annual revenue Excel export (P4-05, GAP-P4-04/07/08/09).
/// </summary>
public static class RevenueExportConstants
{
    public const string AccountingNote = "Căn cứ ghi nhận do kế toán xác nhận";
    public const string PriorPeriodRefundsTitle = "Hoàn tiền phát sinh trong kỳ cho đơn kỳ trước";

    // Excel OOXML sheet names must be <= 31 characters and exclude \ / ? * [ ] :
    public const string SummarySheetName = "Tổng hợp";
    public const string OrdersSheetName = "Doanh thu đơn hàng";
    public const string PriorPeriodRefundsSheetName = "Hoàn tiền đơn kỳ trước";

    public const string XlsxContentType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    public const int DefaultMaxDataRows = 50_000;
    public const int DefaultMaxBytes = 32 * 1024 * 1024;
}

public static class RevenueExportFormulaSanitizer
{
    /// <summary>
    /// Strips XML 1.0 illegal control characters / unpaired surrogates and neutralizes Excel formula injection
    /// (leading '=', '+', '-', '@', '\t', '\r', '\n', including after leading whitespace) by prefixing '\''.
    /// </summary>
    public static string SanitizeText(string? value)
    {
        if (string.IsNullOrEmpty(value))
            return string.Empty;

        var cleaned = StripInvalidXmlChars(value);
        if (cleaned.Length == 0)
            return string.Empty;

        if (RequiresFormulaPrefix(cleaned))
            return "'" + cleaned;

        return cleaned;
    }

    public static bool RequiresFormulaPrefix(string value)
    {
        if (string.IsNullOrEmpty(value))
            return false;

        var first = value[0];
        if (first is '=' or '+' or '-' or '@' or '\t' or '\r' or '\n')
            return true;

        for (var i = 0; i < value.Length; i++)
        {
            var ch = value[i];
            if (char.IsWhiteSpace(ch))
                continue;

            return ch is '=' or '+' or '-' or '@';
        }

        return false;
    }

    public static string BuildAsciiFileName(int year, int? month)
    {
        if (year is < ExpenseRules.MinYear or > ExpenseRules.MaxYear)
            throw new ArgumentOutOfRangeException(nameof(year));
        if (month.HasValue && month.Value is < 1 or > 12)
            throw new ArgumentOutOfRangeException(nameof(month));

        return month.HasValue
            ? FormattableString.Invariant($"doanh-thu-{year:D4}-{month.Value:D2}.xlsx")
            : FormattableString.Invariant($"doanh-thu-{year:D4}.xlsx");
    }

    private static string StripInvalidXmlChars(string value)
    {
        StringBuilder? sb = null;
        for (var i = 0; i < value.Length; i++)
        {
            var ch = value[i];
            if (char.IsHighSurrogate(ch))
            {
                if (i + 1 < value.Length && char.IsLowSurrogate(value[i + 1]) && XmlConvert.IsXmlSurrogatePair(value[i + 1], ch))
                {
                    sb?.Append(ch).Append(value[i + 1]);
                    i++;
                    continue;
                }

                sb ??= new StringBuilder(value.Length).Append(value, 0, i);
                continue;
            }

            if (char.IsLowSurrogate(ch) || !XmlConvert.IsXmlChar(ch))
            {
                sb ??= new StringBuilder(value.Length).Append(value, 0, i);
                continue;
            }

            sb?.Append(ch);
        }

        return sb is null ? value : sb.ToString();
    }
}

public sealed record RevenueExportOrderInput(
    Guid OrderId,
    string OrderCode,
    DateOnly DeliveredDateVn,
    DateOnly? PaymentReceivedDateVn,
    long SubtotalVnd,
    long DiscountVnd,
    long ShippingFeeVnd,
    long TotalVnd,
    string PaymentMethod,
    string? InvoiceNumber);

public sealed record RevenueExportRefundInput(
    Guid RefundId,
    Guid OrderId,
    string OrderCode,
    DateOnly OrderDeliveredDateVn,
    DateOnly RefundedDateVn,
    string RefundKind,
    string RefundMethod,
    long AmountVnd,
    string? InvoiceNumber,
    bool IsOrderDeliveredInPeriod);

public sealed record RevenueExportOrderRow(
    string OrderCode,
    DateOnly DeliveredDateVn,
    DateOnly? PaymentReceivedDateVn,
    long SubtotalVnd,
    long DiscountVnd,
    long ShippingFeeVnd,
    long TotalVnd,
    long RefundsInPeriodVnd,
    long NetRevenueVnd,
    string PaymentMethod,
    string? InvoiceNumber);

public sealed record RevenueExportPriorRefundRow(
    string OrderCode,
    DateOnly OrderDeliveredDateVn,
    DateOnly RefundedDateVn,
    string RefundKind,
    string RefundMethod,
    long AmountVnd,
    string? InvoiceNumber);

public sealed record RevenueExportMonthlySummaryRow(
    int Year,
    int Month,
    long DeliveredOrdersCount,
    long SubtotalVnd,
    long DiscountVnd,
    long GrossMerchandiseVnd,
    long ShippingFeeRevenueVnd,
    long OrderTotalVnd,
    long RefundsVnd,
    long NetRevenueVnd);

public sealed record RevenueExportTotals(
    long DeliveredOrdersCount,
    long SubtotalVnd,
    long DiscountVnd,
    long GrossMerchandiseVnd,
    long ShippingFeeRevenueVnd,
    long OrderTotalVnd,
    long InPeriodOrderRefundsVnd,
    long OrdersSheetNetRevenueVnd,
    long PriorPeriodRefundsCount,
    long PriorPeriodRefundsVnd,
    long TotalRefundsVnd,
    long NetRevenueVnd);

public sealed record RevenueExportDataset(
    int Year,
    int? Month,
    DateOnly FromDate,
    DateOnly ToDate,
    bool IncludeBackfilled,
    DateTimeOffset GeneratedAtUtc,
    IReadOnlyList<RevenueExportMonthlySummaryRow> MonthlySummaries,
    IReadOnlyList<RevenueExportOrderRow> Orders,
    IReadOnlyList<RevenueExportPriorRefundRow> PriorPeriodRefunds,
    RevenueExportTotals Totals);

public static class RevenueExportCalculator
{
    public static RevenueExportDataset Build(
        int year,
        int? month,
        DateOnly fromDate,
        DateOnly toDate,
        bool includeBackfilled,
        DateTimeOffset generatedAtUtc,
        IReadOnlyList<RevenueExportOrderInput> orders,
        IReadOnlyList<RevenueExportRefundInput> refunds)
    {
        if (year is < ExpenseRules.MinYear or > ExpenseRules.MaxYear)
            throw new ArgumentOutOfRangeException(nameof(year));
        if (month.HasValue && month.Value is < 1 or > 12)
            throw new ArgumentOutOfRangeException(nameof(month));

        var startMonth = month ?? 1;
        var endMonth = month ?? 12;

        var monthBuckets = new Dictionary<int, MonthAccumulator>(endMonth - startMonth + 1);
        for (var m = startMonth; m <= endMonth; m++)
            monthBuckets[m] = new MonthAccumulator(year, m);

        var refundsByInPeriodOrder = new Dictionary<Guid, long>();
        var priorRefundRows = new List<RevenueExportPriorRefundRow>();

        long inPeriodOrderRefundsVnd = 0L;
        long priorPeriodRefundsVnd = 0L;

        checked
        {
            foreach (var refund in refunds)
            {
                if (monthBuckets.TryGetValue(refund.RefundedDateVn.Month, out var refundMonth) && refund.RefundedDateVn.Year == year)
                    refundMonth.RefundsVnd += refund.AmountVnd;

                if (refund.IsOrderDeliveredInPeriod)
                {
                    inPeriodOrderRefundsVnd += refund.AmountVnd;
                    refundsByInPeriodOrder[refund.OrderId] =
                        refundsByInPeriodOrder.TryGetValue(refund.OrderId, out var existing)
                            ? existing + refund.AmountVnd
                            : refund.AmountVnd;
                }
                else
                {
                    priorPeriodRefundsVnd += refund.AmountVnd;
                    priorRefundRows.Add(new RevenueExportPriorRefundRow(
                        OrderCode: refund.OrderCode,
                        OrderDeliveredDateVn: refund.OrderDeliveredDateVn,
                        RefundedDateVn: refund.RefundedDateVn,
                        RefundKind: refund.RefundKind,
                        RefundMethod: refund.RefundMethod,
                        AmountVnd: refund.AmountVnd,
                        InvoiceNumber: refund.InvoiceNumber));
                }
            }

            var orderRows = new List<RevenueExportOrderRow>(orders.Count);
            long totalSubtotal = 0L;
            long totalDiscount = 0L;
            long totalGrossMerchandise = 0L;
            long totalShippingFee = 0L;
            long totalOrderTotal = 0L;

            foreach (var order in orders)
            {
                var orderRefunds = refundsByInPeriodOrder.GetValueOrDefault(order.OrderId, 0L);
                var orderNet = order.TotalVnd - orderRefunds;
                var grossMerchandise = order.SubtotalVnd - order.DiscountVnd;

                totalSubtotal += order.SubtotalVnd;
                totalDiscount += order.DiscountVnd;
                totalGrossMerchandise += grossMerchandise;
                totalShippingFee += order.ShippingFeeVnd;
                totalOrderTotal += order.TotalVnd;

                if (monthBuckets.TryGetValue(order.DeliveredDateVn.Month, out var orderMonth) && order.DeliveredDateVn.Year == year)
                {
                    orderMonth.DeliveredOrdersCount++;
                    orderMonth.SubtotalVnd += order.SubtotalVnd;
                    orderMonth.DiscountVnd += order.DiscountVnd;
                    orderMonth.GrossMerchandiseVnd += grossMerchandise;
                    orderMonth.ShippingFeeRevenueVnd += order.ShippingFeeVnd;
                    orderMonth.OrderTotalVnd += order.TotalVnd;
                }

                orderRows.Add(new RevenueExportOrderRow(
                    OrderCode: order.OrderCode,
                    DeliveredDateVn: order.DeliveredDateVn,
                    PaymentReceivedDateVn: order.PaymentReceivedDateVn,
                    SubtotalVnd: order.SubtotalVnd,
                    DiscountVnd: order.DiscountVnd,
                    ShippingFeeVnd: order.ShippingFeeVnd,
                    TotalVnd: order.TotalVnd,
                    RefundsInPeriodVnd: orderRefunds,
                    NetRevenueVnd: orderNet,
                    PaymentMethod: order.PaymentMethod,
                    InvoiceNumber: order.InvoiceNumber));
            }

            var monthlySummaries = new List<RevenueExportMonthlySummaryRow>(endMonth - startMonth + 1);
            for (var m = startMonth; m <= endMonth; m++)
            {
                var b = monthBuckets[m];
                var monthNet = b.OrderTotalVnd - b.RefundsVnd;
                monthlySummaries.Add(new RevenueExportMonthlySummaryRow(
                    Year: b.Year,
                    Month: b.Month,
                    DeliveredOrdersCount: b.DeliveredOrdersCount,
                    SubtotalVnd: b.SubtotalVnd,
                    DiscountVnd: b.DiscountVnd,
                    GrossMerchandiseVnd: b.GrossMerchandiseVnd,
                    ShippingFeeRevenueVnd: b.ShippingFeeRevenueVnd,
                    OrderTotalVnd: b.OrderTotalVnd,
                    RefundsVnd: b.RefundsVnd,
                    NetRevenueVnd: monthNet));
            }

            var totalRefunds = inPeriodOrderRefundsVnd + priorPeriodRefundsVnd;
            var ordersSheetNet = totalOrderTotal - inPeriodOrderRefundsVnd;
            var totalNet = totalOrderTotal - totalRefunds;

            var totals = new RevenueExportTotals(
                DeliveredOrdersCount: orders.Count,
                SubtotalVnd: totalSubtotal,
                DiscountVnd: totalDiscount,
                GrossMerchandiseVnd: totalGrossMerchandise,
                ShippingFeeRevenueVnd: totalShippingFee,
                OrderTotalVnd: totalOrderTotal,
                InPeriodOrderRefundsVnd: inPeriodOrderRefundsVnd,
                OrdersSheetNetRevenueVnd: ordersSheetNet,
                PriorPeriodRefundsCount: priorRefundRows.Count,
                PriorPeriodRefundsVnd: priorPeriodRefundsVnd,
                TotalRefundsVnd: totalRefunds,
                NetRevenueVnd: totalNet);

            return new RevenueExportDataset(
                Year: year,
                Month: month,
                FromDate: fromDate,
                ToDate: toDate,
                IncludeBackfilled: includeBackfilled,
                GeneratedAtUtc: generatedAtUtc,
                MonthlySummaries: monthlySummaries,
                Orders: orderRows,
                PriorPeriodRefunds: priorRefundRows,
                Totals: totals);
        }
    }

    private sealed class MonthAccumulator(int year, int month)
    {
        public int Year { get; } = year;
        public int Month { get; } = month;
        public long DeliveredOrdersCount { get; set; }
        public long SubtotalVnd { get; set; }
        public long DiscountVnd { get; set; }
        public long GrossMerchandiseVnd { get; set; }
        public long ShippingFeeRevenueVnd { get; set; }
        public long OrderTotalVnd { get; set; }
        public long RefundsVnd { get; set; }
    }
}
