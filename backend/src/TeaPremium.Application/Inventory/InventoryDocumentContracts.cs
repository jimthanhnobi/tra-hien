using System.Text.Json.Serialization;
using TeaPremium.Application.Catalog;
using TeaPremium.Domain.Inventory;

namespace TeaPremium.Application.Inventory;

public sealed record ReceiptLineInput(Guid VariantId, int Quantity, long? UnitCostVnd = null, decimal? UnitCostCny = null);
public sealed record ReceiptLineView(Guid VariantId, int Quantity,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] long? UnitCostVnd = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] Guid? MovementId = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] long? CorrectedUnitCostVnd = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Sku = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? ProductName = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? VariantName = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull), JsonNumberHandling(JsonNumberHandling.Strict)] decimal? UnitCostCny = null);
// Names of a line's goods, read with the document so screens never have to look them up.
public sealed record VariantLabel(string Sku, string ProductName, string? VariantName);
public sealed record PostedReceiptCost(Guid MovementId, long? CorrectedUnitCostVnd);
public sealed record ReceiptSummary(Guid Id, string Code, string Status, string? SupplierName, string? Note,
    DateTime? ReceivedAt, DateTime? PostedAt, Guid? PostedBy, DateTime CreatedAt, Guid CreatedBy, string RowVersion,
    string Currency = CnyCosts.Vnd,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull), JsonNumberHandling(JsonNumberHandling.Strict)] decimal? ExchangeRate = null);
/// <summary>Rate of the newest yuan receipt that was not cancelled, other than the one being edited. Null when there is none.</summary>
[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record LatestExchangeRate(decimal? ExchangeRate, string? ReceiptCode, DateTime? CreatedAt);
public sealed record ReceiptView(ReceiptSummary Document, IReadOnlyList<ReceiptLineView> Lines);
public sealed record StocktakeLineView(Guid VariantId, int CountedQty, int SystemQtyAtCount, DateTime CountedAt, Guid CountedBy,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Sku = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? ProductName = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? VariantName = null);
public sealed record StocktakeSummary(Guid Id, string Code, string Status, string? Note, DateTime CreatedAt,
    Guid CreatedBy, DateTime? SubmittedAt, DateTime? ApprovedAt, Guid? ApprovedBy, string RowVersion);
public sealed record StocktakeView(StocktakeSummary Document, IReadOnlyList<StocktakeLineView> Lines);
public sealed record ReceiptPosted(Guid Id, string Status, string RowVersion);
public sealed record AdjustmentView(Guid Id, Guid VariantId, int QuantityDelta, int OnHandAfter);

public sealed record ReceiptDraft(string? SupplierName, string? Note, DateTime? ReceivedAt, ReceiptLineInput[]? Lines,
    string? Currency = null, decimal? ExchangeRate = null);
public sealed record ReceiptEdit(ReceiptDraft Draft, bool HasSupplier, bool HasNote, bool HasReceivedAt,
    bool HasExchangeRate = false);

public sealed record ReceiptDocument(Guid Id, string Code, DateTime CreatedAt, Guid CreatedBy)
{
    public uint Version { get; set; }
    public string Status { get; set; } = "draft";
    public string? SupplierName { get; set; }
    public string? Note { get; set; }
    public string Currency { get; set; } = CnyCosts.Vnd;
    public decimal? ExchangeRate { get; set; }
    public DateTime? ReceivedAt { get; set; }
    public DateTime? PostedAt { get; set; }
    public Guid? PostedBy { get; set; }
    public ReceiptLineInput[] Lines { get; set; } = [];
    // Ledger row of each posted line, so its cost can be corrected (BR-INV-14).
    public IReadOnlyDictionary<Guid, PostedReceiptCost> PostedCosts { get; set; } = new Dictionary<Guid, PostedReceiptCost>();
    public IReadOnlyDictionary<Guid, VariantLabel> Labels { get; set; } = new Dictionary<Guid, VariantLabel>();
    public ReceiptSummary Summary => new(Id, Code, Status, SupplierName, Note, ReceivedAt, PostedAt, PostedBy, CreatedAt, CreatedBy, CatalogVersions.Encode(Version), Currency);
    public ReceiptView View(bool costs) => new(Summary with { ExchangeRate = costs ? ExchangeRate : null }, Lines.Select(x =>
    {
        var posted = costs ? PostedCosts.GetValueOrDefault(x.VariantId) : null;
        var label = Labels.GetValueOrDefault(x.VariantId);
        return new ReceiptLineView(x.VariantId, x.Quantity, costs ? x.UnitCostVnd : null, posted?.MovementId, posted?.CorrectedUnitCostVnd,
            label?.Sku, label?.ProductName, label?.VariantName, costs ? x.UnitCostCny : null);
    }).ToArray());
}

public sealed record StocktakeDocument(Guid Id, string Code, DateTime CreatedAt, Guid CreatedBy, string? Note)
{
    public uint Version { get; set; }
    public string Status { get; set; } = "counting";
    public DateTime? SubmittedAt { get; set; }
    public DateTime? ApprovedAt { get; set; }
    public Guid? ApprovedBy { get; set; }
    public StocktakeLineView[] Lines { get; set; } = [];
    public IReadOnlyDictionary<Guid, VariantLabel> Labels { get; set; } = new Dictionary<Guid, VariantLabel>();
    public StocktakeSummary Summary => new(Id, Code, Status, Note, CreatedAt, CreatedBy, SubmittedAt, ApprovedAt, ApprovedBy, CatalogVersions.Encode(Version));
    public StocktakeView View => new(Summary, Lines.Select(x => Labels.GetValueOrDefault(x.VariantId) is { } label
        ? x with { Sku = label.Sku, ProductName = label.ProductName, VariantName = label.VariantName } : x).ToArray());
}

public interface IInventoryDocumentStore
{
    Task<CatalogPage<ReceiptSummary>> ReceiptsAsync(int page, int pageSize, string? status, CancellationToken ct);
    Task<CatalogPage<StocktakeSummary>> StocktakesAsync(int page, int pageSize, string? status, CancellationToken ct);
    Task<ReceiptDocument?> ReceiptAsync(Guid id, bool locked, CancellationToken ct);
    Task<StocktakeDocument?> StocktakeAsync(Guid id, bool locked, CancellationToken ct);
    Task<LatestExchangeRate> LatestExchangeRateAsync(Guid? except, CancellationToken ct);
    Task<string?> AllocateCodeAsync(bool receipt, DateOnly day, CancellationToken ct);
    Task SaveReceiptAsync(ReceiptDocument document, bool create, bool linesChanged, CancellationToken ct);
    Task SaveStocktakeAsync(StocktakeDocument document, bool create, StocktakeLineView? count, CancellationToken ct);
    Task<IReadOnlyDictionary<Guid, DateTime>> LatestStocktakeCorrectionsAsync(Guid[] variants, CancellationToken ct);
    Task<DateTime?> LatestPendingStocktakeCountAsync(Guid[] variants, CancellationToken ct);
}
