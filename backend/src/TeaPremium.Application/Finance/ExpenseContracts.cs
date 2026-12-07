using System.Text.Json.Serialization;
using TeaPremium.Application.UseCases;

namespace TeaPremium.Application.Finance;

[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record ExpenseView(
    Guid Id,
    string Category,
    string? Subcategory,
    long AmountVnd,
    DateOnly IncurredOn,
    string? Channel,
    Guid? CampaignId,
    string Description,
    Guid CreatedBy,
    DateTimeOffset CreatedAt,
    string RowVersion);

[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record ExpensePage(
    IReadOnlyList<ExpenseView> Items,
    DateOnly FromDate,
    DateOnly ToDate,
    long TotalAmountVnd,
    int Page,
    int PageSize,
    long TotalItems);

/// <summary>
/// Safe non-free-text idempotent summary returned by POST /api/v1/admin/expenses/fixed/copy-from-month.
/// Never stores description/subcategory inside platform.idempotency_keys.response_body.
/// </summary>
[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record CopyFixedExpensesResult(
    string SourceMonth,
    string TargetMonth,
    DateOnly TargetIncurredOn,
    int CopiedCount,
    int SkippedDuplicateCount,
    long TotalCopiedAmountVnd,
    IReadOnlyList<Guid> CreatedIds);

public sealed record PatchExpenseChanges(
    uint ExpectedVersion,
    bool HasCategory,
    string? Category,
    bool HasSubcategory,
    string? Subcategory,
    bool HasAmountVnd,
    long? AmountVnd,
    bool HasIncurredOn,
    DateOnly? IncurredOn,
    bool HasChannel,
    string? Channel,
    bool HasCampaignId,
    Guid? CampaignId,
    bool HasDescription,
    string? Description)
{
    public bool HasAnyField =>
        HasCategory || HasSubcategory || HasAmountVnd || HasIncurredOn || HasChannel || HasCampaignId || HasDescription;
}

public sealed record ListExpensesQuery(
    string? From,
    string? To,
    string? Category,
    string? Channel,
    int Page,
    int PageSize) : IQuery<ExpensePage>;

public sealed record GetExpenseQuery(Guid Id) : IQuery<ExpenseView>;

public sealed record CreateExpenseCommand(
    string Category,
    string? Subcategory,
    long AmountVnd,
    DateOnly IncurredOn,
    string? Channel,
    Guid? CampaignId,
    string Description,
    Guid ActorStaffId,
    bool CanWriteFinance = true,
    bool CanSpendMarketing = true) : ICommand<ExpenseView>;

public sealed record PatchExpenseCommand(
    Guid Id,
    PatchExpenseChanges Changes,
    bool CanWriteFinance = true,
    bool CanSpendMarketing = true) : ICommand<ExpenseView>;

public sealed record DeleteExpenseCommand(
    Guid Id,
    uint ExpectedVersion,
    bool CanWriteFinance = true,
    bool CanSpendMarketing = true) : ICommand<bool>;

public sealed record CopyFixedExpensesCommand(
    string SourceMonth,
    string TargetMonth,
    Guid ActorStaffId) : ICommand<CopyFixedExpensesResult>;

public sealed record ExpenseRecord(
    Guid Id,
    string Category,
    string? Subcategory,
    long AmountVnd,
    DateOnly IncurredOn,
    string? Channel,
    Guid? CampaignId,
    string Description,
    Guid CreatedBy,
    DateTimeOffset CreatedAt,
    uint Version);

public sealed record ExpenseWriteModel(
    Guid Id,
    string Category,
    string? Subcategory,
    long AmountVnd,
    DateOnly IncurredOn,
    string? Channel,
    Guid? CampaignId,
    string Description,
    Guid CreatedBy,
    DateTimeOffset CreatedAt);

public interface IExpenseStore
{
    Task<ExpensePage> ListAsync(
        FinancePeriodRange period,
        string? category,
        string? channel,
        int page,
        int pageSize,
        CancellationToken ct);

    Task<ExpenseView?> FindByIdAsync(Guid id, CancellationToken ct);

    Task<ExpenseView> InsertAsync(ExpenseWriteModel model, CancellationToken ct);

    Task<ExpenseRecord?> LockForUpdateAsync(Guid id, CancellationToken ct);

    Task<ExpenseView> SaveUpdatedAsync(
        Guid id,
        string category,
        string? subcategory,
        long amountVnd,
        DateOnly incurredOn,
        string? channel,
        Guid? campaignId,
        string description,
        CancellationToken ct);

    Task DeleteTrackedAsync(Guid id, CancellationToken ct);

    Task AcquireCopyFixedLockAsync(string targetMonth, CancellationToken ct);

    Task<IReadOnlyList<ExpenseRecord>> ListFixedByMonthAsync(DateOnly firstDayOfMonth, CancellationToken ct);

    Task<IReadOnlyList<Guid>> InsertBatchAsync(IReadOnlyList<ExpenseWriteModel> models, CancellationToken ct);
}
