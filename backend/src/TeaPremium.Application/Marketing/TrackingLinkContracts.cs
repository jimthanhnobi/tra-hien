using TeaPremium.Application.Results;
using TeaPremium.Domain.Marketing;
using TeaPremium.Domain.Orders;

namespace TeaPremium.Application.Marketing;

/// <summary>
/// Cross-module attribution read contract (Orders Checkout -&gt; Marketing).
/// </summary>
public sealed record ResolvedTrackingLinkAttribution(
    Guid TrackingLinkId,
    Guid? CampaignId,
    string? Channel);

public interface IMarketingAttributionPort
{
    Task<bool> IsAttributionCookieConsentRequiredAsync(CancellationToken ct);

    Task<ResolvedTrackingLinkAttribution?> ResolveTrackingLinkAsync(string code, CancellationToken ct);
}

/// <summary>The raw attribution cookies of a request, untrusted until <see cref="VisitAttribution"/> resolves them.</summary>
public sealed record AttributionCookies(string? Utm = null, string? Attr = null, string? Consent = null);

/// <summary>BR-MKT-09: where this visit came from. One reading for web orders and for account registration.</summary>
public sealed record VisitAttribution(CheckoutUtmData Utm, ResolvedTrackingLinkAttribution? Link)
{
    public static async Task<VisitAttribution> ResolveAsync(
        IMarketingAttributionPort port,
        AttributionCookies cookies,
        DateTimeOffset nowUtc,
        CancellationToken ct)
    {
        if (await port.IsAttributionCookieConsentRequiredAsync(ct)
            && !AttributionCookieData.IsCookieConsentGranted(cookies.Consent))
        {
            return new VisitAttribution(CheckoutUtmData.Empty, null);
        }

        var link = AttributionCookieData.ParseAttrCookie(cookies.Attr, nowUtc) is { } attr
            ? await port.ResolveTrackingLinkAsync(attr.LinkCode, ct)
            : null;
        return new VisitAttribution(CheckoutUtmData.ParseCookie(cookies.Utm), link);
    }

    public string AcquisitionSource(string? referralCode = null) =>
        Utm.ResolveAcquisitionSource(referralCode, Link?.Channel);
}

public sealed record TrackingLinkView(
    Guid Id,
    string Code,
    string TargetPath,
    Guid? CampaignId,
    string? Channel,
    string? Label,
    int ClickCount,
    DateTimeOffset CreatedAt,
    DateTimeOffset? ExpiresAt,
    bool IsExpired);

public sealed record TrackingLinkPage(
    IReadOnlyList<TrackingLinkView> Items,
    int Page,
    int PageSize,
    int TotalItems);

public sealed record StoreLinkClickResult(
    string TargetPath,
    bool SetAttribution,
    Guid? VisitorId,
    DateTimeOffset? ClickedAt);

public interface ITrackingLinkStore
{
    Task<TrackingLinkPage> ListAsync(
        string? channel,
        bool includeExpired,
        int page,
        int pageSize,
        DateTimeOffset nowUtc,
        CancellationToken ct);

    Task<TrackingLinkView?> GetByIdAsync(Guid id, DateTimeOffset nowUtc, CancellationToken ct);

    Task<Result<TrackingLinkView>> CreateAsync(
        string? requestedCode,
        string targetPath,
        string? channel,
        string? label,
        DateTimeOffset? expiresAt,
        Guid actorId,
        DateTimeOffset nowUtc,
        CancellationToken ct);

    Task<Result<TrackingLinkView>> UpdateAsync(
        Guid id,
        string? targetPath,
        bool hasChannel,
        string? channel,
        bool hasLabel,
        string? label,
        bool hasExpiresAt,
        DateTimeOffset? expiresAt,
        DateTimeOffset nowUtc,
        CancellationToken ct);

    Task<Result<bool>> DeleteAsync(Guid id, CancellationToken ct);
}

public interface ITrackingLinkClickService
{
    Task<StoreLinkClickResult> RecordClickAsync(
        string code,
        Guid? visitorId,
        string? userAgent,
        string? referrerHost,
        bool hasCookieConsent,
        CancellationToken ct);
}
