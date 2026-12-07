using FluentValidation;
using TeaPremium.Application.Inventory;
using TeaPremium.Application.Marketing.Contracts;
using TeaPremium.Application.Outbox;
using TeaPremium.Application.Payments;
using TeaPremium.Application.Pricing;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Marketing;
using TeaPremium.Domain.Orders;

namespace TeaPremium.Application.Orders;

public enum ExpireUnpaidOrderStatus
{
    Expired,
    Skipped
}

public sealed record ExpireUnpaidOrderOutcome(ExpireUnpaidOrderStatus Status);

public sealed record ExpireUnpaidOrdersRunSummary(
    int CandidateCount,
    int ExpiredCount,
    int SkippedCount,
    int FailedCount);

public sealed record ExpireUnpaidOrder(Guid OrderId) : ICommand<ExpireUnpaidOrderOutcome>;

public sealed class ExpireUnpaidOrderValidator : AbstractValidator<ExpireUnpaidOrder>
{
    public ExpireUnpaidOrderValidator()
    {
        RuleFor(x => x.OrderId).NotEmpty();
    }
}

/// <summary>
/// BR-ORD-05 / GAP-P303-01: cancels a single overdue unpaid web bank_transfer order inside its own
/// IUnitOfWork transaction (via TransactionCommandDecorator). Acquires sales.orders FOR UPDATE (L1),
/// re-verifies all eligibility criteria against committed payment ledger totals to remain safe under
/// concurrent BR-PAY-03 payment recording or admin extend-payment, releases reservations, reverts
/// voucher redemption, writes audit log via interceptor, and enqueues OrderCancelled(payment_expired).
/// </summary>
public sealed class ExpireUnpaidOrderHandler(
    IOrderRepository orders,
    IInventoryReservationService reservations,
    IVoucherRedemptionPort vouchers,
    IReferralOrderRejectionPort referralRejection,
    IOrderPaymentLedgerReader paymentLedger,
    IOutboxWriter outbox,
    IClock clock) : ICommandHandler<ExpireUnpaidOrder, ExpireUnpaidOrderOutcome>
{
    public async Task<Result<ExpireUnpaidOrderOutcome>> Handle(ExpireUnpaidOrder command, CancellationToken cancellationToken)
    {
        var ct = cancellationToken;
        var now = clock.UtcNow;

        // L1: lock sales.orders row first so concurrent ConfirmPayment / ExtendPayment / Cancel serializes cleanly.
        var loaded = await orders.LoadForUpdateAsync(command.OrderId, expectedVersion: null, ct);
        if (loaded.Order is not { } order)
            return Result.Success(new ExpireUnpaidOrderOutcome(ExpireUnpaidOrderStatus.Skipped));

        if (!IsOrderStructurallyEligible(order, now))
            return Result.Success(new ExpireUnpaidOrderOutcome(ExpireUnpaidOrderStatus.Skipped));

        // Recompute payment status from committed ledger under L1 lock to guard against partially_paid or paid rows.
        var ledger = await paymentLedger.GetOrderLedgerTotalsAsync(order.Id, ct);
        var currentCalc = OrderPaymentStatusCalculator.Calculate(
            ledger.ConfirmedPaidVnd,
            ledger.RefundedVnd,
            ledger.OverpaymentRefundedVnd,
            order.TotalVnd,
            order.Status,
            order.IsBackfilled);

        if (ledger.ConfirmedPaidVnd != 0L || currentCalc.Status != OrderPaymentStatus.Unpaid)
            return Result.Success(new ExpireUnpaidOrderOutcome(ExpireUnpaidOrderStatus.Skipped));

        order.Cancel(
            OrderActorType.System,
            actorId: null,
            reason: ReservationCloseReason.PaymentExpired,
            at: now,
            hasActiveOrderShipment: false);

        var cancelledCalc = OrderPaymentStatusCalculator.Calculate(
            ledger.ConfirmedPaidVnd,
            ledger.RefundedVnd,
            ledger.OverpaymentRefundedVnd,
            order.TotalVnd,
            order.Status,
            order.IsBackfilled);
        order.ApplyPaymentCalculation(cancelledCalc, now);

        await reservations.ReleaseForOrderAsync(order.Id, ReservationCloseReason.PaymentExpired, ct);
        await vouchers.RevertForOrderAsync(order.Id, ct);
        await referralRejection.RejectPendingReferralForOrderAsync(order.Id, ReferralRules.RejectReasonOrderCancelled, ct);
        await orders.SaveUpdatedOrderAsync(order, null, ct);

        foreach (var evt in order.DrainEvents())
        {
            var payload = new OrderOutboxPayload(evt.OrderId, evt.OrderCode, evt.Status, evt.OccurredAt, evt.ReasonCode);
            outbox.Enqueue(evt.EventType, OrderOutboxMessage.Serialize(payload));
        }

        return Result.Success(new ExpireUnpaidOrderOutcome(ExpireUnpaidOrderStatus.Expired));
    }

    private static bool IsOrderStructurallyEligible(Order order, DateTimeOffset now) =>
        order.Origin == OrderOrigin.Web
        && order.SalesChannel == SalesChannel.Web
        && !order.IsBackfilled
        && order.Status == OrderStatus.Pending
        && order.PaymentMethod == OrderPaymentMethod.BankTransfer
        && order.PaymentStatus == OrderPaymentStatus.Unpaid
        && order.TotalVnd > 0L
        && order.PaymentDueAt is { } dueAt
        && dueAt <= now;
}
