using System.Text.Json.Serialization;
using TeaPremium.Application.Results;
using TeaPremium.Application.UseCases;

namespace TeaPremium.Application.Orders;

public sealed record ReturnItem(Guid OrderLineId, int Quantity, bool Restockable);
public sealed record ReturnRequestedLine(Guid OrderLineId, [property: JsonNumberHandling(JsonNumberHandling.Strict)] int Quantity);
public sealed record ReturnApprovalLine(Guid OrderLineId, bool Restockable);
public sealed record ReturnEvidenceView(Guid Id, string MimeType, long ByteSize, string Url, DateTimeOffset ExpiresAt);
public sealed record ReturnShipmentSummary(Guid Id, string Status);

public sealed record ReturnSummary(
    Guid Id, string Code, Guid OrderId, string Reason, string Status, string? Resolution,
    DateTimeOffset RequestedAt, DateTimeOffset? ResolvedAt, string RowVersion);
public sealed record ReturnPage(IReadOnlyList<ReturnSummary> Items, int Page, int PageSize, long TotalItems);
public sealed record ReturnDetail(
    ReturnSummary Return, string Description, string? DecisionNote, Guid? DecidedBy, DateTimeOffset? DecidedAt,
    IReadOnlyList<ReturnItem> Lines, IReadOnlyList<ReturnEvidenceView> Evidence,
    IReadOnlyList<ReturnShipmentSummary> Shipments, bool GoodsReceived);
public sealed record ReplacementShipmentCreated(ShipmentDetailView Shipment, string RowVersion);
public sealed record ReturnSnapshot(ReturnSummary Summary, uint Version, IReadOnlyList<ReturnItem> Lines);

public sealed record ListReturns(Guid? OrderId, string? Status, int Page, int PageSize) : IQuery<ReturnPage>;
public sealed record GetReturn(Guid Id) : IQuery<ReturnDetail>;
public sealed record CreateReturn(
    Guid OrderId, string Reason, string Description, IReadOnlyList<ReturnRequestedLine> Lines,
    IReadOnlyList<Guid> EvidenceAssetIds, string? OverrideReason, Guid ActorId, bool IsOwner) : ICommand<ReturnSummary>;
public sealed record ApproveReturn(
    Guid Id, uint Version, string Resolution, IReadOnlyList<ReturnApprovalLine> Lines,
    string? Note, Guid ActorId) : ICommand<ReturnSummary>;
public sealed record RejectReturn(Guid Id, uint Version, string Note, Guid ActorId) : ICommand<ReturnSummary>;
public sealed record ReceiveReturnGoods(Guid Id, uint Version, Guid ActorId) : ICommand<ReturnSummary>;
public sealed record ResolveZeroReturn(Guid Id, uint Version) : ICommand<ReturnSummary>;
public sealed record CreateReplacementShipment(
    Guid Id, uint Version, string CarrierName, string? TrackingCode, long? ShippingCostVnd,
    string? Note, Guid ActorId) : ICommand<ReplacementShipmentCreated>;

public interface IReturnDetailReader
{
    Task<Result<ReturnDetail>> GetDetailAsync(Guid id, CancellationToken ct);
}

public sealed class ReturnDetailHandler(IReturnDetailReader reader) : IQueryHandler<GetReturn, ReturnDetail>
{
    public Task<Result<ReturnDetail>> Handle(GetReturn query, CancellationToken cancellationToken) =>
        reader.GetDetailAsync(query.Id, cancellationToken);
}

public interface IReturnStore
{
    Task<ReturnPage> ListAsync(ListReturns query, CancellationToken ct);
    Task<Guid?> FindOrderIdAsync(Guid id, CancellationToken ct);
    Task<ReturnSnapshot?> LockAsync(Guid id, Guid orderId, CancellationToken ct);
    Task<ReturnSummary> ReadSummaryAsync(Guid id, CancellationToken ct);
    Task<string?> AllocateCodeAsync(DateOnly day, CancellationToken ct);
    Task<bool> CanAttachEvidenceAsync(IReadOnlyList<Guid> evidenceIds, Guid actorId, CancellationToken ct);
    Task<IReadOnlyDictionary<Guid, long>> OpenQuantitiesAsync(Guid orderId, CancellationToken ct);
    Task<ReturnSummary> InsertAsync(
        CreateReturn command, string code, string? appliedOverrideReason, DateTimeOffset at, CancellationToken ct);
    Task<ReturnSummary> SaveDecisionAsync(
        Guid id, string status, string? resolution, IReadOnlyList<ReturnApprovalLine>? lines,
        string? note, Guid actorId, DateTimeOffset at, CancellationToken ct);
    Task<ReturnSummary> TouchAsync(Guid id, CancellationToken ct);
    Task<IReadOnlyList<ReturnShipmentSummary>> LockShipmentsAsync(Guid id, Guid orderId, CancellationToken ct);
}

public static class ReturnInventoryMarkers
{
    public const string ReceiveGoodsPrefix = "return_receive_goods:";
    public const string ReplacementOutPrefix = "replacement_shipment:";
    public const string ReplacementReturnedPrefix = "replacement_returned:";

    public static string ReceiveGoods(Guid returnId) => $"{ReceiveGoodsPrefix}{returnId:D}";
    public static string ReplacementOut(Guid shipmentId) => $"{ReplacementOutPrefix}{shipmentId:D}";
    public static string ReplacementReturned(Guid shipmentId) => $"{ReplacementReturnedPrefix}{shipmentId:D}";
}
