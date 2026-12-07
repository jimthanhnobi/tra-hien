using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Marketing.Contracts;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Marketing;

/// <summary>
/// GAP-P5-07 / FR-CRM-03 360° read query for GET /api/v1/admin/customers/{id}/campaigns.
/// Owned by Infrastructure.Marketing to preserve CrmModuleBoundaryRule.
/// </summary>
public sealed class EfCustomerCampaignQueries(AppDbContext db) : ICustomerCampaignQueries
{
    public async Task<CatalogPage<CustomerCampaignHistoryItemView>> ListByCustomerAsync(
        Guid customerId,
        int page,
        int pageSize,
        CancellationToken ct)
    {
        var query =
            from r in db.Set<CampaignRecipient>().AsNoTracking()
            join c in db.Set<Campaign>().AsNoTracking() on r.CampaignId equals c.Id
            join l in db.Set<TrackingLink>().AsNoTracking() on r.TrackingLinkId equals l.Id
            where r.CustomerId == customerId
            select new { r, c, l };

        var total = await query.LongCountAsync(ct);
        if (total == 0)
        {
            return new CatalogPage<CustomerCampaignHistoryItemView>([], page, pageSize, 0L);
        }

        var rows = await query
            .OrderByDescending(x => x.r.SentAt != null)
            .ThenByDescending(x => x.r.SentAt)
            .ThenByDescending(x => x.c.CreatedAt)
            .ThenByDescending(x => x.r.Id)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .Select(x => new
            {
                RecipientId = x.r.Id,
                CampaignId = x.c.Id,
                CampaignCode = x.c.Code,
                CampaignName = x.c.Name,
                x.c.Kind,
                x.c.Channel,
                CampaignStatus = x.c.Status,
                RecipientStatus = x.r.Status,
                TrackingLinkCode = x.l.Code,
                x.l.ClickCount,
                x.r.SentAt,
                x.r.SkipReason
            })
            .ToArrayAsync(ct);

        var items = rows.Select(x => new CustomerCampaignHistoryItemView(
            x.RecipientId,
            x.CampaignId,
            x.CampaignCode,
            x.CampaignName,
            x.Kind,
            x.Channel,
            x.CampaignStatus,
            x.RecipientStatus,
            x.TrackingLinkCode,
            x.ClickCount,
            x.SentAt is { } sent ? new DateTimeOffset(DateTime.SpecifyKind(sent, DateTimeKind.Utc)) : null,
            x.SkipReason)).ToArray();

        return new CatalogPage<CustomerCampaignHistoryItemView>(items, page, pageSize, total);
    }
}
