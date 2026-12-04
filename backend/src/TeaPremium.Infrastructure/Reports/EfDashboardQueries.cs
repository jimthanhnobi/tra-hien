using System.Data;
using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Reports;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Orders;
using TeaPremium.Infrastructure.Persistence;
using PersistenceOrder = TeaPremium.Infrastructure.Persistence.Order;

namespace TeaPremium.Infrastructure.Reports;

/// <summary>
/// Read-only cross-schema dashboard query (02-architecture.md §3.2, FR-FIN-08).
/// Executes inside a single RepeatableRead snapshot and skips unauthorized sections completely.
/// Never selects PII or cost/profit columns.
/// </summary>
public sealed class EfDashboardQueries(AppDbContext db) : IDashboardQueries
{
    public async Task<DashboardView> GetAsync(DashboardScope scope, DateTimeOffset nowUtc, CancellationToken ct)
    {
        var vnDate = BusinessCalendar.ToVietnamDate(nowUtc);

        await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead, ct);

        DashboardOrdersSummary? ordersSummary = null;
        DashboardPaymentsSummary? paymentsSummary = null;
        DashboardInventorySummary? inventorySummary = null;
        DashboardCustomerCareSummary? customerCareSummary = null;
        DashboardMonthlyRevenueSummary? monthlyRevenueSummary = null;
        DashboardOperationsSummary? operationsSummary = null;

        long? cachedAwaitingBankTransferCount = null;

        IQueryable<AwaitingBankTransferProjection> BuildAwaitingBankTransferQuery() =>
            db.Set<PersistenceOrder>().AsNoTracking()
                .Where(o => o.PaymentMethod == OrderPaymentMethod.BankTransfer
                    && !o.IsBackfilled
                    && (o.Status == OrderStatus.Pending
                        || o.Status == OrderStatus.Confirmed
                        || o.Status == OrderStatus.Shipping))
                .Select(o => new AwaitingBankTransferProjection
                {
                    TotalVnd = o.TotalVnd,
                    ConfirmedPaidVnd = db.Set<Payment>()
                        .Where(p => p.OrderId == o.Id && p.Status == PaymentRecordStatus.Confirmed)
                        .Sum(p => (long?)p.AmountVnd) ?? 0L,
                    OverpaymentRefundedVnd = db.Set<Refund>()
                        .Where(r => r.OrderId == o.Id && r.Kind == RefundKind.Overpayment)
                        .Sum(r => (long?)r.AmountVnd) ?? 0L
                })
                .Where(x => (x.ConfirmedPaidVnd - x.OverpaymentRefundedVnd) < x.TotalVnd);

        if (scope.CanReadOrders)
        {
            // Pending confirmation orders (aligned with EfDailyDigestRead & BR-PAY-02 O3a=C):
            // excludes unpaid/partially paid bank-transfer orders with total_vnd > 0 so they are not double-counted with awaitingBankTransferOrders.
            var pendingConfirmationOrders = await db.Set<PersistenceOrder>().AsNoTracking()
                .LongCountAsync(o =>
                    o.Status == OrderStatus.Pending
                    && !o.IsBackfilled
                    && !(o.PaymentMethod == OrderPaymentMethod.BankTransfer
                         && o.TotalVnd > 0L
                         && (o.PaymentStatus == OrderPaymentStatus.Unpaid
                             || o.PaymentStatus == OrderPaymentStatus.PartiallyPaid)),
                    ct);

            var confirmedOrders = await db.Set<PersistenceOrder>().AsNoTracking()
                .LongCountAsync(o => o.Status == OrderStatus.Confirmed && !o.IsBackfilled, ct);

            var awaitingBankTransferOrders = await BuildAwaitingBankTransferQuery().LongCountAsync(ct);
            cachedAwaitingBankTransferCount = awaitingBankTransferOrders;

            // Needs refund orders (aligned 100% with EfAdminOrderQueries flag=needs_refund).
            var needsRefundOrders = await db.Set<PersistenceOrder>().AsNoTracking()
                .Where(o => !o.IsBackfilled)
                .Select(o => new
                {
                    o.Status,
                    o.TotalVnd,
                    ConfirmedPaidVnd = db.Set<Payment>()
                        .Where(p => p.OrderId == o.Id && p.Status == PaymentRecordStatus.Confirmed)
                        .Sum(p => (long?)p.AmountVnd) ?? 0L,
                    RefundedVnd = db.Set<Refund>()
                        .Where(r => r.OrderId == o.Id)
                        .Sum(r => (long?)r.AmountVnd) ?? 0L,
                    OverpaymentRefundedVnd = db.Set<Refund>()
                        .Where(r => r.OrderId == o.Id && r.Kind == RefundKind.Overpayment)
                        .Sum(r => (long?)r.AmountVnd) ?? 0L,
                    HasApprovedRefundReturn = db.Set<ReturnRequest>()
                        .Any(rr => rr.OrderId == o.Id
                            && rr.Status == ReturnRequestStatus.Approved
                            && rr.Resolution == ReturnResolution.Refund)
                })
                .LongCountAsync(x =>
                    ((x.Status == OrderStatus.Cancelled || x.Status == OrderStatus.DeliveryFailed)
                        && (x.ConfirmedPaidVnd - x.RefundedVnd) > 0L)
                    || (x.Status != OrderStatus.Cancelled
                        && x.Status != OrderStatus.DeliveryFailed
                        && (x.ConfirmedPaidVnd - x.OverpaymentRefundedVnd) > x.TotalVnd
                        && (x.ConfirmedPaidVnd - x.RefundedVnd) > 0L)
                    || x.HasApprovedRefundReturn,
                    ct);

            ordersSummary = new DashboardOrdersSummary(
                pendingConfirmationOrders,
                confirmedOrders,
                awaitingBankTransferOrders,
                needsRefundOrders);
        }

        if (scope.CanReadPayments)
        {
            var unsettledCodQuery = db.Set<Payment>().AsNoTracking()
                .Where(p => p.Status == PaymentRecordStatus.AwaitingSettlement
                    && p.Method == PaymentMethod.Cod);

            var unsettledCodCount = await unsettledCodQuery.LongCountAsync(ct);
            long? unsettledCodAmountVnd = null;
            long? awaitingBankTransferAmountVnd = null;

            if (scope.CanReadFinance)
            {
                unsettledCodAmountVnd = unsettledCodCount == 0
                    ? 0L
                    : await unsettledCodQuery.SumAsync(p => (long?)p.AmountVnd, ct) ?? 0L;

                if (cachedAwaitingBankTransferCount == 0)
                {
                    awaitingBankTransferAmountVnd = 0L;
                }
                else
                {
                    awaitingBankTransferAmountVnd = await BuildAwaitingBankTransferQuery()
                        .SumAsync(x => (long?)(x.TotalVnd - (x.ConfirmedPaidVnd - x.OverpaymentRefundedVnd)), ct) ?? 0L;
                }
            }

            paymentsSummary = new DashboardPaymentsSummary(
                unsettledCodCount,
                unsettledCodAmountVnd,
                awaitingBankTransferAmountVnd);
        }

        if (scope.CanReadInventoryAlerts)
        {
            // Aligned with EfInventoryQueries & EfDailyDigestRead (BR-INV-11 & BR-INV-13).
            var lowStockCount = await (
                from variant in db.Set<Variant>().AsNoTracking()
                join level in db.Set<StockLevel>().AsNoTracking() on variant.Id equals level.VariantId into levels
                from level in levels.DefaultIfEmpty()
                let onHand = level == null ? 0 : level.OnHand
                let reserved = level == null ? 0 : level.Reserved
                let available = onHand - reserved
                where variant.LowStockThreshold > 0 && available <= variant.LowStockThreshold
                select variant.Id).LongCountAsync(ct);

            var inventoryMismatchCount = await (
                from variant in db.Set<Variant>().AsNoTracking()
                join level in db.Set<StockLevel>().AsNoTracking() on variant.Id equals level.VariantId into levels
                from level in levels.DefaultIfEmpty()
                let onHand = level == null ? 0 : level.OnHand
                let reserved = level == null ? 0 : level.Reserved
                let ledgerQty = db.Set<StockMovement>()
                    .Where(m => m.VariantId == variant.Id)
                    .Sum(m => (long?)m.Quantity) ?? 0L
                let activeReservedQty = db.Set<Reservation>()
                    .Where(r => r.VariantId == variant.Id && r.Status == "active")
                    .Sum(r => (long?)r.Quantity) ?? 0L
                where ledgerQty != (long)onHand || activeReservedQty != (long)reserved
                select variant.Id).LongCountAsync(ct);

            inventorySummary = new DashboardInventorySummary(lowStockCount, inventoryMismatchCount);
        }

        if (scope.CanReadCustomers)
        {
            // Aligned with EfDailyDigestRead & EfInteractionQueries (BR-CRM-06): due today or overdue, active/non-erased, non-merged customer.
            var nextDayStartUtc = BusinessCalendar.ToUtc(vnDate.AddDays(1), TimeOnly.MinValue).UtcDateTime;
            var followUpsDueTodayCount = await (
                from interaction in db.Set<Interaction>().AsNoTracking()
                join customer in db.Set<Customer>().AsNoTracking() on interaction.CustomerId equals customer.Id
                where interaction.FollowUpAt != null
                      && interaction.FollowUpDoneAt == null
                      && interaction.FollowUpAt < nextDayStartUtc
                      && customer.ContactStatus != "erased"
                      && customer.MergedIntoCustomerId == null
                select interaction.Id).LongCountAsync(ct);

            customerCareSummary = new DashboardCustomerCareSummary(followUpsDueTodayCount);
        }

        if (scope.CanReadFinance)
        {
            // BR-FIN-01 / BR-FIN-02 (GAP-P216-02 = Option A): current Vietnam calendar month, is_backfilled = false, NR = R1 + S - RF.
            var monthWindow = DashboardRevenueRules.GetVietnamMonthRange(nowUtc);

            var deliveredAggregate = await db.Set<PersistenceOrder>().AsNoTracking()
                .Where(o => !o.IsBackfilled
                    && o.DeliveredAt != null
                    && o.DeliveredAt >= monthWindow.FromUtc
                    && o.DeliveredAt < monthWindow.ToUtc)
                .GroupBy(_ => 1)
                .Select(g => new
                {
                    DeliveredOrdersCount = g.LongCount(),
                    GrossMerchandiseVnd = g.Sum(o => (long?)(o.SubtotalVnd - o.DiscountVnd)) ?? 0L,
                    ShippingFeeVnd = g.Sum(o => (long?)o.ShippingFeeVnd) ?? 0L
                })
                .FirstOrDefaultAsync(ct);

            var deliveredOrdersCount = deliveredAggregate?.DeliveredOrdersCount ?? 0L;
            var grossMerchandiseVnd = deliveredAggregate?.GrossMerchandiseVnd ?? 0L;
            var shippingFeeVnd = deliveredAggregate?.ShippingFeeVnd ?? 0L;

            // RF = commercial refunds (return, adjustment) refunded in current VN month for delivered, non-backfilled orders.
            // refunds.amount_vnd already includes shipping_amount_vnd per schema.sql:1008 (zero double-count).
            var refundsVnd = await (
                from refund in db.Set<Refund>().AsNoTracking()
                join order in db.Set<PersistenceOrder>().AsNoTracking() on refund.OrderId equals order.Id
                where refund.RefundedAt >= monthWindow.FromUtc
                      && refund.RefundedAt < monthWindow.ToUtc
                      && (refund.Kind == RefundKind.Return || refund.Kind == RefundKind.Adjustment)
                      && !order.IsBackfilled
                      && order.DeliveredAt != null
                select (long?)refund.AmountVnd).SumAsync(ct) ?? 0L;

            var netRevenueVnd = DashboardRevenueRules.ComputeNetRevenue(grossMerchandiseVnd, shippingFeeVnd, refundsVnd);

            monthlyRevenueSummary = new DashboardMonthlyRevenueSummary(
                monthWindow.Month,
                monthWindow.FromDateVn,
                monthWindow.ToDateVn,
                deliveredOrdersCount,
                grossMerchandiseVnd,
                shippingFeeVnd,
                refundsVnd,
                netRevenueVnd);
        }

        if (scope.CanManageStaff)
        {
            var deadOutboxCount = await db.OutboxMessages.AsNoTracking()
                .LongCountAsync(x => x.Status == "dead", ct);

            operationsSummary = new DashboardOperationsSummary(deadOutboxCount);
        }

        await tx.CommitAsync(ct);

        return new DashboardView(
            nowUtc,
            vnDate,
            ordersSummary,
            paymentsSummary,
            inventorySummary,
            customerCareSummary,
            monthlyRevenueSummary,
            operationsSummary);
    }

    private sealed class AwaitingBankTransferProjection
    {
        public long TotalVnd { get; init; }
        public long ConfirmedPaidVnd { get; init; }
        public long OverpaymentRefundedVnd { get; init; }
    }
}
