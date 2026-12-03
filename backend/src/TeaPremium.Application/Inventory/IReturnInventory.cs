using TeaPremium.Application.Results;

namespace TeaPremium.Application.Inventory;

public interface IReturnInventory
{
    Task<bool> HasReceivedGoodsAsync(Guid returnId, CancellationToken ct);
    Task ReceiveOriginalAsync(Guid returnId, IReadOnlyList<RestockLine> lines, Guid actorId, CancellationToken ct);
    Task<Error?> IssueReplacementAsync(Guid returnId, Guid shipmentId, IReadOnlyList<RestockLine> lines, Guid actorId, CancellationToken ct);
    Task<bool> IsReplacementReversedAsync(Guid returnId, Guid shipmentId, IReadOnlyList<RestockLine> lines, CancellationToken ct);
    Task ReturnReplacementAsync(Guid returnId, Guid shipmentId, IReadOnlyList<RestockLine> lines, Guid actorId, CancellationToken ct);
}
