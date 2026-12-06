using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Finance;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Finance;
using TeaPremium.Domain.Orders;
using TeaPremium.Infrastructure.Persistence;
using PersistenceOrder = TeaPremium.Infrastructure.Persistence.Order;

namespace TeaPremium.Infrastructure.Finance;

/// <summary>
/// Read-only RepeatableRead snapshot query for BR-FIN-08 / Q6 / O3b monthly and annual revenue Excel export
/// (P4-05, GAP-P4-04/07/08/09).
/// Never selects PII or COGS/cost columns, and enforces the hard row limit before materializing rows into memory.
/// </summary>
public sealed class EfRevenueExportQuery(AppDbContext db) : IRevenueExportQuery
{
    public async Task<Result<RevenueExportDataset>> GetDatasetAsync(
        int year,
        int? month,
        FinancePeriodRange period,
        bool includeBackfilled,
        DateTimeOffset nowUtc,
        int maxDataRows,
        CancellationToken ct)
    {
        await using var tx = await FinanceQueryPredicates.BeginReadOnlySnapshotAsync(db, ct);

        var recognizedOrders = FinanceQueryPredicates.RecognizedOrders(db, period, includeBackfilled);

        var orderCount = await recognizedOrders.LongCountAsync(ct);
        if (orderCount > maxDataRows)
        {
            await tx.CommitAsync(ct);
            return Result.Failure<RevenueExportDataset>(Error.BusinessRule(
                "export_limit_exceeded",
                $"Dữ liệu xuất vượt quá giới hạn tối đa {maxDataRows:N0} dòng. Vui lòng xuất theo từng tháng."));
        }

        var commercialRefundsQuery =
            from refund in db.Set<Refund>().AsNoTracking()
            join order in db.Set<PersistenceOrder>().AsNoTracking() on refund.OrderId equals order.Id
            where refund.RefundedAt >= period.FromUtc
                  && refund.RefundedAt < period.ToUtc
                  && (refund.Kind == RefundKind.Return || refund.Kind == RefundKind.Adjustment)
                  && order.DeliveredAt != null
                  && (includeBackfilled || !order.IsBackfilled)
            select new
            {
                refund.Id,
                refund.OrderId,
                OrderCode = order.Code,
                OrderDeliveredAtUtc = order.DeliveredAt!.Value,
                RefundedAtUtc = refund.RefundedAt,
                refund.Kind,
                refund.Method,
                refund.AmountVnd,
                order.InvoiceNumber
            };

        var priorPeriodRefundCount = await commercialRefundsQuery
            .Where(r => r.OrderDeliveredAtUtc < period.FromUtc || r.OrderDeliveredAtUtc >= period.ToUtc)
            .LongCountAsync(ct);

        if (checked(orderCount + priorPeriodRefundCount) > maxDataRows)
        {
            await tx.CommitAsync(ct);
            return Result.Failure<RevenueExportDataset>(Error.BusinessRule(
                "export_limit_exceeded",
                $"Dữ liệu xuất vượt quá giới hạn tối đa {maxDataRows:N0} dòng. Vui lòng xuất theo từng tháng."));
        }

        // Strictly select non-PII, non-COGS revenue columns only.
        var orderRows = await recognizedOrders
            .OrderBy(o => o.DeliveredAt)
            .ThenBy(o => o.Code)
            .ThenBy(o => o.Id)
            .Select(o => new
            {
                o.Id,
                o.Code,
                DeliveredAtUtc = o.DeliveredAt!.Value,
                o.SubtotalVnd,
                o.DiscountVnd,
                o.ShippingFeeVnd,
                o.TotalVnd,
                o.PaymentMethod,
                o.InvoiceNumber
            })
            .ToArrayAsync(ct);

        // Q6: MAX(payments.received_at) of confirmed payments per recognized order (empty if unpaid/unsettled).
        var confirmedPaymentDates = await (
            from payment in db.Set<Payment>().AsNoTracking()
            join order in recognizedOrders on payment.OrderId equals order.Id
            where payment.Status == PaymentRecordStatus.Confirmed && payment.ReceivedAt != null
            group payment by payment.OrderId into g
            select new
            {
                OrderId = g.Key,
                MaxReceivedAtUtc = g.Max(p => p.ReceivedAt)
            })
            .ToDictionaryAsync(x => x.OrderId, x => x.MaxReceivedAtUtc, ct);

        var refundRows = await commercialRefundsQuery
            .OrderBy(r => r.RefundedAtUtc)
            .ThenBy(r => r.OrderCode)
            .ThenBy(r => r.Id)
            .ToArrayAsync(ct);

        await tx.CommitAsync(ct);

        var orderInputs = new RevenueExportOrderInput[orderRows.Length];
        for (var i = 0; i < orderRows.Length; i++)
        {
            var o = orderRows[i];
            DateOnly? paymentReceivedVn = null;
            if (confirmedPaymentDates.TryGetValue(o.Id, out var receivedAtUtc) && receivedAtUtc.HasValue)
                paymentReceivedVn = ToVietnamDate(receivedAtUtc.Value);

            orderInputs[i] = new RevenueExportOrderInput(
                OrderId: o.Id,
                OrderCode: o.Code,
                DeliveredDateVn: ToVietnamDate(o.DeliveredAtUtc),
                PaymentReceivedDateVn: paymentReceivedVn,
                SubtotalVnd: o.SubtotalVnd,
                DiscountVnd: o.DiscountVnd,
                ShippingFeeVnd: o.ShippingFeeVnd,
                TotalVnd: o.TotalVnd,
                PaymentMethod: o.PaymentMethod,
                InvoiceNumber: o.InvoiceNumber);
        }

        var refundInputs = new RevenueExportRefundInput[refundRows.Length];
        for (var i = 0; i < refundRows.Length; i++)
        {
            var r = refundRows[i];
            var isOrderDeliveredInPeriod = r.OrderDeliveredAtUtc >= period.FromUtc && r.OrderDeliveredAtUtc < period.ToUtc;
            refundInputs[i] = new RevenueExportRefundInput(
                RefundId: r.Id,
                OrderId: r.OrderId,
                OrderCode: r.OrderCode,
                OrderDeliveredDateVn: ToVietnamDate(r.OrderDeliveredAtUtc),
                RefundedDateVn: ToVietnamDate(r.RefundedAtUtc),
                RefundKind: r.Kind,
                RefundMethod: r.Method,
                AmountVnd: r.AmountVnd,
                InvoiceNumber: r.InvoiceNumber,
                IsOrderDeliveredInPeriod: isOrderDeliveredInPeriod);
        }

        var dataset = RevenueExportCalculator.Build(
            year: year,
            month: month,
            fromDate: period.FromDate,
            toDate: period.ToDate,
            includeBackfilled: includeBackfilled,
            generatedAtUtc: nowUtc,
            orders: orderInputs,
            refunds: refundInputs);

        return Result.Success(dataset);
    }

    private static DateOnly ToVietnamDate(DateTime utcDateTime) =>
        BusinessCalendar.ToVietnamDate(new DateTimeOffset(DateTime.SpecifyKind(utcDateTime, DateTimeKind.Utc), TimeSpan.Zero));
}
