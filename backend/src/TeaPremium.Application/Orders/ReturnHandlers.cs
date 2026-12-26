using System.Text.Json;
using TeaPremium.Application.Inventory;
using TeaPremium.Application.Orders.Contracts;
using TeaPremium.Application.Payments;
using TeaPremium.Application.Results;
using TeaPremium.Application.Settings;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain;
using TeaPremium.Domain.Orders;

namespace TeaPremium.Application.Orders;

public sealed class ReturnHandlers(
    IReturnStore returns,
    IOrderRepository orders,
    IReturnInventory inventory,
    IShipmentRepository shipments,
    IReturnRefundPort returnRefunds,
    IOrderPaymentLedgerReader paymentLedger,
    ICustomerStatsRecomputeOutbox stats,
    ISettingsStore settings,
    IEnumerable<IShippingProvider> providers,
    IClock clock) :
    IQueryHandler<ListReturns, ReturnPage>,
    ICommandHandler<CreateReturn, ReturnSummary>,
    ICommandHandler<ApproveReturn, ReturnSummary>,
    ICommandHandler<RejectReturn, ReturnSummary>,
    ICommandHandler<ReceiveReturnGoods, ReturnSummary>,
    ICommandHandler<ResolveZeroReturn, ReturnSummary>,
    ICommandHandler<CreateReplacementShipment, ReplacementShipmentCreated>
{
    public async Task<Result<ReturnPage>> Handle(ListReturns query, CancellationToken cancellationToken)
    {
        var ct = cancellationToken;
        if (query.Page < 1 || query.PageSize is < 1 or > 100
            || (long)(query.Page - 1) * query.PageSize > int.MaxValue
            || query.OrderId == Guid.Empty || (query.Status is not null && !ReturnRequestStatus.IsValid(query.Status)))
            return Result.Failure<ReturnPage>(BadInput);
        return Result.Success(await returns.ListAsync(query, ct));
    }

    public async Task<Result<ReturnSummary>> Handle(CreateReturn command, CancellationToken cancellationToken)
    {
        var ct = cancellationToken;
        if (!ReturnReason.IsValid(command.Reason)
            || !ValidText(command.Description, required: true)
            || !ValidText(command.OverrideReason)
            || command.OrderId == Guid.Empty
            || command.Lines.Count == 0
            || command.Lines.Any(x => x.OrderLineId == Guid.Empty || x.Quantity <= 0)
            || command.Lines.Select(x => x.OrderLineId).Distinct().Count() != command.Lines.Count
            || command.EvidenceAssetIds.Contains(Guid.Empty)
            || command.EvidenceAssetIds.Distinct().Count() != command.EvidenceAssetIds.Count)
            return Result.Failure<ReturnSummary>(BadInput);

        var overrideReason = Normalize(command.OverrideReason);
        if (command.OverrideReason is not null && !command.IsOwner)
            return Result.Failure<ReturnSummary>(new("forbidden", "Chỉ chủ shop được dùng ngoại lệ đổi trả.", ErrorType.Forbidden));

        var now = clock.UtcNow;
        // The allocator must precede the order lock.
        var code = await returns.AllocateCodeAsync(BusinessCalendar.ToVietnamDate(now), ct);
        if (code is null)
            return Result.Failure<ReturnSummary>(Conflict("return_code_exhausted", "Không thể cấp thêm mã đổi trả cho ngày này."));

        var loaded = await orders.LoadForUpdateAsync(command.OrderId, null, ct);
        if (loaded.Order is not { } order)
            return Result.Failure<ReturnSummary>(Missing);
        if (order.IsBackfilled)
            return Result.Failure<ReturnSummary>(Error.BusinessRule("backfilled_order_immutable", "Không thể đổi trả đơn lịch sử backfill."));
        if (order.Status != OrderStatus.Delivered || order.DeliveredAt is not { } deliveredAt)
            return Result.Failure<ReturnSummary>(InvalidState);

        var returnSettings = await settings.ReadAsync("returns", false, ct);
        const string windowKey = "returns.window_days";
        var days = JsonSerializer.Deserialize<long>(returnSettings.GetValueOrDefault(windowKey, SettingsCatalog.Defaults[windowKey]));
        if (deliveredAt > now)
            return Result.Failure<ReturnSummary>(InvalidState);
        var expired = (now - deliveredAt).TotalDays > days;
        var missingEvidence = command.EvidenceAssetIds.Count == 0;
        if (expired && overrideReason is null)
            return Result.Failure<ReturnSummary>(Error.BusinessRule("return_window_expired", "Đã quá hạn yêu cầu đổi trả."));
        if (missingEvidence && overrideReason is null)
            return Result.Failure<ReturnSummary>(Error.BusinessRule("return_evidence_required", "Cần ít nhất một ảnh hoặc video bằng chứng."));
        if (!missingEvidence && !await returns.CanAttachEvidenceAsync(command.EvidenceAssetIds, command.ActorId, ct))
            return Result.Failure<ReturnSummary>(Error.BusinessRule("invalid_return_evidence", "Bằng chứng đổi trả không hợp lệ hoặc không thể sử dụng."));

        var open = await returns.OpenQuantitiesAsync(order.Id, ct);
        var orderLines = order.Lines.ToDictionary(x => x.Id);
        foreach (var item in command.Lines)
        {
            if (!orderLines.TryGetValue(item.OrderLineId, out var line))
                return Result.Failure<ReturnSummary>(Error.BusinessRule("return_line_order_mismatch", "Dòng đổi trả không thuộc đơn hàng."));
            if (item.Quantity > line.Quantity - line.ReturnedQuantity - open.GetValueOrDefault(line.Id))
                return Result.Failure<ReturnSummary>(Conflict("return_quantity_exceeded", "Số lượng yêu cầu vượt quá số hàng còn được đổi trả."));
        }

        return Result.Success(await returns.InsertAsync(command, code, expired || missingEvidence ? overrideReason : null, now, ct));
    }

    public async Task<Result<ReturnSummary>> Handle(ApproveReturn command, CancellationToken cancellationToken)
    {
        var ct = cancellationToken;
        if (!ReturnResolution.IsValid(command.Resolution) || !ValidText(command.Note)
            || command.Lines.Select(x => x.OrderLineId).Distinct().Count() != command.Lines.Count)
            return Result.Failure<ReturnSummary>(BadInput);

        var loaded = await LockAsync(command.Id, command.Version, lockShipments: true, ct);
        if (loaded.Error is { } error) return Result.Failure<ReturnSummary>(error);
        var row = loaded.Return!;
        var switching = row.Summary is { Status: ReturnRequestStatus.Approved, Resolution: ReturnResolution.Replacement }
            && command.Resolution == ReturnResolution.Refund;

        IReadOnlyList<ReturnApprovalLine>? approvals = command.Lines;
        var note = Normalize(command.Note);
        if (switching)
        {
            if (note is null)
                return Result.Failure<ReturnSummary>(BadInput);
            if (!await CanSendAgainAsync(row, loaded.Order!, loaded.Shipments, ct))
                return Result.Failure<ReturnSummary>(ReplacementStillOpen);
            // Retain the prior inspection even if the standard approve payload is sent again.
            approvals = null;
        }
        else
        {
            if (row.Summary.Status != ReturnRequestStatus.Requested)
                return Result.Failure<ReturnSummary>(InvalidState);
            if (!row.Lines.Select(x => x.OrderLineId).ToHashSet().SetEquals(command.Lines.Select(x => x.OrderLineId)))
                return Result.Failure<ReturnSummary>(BadInput);
        }

        return Result.Success(await returns.SaveDecisionAsync(command.Id, ReturnRequestStatus.Approved,
            command.Resolution, approvals, note, command.ActorId, clock.UtcNow, ct));
    }

    public async Task<Result<ReturnSummary>> Handle(RejectReturn command, CancellationToken cancellationToken)
    {
        var ct = cancellationToken;
        if (!ValidText(command.Note, required: true))
            return Result.Failure<ReturnSummary>(BadInput);
        var loaded = await LockAsync(command.Id, command.Version, lockShipments: false, ct);
        if (loaded.Error is { } error) return Result.Failure<ReturnSummary>(error);
        if (loaded.Return!.Summary.Status != ReturnRequestStatus.Requested)
            return Result.Failure<ReturnSummary>(InvalidState);

        return Result.Success(await returns.SaveDecisionAsync(command.Id, ReturnRequestStatus.Rejected,
            null, null, command.Note.Trim(), command.ActorId, clock.UtcNow, ct));
    }

    public async Task<Result<ReturnSummary>> Handle(ReceiveReturnGoods command, CancellationToken cancellationToken)
    {
        var ct = cancellationToken;
        var loaded = await LockAsync(command.Id, command.Version, lockShipments: false, ct);
        if (loaded.Error is { } error) return Result.Failure<ReturnSummary>(error);
        if (loaded.Return!.Summary.Status is not (ReturnRequestStatus.Approved or ReturnRequestStatus.Resolved))
            return Result.Failure<ReturnSummary>(InvalidState);

        var lines = GetStockLines(loaded.Return, loaded.Order!, onlyRestockable: true);
        if (lines.Length == 0)
            return Result.Failure<ReturnSummary>(Error.BusinessRule("no_restockable_lines", "Phiếu không có dòng hàng có thể nhập lại kho."));

        if (await inventory.HasReceivedGoodsAsync(command.Id, ct))
            return Result.Failure<ReturnSummary>(Conflict("return_goods_already_received", "Hàng của phiếu này đã được nhập lại kho."));

        await inventory.ReceiveOriginalAsync(command.Id, lines, command.ActorId, ct);
        return Result.Success(await returns.TouchAsync(command.Id, ct));
    }

    public async Task<Result<ReturnSummary>> Handle(ResolveZeroReturn command, CancellationToken cancellationToken)
    {
        var ct = cancellationToken;
        var loaded = await LockAsync(command.Id, command.Version, lockShipments: false, ct);
        if (loaded.Error is { } error) return Result.Failure<ReturnSummary>(error);
        if (loaded.Return!.Summary is not { Status: ReturnRequestStatus.Approved, Resolution: ReturnResolution.Refund })
            return Result.Failure<ReturnSummary>(InvalidState);

        var order = loaded.Order!;
        var ledger = await paymentLedger.GetOrderLedgerTotalsAsync(order.Id, ct);
        var prior = await returnRefunds.GetPriorRefundedQuantitiesByOrderLineAsync(order.Id, command.Id, ct);
        var ceiling = OrderPaymentStatusCalculator.CalculateReturnRefundCeiling(order,
            loaded.Return.Lines.Select(x => new ReturnLineRefundInput(x.OrderLineId, x.Quantity)).ToArray(),
            prior, ledger.ReturnGoodsRefundedVnd, ledger.AdjustmentGoodsRefundedVnd);

        var shippingEntitlement = ceiling.IsFullRefundReturnCompleted
            ? Math.Max(0L, order.ShippingFeeVnd - ledger.ShippingRefundedVnd)
            : 0L;
        if (ceiling.MaxGoodsRefundVnd != 0 || shippingEntitlement != 0)
            return Result.Failure<ReturnSummary>(Error.BusinessRule("return_refund_required", "Phiếu vẫn còn quyền hoàn tiền hàng hoặc phí vận chuyển."));

        await returnRefunds.MarkResolvedAsync(command.Id, clock.UtcNow, ct);
        stats.EnqueueForOrder(order.Id, order.CustomerId, CustomerStatsRecomputeReasonCodes.ReturnResolved);
        return Result.Success(await returns.ReadSummaryAsync(command.Id, ct));
    }

    public async Task<Result<ReplacementShipmentCreated>> Handle(CreateReplacementShipment command, CancellationToken cancellationToken)
    {
        var ct = cancellationToken;
        var loaded = await LockAsync(command.Id, command.Version, lockShipments: true, ct);
        if (loaded.Error is { } error) return Result.Failure<ReplacementShipmentCreated>(error);
        if (loaded.Return!.Summary is not { Status: ReturnRequestStatus.Approved, Resolution: ReturnResolution.Replacement })
            return Result.Failure<ReplacementShipmentCreated>(InvalidState);
        var order = loaded.Order!;
        if (!await CanSendAgainAsync(loaded.Return, order, loaded.Shipments, ct))
            return Result.Failure<ReplacementShipmentCreated>(ReplacementStillOpen);

        var now = clock.UtcNow;
        var provider = providers.Single(p => p.Code == ShippingProviderCode.Manual);
        var result = await provider.CreateAsync(new CreateProviderShipmentRequest(order.Id, order.Code,
            ShipmentPurpose.Replacement, command.CarrierName, command.TrackingCode, 0, command.ShippingCostVnd, command.Note), ct);
        var shipment = Shipment.CreateForReplacement(Guid.CreateVersion7(), order.Id, command.Id,
            result.ProviderCode, result.CarrierName, result.TrackingCode, result.ShippingCostVnd, command.Note, command.ActorId, now);

        var inserted = await shipments.InsertAsync(shipment, ct);
        if (!inserted.IsSuccess)
            return Result.Failure<ReplacementShipmentCreated>(Conflict(inserted.ConflictCode!, "Không thể tạo vận đơn với mã vận đơn này."));

        var lines = GetStockLines(loaded.Return, order);
        var stockError = await inventory.IssueReplacementAsync(command.Id, shipment.Id, lines, command.ActorId, ct);
        if (stockError is not null) return Result.Failure<ReplacementShipmentCreated>(stockError);

        var summary = await returns.TouchAsync(command.Id, ct);
        return Result.Success(new ReplacementShipmentCreated(ShipmentDetailView.From(shipment, order), summary.RowVersion));
    }

    private async Task<bool> CanSendAgainAsync(ReturnSnapshot row, Order order, IReadOnlyList<ReturnShipmentSummary> existing, CancellationToken ct)
    {
        if (existing.Any(x => x.Status is not (ShipmentStatus.Returned or ShipmentStatus.Lost))) return false;
        if (existing.Count == 0) return true;

        var lines = GetStockLines(row, order);
        // BR-SHP-06: a lost parcel has nothing to put back into stock.
        foreach (var shipment in existing.Where(x => x.Status == ShipmentStatus.Returned))
        {
            if (!await inventory.IsReplacementReversedAsync(row.Summary.Id, shipment.Id, lines, ct))
                return false;
        }
        return true;
    }

    internal static RestockLine[] GetStockLines(ReturnSnapshot row, Order order, bool onlyRestockable = false)
    {
        var orderLines = order.Lines.ToDictionary(x => x.Id);
        if (row.Lines.Count == 0 || row.Lines.Any(x => !orderLines.ContainsKey(x.OrderLineId)))
            throw new DomainException("invalid_return_lines", "Các dòng đổi trả không hợp lệ.");
        return row.Lines.Where(x => !onlyRestockable || x.Restockable)
            .Select(x => new RestockLine(orderLines[x.OrderLineId].VariantId, x.Quantity, orderLines[x.OrderLineId].UnitCostVnd))
            .ToArray();
    }

    private async Task<LockedReturn> LockAsync(Guid id, uint version, bool lockShipments, CancellationToken ct)
    {
        if (await returns.FindOrderIdAsync(id, ct) is not { } orderId)
            return new(null, null, [], Missing);
        var loaded = await orders.LoadForUpdateAsync(orderId, null, ct);
        if (loaded.Order is not { } order)
            return new(null, null, [], Missing);
        if (order.Status != OrderStatus.Delivered || order.IsBackfilled)
            return new(null, null, [], InvalidState);

        var lockedShipments = lockShipments ? await returns.LockShipmentsAsync(id, orderId, ct) : [];
        var row = await returns.LockAsync(id, orderId, ct);
        if (row is null) return new(null, null, [], Missing);
        if (row.Version != version)
            return new(null, null, [], Conflict("concurrency_conflict", "Phiếu đã thay đổi. Hãy tải lại phiếu."));
        return new(order, row, lockedShipments, null);
    }

    private sealed record LockedReturn(Order? Order, ReturnSnapshot? Return, IReadOnlyList<ReturnShipmentSummary> Shipments, Error? Error);

    private static bool ValidText(string? value, bool required = false) =>
        (!required || !string.IsNullOrWhiteSpace(value))
        && (value is null || !CreateOrderShipmentValidator.HasDisallowedNoteControl(value));

    private static string? Normalize(string? text) => string.IsNullOrWhiteSpace(text) ? null : text.Trim();
    private static Error BadInput => new("validation_failed", "Dữ liệu yêu cầu đổi trả không hợp lệ.", ErrorType.Validation);
    private static Error Missing => new("not_found", "Không tìm thấy phiếu đổi trả hoặc đơn hàng.", ErrorType.NotFound);
    private static Error InvalidState => Conflict("invalid_return_status", "Trạng thái hiện tại không cho phép thao tác đổi trả này.");
    private static Error ReplacementStillOpen =>
        Conflict("replacement_shipment_pending", "Lần gửi trước chưa kết thúc hoặc chưa nhập hoàn đủ vào kho.");
    private static Error Conflict(string code, string message) => new(code, message, ErrorType.Conflict);
}
