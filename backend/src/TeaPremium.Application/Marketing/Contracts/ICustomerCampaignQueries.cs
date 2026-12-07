using TeaPremium.Application.Catalog;

namespace TeaPremium.Application.Marketing.Contracts;

/// <summary>
/// GAP-P5-07 / FR-CRM-03 360° customer campaign history view returned by GET /api/v1/admin/customers/{id}/campaigns.
/// </summary>
public sealed record CustomerCampaignHistoryItemView(
    Guid RecipientId,
    Guid CampaignId,
    string CampaignCode,
    string CampaignName,
    string Kind,
    string Channel,
    string CampaignStatus,
    string RecipientStatus,
    string TrackingLinkCode,
    int ClickCount,
    DateTimeOffset? SentAt,
    string? SkipReason);

public interface ICustomerCampaignQueries
{
    Task<CatalogPage<CustomerCampaignHistoryItemView>> ListByCustomerAsync(
        Guid customerId,
        int page,
        int pageSize,
        CancellationToken ct);
}
