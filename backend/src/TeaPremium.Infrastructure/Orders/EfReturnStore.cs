using System.Globalization;
using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Inventory;
using TeaPremium.Application.Media;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Orders;
using TeaPremium.Infrastructure.Persistence;
using ShipmentRow = TeaPremium.Infrastructure.Persistence.Shipment;

namespace TeaPremium.Infrastructure.Orders;

public sealed class EfReturnStore(AppDbContext db) : IReturnStore
{
    public async Task<ReturnPage> ListAsync(ListReturns query, CancellationToken ct)
    {
        var rows = db.Set<ReturnRequest>().AsNoTracking();
        if (query.OrderId is { } orderId) rows = rows.Where(x => x.OrderId == orderId);
        if (query.Status is { } status) rows = rows.Where(x => x.Status == status);
        var total = await rows.LongCountAsync(ct);
        var page = await rows.OrderByDescending(x => x.RequestedAt).ThenByDescending(x => x.Id)
            .Skip((query.Page - 1) * query.PageSize).Take(query.PageSize).ToArrayAsync(ct);
        return new(page.Select(Summary).ToArray(), query.Page, query.PageSize, total);
    }

    public Task<Guid?> FindOrderIdAsync(Guid id, CancellationToken ct) =>
        db.Set<ReturnRequest>().AsNoTracking().Where(x => x.Id == id).Select(x => (Guid?)x.OrderId).SingleOrDefaultAsync(ct);

    public async Task<ReturnSnapshot?> LockAsync(Guid id, Guid orderId, CancellationToken ct)
    {
        RequireTransaction();
        var rows = await db.Set<ReturnRequest>().FromSqlInterpolated(
            $"SELECT *, xmin FROM sales.return_requests WHERE id = {id} AND order_id = {orderId} FOR UPDATE")
            .ToArrayAsync(ct);
        if (rows.SingleOrDefault() is not { } row) return null;
        return new(Summary(row), row.Version, await ReadLinesAsync(db, id, ct));
    }

    public async Task<ReturnSummary> ReadSummaryAsync(Guid id, CancellationToken ct) =>
        Summary(await db.Set<ReturnRequest>().AsNoTracking().SingleAsync(x => x.Id == id, ct));

    public async Task<string?> AllocateCodeAsync(DateOnly day, CancellationToken ct)
    {
        RequireTransaction();
        var key = 910910000000L + day.DayNumber; // Distinct from receipt and stocktake advisory keys.
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock({key})", ct);
        var prefix = "DT-" + day.ToString("yyMMdd", CultureInfo.InvariantCulture) + "-";
        var codes = db.Set<ReturnRequest>().AsNoTracking().Where(x => x.Code.StartsWith(prefix))
            .Select(x => x.Code).AsAsyncEnumerable();
        long max = 0;
        await foreach (var code in codes.WithCancellation(ct))
        {
            var suffix = code.AsSpan(prefix.Length);
            if (suffix.IsEmpty || suffix.ContainsAnyExceptInRange('0', '9')) continue;
            suffix = suffix.TrimStart('0');
            if (suffix.IsEmpty) continue;
            if (!long.TryParse(suffix, NumberStyles.None, CultureInfo.InvariantCulture, out var value))
                return null;
            max = Math.Max(max, value);
        }
        return max == long.MaxValue ? null : prefix + (max + 1).ToString("D3", CultureInfo.InvariantCulture);
    }

    public async Task<bool> CanAttachEvidenceAsync(IReadOnlyList<Guid> evidenceIds, Guid actorId, CancellationToken ct)
    {
        var ids = evidenceIds.ToArray();
        var assets = await db.Set<MediaAsset>().AsNoTracking()
            .Where(x => ids.Contains(x.Id) && x.Purpose == "evidence" && x.CreatedBy == actorId)
            .Select(x => new { x.MimeType, x.ByteSize }).ToArrayAsync(ct);
        return assets.Length == ids.Length && assets.All(x => MediaRules.Size(x.MimeType, "evidence", x.ByteSize));
    }

    public async Task<IReadOnlyDictionary<Guid, long>> OpenQuantitiesAsync(Guid orderId, CancellationToken ct) =>
        await (from request in db.Set<ReturnRequest>().AsNoTracking()
               join line in db.Set<ReturnLine>().AsNoTracking() on request.Id equals line.ReturnRequestId
               where request.OrderId == orderId
                   && (request.Status == ReturnRequestStatus.Requested || request.Status == ReturnRequestStatus.Approved)
               group line by line.OrderLineId into lines
               select new { Id = lines.Key, Quantity = lines.Sum(x => (long)x.Quantity) })
            .ToDictionaryAsync(x => x.Id, x => x.Quantity, ct);

    public async Task<ReturnSummary> InsertAsync(
        CreateReturn command, string code, string? appliedOverrideReason, DateTimeOffset at, CancellationToken ct)
    {
        RequireTransaction();
        var row = new ReturnRequest
        {
            Id = Guid.CreateVersion7(),
            Code = code,
            OrderId = command.OrderId,
            Reason = command.Reason,
            Description = command.Description.Trim(),
            Status = ReturnRequestStatus.Requested,
            RequestedAt = at.UtcDateTime,
            CreatedBy = command.ActorId,
            DecisionNote = appliedOverrideReason is null ? null : $"Ngoại lệ của chủ shop: {appliedOverrideReason}"
        };
        db.Add(row);
        db.AddRange(command.Lines.Select(x => new ReturnLine
        {
            Id = Guid.CreateVersion7(),
            ReturnRequestId = row.Id,
            OrderLineId = x.OrderLineId,
            Quantity = x.Quantity
        }));
        db.AddRange(command.EvidenceAssetIds.Select(assetId => new ReturnEvidence { ReturnRequestId = row.Id, AssetId = assetId }));
        await db.SaveChangesAsync(ct);
        return Summary(row);
    }

    public async Task<ReturnSummary> SaveDecisionAsync(
        Guid id, string status, string? resolution, IReadOnlyList<ReturnApprovalLine>? lines,
        string? note, Guid actorId, DateTimeOffset at, CancellationToken ct)
    {
        var row = LockedRow(id);
        row.Status = status;
        row.Resolution = resolution;
        row.DecidedBy = actorId;
        row.DecidedAt = at.UtcDateTime;
        if (note is not null)
            row.DecisionNote = row.DecisionNote is { } previous ? $"{previous}\n{note}" : note;

        if (lines is not null)
        {
            var approvals = lines.ToDictionary(x => x.OrderLineId);
            foreach (var line in await db.Set<ReturnLine>().Where(x => x.ReturnRequestId == id).ToArrayAsync(ct))
                line.Restockable = approvals[line.OrderLineId].Restockable;
        }

        await db.SaveChangesAsync(ct);
        return Summary(row);
    }

    public async Task<ReturnSummary> TouchAsync(Guid id, CancellationToken ct)
    {
        var row = LockedRow(id);
        // Bump xmin after a ledger-only mutation. The approval date retains its business meaning.
        db.Entry(row).Property(x => x.Status).IsModified = true;
        await db.SaveChangesAsync(ct);
        return Summary(row);
    }

    public async Task<IReadOnlyList<ReturnShipmentSummary>> LockShipmentsAsync(Guid id, Guid orderId, CancellationToken ct)
    {
        RequireTransaction();
        var rows = await db.Set<ShipmentRow>().FromSqlInterpolated(
            $"SELECT *, xmin FROM sales.shipments WHERE order_id = {orderId} AND return_request_id = {id} AND purpose = 'replacement' ORDER BY id FOR UPDATE")
            .AsNoTracking().ToArrayAsync(ct);
        return rows.Select(x => new ReturnShipmentSummary(x.Id, x.Status)).ToArray();
    }

    internal static async Task<ReturnItem[]> ReadLinesAsync(AppDbContext db, Guid id, CancellationToken ct) =>
        await db.Set<ReturnLine>().AsNoTracking().Where(x => x.ReturnRequestId == id)
            .OrderBy(x => x.OrderLineId).Select(x => new ReturnItem(x.OrderLineId, x.Quantity, x.Restockable)).ToArrayAsync(ct);

    private ReturnRequest LockedRow(Guid id)
    {
        RequireTransaction();
        return db.Set<ReturnRequest>().Local.Single(x => x.Id == id);
    }

    private void RequireTransaction()
    {
        if (db.Database.CurrentTransaction is null) throw new InvalidOperationException("Return mutation requires a transaction.");
    }

    internal static ReturnSummary Summary(ReturnRequest row) =>
        new(row.Id, row.Code, row.OrderId, row.Reason, row.Status, row.Resolution,
            row.RequestedAt, row.ResolvedAt, CatalogVersions.Encode(row.Version));
}

public sealed class EfReturnDetailReader(AppDbContext db, IMediaStorage storage, IReturnInventory inventory, IClock clock) : IReturnDetailReader
{
    public async Task<Result<ReturnDetail>> GetDetailAsync(Guid id, CancellationToken ct)
    {
        var row = await db.Set<ReturnRequest>().AsNoTracking().SingleOrDefaultAsync(x => x.Id == id, ct);
        if (row is null)
            return Result.Failure<ReturnDetail>(new("not_found", "Không tìm thấy phiếu đổi trả.", ErrorType.NotFound));

        var assets = await (from link in db.Set<ReturnEvidence>().AsNoTracking()
                            join asset in db.Set<MediaAsset>().AsNoTracking() on link.AssetId equals asset.Id
                            where link.ReturnRequestId == id && asset.Purpose == "evidence"
                            orderby asset.Id
                            select asset).ToArrayAsync(ct);
        var expiry = clock.UtcNow.AddMinutes(10);
        var evidence = new List<ReturnEvidenceView>(assets.Length);
        foreach (var asset in assets.Where(x => MediaRules.Size(x.MimeType, x.Purpose, x.ByteSize)))
        {
            var url = await storage.AssetUrlAsync(asset.StorageKey, "evidence", expiry, ct);
            evidence.Add(new(asset.Id, asset.MimeType, asset.ByteSize, url, expiry));
        }

        var shipments = await db.Set<ShipmentRow>().AsNoTracking()
            .Where(x => x.ReturnRequestId == id && x.OrderId == row.OrderId && x.Purpose == ShipmentPurpose.Replacement)
            .OrderBy(x => x.CreatedAt).ThenBy(x => x.Id)
            .Select(x => new ReturnShipmentSummary(x.Id, x.Status)).ToArrayAsync(ct);
        var lines = await EfReturnStore.ReadLinesAsync(db, id, ct);
        return Result.Success(new ReturnDetail(EfReturnStore.Summary(row), row.Description, row.DecisionNote, row.DecidedBy, row.DecidedAt,
            lines, evidence, shipments, await inventory.HasReceivedGoodsAsync(id, ct)));
    }
}
