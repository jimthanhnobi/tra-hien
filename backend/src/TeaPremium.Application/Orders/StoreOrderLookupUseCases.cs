using System.Security.Cryptography;
using System.Text;
using FluentValidation;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Inventory;
using TeaPremium.Application.Marketing.Contracts;
using TeaPremium.Application.Outbox;
using TeaPremium.Application.Payments;
using TeaPremium.Application.Pricing;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Crm;
using TeaPremium.Domain.Marketing;
using TeaPremium.Domain.Orders;

namespace TeaPremium.Application.Orders;

public sealed record LookupPublicOrder(
    string Code,
    string Phone) : IQuery<StoreOrderLookupView>;

public sealed record CancelPublicOrder(
    string Code,
    string Phone,
    string? Reason) : ICommand<StoreOrderLookupView>;

public sealed class LookupPublicOrderValidator : AbstractValidator<LookupPublicOrder>
{
    public LookupPublicOrderValidator()
    {
        RuleFor(x => x.Code)
            .Must(code => StoreOrderLookupValidation.TryNormalizeCode(code, out _))
            .OverridePropertyName("code")
            .WithMessage("invalid_order_code");

        RuleFor(x => x.Phone)
            .Must(phone => StoreOrderLookupValidation.TryNormalizePhone(phone, out _))
            .OverridePropertyName("phone")
            .WithMessage("invalid_phone");
    }
}

public sealed class CancelPublicOrderValidator : AbstractValidator<CancelPublicOrder>
{
    public CancelPublicOrderValidator()
    {
        RuleFor(x => x.Code)
            .Must(code => StoreOrderLookupValidation.TryNormalizeCode(code, out _))
            .OverridePropertyName("code")
            .WithMessage("invalid_order_code");

        RuleFor(x => x.Phone)
            .Must(phone => StoreOrderLookupValidation.TryNormalizePhone(phone, out _))
            .OverridePropertyName("phone")
            .WithMessage("invalid_phone");

        RuleFor(x => x.Reason)
            .Must(reason => StoreOrderLookupValidation.TryNormalizeReason(reason, out _))
            .OverridePropertyName("reason")
            .WithMessage("invalid_cancel_reason");
    }
}

public sealed class LookupPublicOrderHandler(
    IPublicOrderLookupRead lookupRead,
    IStorePaymentSettingsRead paymentSettingsRead,
    IPaymentProviderResolver paymentProviders) : IQueryHandler<LookupPublicOrder, StoreOrderLookupView>
{
    public async Task<Result<StoreOrderLookupView>> Handle(LookupPublicOrder query, CancellationToken cancellationToken)
    {
        var ct = cancellationToken;
        if (!StoreOrderLookupValidation.TryValidateLookup(query.Code, query.Phone, out var normalizedCode, out var normalizedPhone, out var validationError))
        {
            return Result.Failure<StoreOrderLookupView>(validationError!);
        }

        var snapshot = await lookupRead.FindByCodeAsync(normalizedCode, ct);
        if (snapshot is null
            || !StoreOrderLookupValidation.PhoneMatchesOrder(normalizedPhone, snapshot.ContactPhone, snapshot.ReceiverPhone))
        {
            return Result.Failure<StoreOrderLookupView>(StoreOrderLookupValidation.NotFoundError());
        }

        var paymentCalc = OrderPaymentStatusCalculator.Calculate(
            snapshot.ConfirmedPaidVnd,
            snapshot.RefundedVnd,
            snapshot.OverpaymentRefundedVnd,
            snapshot.TotalVnd,
            snapshot.Status,
            snapshot.IsBackfilled);

        StorePaymentInstructionsView? paymentInstructions = null;
        if (snapshot.Status == OrderStatus.Pending
            && !snapshot.IsBackfilled
            && snapshot.PaymentMethod == OrderPaymentMethod.BankTransfer
            && paymentCalc.RemainingToPayVnd > 0L
            && snapshot.PaymentDueAt is not null)
        {
            var paymentSettings = await paymentSettingsRead.GetPaymentSettingsAsync(ct);
            if (paymentSettings.BankConfig is { } bank && bank.IsValid())
            {
                var provider = paymentProviders.ResolveForOrderPaymentMethod(snapshot.PaymentMethod);
                var built = provider.BuildInstructions(new OrderPaymentContext(
                    snapshot.Code,
                    paymentCalc.RemainingToPayVnd,
                    snapshot.PaymentDueAt,
                    bank));
                if (built is not null)
                {
                    paymentInstructions = new StorePaymentInstructionsView(
                        built.BankName,
                        built.AccountNumber,
                        built.AccountName,
                        built.AmountVnd,
                        built.TransferContent,
                        built.VietQrPayload,
                        built.DueAt);
                }
            }
        }

        return Result.Success(StoreOrderLookupMapper.Map(snapshot, paymentCalc, paymentInstructions));
    }
}

/// <summary>
/// BR-IAM-05 / GAP-P304-01: Customer self-cancellation via public order lookup.
/// Runs inside IUnitOfWork (via TransactionCommandDecorator). Locks sales.orders FOR UPDATE (L1),
/// verifies phone match, requires status == pending &amp;&amp; !isBackfilled &amp;&amp; confirmedPaidVnd == 0
/// from committed payment ledger, cancels via Order.Cancel(customer, null, ...), releases reservations,
/// reverts voucher redemption, records audited state change (reason redacted by AuditValuePolicy),
/// and enqueues OrderCancelled outbox event atomically.
/// </summary>
public sealed class CancelPublicOrderHandler(
    IOrderRepository orders,
    IPublicOrderLookupRead lookupRead,
    IInventoryReservationService reservations,
    IVoucherRedemptionPort vouchers,
    IReferralOrderRejectionPort referralRejection,
    IOrderPaymentLedgerReader paymentLedger,
    IOutboxWriter outbox,
    IClock clock) : ICommandHandler<CancelPublicOrder, StoreOrderLookupView>
{
    public async Task<Result<StoreOrderLookupView>> Handle(CancelPublicOrder command, CancellationToken cancellationToken)
    {
        var ct = cancellationToken;
        if (!StoreOrderLookupValidation.TryValidateCancel(
            command.Code,
            command.Phone,
            command.Reason,
            out var normalizedCode,
            out var normalizedPhone,
            out var normalizedReason,
            out var validationError))
        {
            return Result.Failure<StoreOrderLookupView>(validationError!);
        }

        // L1: lock sales.orders row first so concurrent payment recording or expiry serializes cleanly.
        var order = await orders.LoadForUpdateByCodeAsync(normalizedCode, ct);
        if (order is null
            || !StoreOrderLookupValidation.PhoneMatchesOrder(normalizedPhone, order.Contact.ContactPhone, order.Contact.ReceiverPhone))
        {
            return Result.Failure<StoreOrderLookupView>(StoreOrderLookupValidation.NotFoundError());
        }

        if (order.IsBackfilled || order.Status != OrderStatus.Pending)
        {
            return Result.Failure<StoreOrderLookupView>(new Error(
                "invalid_status_transition",
                "Đơn hàng ở trạng thái hiện tại không thể tự hủy.",
                ErrorType.Conflict));
        }

        // Recompute committed payments under L1 lock to avoid racing with staff payment confirmation.
        var ledger = await paymentLedger.GetOrderLedgerTotalsAsync(order.Id, ct);
        if (ledger.ConfirmedPaidVnd > 0L)
        {
            return Result.Failure<StoreOrderLookupView>(new Error(
                "order_has_payments",
                "Đơn hàng đã có thanh toán xác nhận, không thể tự hủy. Vui lòng liên hệ cửa hàng để được hỗ trợ.",
                ErrorType.Conflict));
        }

        var now = clock.UtcNow;
        order.Cancel(
            OrderActorType.Customer,
            actorId: null,
            reason: normalizedReason,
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

        await reservations.ReleaseForOrderAsync(order.Id, ReservationCloseReason.OrderCancelled, ct);
        await vouchers.RevertForOrderAsync(order.Id, ct);
        await referralRejection.RejectPendingReferralForOrderAsync(order.Id, ReferralRules.RejectReasonOrderCancelled, ct);
        await orders.SaveUpdatedOrderAsync(order, null, ct);

        foreach (var evt in order.DrainEvents())
        {
            var payload = new OrderOutboxPayload(evt.OrderId, evt.OrderCode, evt.Status, evt.OccurredAt, evt.ReasonCode);
            outbox.Enqueue(evt.EventType, OrderOutboxMessage.Serialize(payload));
        }

        var shipments = await lookupRead.ListShipmentsByOrderIdAsync(order.Id, ct);
        return Result.Success(StoreOrderLookupMapper.Map(order, ledger, cancelledCalc, shipments));
    }
}

internal static class StoreOrderLookupValidation
{
    public const int MaxCancelReasonLength = 500;

    public static bool TryNormalizeCode(string? raw, out string normalizedCode)
    {
        normalizedCode = string.Empty;
        if (string.IsNullOrWhiteSpace(raw) || !CatalogInput.WithoutNul(raw))
        {
            return false;
        }

        var candidate = raw.Trim().ToUpperInvariant();
        if (!OrderCode.IsValid(candidate))
        {
            return false;
        }

        normalizedCode = candidate;
        return true;
    }

    public static bool TryNormalizePhone(string? raw, out string normalizedPhone)
    {
        normalizedPhone = string.Empty;
        if (string.IsNullOrWhiteSpace(raw)
            || !CatalogInput.WithoutNul(raw)
            || !CustomerRules.TryNormalizePhone(raw, out var e164)
            || string.IsNullOrEmpty(e164))
        {
            return false;
        }

        normalizedPhone = e164;
        return true;
    }

    public static bool TryNormalizeReason(string? raw, out string? normalizedReason)
    {
        normalizedReason = null;
        if (raw is null)
        {
            return true;
        }

        if (!CatalogInput.WithoutNul(raw))
        {
            return false;
        }

        var trimmed = raw.Trim();
        if (trimmed.Length == 0)
        {
            return true;
        }

        if (trimmed.Length > MaxCancelReasonLength)
        {
            return false;
        }

        normalizedReason = trimmed;
        return true;
    }

    public static bool TryValidateLookup(
        string? rawCode,
        string? rawPhone,
        out string normalizedCode,
        out string normalizedPhone,
        out Error? error)
    {
        var errors = new Dictionary<string, string[]>(StringComparer.Ordinal);
        if (!TryNormalizeCode(rawCode, out normalizedCode))
        {
            errors["code"] = ["invalid_order_code"];
        }

        if (!TryNormalizePhone(rawPhone, out normalizedPhone))
        {
            errors["phone"] = ["invalid_phone"];
        }

        if (errors.Count > 0)
        {
            error = new Error("validation_failed", "Dữ liệu không hợp lệ.", ErrorType.Validation, errors);
            return false;
        }

        error = null;
        return true;
    }

    public static bool TryValidateCancel(
        string? rawCode,
        string? rawPhone,
        string? rawReason,
        out string normalizedCode,
        out string normalizedPhone,
        out string? normalizedReason,
        out Error? error)
    {
        var errors = new Dictionary<string, string[]>(StringComparer.Ordinal);
        if (!TryNormalizeCode(rawCode, out normalizedCode))
        {
            errors["code"] = ["invalid_order_code"];
        }

        if (!TryNormalizePhone(rawPhone, out normalizedPhone))
        {
            errors["phone"] = ["invalid_phone"];
        }

        if (!TryNormalizeReason(rawReason, out normalizedReason))
        {
            errors["reason"] = ["invalid_cancel_reason"];
        }

        if (errors.Count > 0)
        {
            error = new Error("validation_failed", "Dữ liệu không hợp lệ.", ErrorType.Validation, errors);
            return false;
        }

        error = null;
        return true;
    }

    public static bool PhoneMatchesOrder(string normalizedPhone, string contactPhone, string receiverPhone)
    {
        // Evaluate both comparisons without short-circuiting to avoid timing hints between contact/receiver phone.
        var matchesContact = FixedTimeStringEquals(normalizedPhone, contactPhone);
        var matchesReceiver = FixedTimeStringEquals(normalizedPhone, receiverPhone);
        return matchesContact | matchesReceiver;
    }

    public static Error NotFoundError() =>
        new("not_found", "Không tìm thấy đơn hàng khớp với mã đơn và số điện thoại đã nhập.", ErrorType.NotFound);

    private static bool FixedTimeStringEquals(string left, string right)
    {
        var leftBytes = Encoding.UTF8.GetBytes(left);
        var rightBytes = Encoding.UTF8.GetBytes(right);
        return CryptographicOperations.FixedTimeEquals(leftBytes, rightBytes);
    }
}

internal static class StoreOrderLookupMapper
{
    public static StoreOrderLookupView Map(
        PublicOrderLookupSnapshot snapshot,
        OrderPaymentCalculation paymentCalc,
        StorePaymentInstructionsView? paymentInstructions) => new(
            OrderCode: snapshot.Code,
            Status: snapshot.Status,
            StatusLabel: PublicOrderStatusLabel.Resolve(snapshot.Status, snapshot.PaymentMethod, paymentCalc.RemainingToPayVnd),
            PaymentMethod: snapshot.PaymentMethod,
            PaymentStatus: paymentCalc.Status,
            CanCancel: snapshot.Status == OrderStatus.Pending && !snapshot.IsBackfilled && snapshot.ConfirmedPaidVnd == 0L,
            PlacedAt: snapshot.PlacedAt,
            ConfirmedAt: snapshot.ConfirmedAt,
            ShippedAt: snapshot.ShippedAt,
            DeliveredAt: snapshot.DeliveredAt,
            FailedAt: snapshot.FailedAt,
            CancelledAt: snapshot.CancelledAt,
            PaymentDueAt: snapshot.PaymentDueAt,
            SubtotalVnd: snapshot.SubtotalVnd,
            DiscountVnd: snapshot.DiscountVnd,
            ShippingFeeVnd: snapshot.ShippingFeeVnd,
            TotalVnd: snapshot.TotalVnd,
            PaidVnd: paymentCalc.EffectivePaidVnd,
            RemainingVnd: paymentCalc.RemainingToPayVnd,
            ContactNameMasked: PublicOrderMasking.MaskPersonName(snapshot.ContactName),
            ContactPhoneMasked: PublicOrderMasking.MaskPhone(snapshot.ContactPhone),
            Shipping: new StoreOrderLookupShippingView(
                PublicOrderMasking.MaskPersonName(snapshot.ReceiverName),
                PublicOrderMasking.MaskPhone(snapshot.ReceiverPhone),
                snapshot.WardName,
                snapshot.ProvinceName),
            Lines: snapshot.Lines.Select(line => new StoreOrderLookupLineView(
                line.Sku,
                line.ProductName,
                line.VariantName,
                line.Quantity,
                line.UnitPriceVnd,
                line.LineTotalVnd)).ToArray(),
            Shipments: snapshot.Shipments.Select(shipment => new StoreOrderLookupShipmentView(
                shipment.Purpose,
                shipment.CarrierName,
                shipment.TrackingCode,
                shipment.Status,
                shipment.CreatedAt,
                shipment.PickedUpAt,
                shipment.DeliveredAt,
                shipment.FailedAt,
                shipment.ReturnedAt)).ToArray(),
            PaymentInstructions: paymentInstructions);

    public static StoreOrderLookupView Map(
        Order order,
        OrderPaymentLedgerTotals ledger,
        OrderPaymentCalculation paymentCalc,
        IReadOnlyList<PublicOrderLookupShipmentRecord> shipments) => new(
            OrderCode: order.Code,
            Status: order.Status,
            StatusLabel: PublicOrderStatusLabel.Resolve(order.Status, order.PaymentMethod, paymentCalc.RemainingToPayVnd),
            PaymentMethod: order.PaymentMethod,
            PaymentStatus: paymentCalc.Status,
            CanCancel: order.Status == OrderStatus.Pending && !order.IsBackfilled && ledger.ConfirmedPaidVnd == 0L,
            PlacedAt: order.PlacedAt,
            ConfirmedAt: order.ConfirmedAt,
            ShippedAt: order.ShippedAt,
            DeliveredAt: order.DeliveredAt,
            FailedAt: order.FailedAt,
            CancelledAt: order.CancelledAt,
            PaymentDueAt: order.PaymentDueAt,
            SubtotalVnd: order.SubtotalVnd,
            DiscountVnd: order.DiscountVnd,
            ShippingFeeVnd: order.ShippingFeeVnd,
            TotalVnd: order.TotalVnd,
            PaidVnd: paymentCalc.EffectivePaidVnd,
            RemainingVnd: paymentCalc.RemainingToPayVnd,
            ContactNameMasked: PublicOrderMasking.MaskPersonName(order.Contact.ContactName),
            ContactPhoneMasked: PublicOrderMasking.MaskPhone(order.Contact.ContactPhone),
            Shipping: new StoreOrderLookupShippingView(
                PublicOrderMasking.MaskPersonName(order.Contact.ReceiverName),
                PublicOrderMasking.MaskPhone(order.Contact.ReceiverPhone),
                order.Contact.WardName,
                order.Contact.ProvinceName),
            Lines: order.Lines.Select(line => new StoreOrderLookupLineView(
                line.Sku,
                line.ProductName,
                line.VariantName,
                line.Quantity,
                line.UnitPriceVnd,
                line.LineTotalVnd)).ToArray(),
            Shipments: shipments.Select(shipment => new StoreOrderLookupShipmentView(
                shipment.Purpose,
                shipment.CarrierName,
                shipment.TrackingCode,
                shipment.Status,
                shipment.CreatedAt,
                shipment.PickedUpAt,
                shipment.DeliveredAt,
                shipment.FailedAt,
                shipment.ReturnedAt)).ToArray(),
            PaymentInstructions: null);
}
