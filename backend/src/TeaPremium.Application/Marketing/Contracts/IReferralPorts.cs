using TeaPremium.Application.Results;
using TeaPremium.Domain.Marketing;

namespace TeaPremium.Application.Marketing.Contracts;

public sealed record ResolvedReferralCode(
    Guid ReferrerCustomerId,
    string Code,
    bool IsActive,
    string? ReferrerPhoneE164,
    bool ReferrerUnavailable);

/// <summary>
/// BR-MKT-05 / GAP-P5-09:
/// Cross-module port owned by Marketing for Checkout Quote &amp; PlaceOrder referral evaluation and recording.
/// </summary>
public interface IReferralCheckoutPort
{
    Task<ReferralSettingsSnapshot> GetReferralSettingsAsync(CancellationToken ct);

    Task<ResolvedReferralCode?> LookupReferralCodeAsync(string normalizedCode, CancellationToken ct);

    Task<bool> HasExistingReferralForRefereeAsync(Guid refereeCustomerId, CancellationToken ct);

    Task<Result<Guid>> RecordPendingReferralAsync(
        Guid referrerCustomerId,
        Guid refereeCustomerId,
        Guid firstOrderId,
        long welcomeDiscountVnd,
        DateTimeOffset createdAt,
        CancellationToken ct);
}

/// <summary>
/// BR-MKT-07 / GAP-P5-09:
/// Cross-module port owned by Marketing so Orders can synchronously reject a pending referral
/// in the same transaction when the first order is cancelled or fails delivery.
/// </summary>
public interface IReferralOrderRejectionPort
{
    /// <summary>Returns whether a referral was still open and is now rejected.</summary>
    Task<bool> RejectPendingReferralForOrderAsync(Guid orderId, string rejectReason, CancellationToken ct);
}
