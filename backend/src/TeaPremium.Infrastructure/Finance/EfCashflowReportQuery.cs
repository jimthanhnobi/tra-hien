using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Finance;
using TeaPremium.Domain.Finance;
using TeaPremium.Domain.Orders;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Finance;

/// <summary>
/// Read-only RepeatableRead snapshot query for BR-FIN-04 Cashflow report (P4-03, GAP-P4-07/08/11).
/// Strictly excludes sales.payments.method='cod' to prevent COD double-counting against sales.cod_settlements.
/// Keeps finance.expenses separate as reference ExpensesInPeriodVnd and never selects COGS, profit, or PII.
/// </summary>
public sealed class EfCashflowReportQuery(AppDbContext db) : ICashflowReportQuery
{
    public async Task<CashflowReportView> GetAsync(
        FinancePeriodRange period,
        DateTimeOffset nowUtc,
        CancellationToken ct)
    {
        await using var tx = await FinanceQueryPredicates.BeginReadOnlySnapshotAsync(db, ct);

        // 1. Confirmed bank_transfer and cash payments received in [FromUtc, ToUtc).
        //    Strictly excludes method='cod' (anti-double-count, GAP-P4-11), voided, and awaiting_settlement.
        var paymentInflows = await db.Set<Payment>().AsNoTracking()
            .Where(p => p.Status == PaymentRecordStatus.Confirmed
                && (p.Method == PaymentMethod.BankTransfer || p.Method == PaymentMethod.Cash)
                && p.ReceivedAt != null
                && p.ReceivedAt >= period.FromUtc
                && p.ReceivedAt < period.ToUtc)
            .GroupBy(p => p.Method)
            .Select(g => new
            {
                Method = g.Key,
                Count = g.LongCount(),
                AmountVnd = g.Sum(p => (long?)p.AmountVnd) ?? 0L
            })
            .ToArrayAsync(ct);

        long bankTransferInflowVnd = 0L;
        long bankTransferPaymentsCount = 0L;
        long cashInflowVnd = 0L;
        long cashPaymentsCount = 0L;

        checked
        {
            foreach (var row in paymentInflows)
            {
                if (row.Method == PaymentMethod.BankTransfer)
                {
                    bankTransferInflowVnd += row.AmountVnd;
                    bankTransferPaymentsCount += row.Count;
                }
                else if (row.Method == PaymentMethod.Cash)
                {
                    cashInflowVnd += row.AmountVnd;
                    cashPaymentsCount += row.Count;
                }
            }
        }

        // 2. COD settlements settled in [FromUtc, ToUtc) -> net_received_vnd enters cash inflows.
        var codSettlementAgg = await db.Set<CodSettlement>().AsNoTracking()
            .Where(cs => cs.SettledAt >= period.FromUtc && cs.SettledAt < period.ToUtc)
            .GroupBy(_ => 1)
            .Select(g => new
            {
                Count = g.LongCount(),
                GrossCodVnd = g.Sum(cs => (long?)cs.GrossCodVnd) ?? 0L,
                FeeVnd = g.Sum(cs => (long?)cs.FeeVnd) ?? 0L,
                NetReceivedVnd = g.Sum(cs => (long?)cs.NetReceivedVnd) ?? 0L
            })
            .FirstOrDefaultAsync(ct);

        var codSettlementsCount = codSettlementAgg?.Count ?? 0L;
        var codSettlementGrossVnd = codSettlementAgg?.GrossCodVnd ?? 0L;
        var codSettlementFeeVnd = codSettlementAgg?.FeeVnd ?? 0L;
        var codSettlementNetReceivedVnd = codSettlementAgg?.NetReceivedVnd ?? 0L;

        // 3. All cash refunds refunded in [FromUtc, ToUtc) across all 4 O3b kinds and both methods.
        var refundRows = await db.Set<Refund>().AsNoTracking()
            .Where(r => r.RefundedAt >= period.FromUtc && r.RefundedAt < period.ToUtc)
            .GroupBy(r => new { r.Method, r.Kind })
            .Select(g => new
            {
                g.Key.Method,
                g.Key.Kind,
                Count = g.LongCount(),
                AmountVnd = g.Sum(r => (long?)r.AmountVnd) ?? 0L
            })
            .ToArrayAsync(ct);

        long refundsBankTransferVnd = 0L;
        long refundsCashVnd = 0L;
        long refundsOverpaymentVnd = 0L;
        long refundsReturnVnd = 0L;
        long refundsCancellationVnd = 0L;
        long refundsAdjustmentVnd = 0L;
        long refundsCount = 0L;

        checked
        {
            foreach (var row in refundRows)
            {
                refundsCount += row.Count;

                switch (row.Method)
                {
                    case RefundMethod.BankTransfer:
                        refundsBankTransferVnd += row.AmountVnd;
                        break;
                    case RefundMethod.Cash:
                        refundsCashVnd += row.AmountVnd;
                        break;
                }

                switch (row.Kind)
                {
                    case RefundKind.Overpayment:
                        refundsOverpaymentVnd += row.AmountVnd;
                        break;
                    case RefundKind.Return:
                        refundsReturnVnd += row.AmountVnd;
                        break;
                    case RefundKind.Cancellation:
                        refundsCancellationVnd += row.AmountVnd;
                        break;
                    case RefundKind.Adjustment:
                        refundsAdjustmentVnd += row.AmountVnd;
                        break;
                }
            }
        }

        // 4. Live point-in-time pending COD balance: status='awaiting_settlement' AND method='cod'.
        var pendingCodAgg = await db.Set<Payment>().AsNoTracking()
            .Where(p => p.Status == PaymentRecordStatus.AwaitingSettlement
                && p.Method == PaymentMethod.Cod)
            .GroupBy(_ => 1)
            .Select(g => new
            {
                Count = g.LongCount(),
                AmountVnd = g.Sum(p => (long?)p.AmountVnd) ?? 0L
            })
            .FirstOrDefaultAsync(ct);

        var pendingCodPaymentsCount = pendingCodAgg?.Count ?? 0L;
        var pendingCodAmountVnd = pendingCodAgg?.AmountVnd ?? 0L;

        // 5. Reference expenses incurred in [FromDate, ToDate) — NOT deducted from NetCashflowVnd (GAP-P4-11).
        var expensesInPeriodVnd = await FinanceQueryPredicates.ExpensesInPeriod(db, period)
            .SumAsync(e => (long?)e.AmountVnd, ct) ?? 0L;

        await tx.CommitAsync(ct);

        var metrics = CashflowCalculator.Calculate(new CashflowInputs(
            BankTransferInflowVnd: bankTransferInflowVnd,
            BankTransferPaymentsCount: bankTransferPaymentsCount,
            CashInflowVnd: cashInflowVnd,
            CashPaymentsCount: cashPaymentsCount,
            CodSettlementGrossVnd: codSettlementGrossVnd,
            CodSettlementFeeVnd: codSettlementFeeVnd,
            CodSettlementNetReceivedVnd: codSettlementNetReceivedVnd,
            CodSettlementsCount: codSettlementsCount,
            RefundsBankTransferVnd: refundsBankTransferVnd,
            RefundsCashVnd: refundsCashVnd,
            RefundsOverpaymentVnd: refundsOverpaymentVnd,
            RefundsReturnVnd: refundsReturnVnd,
            RefundsCancellationVnd: refundsCancellationVnd,
            RefundsAdjustmentVnd: refundsAdjustmentVnd,
            RefundsCount: refundsCount,
            PendingCodAmountVnd: pendingCodAmountVnd,
            PendingCodPaymentsCount: pendingCodPaymentsCount,
            ExpensesInPeriodVnd: expensesInPeriodVnd));

        return new CashflowReportView(
            FromDate: period.FromDate,
            ToDate: period.ToDate,
            GeneratedAtUtc: nowUtc,
            BankTransferInflowVnd: metrics.BankTransferInflowVnd,
            BankTransferPaymentsCount: metrics.BankTransferPaymentsCount,
            CashInflowVnd: metrics.CashInflowVnd,
            CashPaymentsCount: metrics.CashPaymentsCount,
            CodSettlementGrossVnd: metrics.CodSettlementGrossVnd,
            CodSettlementFeeVnd: metrics.CodSettlementFeeVnd,
            CodSettlementNetReceivedVnd: metrics.CodSettlementNetReceivedVnd,
            CodSettlementsCount: metrics.CodSettlementsCount,
            TotalCashInflowVnd: metrics.TotalCashInflowVnd,
            TotalCashOutflowVnd: metrics.TotalCashOutflowVnd,
            NetCashflowVnd: metrics.NetCashflowVnd,
            PendingCodAmountVnd: metrics.PendingCodAmountVnd,
            PendingCodPaymentsCount: metrics.PendingCodPaymentsCount,
            ExpensesInPeriodVnd: metrics.ExpensesInPeriodVnd,
            RefundBreakdown: new CashflowRefundBreakdownView(
                BankTransferVnd: metrics.RefundsBankTransferVnd,
                CashVnd: metrics.RefundsCashVnd,
                OverpaymentVnd: metrics.RefundsOverpaymentVnd,
                ReturnVnd: metrics.RefundsReturnVnd,
                CancellationVnd: metrics.RefundsCancellationVnd,
                AdjustmentVnd: metrics.RefundsAdjustmentVnd,
                RefundsCount: metrics.RefundsCount));
    }
}
