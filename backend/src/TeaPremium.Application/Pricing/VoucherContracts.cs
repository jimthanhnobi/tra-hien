using TeaPremium.Application.Results;
using TeaPremium.Application.UseCases;

namespace TeaPremium.Application.Pricing;

public sealed record VoucherView(
    Guid Id,
    string Code,
    string Kind,
    string DiscountType,
    long DiscountValue,
    long? MaxDiscountVnd,
    long MinOrderVnd,
    DateTimeOffset StartsAt,
    DateTimeOffset EndsAt,
    int? UsageLimit,
    int PerCustomerLimit,
    Guid? BoundCustomerId,
    string? BoundCustomerCode,
    string? BoundCustomerName,
    int UsedCount,
    string Status,
    Guid? CreatedBy,
    DateTimeOffset CreatedAt,
    string RowVersion);

public sealed record VoucherPage(
    IReadOnlyList<VoucherView> Items,
    int Page,
    int PageSize,
    long TotalItems);

public sealed record ListVouchers(
    string? Status,
    string? Kind,
    string? Q,
    int Page = 1,
    int PageSize = 20) : IQuery<VoucherPage>;

public sealed record GetVoucher(Guid Id) : IQuery<VoucherView>;

public sealed record CreateVoucher(
    string Code,
    string DiscountType,
    long DiscountValue,
    long? MaxDiscountVnd,
    long MinOrderVnd,
    DateTimeOffset StartsAt,
    DateTimeOffset EndsAt,
    int? UsageLimit,
    int PerCustomerLimit,
    Guid? BoundCustomerId,
    string? Status,
    Guid CreatedByStaffId) : ICommand<VoucherView>;

public sealed record PatchVoucherChanges(
    uint ExpectedVersion,
    bool HasDiscountType,
    string? DiscountType,
    bool HasDiscountValue,
    long? DiscountValue,
    bool HasMaxDiscountVnd,
    long? MaxDiscountVnd,
    bool HasMinOrderVnd,
    long? MinOrderVnd,
    bool HasStartsAt,
    DateTimeOffset? StartsAt,
    bool HasEndsAt,
    DateTimeOffset? EndsAt,
    bool HasUsageLimit,
    int? UsageLimit,
    bool HasPerCustomerLimit,
    int? PerCustomerLimit,
    bool HasBoundCustomerId,
    Guid? BoundCustomerId,
    bool HasStatus,
    string? Status)
{
    public bool HasAnyField =>
        HasDiscountType || HasDiscountValue || HasMaxDiscountVnd || HasMinOrderVnd
        || HasStartsAt || HasEndsAt || HasUsageLimit || HasPerCustomerLimit
        || HasBoundCustomerId || HasStatus;
}

public sealed record PatchVoucher(
    Guid Id,
    PatchVoucherChanges Changes) : ICommand<VoucherView>;

public interface IVoucherStore
{
    Task<VoucherPage> ListAsync(string? status, string? kind, string? q, int page, int pageSize, CancellationToken ct);
    Task<VoucherView?> GetByIdAsync(Guid id, CancellationToken ct);
    Task<Result<VoucherView>> CreateAsync(CreateVoucher command, DateTimeOffset nowUtc, CancellationToken ct);
    Task<Result<VoucherView>> PatchAsync(Guid id, PatchVoucherChanges changes, CancellationToken ct);
}
