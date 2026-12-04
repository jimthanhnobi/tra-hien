namespace TeaPremium.IntegrationTests;

internal static class ExpectedMigrationHistory
{
    internal const string Content = "202612030757_P3_07_Content";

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

    internal static IReadOnlyList<string> Latest { get; } = [.. Baseline, Content];

    internal const string HistorySql =
        "SELECT string_agg(\"MigrationId\", ',' ORDER BY \"MigrationId\") FROM public.\"__EFMigrationsHistory\"";
}
