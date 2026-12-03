using System.Text.Json;
using TeaPremium.Application.Results;
using TeaPremium.Application.UseCases;

namespace TeaPremium.Application.Settings;

public sealed record PublicSiteSettings(string? Name, string? Hotline, string? ZaloUrl, string? FacebookUrl,
    string? Address, string? OpeningHours, Guid? LogoAssetId, Guid? FaviconAssetId, Guid? DefaultOgAssetId);

public sealed record PublicSettings(PublicSiteSettings Site, string[] PaymentMethodsEnabled,
    long ShippingFlatFeeVnd, long? ShippingFreeThresholdVnd);

public sealed record GetPublicSettings : IQuery<PublicSettings>;

public sealed class GetPublicSettingsHandler(ISettingsStore store) : IQueryHandler<GetPublicSettings, PublicSettings>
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

    private static readonly string[] PublicKeys =
    [
        Name, Hotline, ZaloUrl, FacebookUrl, Address, OpeningHours, LogoAsset, FaviconAsset, DefaultOgAsset,
        PaymentMethods, FlatFee, FreeThreshold
    ];

    public async Task<Result<PublicSettings>> Handle(GetPublicSettings query, CancellationToken cancellationToken)
    {
        var values = await store.ReadKeysAsync(PublicKeys, cancellationToken);
        T? Read<T>(string key)
        {
            var json = values.GetValueOrDefault(key) ?? SettingsCatalog.Defaults.GetValueOrDefault(key);
            return json is null ? default : JsonSerializer.Deserialize<T>(json);
        }

        var site = new PublicSiteSettings(Read<string>(Name), Read<string>(Hotline), Read<string>(ZaloUrl),
            Read<string>(FacebookUrl), Read<string>(Address), Read<string>(OpeningHours), Read<Guid?>(LogoAsset),
            Read<Guid?>(FaviconAsset), Read<Guid?>(DefaultOgAsset));
        return Result.Success(new PublicSettings(site, Read<string[]>(PaymentMethods)!, Read<long>(FlatFee), Read<long?>(FreeThreshold)));
    }
}
