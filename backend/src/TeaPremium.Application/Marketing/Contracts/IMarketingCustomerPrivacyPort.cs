namespace TeaPremium.Application.Marketing.Contracts;

/// <summary>
/// GAP-P5-07 / G17 cross-module contract owned by Marketing for CRM customer merge (A <- B).
/// Strictly respects CrmModuleBoundaryRule so Infrastructure.Crm never references marketing.* entities.
/// </summary>
public sealed record MarketingCustomerMergeResult(
    int MovedRecipientsCount,
    int DeduplicatedRecipientsCount,
    int MovedTrackingLinksCount,
    bool ReferralCodeTransferred);

public interface IMarketingCustomerPrivacyPort
{
    Task<MarketingCustomerMergeResult> MergeCustomerMarketingAsync(
        Guid sourceCustomerId,
        Guid targetCustomerId,
        CancellationToken ct);
}
