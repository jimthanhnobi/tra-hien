using System.Data;
using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Marketing;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Marketing;
using TeaPremium.Domain.Orders;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Marketing;

/// <summary>
/// BR-MKT-04 / GAP-P5-03 / GAP-P5-04:
/// Resolves /r/{code}, defends against Open Redirect, ignores bots (0 clicks / 0 DB rows / 0 cookies),
/// enforces marketing.attribution_requires_cookie_consent, and deduplicates (link_id, visitor_id) within 5 minutes
/// under a per-(link, visitor) transaction advisory lock.
/// </summary>
public sealed class EfTrackingLinkClickService(
    AppDbContext db,
    IMarketingAttributionPort attributionPort,
    IClock clock) : ITrackingLinkClickService
{
    public async Task<StoreLinkClickResult> RecordClickAsync(
        string code,
        Guid? visitorId,
        string? userAgent,
        string? referrerHost,
        bool hasCookieConsent,
        CancellationToken ct)
    {
        if (!TrackingLinkRules.IsValidCode(code))
        {
            return new StoreLinkClickResult("/", SetAttribution: false, VisitorId: null, ClickedAt: null);
        }

        var now = clock.UtcNow;
        var nowUtc = now.UtcDateTime;

        var link = await db.Set<TrackingLink>().AsNoTracking()
            .Where(x => x.Code == code)
            .Select(x => new { x.Id, x.TargetPath, x.ExpiresAt })
            .SingleOrDefaultAsync(ct);

        if (link is null
            || (link.ExpiresAt is { } expiresAt && expiresAt <= nowUtc)
            || !TrackingLinkRules.IsSafeInternalRedirectPath(link.TargetPath))
        {
            return new StoreLinkClickResult("/", SetAttribution: false, VisitorId: null, ClickedAt: null);
        }

        if (BotUserAgentDetector.IsBot(userAgent))
        {
            return new StoreLinkClickResult(link.TargetPath, SetAttribution: false, VisitorId: null, ClickedAt: null);
        }

        var requiresConsent = await attributionPort.IsAttributionCookieConsentRequiredAsync(ct);
        if (requiresConsent && !hasCookieConsent)
        {
            return new StoreLinkClickResult(link.TargetPath, SetAttribution: false, VisitorId: null, ClickedAt: null);
        }

        var effectiveVisitorId = visitorId is { } supplied && supplied != Guid.Empty
            ? supplied
            : Guid.NewGuid();
        var sanitizedReferrer = CheckoutUtmData.SanitizeAsciiHost(referrerHost);
        var dedupeCutoffUtc = nowUtc - AttributionCookieData.ClickDedupeWindow;
        var lockKey = ComputeClickLockKey(link.Id, effectiveVisitorId);

        await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock({lockKey})", ct);

        var recentClickExists = await db.Set<LinkClick>().AsNoTracking()
            .AnyAsync(c => c.LinkId == link.Id
                && c.VisitorId == effectiveVisitorId
                && c.ClickedAt >= dedupeCutoffUtc, ct);

        if (!recentClickExists)
        {
            db.Set<LinkClick>().Add(new LinkClick
            {
                Id = Guid.CreateVersion7(),
                LinkId = link.Id,
                VisitorId = effectiveVisitorId,
                ClickedAt = nowUtc,
                ReferrerHost = sanitizedReferrer,
                IsBot = false
            });
            await db.SaveChangesAsync(ct);

            await db.Set<TrackingLink>()
                .Where(x => x.Id == link.Id)
                .ExecuteUpdateAsync(
                    setters => setters.SetProperty(x => x.ClickCount, x => x.ClickCount + 1),
                    ct);
        }

        await tx.CommitAsync(ct);

        return new StoreLinkClickResult(link.TargetPath, SetAttribution: true, effectiveVisitorId, now);
    }

    private static long ComputeClickLockKey(Guid linkId, Guid visitorId)
    {
        Span<byte> payload = stackalloc byte[36];
        // Distinct domain prefix 'M','C','L','K' to avoid lock namespace collision with CRM/Orders/Jobs.
        payload[0] = (byte)'M';
        payload[1] = (byte)'C';
        payload[2] = (byte)'L';
        payload[3] = (byte)'K';
        linkId.TryWriteBytes(payload[4..20]);
        visitorId.TryWriteBytes(payload[20..36]);

        Span<byte> hash = stackalloc byte[32];
        SHA256.HashData(payload, hash);
        return BitConverter.ToInt64(hash[..8]);
    }
}
