using System.Text.Json.Serialization;
using FluentValidation;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Results;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Inventory;

namespace TeaPremium.Application.Inventory;

public sealed record InventoryStockView(Guid VariantId, Guid ProductId, Guid ProductTypeId, string ProductName,
    string? VariantName, string Sku, string Availability,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? OnHand = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? Reserved = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? Available = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? LowStock = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] long? AvgCostVnd = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] PurchasePrice? LastPurchase = null);
/// <summary>One purchase price in force: as typed on the receipt or opening file, or as last corrected (BR-INV-14/15).</summary>
[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record PurchasePrice(DateTime OccurredAt, long UnitCostVnd, decimal? UnitCostCny, decimal? ExchangeRate);
/// <summary>A purchase of one variant. The original price stays; <c>Corrected*</c> is the last correction, if any.</summary>
[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record PurchaseHistoryItem(Guid MovementId, string MovementType, DateTime OccurredAt, Guid? ReceiptId, string? ReceiptCode,
    string? SupplierName, int Quantity, long? UnitCostVnd, decimal? UnitCostCny, decimal? ExchangeRate,
    long? CorrectedUnitCostVnd, decimal? CorrectedUnitCostCny, decimal? CorrectedExchangeRate);
public sealed record InventoryMovementView(Guid Id, string MovementType, int Quantity, int OnHandAfter,
    string? RefType, Guid? RefId, string? Reason, string ActorType, Guid? ActorId, DateTime OccurredAt, DateTime CreatedAt,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] long? UnitCostVnd = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] long? CorrectedUnitCostVnd = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Sku = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? ProductName = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? VariantName = null);

/// <summary>Stock totals. <c>CostValueVnd</c> = Σ on_hand × average cost; <c>ListValueVnd</c> = Σ on_hand × list price, before promotions.</summary>
[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record InventorySummaryView(long StockedVariantCount, long OnHand, long Reserved, long Available,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] long? CostValueVnd = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] long? MissingCostVariantCount = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] long? ListValueVnd = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] long? MissingPriceVariantCount = null);

[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record LowStockAlertItem(Guid VariantId, Guid ProductId, string ProductName,
    string? VariantName, string Sku, int OnHand, int Reserved, int Available, int LowStockThreshold);

[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record InventoryMismatchItem(Guid VariantId, Guid ProductId, string ProductName,
    string? VariantName, string Sku, bool HasStockLevel, int OnHand, long LedgerQuantity, long Delta);

[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record InventoryAlertsView(DateTime CheckedAt, long DeadAlertOutboxCount,
    long LowStockTotal, IReadOnlyList<LowStockAlertItem> LowStockItems,
    long MismatchTotal, IReadOnlyList<InventoryMismatchItem> Mismatches);

public sealed record ListInventory(int Page, int PageSize, string? Q, string? Status, Guid? Type, bool Detailed, bool Costs, Guid? VariantId = null, Guid? ProductId = null)
    : IQuery<CatalogPage<InventoryStockView>>;
public sealed record ListMovements(Guid VariantId, int Page, int PageSize, string? Type, DateTime? From, DateTime? To, bool Costs)
    : IQuery<CatalogPage<InventoryMovementView>>;
public sealed record GetInventorySummary(string? Q, string? Status, Guid? Type, bool Costs) : IQuery<InventorySummaryView>;
public sealed record GetInventoryAlerts(int Limit) : IQuery<InventoryAlertsView>;

public interface IInventoryQueries
{
    Task<CatalogPage<InventoryStockView>> ListAsync(ListInventory query, CancellationToken ct);
    Task<InventorySummaryView> SummaryAsync(GetInventorySummary query, CancellationToken ct);
    Task<CatalogPage<InventoryMovementView>?> MovementsAsync(ListMovements query, CancellationToken ct);
    /// <summary>Newest first; null when the variant does not exist.</summary>
    Task<CatalogPage<PurchaseHistoryItem>?> PurchasesAsync(Guid variantId, int page, int pageSize, CancellationToken ct);
    Task<InventoryAlertsView> AlertsAsync(GetInventoryAlerts query, CancellationToken ct);
}

public sealed class GetInventoryAlertsValidator : AbstractValidator<GetInventoryAlerts>
{
    public GetInventoryAlertsValidator()
    {
        RuleFor(x => x.Limit).InclusiveBetween(1, 100);
    }
}

public sealed class ListInventoryValidator : AbstractValidator<ListInventory>
{
    public ListInventoryValidator()
    {
        RuleFor(x => x.Page).InclusiveBetween(1, int.MaxValue / 100);
        RuleFor(x => x.PageSize).InclusiveBetween(1, 100);
        RuleFor(x => x.Q).MaximumLength(200).Must(x => x?.Any(char.IsControl) != true);
        RuleFor(x => x.Status).Must(x => x is null or "in" or "out" or "low");
        RuleFor(x => x.Type).Must(x => x != Guid.Empty);
        RuleFor(x => x.VariantId).Must(x => x != Guid.Empty);
        RuleFor(x => x.ProductId).Must(x => x != Guid.Empty);
    }
}

public sealed class GetInventorySummaryValidator : AbstractValidator<GetInventorySummary>
{
    public GetInventorySummaryValidator()
    {
        RuleFor(x => x.Q).MaximumLength(200).Must(x => x?.Any(char.IsControl) != true);
        RuleFor(x => x.Status).Must(x => x is null or "in" or "out" or "low");
        RuleFor(x => x.Type).Must(x => x != Guid.Empty);
    }
}

public sealed class ListMovementsValidator : AbstractValidator<ListMovements>
{
    public ListMovementsValidator()
    {
        RuleFor(x => x.VariantId).NotEmpty();
        RuleFor(x => x.Page).InclusiveBetween(1, int.MaxValue / 100);
        RuleFor(x => x.PageSize).InclusiveBetween(1, 100);
        RuleFor(x => x.Type).Must(x => x is null || StockRules.IsMovementType(x));
        RuleFor(x => x.To).Must((q, to) => to is null || q.From is null || q.From < to);
    }
}

public sealed class ListInventoryHandler(IInventoryQueries queries) : IQueryHandler<ListInventory, CatalogPage<InventoryStockView>>
{
    public async Task<Result<CatalogPage<InventoryStockView>>> Handle(ListInventory query, CancellationToken cancellationToken) =>
        !query.Detailed && query.Status == "low"
            ? Result.Failure<CatalogPage<InventoryStockView>>(new("forbidden", "Không có quyền đọc mức tồn thấp.", ErrorType.Forbidden))
            : Result.Success(await queries.ListAsync(query, cancellationToken));
}

public sealed class GetInventorySummaryHandler(IInventoryQueries queries) : IQueryHandler<GetInventorySummary, InventorySummaryView>
{
    public async Task<Result<InventorySummaryView>> Handle(GetInventorySummary query, CancellationToken cancellationToken) =>
        Result.Success(await queries.SummaryAsync(query, cancellationToken));
}

public sealed class ListMovementsHandler(IInventoryQueries queries) : IQueryHandler<ListMovements, CatalogPage<InventoryMovementView>>
{
    public async Task<Result<CatalogPage<InventoryMovementView>>> Handle(ListMovements query, CancellationToken cancellationToken)
    {
        var page = await queries.MovementsAsync(query, cancellationToken);
        return page is null
            ? Result.Failure<CatalogPage<InventoryMovementView>>(new("not_found", "Không tìm thấy biến thể.", ErrorType.NotFound))
            : Result.Success(page);
    }
}

public sealed class GetInventoryAlertsHandler(IInventoryQueries queries) : IQueryHandler<GetInventoryAlerts, InventoryAlertsView>
{
    public async Task<Result<InventoryAlertsView>> Handle(GetInventoryAlerts query, CancellationToken cancellationToken) =>
        Result.Success(await queries.AlertsAsync(query, cancellationToken));
}
