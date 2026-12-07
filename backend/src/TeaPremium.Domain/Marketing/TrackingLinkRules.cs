using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using TeaPremium.Domain.Orders;

namespace TeaPremium.Domain.Marketing;

/// <summary>
/// BR-MKT-02 / BR-MKT-04 / BR-MKT-09 / GAP-P5-03 / GAP-P5-04:
/// Validation, Open Redirect defense, channel mapping, bot detection, and cookie parsers for tracking links.
/// </summary>
public static partial class TrackingLinkRules
{
    public const int DefaultCodeLength = 8;
    public const int MinCodeLength = 6;
    public const int MaxCodeLength = 12;
    public const int MaxTargetPathLength = 500;
    public const int MaxLabelLength = 160;
    public const int MaxUserAgentLength = 512;

    public const string AttributionRequiresCookieConsentKey = "marketing.attribution_requires_cookie_consent";

    private const string Base62Alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

    public static readonly IReadOnlySet<string> AllowedChannels = new HashSet<string>(StringComparer.Ordinal)
    {
        "zalo_personal",
        "zalo_oa",
        "facebook",
        "google_ads",
        "sms",
        "email",
        "offline",
        "other"
    };

    public static bool IsValidCode(string? code)
        => !string.IsNullOrEmpty(code) && CodePattern().IsMatch(code);

    public static bool IsValidChannel(string? channel)
        => channel is not null && AllowedChannels.Contains(channel);

    /// <summary>
    /// Three-layer Open Redirect defense (BR-MKT-04 / GAP-P5-04):
    /// Matches DB CHECK (target_path ~ '^/[^/]' OR target_path = '/') plus rejects backslashes,
    /// control chars, whitespace, and dot-segment traversal.
    /// </summary>
    public static bool IsSafeInternalRedirectPath(string? targetPath)
    {
        if (string.IsNullOrEmpty(targetPath) || targetPath.Length > MaxTargetPathLength)
        {
            return false;
        }

        if (targetPath[0] != '/')
        {
            return false;
        }

        if (targetPath.Length >= 2 && targetPath[1] == '/')
        {
            return false;
        }

        foreach (var ch in targetPath)
        {
            if (ch == '\\' || char.IsControl(ch) || char.IsWhiteSpace(ch))
            {
                return false;
            }
        }

        var pathOnly = targetPath;
        var delimiterIdx = pathOnly.IndexOfAny(['?', '#']);
        if (delimiterIdx >= 0)
        {
            pathOnly = pathOnly[..delimiterIdx];
        }

        if (pathOnly.Length == 0 || pathOnly[0] != '/')
        {
            return false;
        }

        if (pathOnly.Length >= 2 && pathOnly[1] == '/')
        {
            return false;
        }

        foreach (var segment in pathOnly.Split('/', StringSplitOptions.RemoveEmptyEntries))
        {
            if (segment is "." or "..")
            {
                return false;
            }
        }

        return true;
    }

    public static string GenerateCode(int length = DefaultCodeLength)
    {
        if (length is < MinCodeLength or > MaxCodeLength)
        {
            throw new ArgumentOutOfRangeException(nameof(length));
        }

        return RandomNumberGenerator.GetString(Base62Alphabet, length);
    }

    /// <summary>
    /// BR-MKT-09: maps tracking link channel to crm.customers.acquisition_source / sales.orders.acquisition_source enum.
    /// </summary>
    public static string? MapChannelToAcquisitionSource(string? channel) => channel switch
    {
        "zalo_personal" => OrderAcquisitionSource.ZaloPersonal,
        "zalo_oa" => OrderAcquisitionSource.ZaloOa,
        "facebook" => OrderAcquisitionSource.Facebook,
        "google_ads" => OrderAcquisitionSource.GoogleAds,
        "offline" => OrderAcquisitionSource.Offline,
        "other" or "sms" or "email" => OrderAcquisitionSource.Other,
        _ => null
    };

    [GeneratedRegex("^[A-Za-z0-9]{6,12}$", RegexOptions.CultureInvariant)]
    private static partial Regex CodePattern();
}

public static partial class BotUserAgentDetector
{
    public static bool IsBot(string? userAgent)
    {
        if (string.IsNullOrWhiteSpace(userAgent))
        {
            return false;
        }

        var bounded = userAgent.Length > TrackingLinkRules.MaxUserAgentLength
            ? userAgent[..TrackingLinkRules.MaxUserAgentLength]
            : userAgent;

        if (BotPattern().IsMatch(bounded))
        {
            return true;
        }

        // Narrow Zalo preview/bot detection so real Zalo mobile in-app WebView users are NOT dropped:
        // explicit Zalo preview/bot UAs match BotPattern() above; a bare Zalo UA without any
        // real browser/WebView/device tokens is treated as a link-preview crawler.
        if (bounded.Contains("zalo", StringComparison.OrdinalIgnoreCase)
            && !HumanBrowserTokenPattern().IsMatch(bounded))
        {
            return true;
        }

        return false;
    }

    [GeneratedRegex(
        @"googlebot|bingbot|bingpreview|slurp|duckduckbot|baiduspider|yandex|applebot|facebookexternalhit|facebot|zalopreview|zalobot|zalocrawler|linkpreview|telegrambot|whatsapp|twitterbot|linkedinbot|slackbot|discordbot|pinterest|semrush|ahrefs|mj12bot|dotbot|petalbot|bytespider|googleother|google-inspectiontool|lighthouse|headlesschrome|phantomjs|puppeteer|playwright|curl/|wget/|python-requests|python-urllib|httpx/|aiohttp|go-http-client|apache-httpclient|okhttp|axios/|node-fetch|undici|postmanruntime|insomnia|crawler|spider|scraper|\bbot\b",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex BotPattern();

    [GeneratedRegex(
        @"applewebkit|mobile|zalotheme|android|iphone|ipad|chrome|safari|firefox|gecko|edg/",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex HumanBrowserTokenPattern();
}

public sealed record AttributionCookieData(string LinkCode, DateTimeOffset ClickedAt)
{
    public const string AttrCookieName = "tp_attr";
    public const string VisitorCookieName = "tp_vid";
    public const string ConsentCookieName = "tp_consent";
    public const int MaxRawCookieLength = 512;

    public static readonly TimeSpan AttributionWindow = TimeSpan.FromDays(30);
    public static readonly TimeSpan ClickDedupeWindow = TimeSpan.FromMinutes(5);
    private static readonly TimeSpan MaxFutureClockSkew = TimeSpan.FromMinutes(5);

    public static AttributionCookieData? ParseAttrCookie(string? rawCookie, DateTimeOffset nowUtc)
    {
        var jsonCandidate = UnwrapCookieJson(rawCookie);
        if (jsonCandidate is null)
        {
            return null;
        }

        try
        {
            using var doc = JsonDocument.Parse(jsonCandidate, new JsonDocumentOptions
            {
                AllowTrailingCommas = false,
                CommentHandling = JsonCommentHandling.Disallow,
                MaxDepth = 4
            });

            if (doc.RootElement.ValueKind != JsonValueKind.Object)
            {
                return null;
            }

            string? linkCode = null;
            DateTimeOffset? clickedAt = null;

            foreach (var prop in doc.RootElement.EnumerateObject())
            {
                if (prop.Value.ValueKind != JsonValueKind.String)
                {
                    continue;
                }

                switch (prop.Name)
                {
                    case "link_code":
                        linkCode = prop.Value.GetString()?.Trim();
                        break;
                    case "clicked_at":
                        if (DateTimeOffset.TryParse(
                                prop.Value.GetString(),
                                CultureInfo.InvariantCulture,
                                DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal,
                                out var parsed))
                        {
                            clickedAt = parsed;
                        }
                        break;
                }
            }

            if (!TrackingLinkRules.IsValidCode(linkCode) || clickedAt is not { } clicked)
            {
                return null;
            }

            if (clicked > nowUtc + MaxFutureClockSkew || nowUtc - clicked > AttributionWindow)
            {
                return null;
            }

            return new AttributionCookieData(linkCode!, clicked);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    /// <summary>
    /// Fail-closed parser mirroring apps/store/src/lib/analytics/consent.ts:
    /// requires {"v":1,"analytics":true}; anything else returns false.
    /// </summary>
    public static bool IsCookieConsentGranted(string? rawConsentCookie)
    {
        var jsonCandidate = UnwrapCookieJson(rawConsentCookie);
        if (jsonCandidate is null)
        {
            return false;
        }

        try
        {
            using var doc = JsonDocument.Parse(jsonCandidate, new JsonDocumentOptions
            {
                AllowTrailingCommas = false,
                CommentHandling = JsonCommentHandling.Disallow,
                MaxDepth = 4
            });

            if (doc.RootElement.ValueKind != JsonValueKind.Object)
            {
                return false;
            }

            if (!doc.RootElement.TryGetProperty("v", out var versionEl)
                || versionEl.ValueKind != JsonValueKind.Number
                || !versionEl.TryGetInt32(out var version)
                || version != 1)
            {
                return false;
            }

            return doc.RootElement.TryGetProperty("analytics", out var analyticsEl)
                && analyticsEl.ValueKind == JsonValueKind.True;
        }
        catch (JsonException)
        {
            return false;
        }
    }

    private static string? UnwrapCookieJson(string? rawCookie)
    {
        if (string.IsNullOrWhiteSpace(rawCookie) || rawCookie.Length > MaxRawCookieLength)
        {
            return null;
        }

        var candidate = rawCookie.Trim();
        if (!candidate.StartsWith('{') && candidate.Contains('%', StringComparison.Ordinal))
        {
            try
            {
                var decoded = Uri.UnescapeDataString(candidate);
                if (decoded.Length > MaxRawCookieLength)
                {
                    return null;
                }

                candidate = decoded.Trim();
            }
            catch (UriFormatException)
            {
                return null;
            }
        }

        return candidate.StartsWith('{') && candidate.EndsWith('}') ? candidate : null;
    }
}
