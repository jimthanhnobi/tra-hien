using System.Text;
using System.Text.Json;

namespace TeaPremium.Domain.Orders;

/// <summary>
/// BR-MKT-09 / GAP-P302-01: allowlist-only parser for the tp_utm cookie.
/// Accepts only the 4 ASCII attribution keys defined in 04-business-rules.md:277
/// (utm_source, utm_medium, utm_campaign, referrer_host), filtering and bounding values to prevent injection.
/// </summary>
public sealed record CheckoutUtmData(
    string? UtmSource,
    string? UtmMedium,
    string? UtmCampaign,
    string? ReferrerHost)
{
    public const string CookieName = "tp_utm";
    public const int MaxRawCookieLength = 2048;
    public const int MaxValueLength = 100;

    public static CheckoutUtmData Empty { get; } = new(null, null, null, null);

    public bool HasAny =>
        UtmSource is not null
        || UtmMedium is not null
        || UtmCampaign is not null
        || ReferrerHost is not null;

    public string? ToCanonicalJson()
    {
        if (!HasAny)
        {
            return null;
        }

        var map = new Dictionary<string, string>(4, StringComparer.Ordinal);
        if (UtmSource is not null) map["utm_source"] = UtmSource;
        if (UtmMedium is not null) map["utm_medium"] = UtmMedium;
        if (UtmCampaign is not null) map["utm_campaign"] = UtmCampaign;
        if (ReferrerHost is not null) map["referrer_host"] = ReferrerHost;
        return JsonSerializer.Serialize(map);
    }

    /// <summary>
    /// BR-MKT-09 new-customer acquisition_source precedence:
    /// referral &gt; tracking_link.channel &gt; google_ads (UTM) &gt; facebook (UTM) &gt; google_organic &gt; direct.
    /// </summary>
    public string ResolveAcquisitionSource(string? referralCode = null, string? trackingLinkChannel = null)
    {
        if (!string.IsNullOrWhiteSpace(referralCode))
        {
            return OrderAcquisitionSource.Referral;
        }

        if (Marketing.TrackingLinkRules.MapChannelToAcquisitionSource(trackingLinkChannel) is { } linkSource)
        {
            return linkSource;
        }

        if (string.Equals(UtmSource, "google", StringComparison.Ordinal)
            && UtmMedium is "cpc" or "paid")
        {
            return OrderAcquisitionSource.GoogleAds;
        }

        if (string.Equals(UtmSource, "facebook", StringComparison.Ordinal))
        {
            return OrderAcquisitionSource.Facebook;
        }

        if (IsGoogleReferrerHost(ReferrerHost))
        {
            return OrderAcquisitionSource.GoogleOrganic;
        }

        return OrderAcquisitionSource.Direct;
    }

    public static CheckoutUtmData ParseCookie(string? rawCookie)
    {
        if (string.IsNullOrWhiteSpace(rawCookie) || rawCookie.Length > MaxRawCookieLength)
        {
            return Empty;
        }

        var trimmed = rawCookie.Trim();
        var jsonCandidate = trimmed;
        if (!trimmed.StartsWith('{') && trimmed.Contains('%', StringComparison.Ordinal))
        {
            try
            {
                var decoded = Uri.UnescapeDataString(trimmed);
                if (decoded.Length > MaxRawCookieLength)
                {
                    return Empty;
                }

                jsonCandidate = decoded.Trim();
            }
            catch (UriFormatException)
            {
                return Empty;
            }
        }

        if (!jsonCandidate.StartsWith('{') || !jsonCandidate.EndsWith('}'))
        {
            return Empty;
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
                return Empty;
            }

            string? source = null;
            string? medium = null;
            string? campaign = null;
            string? referrerHost = null;

            foreach (var prop in doc.RootElement.EnumerateObject())
            {
                if (prop.Value.ValueKind != JsonValueKind.String)
                {
                    continue;
                }

                switch (prop.Name)
                {
                    case "utm_source":
                        source = SanitizeAsciiToken(prop.Value.GetString());
                        break;
                    case "utm_medium":
                        medium = SanitizeAsciiToken(prop.Value.GetString());
                        break;
                    case "utm_campaign":
                        campaign = SanitizeAsciiToken(prop.Value.GetString());
                        break;
                    case "referrer_host":
                        referrerHost = SanitizeAsciiHost(prop.Value.GetString());
                        break;
                    default:
                        // Strictly drop any non-allowlisted key.
                        break;
                }
            }

            return new CheckoutUtmData(source, medium, campaign, referrerHost);
        }
        catch (JsonException)
        {
            return Empty;
        }
    }

    public static string? SanitizeAsciiToken(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return null;
        }

        var sb = new StringBuilder(Math.Min(raw.Length, MaxValueLength));
        foreach (var ch in raw.Trim())
        {
            if (sb.Length >= MaxValueLength)
            {
                break;
            }

            if (ch is >= 'A' and <= 'Z')
            {
                sb.Append((char)(ch + 32));
            }
            else if (ch is (>= 'a' and <= 'z') or (>= '0' and <= '9') or '-' or '_' or '.')
            {
                sb.Append(ch);
            }
        }

        return sb.Length == 0 ? null : sb.ToString();
    }

    public static string? SanitizeAsciiHost(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return null;
        }

        var trimmed = raw.Trim();
        if (trimmed.Contains("://", StringComparison.Ordinal)
            && Uri.TryCreate(trimmed, UriKind.Absolute, out var uri)
            && !string.IsNullOrEmpty(uri.Host))
        {
            trimmed = uri.Host;
        }

        var sb = new StringBuilder(Math.Min(trimmed.Length, MaxValueLength));
        foreach (var ch in trimmed)
        {
            if (sb.Length >= MaxValueLength)
            {
                break;
            }

            if (ch is >= 'A' and <= 'Z')
            {
                sb.Append((char)(ch + 32));
            }
            else if (ch is (>= 'a' and <= 'z') or (>= '0' and <= '9') or '-' or '.')
            {
                sb.Append(ch);
            }
        }

        var host = sb.ToString().Trim('.');
        return host.Length == 0 ? null : host;
    }

    private static bool IsGoogleReferrerHost(string? host)
    {
        if (string.IsNullOrEmpty(host))
        {
            return false;
        }

        return host is "google.com" or "google.com.vn"
            || host.EndsWith(".google.com", StringComparison.Ordinal)
            || host.EndsWith(".google.com.vn", StringComparison.Ordinal);
    }
}
