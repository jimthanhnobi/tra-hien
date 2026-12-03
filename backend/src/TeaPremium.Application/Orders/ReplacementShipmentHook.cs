using TeaPremium.Application.Inventory;
using TeaPremium.Application.Payments;
using TeaPremium.Application.Time;
using TeaPremium.Domain;
using TeaPremium.Domain.Orders;

namespace TeaPremium.Application.Orders;

public sealed class ReplacementShipmentHook(
    IReturnStore returns, IReturnInventory inventory,
    IReturnRefundPort completion, IClock clock) : IReplacementShipmentHook
{
    public async Task OnReplacementShipmentEventAsync(Order order, Shipment shipment, ShipmentEventEntry entry, CancellationToken ct)
    {
        if (entry.Status is not (ShipmentStatus.Delivered or ShipmentStatus.Returned))
            return;

        // ShipmentHandlers already holds the order and shipment locks, in that order.
        if (order is not { Status: OrderStatus.Delivered, IsBackfilled: false } || order.Id != shipment.OrderId
            || shipment.ReturnRequestId is not { } returnId
            || await returns.LockAsync(returnId, order.Id, ct) is not
            { Summary: { Status: ReturnRequestStatus.Approved, Resolution: ReturnResolution.Replacement } } row)
            throw new DomainException("invalid_status_transition", "Phiếu đổi trả không còn chờ hàng thay thế.");

        if (entry.Status == ShipmentStatus.Delivered)
        {
            await completion.MarkResolvedAsync(returnId, clock.UtcNow, ct);
            return;
        }

        var lines = ReturnHandlers.GetStockLines(row, order);
        if (entry.CreatedBy is not { } actorId)
            throw new DomainException("validation_failed", "Cần nhân viên ghi nhận nhập hoàn hàng thay thế.");
        await inventory.ReturnReplacementAsync(returnId, shipment.Id, lines, actorId, ct);
        await returns.TouchAsync(returnId, ct);
    }
}
