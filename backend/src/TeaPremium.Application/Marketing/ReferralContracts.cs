using TeaPremium.Application.Pricing.Contracts;
using TeaPremium.Application.Results;
using TeaPremium.Application.UseCases;

namespace TeaPremium.Application.Marketing;

public sealed record AdminReferralItemView(
    Guid Id,
    Guid ReferrerCustomerId,
    string ReferrerCustomerCode,
    string ReferrerFullName,
    Guid RefereeCustomerId,
    string RefereeCustomerCode,
    string RefereeFullName,
    Guid FirstOrderId,
    string FirstOrderCode,
    string FirstOrderStatus,
    long WelcomeDiscountVnd,
    string Status,
    string? RejectReason,
    Guid? RewardVoucherId,
    string? RewardVoucherCode,
    DateTimeOffset CreatedAt,
    DateTimeOffset? QualifiedAt);

public sealed record AdminReferralPage(
    IReadOnlyList<AdminReferralItemView> Items,
    int Page,
    int PageSize,
    long TotalItems);

public sealed record CustomerReferralCodeView(
    Guid CustomerId,
    string Code,
    bool IsActive,
    DateTimeOffset CreatedAt,
    bool Created);

public sealed record AccountReferralSummaryView(
    int TotalReferrals,
    int PendingCount,
    int QualifiedCount,
    int RewardedCount,
    int RejectedCount);

public sealed record AccountReferralHistoryItemView(
    Guid Id,
    string RefereeDisplayName,
    string Status,
    long WelcomeDiscountVnd,
    string? RewardVoucherCode,
    DateTimeOffset CreatedAt,
    DateTimeOffset? QualifiedAt);

public sealed record AccountReferralView(
    string? ReferralCode,
    bool IsCodeActive,
    DateTimeOffset? CodeCreatedAt,
    long WelcomeDiscountVnd,
    long WelcomeMinOrderVnd,
    int QualifyAfterDays,
    int MaxRewardsPerYear,
    int RewardedThisYearCount,
    AccountReferralSummaryView Summary,
    IReadOnlyList<AccountReferralHistoryItemView> Referrals,
    IReadOnlyList<AccountAvailableVoucherView> Vouchers);

public enum QualifyReferralStatus
{
    Rewarded,
    QualifiedCapReached,
    Rejected,
    Deferred,
    Skipped
}

public sealed record QualifyReferralOutcome(
    QualifyReferralStatus Status,
    Guid? RewardVoucherId = null,
    string? Reason = null);

public sealed record QualifyReferralsRunSummary(
    int CandidateCount,
    int RewardedCount,
    int CapReachedCount,
    int RejectedCount,
    int DeferredCount,
    int SkippedCount,
    int FailedCount);

public sealed record ListAdminReferrals(
    string? Status,
    int Page = 1,
    int PageSize = 20) : IQuery<AdminReferralPage>;

public sealed record IssueCustomerReferralCode(
    Guid CustomerId) : ICommand<CustomerReferralCodeView>;

public sealed record GetAccountReferral(
    Guid CustomerAccountId) : IQuery<AccountReferralView>;

public sealed record QualifyReferral(
    Guid ReferralId) : ICommand<QualifyReferralOutcome>;

public interface IReferralStore
{
    Task<AdminReferralPage> ListAdminReferralsAsync(string? status, int page, int pageSize, CancellationToken ct);
    Task<Result<CustomerReferralCodeView>> IssueCustomerReferralCodeAsync(Guid customerId, DateTimeOffset nowUtc, CancellationToken ct);
    Task<Result<AccountReferralView>> GetAccountReferralAsync(Guid customerAccountId, DateTimeOffset nowUtc, CancellationToken ct);
    Task<Result<QualifyReferralOutcome>> QualifyReferralAsync(Guid referralId, DateTimeOffset nowUtc, CancellationToken ct);
}
