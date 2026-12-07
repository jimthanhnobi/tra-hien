using FluentValidation;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Crm;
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

public sealed class ListAccountOrdersValidator : AbstractValidator<ListAccountOrders>
{
    public ListAccountOrdersValidator()
    {
        RuleFor(x => x.Page)
            .InclusiveBetween(1, 1000000)
            .OverridePropertyName("page")
            .WithMessage("invalid_page");

        RuleFor(x => x.PageSize)
            .InclusiveBetween(1, 100)
            .OverridePropertyName("pageSize")
            .WithMessage("invalid_page_size");
    }
}

public sealed class CancelAccountOrderValidator : AbstractValidator<CancelAccountOrder>
{
    public CancelAccountOrderValidator()
    {
        RuleFor(x => x.Reason)
            .Must(reason => StoreOrderLookupValidation.TryNormalizeReason(reason, out _))
            .OverridePropertyName("reason")
            .WithMessage("invalid_cancel_reason");
    }
}

public sealed class ListAccountOrdersHandler(
    ICustomerAccountQueries accountQueries,
    IAccountOrderQueries orderQueries) : IQueryHandler<ListAccountOrders, CatalogPage<AccountOrderSummaryView>>
{
    public async Task<Result<CatalogPage<AccountOrderSummaryView>>> Handle(ListAccountOrders query, CancellationToken cancellationToken)
    {
        var ct = cancellationToken;
        var scope = await accountQueries.GetActiveScopeAsync(query.AccountId, ct);
        if (scope is null)
        {
            return Result.Failure<CatalogPage<AccountOrderSummaryView>>(new Error(
                "forbidden",
                "Tài khoản không khả dụng.",
                ErrorType.Forbidden));
        }

        var page = await orderQueries.ListAccountOrdersAsync(
            scope.CustomerId,
            scope.AccountId,
            historyUnlocked: scope.HistoryUnlockedAtUtc is not null,
            query.Page,
            query.PageSize,
            ct);

        var items = page.Items.Select(row =>
        {
            var calc = OrderPaymentStatusCalculator.Calculate(
                row.ConfirmedPaidVnd,
                row.RefundedVnd,
                row.OverpaymentRefundedVnd,
                row.TotalVnd,
                row.Status,
                row.IsBackfilled);
            return new AccountOrderSummaryView(
                OrderCode: row.Code,
                Status: row.Status,
                StatusLabel: PublicOrderStatusLabel.Resolve(row.Status, row.PaymentMethod, calc.RemainingToPayVnd),
                PaymentMethod: row.PaymentMethod,
                PaymentStatus: calc.Status,
                CanCancel: row.Status == OrderStatus.Pending && !row.IsBackfilled && row.ConfirmedPaidVnd == 0L,
                PlacedAt: row.PlacedAt,
                PaymentDueAt: row.PaymentDueAt,
                TotalVnd: row.TotalVnd,
                ItemCount: row.ItemCount);
        }).ToArray();

        return Result.Success(new CatalogPage<AccountOrderSummaryView>(items, page.Page, page.PageSize, page.TotalItems));
    }
}

public sealed class GetAccountOrderHandler(
    ICustomerAccountQueries accountQueries,
    IAccountOrderQueries orderQueries,
    IStorePaymentSettingsRead paymentSettingsRead,
    IPaymentProviderResolver paymentProviders) : IQueryHandler<GetAccountOrder, AccountOrderDetailView>
{
    public async Task<Result<AccountOrderDetailView>> Handle(GetAccountOrder query, CancellationToken cancellationToken)
    {
        var ct = cancellationToken;
        var scope = await accountQueries.GetActiveScopeAsync(query.AccountId, ct);
        if (scope is null)
        {
            return Result.Failure<AccountOrderDetailView>(new Error(
                "forbidden",
                "Tài khoản không khả dụng.",
                ErrorType.Forbidden));
        }

        if (!StoreOrderLookupValidation.TryNormalizeCode(query.OrderCode, out var normalizedCode))
        {
            return Result.Failure<AccountOrderDetailView>(new Error(
                "not_found",
                "Không tìm thấy đơn hàng.",
                ErrorType.NotFound));
        }

        var snapshot = await orderQueries.FindAccountOrderByCodeAsync(
            scope.CustomerId,
            scope.AccountId,
            historyUnlocked: scope.HistoryUnlockedAtUtc is not null,
            normalizedCode,
            ct);

        if (snapshot is null)
        {
            return Result.Failure<AccountOrderDetailView>(new Error(
                "not_found",
                "Không tìm thấy đơn hàng.",
                ErrorType.NotFound));
        }

        var calc = OrderPaymentStatusCalculator.Calculate(
            snapshot.ConfirmedPaidVnd,
            snapshot.RefundedVnd,
            snapshot.OverpaymentRefundedVnd,
            snapshot.TotalVnd,
            snapshot.Status,
            snapshot.IsBackfilled);

        StorePaymentInstructionsView? instructions = null;
        if (snapshot.Status == OrderStatus.Pending
            && !snapshot.IsBackfilled
            && snapshot.PaymentMethod == OrderPaymentMethod.BankTransfer
            && calc.RemainingToPayVnd > 0L
            && snapshot.PaymentDueAt is not null)
        {
            var paymentSettings = await paymentSettingsRead.GetPaymentSettingsAsync(ct);
            if (paymentSettings.BankConfig is { } bank && bank.IsValid())
            {
                var provider = paymentProviders.ResolveForOrderPaymentMethod(snapshot.PaymentMethod);
                var built = provider.BuildInstructions(new OrderPaymentContext(
                    snapshot.Code,
                    calc.RemainingToPayVnd,
                    snapshot.PaymentDueAt,
                    bank));
                if (built is not null)
                {
                    instructions = new StorePaymentInstructionsView(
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

        return Result.Success(AccountOrderMapper.Map(snapshot, calc, instructions));
    }
}

public sealed class CancelAccountOrderHandler(
    ICustomerAccountQueries accountQueries,
    IOrderRepository orders,
    IAccountOrderQueries orderQueries,
    IInventoryReservationService reservations,
    IVoucherRedemptionPort vouchers,
    IReferralOrderRejectionPort referralRejection,
    IOrderPaymentLedgerReader paymentLedger,
    IOutboxWriter outbox,
    IClock clock) : ICommandHandler<CancelAccountOrder, AccountOrderDetailView>
{
    public async Task<Result<AccountOrderDetailView>> Handle(CancelAccountOrder command, CancellationToken cancellationToken)
    {
        var ct = cancellationToken;
        var scope = await accountQueries.GetActiveScopeAsync(command.AccountId, ct);
        if (scope is null)
        {
            return Result.Failure<AccountOrderDetailView>(new Error(
                "forbidden",
                "Tài khoản không khả dụng.",
                ErrorType.Forbidden));
        }

        if (!StoreOrderLookupValidation.TryNormalizeCode(command.OrderCode, out var normalizedCode))
        {
            return Result.Failure<AccountOrderDetailView>(new Error(
                "not_found",
                "Không tìm thấy đơn hàng.",
                ErrorType.NotFound));
        }

        if (!StoreOrderLookupValidation.TryNormalizeReason(command.Reason, out var normalizedReason))
        {
            return Result.Failure<AccountOrderDetailView>(new Error(
                "validation_failed",
                "Lý do hủy đơn không hợp lệ.",
                ErrorType.Validation,
                new Dictionary<string, string[]>(StringComparer.Ordinal) { ["reason"] = ["invalid_cancel_reason"] }));
        }

        // L1: lock sales.orders row first.
        var order = await orders.LoadForUpdateByCodeAsync(normalizedCode, ct);
        if (order is null)
        {
            return Result.Failure<AccountOrderDetailView>(new Error(
                "not_found",
                "Không tìm thấy đơn hàng.",
                ErrorType.NotFound));
        }

        // BR-IAM-04 visibility check under lock.
        var isVisible = scope.HistoryUnlockedAtUtc is not null
            ? order.CustomerId == scope.CustomerId
            : order.CustomerAccountId == scope.AccountId;
        if (!isVisible)
        {
            return Result.Failure<AccountOrderDetailView>(new Error(
                "not_found",
                "Không tìm thấy đơn hàng.",
                ErrorType.NotFound));
        }

        if (order.IsBackfilled || order.Status != OrderStatus.Pending)
        {
            return Result.Failure<AccountOrderDetailView>(new Error(
                "invalid_status_transition",
                "Đơn hàng ở trạng thái hiện tại không thể tự hủy.",
                ErrorType.Conflict));
        }

        var ledger = await paymentLedger.GetOrderLedgerTotalsAsync(order.Id, ct);
        if (ledger.ConfirmedPaidVnd > 0L)
        {
            return Result.Failure<AccountOrderDetailView>(new Error(
                "order_has_payments",
                "Đơn hàng đã có thanh toán xác nhận, không thể tự hủy. Vui lòng liên hệ cửa hàng để được hỗ trợ.",
                ErrorType.Conflict));
        }

        var now = clock.UtcNow;
        order.Cancel(
            OrderActorType.Customer,
            actorId: scope.AccountId,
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

        var shipments = await orderQueries.ListShipmentsByOrderIdAsync(order.Id, ct);
        return Result.Success(AccountOrderMapper.Map(order, ledger, cancelledCalc, shipments));
    }
}

internal static class AccountOrderMapper
{
    public static AccountOrderDetailView Map(
        AccountOrderDetailSnapshot snapshot,
        OrderPaymentCalculation calc,
        StorePaymentInstructionsView? instructions) => new(
            OrderCode: snapshot.Code,
            Status: snapshot.Status,
            StatusLabel: PublicOrderStatusLabel.Resolve(snapshot.Status, snapshot.PaymentMethod, calc.RemainingToPayVnd),
            PaymentMethod: snapshot.PaymentMethod,
            PaymentStatus: calc.Status,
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
            PaidVnd: calc.EffectivePaidVnd,
            RemainingVnd: calc.RemainingToPayVnd,
            ContactName: snapshot.ContactName,
            ContactPhone: snapshot.ContactPhone,
            ContactEmail: snapshot.ContactEmail,
            CustomerNote: snapshot.CustomerNote,
            Shipping: new AccountOrderShippingView(
                snapshot.ReceiverName,
                snapshot.ReceiverPhone,
                snapshot.ProvinceName,
                snapshot.WardName,
                snapshot.AddressLine),
            Lines: snapshot.Lines.Select(l => new AccountOrderLineView(
                l.Sku,
                l.ProductName,
                l.VariantName,
                l.Quantity,
                l.UnitPriceVnd,
                l.LineTotalVnd)).ToArray(),
            Shipments: snapshot.Shipments.Select(s => new AccountOrderShipmentView(
                s.Purpose,
                s.CarrierName,
                s.TrackingCode,
                s.Status,
                s.CreatedAt,
                s.PickedUpAt,
                s.DeliveredAt,
                s.FailedAt,
                s.ReturnedAt)).ToArray(),
            PaymentInstructions: instructions);

    public static AccountOrderDetailView Map(
        Order order,
        OrderPaymentLedgerTotals ledger,
        OrderPaymentCalculation calc,
        IReadOnlyList<PublicOrderLookupShipmentRecord> shipments) => new(
            OrderCode: order.Code,
            Status: order.Status,
            StatusLabel: PublicOrderStatusLabel.Resolve(order.Status, order.PaymentMethod, calc.RemainingToPayVnd),
            PaymentMethod: order.PaymentMethod,
            PaymentStatus: calc.Status,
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
            PaidVnd: calc.EffectivePaidVnd,
            RemainingVnd: calc.RemainingToPayVnd,
            ContactName: order.Contact.ContactName,
            ContactPhone: order.Contact.ContactPhone,
            ContactEmail: order.Contact.ContactEmail,
            CustomerNote: order.CustomerNote,
            Shipping: new AccountOrderShippingView(
                order.Contact.ReceiverName,
                order.Contact.ReceiverPhone,
                order.Contact.ProvinceName,
                order.Contact.WardName,
                order.Contact.AddressLine),
            Lines: order.Lines.Select(l => new AccountOrderLineView(
                l.Sku,
                l.ProductName,
                l.VariantName,
                l.Quantity,
                l.UnitPriceVnd,
                l.LineTotalVnd)).ToArray(),
            Shipments: shipments.Select(s => new AccountOrderShipmentView(
                s.Purpose,
                s.CarrierName,
                s.TrackingCode,
                s.Status,
                s.CreatedAt,
                s.PickedUpAt,
                s.DeliveredAt,
                s.FailedAt,
                s.ReturnedAt)).ToArray(),
            PaymentInstructions: null);
}
