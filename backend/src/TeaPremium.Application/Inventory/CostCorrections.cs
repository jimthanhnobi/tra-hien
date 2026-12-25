using System.Text;
using System.Text.Json.Serialization;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Inventory;

namespace TeaPremium.Application.Inventory;

[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record CostCorrectionPreview(int Quantity, long OldUnitCostVnd, long NewUnitCostVnd,
    long? AvgCostBeforeVnd, long AvgCostAfterVnd, int OnHand, long ExpensedVnd);

[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record CostCorrectionView(Guid Id, Guid MovementId, string MovementType, Guid? ReceiptId,
    long OldUnitCostVnd, long NewUnitCostVnd, long? AvgCostBeforeVnd, long AvgCostAfterVnd, int OnHand,
    long ExpensedVnd, string Reason, Guid ActorId, DateTime OccurredAt,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] decimal? NewUnitCostCny = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] decimal? NewExchangeRate = null);

/// <summary>The right cost, typed either in đồng or as a yuan price with its rate (BR-INV-15).</summary>
public readonly record struct TypedCost(long UnitCostVnd, CnyPrice? Cny = null)
{
    public static TypedCost? From(long? unitCostVnd, decimal? unitCostCny, decimal? exchangeRate) =>
        (unitCostVnd, unitCostCny, exchangeRate) switch
        {
            ({ } vnd, null, null) when vnd >= 0 => new(vnd),
            (null, { } cny, { } rate) when CnyCosts.ValidUnitCost(cny) && CnyCosts.ValidRate(rate) => new(CnyCosts.ToVnd(cny, rate), new CnyPrice(cny, rate)),
            _ => null
        };
}

public sealed record CostCorrected(Guid Id, Guid VariantId, Guid MovementId);

public sealed record CostLedger(IReadOnlyList<CostLedgerEntry> Entries, IReadOnlyList<RecordedCostCorrection> Corrections);

public sealed record NewCostCorrection(Guid Id, Guid VariantId, Guid MovementId, long NewUnitCostVnd,
    CostCorrectionPlan Plan, string Reason, Guid ActorId, DateTime OccurredAt, CnyPrice? Cny = null);

public interface ICostCorrectionStore
{
    Task<Guid?> FindVariantAsync(Guid movementId, CancellationToken ct);
    Task<CostLedger> ReadLedgerAsync(Guid variantId, CancellationToken ct);
    /// <summary>Records the correction and gives the stock level its new average. The caller holds the variant lock.</summary>
    Task SaveAsync(NewCostCorrection correction, CancellationToken ct);
    /// <summary>Newest first; null when the variant does not exist.</summary>
    Task<IReadOnlyList<CostCorrectionView>?> ListAsync(Guid variantId, CancellationToken ct);
}

/// <summary>
/// BR-INV-14 (Owner-approved 2026-12-24): corrects the cost of a posted receipt line or opening balance.
/// Stock quantities, the ledger, posted documents and past orders stay as they are.
/// </summary>
public sealed class CostCorrections(ICostCorrectionStore store, IInventoryStockStore stock, IUnitOfWork uow, IClock clock)
{
    private static Error Missing => new("not_found", "Không tìm thấy dòng nhập kho.", ErrorType.NotFound);

    public Task<Result<CostCorrectionPreview>> PreviewAsync(Guid movementId, long unitCostVnd, CancellationToken ct)
    {
        if (unitCostVnd > CnyCosts.MaxUnitCostVnd)
            return Task.FromResult(Result.Failure<CostCorrectionPreview>(InventoryDocuments.CostTooHigh("unitCostVnd")));
        if (movementId == Guid.Empty || unitCostVnd < 0)
            return Task.FromResult(Result.Failure<CostCorrectionPreview>(InventoryDocuments.Invalid("unitCostVnd")));
        return uow.ExecuteAsync(async token =>
        {
            var (planned, error) = await PlanAsync(movementId, null, unitCostVnd, token);
            if (planned is null) return Result.Failure<CostCorrectionPreview>(error!);
            var plan = planned.Plan;
            return Result.Success(new CostCorrectionPreview(planned.Quantity, plan.OldUnitCostVnd, unitCostVnd,
                plan.AvgCostBeforeVnd, plan.AvgCostAfterVnd, plan.OnHand, plan.ExpensedVnd));
        }, ct);
    }

    public Task<Result<CostCorrected>> CorrectAsync(Guid movementId, long expectedUnitCostVnd, TypedCost cost,
        string? reason, Guid actor, CancellationToken ct)
    {
        var unitCostVnd = cost.UnitCostVnd;
        if (unitCostVnd > CnyCosts.MaxUnitCostVnd)
            return Task.FromResult(Result.Failure<CostCorrected>(InventoryDocuments.CostTooHigh("unitCostVnd")));
        reason = reason?.Trim();
        if (movementId == Guid.Empty || expectedUnitCostVnd < 0 || unitCostVnd < 0)
            return Task.FromResult(Result.Failure<CostCorrected>(InventoryDocuments.Invalid("unitCostVnd")));
        if (reason is null || reason.EnumerateRunes().Count() < 3 || reason.Length > 2000 || reason.Contains('\0'))
            return Task.FromResult(Result.Failure<CostCorrected>(InventoryDocuments.Invalid("reason")));
        return uow.ExecuteAsync(async token =>
        {
            var (planned, error) = await PlanAsync(movementId, expectedUnitCostVnd, unitCostVnd, token);
            if (planned is null) return Result.Failure<CostCorrected>(error!);
            var id = Guid.CreateVersion7();
            await store.SaveAsync(new(id, planned.VariantId, movementId, unitCostVnd, planned.Plan, reason, actor,
                clock.UtcNow.UtcDateTime, cost.Cny), token);
            return Result.Success(new CostCorrected(id, planned.VariantId, movementId));
        }, ct);
    }

    private sealed record Planned(Guid VariantId, int Quantity, CostCorrectionPlan Plan);

    private async Task<(Planned? Planned, Error? Error)> PlanAsync(Guid movementId, long? expectedUnitCostVnd,
        long unitCostVnd, CancellationToken ct)
    {
        if (await store.FindVariantAsync(movementId, ct) is not { } variantId) return (null, Missing);
        // Same lock as every stock write, so no goods move while the average is worked out again.
        var positions = await stock.LockAsync([variantId], ct);
        if (!positions.TryGetValue(variantId, out var position)) return (null, Missing);

        var ledger = await store.ReadLedgerAsync(variantId, ct);
        var error = StockCostCorrections.Plan(ledger.Entries, ledger.Corrections, position.Balance, movementId, unitCostVnd, out var plan);
        if (error == StockCostCorrections.OutOfRange) return (null, InventoryDocuments.Invalid("unitCostVnd"));
        if (error == StockCostCorrections.NotCorrectable)
            return (null, new(error, "Chỉ sửa được giá vốn của dòng nhập kho hoặc tồn đầu kỳ.", ErrorType.Conflict));
        if (error is not null)
            return (null, new(error, "Sổ kho và tồn kho của biến thể đang lệch nhau nên chưa sửa được giá vốn.", ErrorType.Conflict));
        if (expectedUnitCostVnd is { } expected && expected != plan!.OldUnitCostVnd)
            return (null, new("concurrency_conflict", "Giá vốn của dòng này vừa được sửa. Hãy tải lại.", ErrorType.Conflict));
        if (unitCostVnd == plan!.OldUnitCostVnd) return (null, InventoryDocuments.Invalid("unitCostVnd"));

        return (new(variantId, ledger.Entries.Single(x => x.Id == movementId).Quantity, plan), null);
    }
}
