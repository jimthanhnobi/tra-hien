using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Marketing;
using TeaPremium.Domain.Marketing;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Marketing;

public sealed class EfMarketingAttributionPort(AppDbContext db) : IMarketingAttributionPort
{
    public async Task<bool> IsAttributionCookieConsentRequiredAsync(CancellationToken ct)
    {
        var raw = await db.Settings.AsNoTracking()
            .Where(s => s.Key == TrackingLinkRules.AttributionRequiresCookieConsentKey)
            .Select(s => s.Value)
            .SingleOrDefaultAsync(ct);

        if (string.IsNullOrWhiteSpace(raw))
        {
            return false;
        }

        try
        {
            using var doc = JsonDocument.Parse(raw);
            return doc.RootElement.ValueKind == JsonValueKind.True;
        }
        catch (JsonException)
        {
            return false;
        }
    }

    public async Task<ResolvedTrackingLinkAttribution?> ResolveTrackingLinkAsync(string code, CancellationToken ct)
    {
        if (!TrackingLinkRules.IsValidCode(code))
        {
            return null;
        }

        var row = await db.Set<TrackingLink>().AsNoTracking()
            .Where(l => l.Code == code)
            .Select(l => new { l.Id, l.CampaignId, l.Channel })
            .SingleOrDefaultAsync(ct);

        return row is null
            ? null
            : new ResolvedTrackingLinkAttribution(row.Id, row.CampaignId, row.Channel);
    }
}
