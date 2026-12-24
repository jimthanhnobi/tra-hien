using System.Text.Json;
using TeaPremium.Application.Crm;
using TeaPremium.Application.Media;
using TeaPremium.Application.Results;
using TeaPremium.Application.UseCases;

namespace TeaPremium.Application.Settings;

public sealed record PublicDaysRange(int Min, int Max);

public sealed record PublicSeoSettings(
    string? BrandName,
    string? Ga4MeasurementId,
    PublicDaysRange HandlingDays,
    PublicDaysRange TransitDays,
    int SoldUniqueKeepDays,
    bool SiteIndexable);

public sealed record PublicSiteSettings(string? Name, string? Hotline, string? ZaloUrl, string? FacebookUrl,
    string? Address, string? OpeningHours, Guid? LogoAssetId, Guid? FaviconAssetId, Guid? DefaultOgAssetId,
    string? LogoUrl = null, string? DefaultOgUrl = null);

public sealed record PublicMarketingSettings(bool AttributionRequiresCookieConsent);

public sealed record PublicSettings(PublicSiteSettings Site, string[] PaymentMethodsEnabled,
    long ShippingFlatFeeVnd, long? ShippingFreeThresholdVnd, PublicSeoSettings Seo, int ReturnsWindowDays,
    PublicMarketingSettings Marketing, bool GoogleLoginEnabled);

public sealed record GetPublicSettings : IQuery<PublicSettings>;

public sealed class GetPublicSettingsHandler(ISettingsStore store, IPublicImageAssets media,
    IGoogleOAuthProvider google)
    : IQueryHandler<GetPublicSettings, PublicSettings>
{
    private const string Name = "site.name";
    private const string Hotline = "site.hotline";
    private const string ZaloUrl = "site.zalo_url";
    private const string FacebookUrl = "site.facebook_url";
    private const string Address = "site.address";
    private const string OpeningHours = "site.opening_hours";
    private const string LogoAsset = "site.logo_asset_id";
    private const string FaviconAsset = "site.favicon_asset_id";
    private const string DefaultOgAsset = "site.default_og_asset_id";
    private const string PaymentMethods = "payment.methods_enabled";
    private const string FlatFee = "shipping.flat_fee_vnd";
    private const string FreeThreshold = "shipping.free_threshold_vnd";
    private const string ReturnsWindow = "returns.window_days";
    private const string SeoBrandName = "seo.brand_name";
    private const string SeoAnalytics = "seo.analytics";
    private const string SeoHandlingDays = "seo.handling_days";
    private const string SeoTransitDays = "seo.transit_days";
    private const string SeoSoldUniqueKeepDays = "seo.sold_unique_keep_days";
    private const string AttributionRequiresCookieConsent = "marketing.attribution_requires_cookie_consent";

    private static readonly string[] PublicKeys =
    [
        Name, Hotline, ZaloUrl, FacebookUrl, Address, OpeningHours, LogoAsset, FaviconAsset, DefaultOgAsset,
        PaymentMethods, FlatFee, FreeThreshold, ReturnsWindow,
        SeoBrandName, SeoAnalytics, SeoHandlingDays, SeoTransitDays, SeoSoldUniqueKeepDays,
        AttributionRequiresCookieConsent
    ];

    public async Task<Result<PublicSettings>> Handle(GetPublicSettings query, CancellationToken cancellationToken)
    {
        var values = await store.ReadKeysAsync(PublicKeys, cancellationToken);
        T? Read<T>(string key)
        {
            var json = values.GetValueOrDefault(key) ?? SettingsCatalog.Defaults.GetValueOrDefault(key);
            return json is null ? default : JsonSerializer.Deserialize<T>(json);
        }

        PublicDaysRange ReadRange(string key, int defaultMin, int defaultMax)
        {
            var json = values.GetValueOrDefault(key) ?? SettingsCatalog.Defaults.GetValueOrDefault(key);
            if (json is null) return new(defaultMin, defaultMax);
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.ValueKind == JsonValueKind.Object
                && doc.RootElement.TryGetProperty("min", out var minEl) && minEl.TryGetInt32(out var min)
                && doc.RootElement.TryGetProperty("max", out var maxEl) && maxEl.TryGetInt32(out var max))
            {
                return new(min, max);
            }
            return new(defaultMin, defaultMax);
        }

        string? ReadGa4()
        {
            var json = values.GetValueOrDefault(SeoAnalytics);
            if (json is null) return null;
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.ValueKind == JsonValueKind.Object
                && doc.RootElement.TryGetProperty("ga4_measurement_id", out var idEl)
                && idEl.ValueKind == JsonValueKind.String
                && !string.IsNullOrWhiteSpace(idEl.GetString()))
            {
                return idEl.GetString()!.Trim();
            }
            return null;
        }

        var logoAssetId = Read<Guid?>(LogoAsset);
        var defaultOgAssetId = Read<Guid?>(DefaultOgAsset);
        var logoUrl = logoAssetId is { } logoId ? await media.UrlAsync(logoId, cancellationToken) : null;
        var defaultOgUrl = defaultOgAssetId is { } ogId ? await media.UrlAsync(ogId, cancellationToken) : null;

        var site = new PublicSiteSettings(Read<string>(Name), Read<string>(Hotline), Read<string>(ZaloUrl),
            Read<string>(FacebookUrl), Read<string>(Address), Read<string>(OpeningHours), logoAssetId,
            Read<Guid?>(FaviconAsset), defaultOgAssetId, logoUrl, defaultOgUrl);

        var brandName = Read<string>(SeoBrandName);
        var seo = new PublicSeoSettings(
            string.IsNullOrWhiteSpace(brandName) ? null : brandName.Trim(),
            ReadGa4(),
            ReadRange(SeoHandlingDays, 0, 1),
            ReadRange(SeoTransitDays, 1, 5),
            Read<int>(SeoSoldUniqueKeepDays),
            store.IsSiteIndexable);

        var marketing = new PublicMarketingSettings(Read<bool>(AttributionRequiresCookieConsent));

        return Result.Success(new PublicSettings(
            site,
            Read<string[]>(PaymentMethods)!,
            Read<long>(FlatFee),
            Read<long?>(FreeThreshold),
            seo,
            Read<int>(ReturnsWindow),
            marketing,
            google.IsConfigured));
    }
}
