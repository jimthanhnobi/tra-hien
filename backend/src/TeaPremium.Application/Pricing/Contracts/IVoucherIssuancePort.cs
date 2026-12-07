using TeaPremium.Domain.Marketing;

namespace TeaPremium.Application.Pricing.Contracts;

public sealed record IssuedRewardVoucher(
    Guid VoucherId,
    string Code,
    string DiscountType,
    long DiscountValue,
    long? MaxDiscountVnd,
    long MinOrderVnd,
    DateTimeOffset StartsAt,
    DateTimeOffset EndsAt);

public sealed record AccountAvailableVoucherView(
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
    int UsedCount,
    int PerCustomerLimit,
    int CustomerUsedCount,
    string Status,
    bool IsUsable);

/// <summary>
/// P5-05 / GAP-P5-09:
/// Cross-module port owned by Pricing so Marketing (QualifyReferrals, Account Referral)
/// never touches pricing.vouchers / pricing.voucher_redemptions directly.
/// </summary>
public interface IVoucherIssuancePort
{
    Task<IssuedRewardVoucher> IssueReferralRewardVoucherAsync(
        Guid referrerCustomerId,
        ReferralRewardVoucherConfig config,
        DateTimeOffset issuedAtUtc,
        CancellationToken ct);

    Task<IReadOnlyList<AccountAvailableVoucherView>> ListCustomerVouchersAsync(
        Guid customerId,
        DateTimeOffset nowUtc,
        CancellationToken ct);

    Task<IReadOnlyDictionary<Guid, string>> ResolveVoucherCodesAsync(
        IReadOnlyCollection<Guid> voucherIds,
        CancellationToken ct);
}
