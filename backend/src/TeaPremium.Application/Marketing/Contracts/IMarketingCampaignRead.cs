namespace TeaPremium.Application.Marketing.Contracts;

/// <summary>
/// Cross-module read contract (Finance -> Marketing) for GAP-P5-06 finance.expenses.campaign_id validation.
/// </summary>
public sealed record MarketingCampaignSummary(
    Guid Id,
    string Code,
    string Name,
    string Channel,
    string Status);

public interface IMarketingCampaignRead
{
    Task<MarketingCampaignSummary?> FindSummaryByIdAsync(Guid campaignId, CancellationToken ct);
}
