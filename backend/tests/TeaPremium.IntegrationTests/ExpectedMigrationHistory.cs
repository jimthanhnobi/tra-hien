using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.IntegrationTests;

internal static class ExpectedMigrationHistory
{
    internal const string Content = "202612030757_P3_07_Content";
    internal const string LandingPages = "202612050430_P3_14_LandingPages";
    internal const string WebVitalsSamples = "202612060400_P3_16_WebVitalsSamples";
    internal const string NotFoundLogs = "202612061200_P3_17_NotFoundLogs";
    internal const string MarketingFoundation = "202612071000_P5_01_MarketingFoundation";
    internal const string ProductReviews = "202612081000_P5_07_ProductReviews";
    internal const string StockCostAndLoss = "202612241159_StockCostAndLoss";
    internal const string NamedProductSku = "202612241300_P1_05_NamedProductSku";
    internal const string CnyPurchasePrices = "202612250421_P1_09_CnyPurchasePrices";

    internal static IReadOnlyList<string> Baseline { get; } =
    [
        "202611161624_InitialPlatform",
        "202611170919_StaffIam",
        "202611180001_SettingsAdministrativeData",
        CatalogInventoryFixture.P0,
        CatalogInventoryFixture.P101,
        CrmSalesFinanceFixture.P1Head,
        CrmSalesFinanceFixture.P201Head,
        CrmSalesFinanceFixture.P205Head,
        CrmSalesFinanceFixture.P207Head
    ];

    // Frozen historical milestones through yuan purchase prices. Future migrations may only append after this prefix.
    internal static IReadOnlyList<string> UpToContent { get; } = [.. Baseline, Content];
    internal static IReadOnlyList<string> UpToLandingPages { get; } = [.. UpToContent, LandingPages];
    internal static IReadOnlyList<string> UpToWebVitalsSamples { get; } = [.. UpToLandingPages, WebVitalsSamples];
    internal static IReadOnlyList<string> UpToNotFoundLogs { get; } = [.. UpToWebVitalsSamples, NotFoundLogs];
    internal static IReadOnlyList<string> UpToMarketingFoundation { get; } = [.. UpToNotFoundLogs, MarketingFoundation];
    internal static IReadOnlyList<string> UpToProductReviews { get; } = [.. UpToMarketingFoundation, ProductReviews];
    internal static IReadOnlyList<string> UpToStockCostAndLoss { get; } = [.. UpToProductReviews, StockCostAndLoss];
    internal static IReadOnlyList<string> UpToNamedProductSku { get; } = [.. UpToStockCostAndLoss, NamedProductSku];
    internal static IReadOnlyList<string> UpToCnyPurchasePrices { get; } = [.. UpToNamedProductSku, CnyPurchasePrices];
    internal static IReadOnlyList<string> FrozenMilestones => UpToCnyPurchasePrices;

    private static readonly Lazy<IReadOnlyList<string>> AllDefinedLazy = new(() =>
    {
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseNpgsql("Host=127.0.0.1;Port=1;Database=design_only;Username=fixture")
            .Options;
        using var db = new AppDbContext(options);
        var defined = db.GetService<IMigrationsAssembly>().Migrations.Keys.Order(StringComparer.Ordinal).ToArray();
        AssertDefinedPrefix(defined);
        return defined;
    });

    internal static IReadOnlyList<string> Latest => AllDefinedLazy.Value;

    internal static void AssertDefinedPrefix(IReadOnlyList<string> defined)
    {
        Assert.True(defined.Count >= FrozenMilestones.Count,
            $"Defined migrations ({defined.Count}) cannot shrink below frozen milestones ({FrozenMilestones.Count}).");
        for (var i = 0; i < FrozenMilestones.Count; i++)
            Assert.Equal(FrozenMilestones[i], defined[i]);
    }

    internal const string HistorySql =
        "SELECT string_agg(\"MigrationId\", ',' ORDER BY \"MigrationId\") FROM public.\"__EFMigrationsHistory\"";
}
