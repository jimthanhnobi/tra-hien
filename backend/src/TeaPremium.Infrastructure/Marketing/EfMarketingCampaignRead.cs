using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Marketing.Contracts;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Marketing;

/// <summary>
/// Cross-module read port (Finance -> Marketing) for GAP-P5-06 expenses.campaignId validation.
/// </summary>
public sealed class EfMarketingCampaignRead(AppDbContext db) : IMarketingCampaignRead
{
    public async Task<MarketingCampaignSummary?> FindSummaryByIdAsync(Guid campaignId, CancellationToken ct)
    {
        var row = await db.Set<Campaign>().AsNoTracking()
            .Where(c => c.Id == campaignId)
            .Select(c => new { c.Id, c.Code, c.Name, c.Channel, c.Status })
            .SingleOrDefaultAsync(ct);

        return row is null
            ? null
            : new MarketingCampaignSummary(row.Id, row.Code, row.Name, row.Channel, row.Status);
    }
}
