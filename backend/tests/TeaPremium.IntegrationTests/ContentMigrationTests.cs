using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace TeaPremium.IntegrationTests;

public sealed class ContentMigrationTests(CatalogInventoryFixture fixture) : IClassFixture<CatalogInventoryFixture>
{
    internal static IReadOnlyList<string> AddedTables { get; } =
        ["article_categories", "articles", "article_links", "authors", "pages"];
    [Fact]
    public async Task P307MigrationAddsFiveOwnedTablesAndReappliesWithoutChangingRedirects()
    {
        const string baseline = CrmSalesFinanceFixture.P207Head;
        var owner = await fixture.DatabaseAsync(target: baseline);
        var runtime = DatabaseProvisioning.Login(owner, "tp_app");
        var backup = DatabaseProvisioning.Login(owner, "tp_readonly");
        await using var db = CatalogInventoryFixture.Context(owner);
        Assert.False(db.Database.HasPendingModelChanges());
        Assert.Equal(ExpectedMigrationHistory.UpToContent, db.Database.GetMigrations().Take(ExpectedMigrationHistory.UpToContent.Count).ToArray());
        Assert.Equal(ExpectedMigrationHistory.Baseline, await db.Database.GetAppliedMigrationsAsync());
        Assert.Equal(["redirects"], await ContentTablesAsync(owner));
        var baselineGrantsAndOwners = await BaselineGrantsAndOwnersAsync(owner);
        var migrator = db.GetService<IMigrator>();
        await CatalogInventoryFixture.ExecuteAsync(runtime,
            "INSERT INTO content.redirects(source_path,target_path) VALUES ('/fixture-old','/kien-thuc')");
        var latestTables = AddedTables.Append("redirects").Order(StringComparer.Ordinal).ToArray();
        await migrator.MigrateAsync(ExpectedMigrationHistory.Content);
        Assert.Equal(ExpectedMigrationHistory.UpToContent, await db.Database.GetAppliedMigrationsAsync());
        Assert.Equal(latestTables, await ContentTablesAsync(owner));
        Assert.Equal(baselineGrantsAndOwners, await BaselineGrantsAndOwnersAsync(owner));

        await migrator.MigrateAsync(baseline);
        Assert.Equal(ExpectedMigrationHistory.Baseline, await db.Database.GetAppliedMigrationsAsync());
        Assert.Equal(["redirects"], await ContentTablesAsync(owner));
        Assert.Equal(baselineGrantsAndOwners, await BaselineGrantsAndOwnersAsync(owner));
        Assert.Equal("/kien-thuc", await CatalogInventoryFixture.ScalarAsync<string>(runtime,
            "SELECT target_path FROM content.redirects WHERE source_path='/fixture-old'"));

        var sql = migrator.GenerateScript(baseline, ExpectedMigrationHistory.Content, MigrationsSqlGenerationOptions.Idempotent);
        await CatalogInventoryFixture.ExecuteAsync(owner, sql);
        await CatalogInventoryFixture.ExecuteAsync(runtime, """
INSERT INTO content.article_categories(id,slug,name)
VALUES ('00000000-0000-0000-0000-000000000305','fixture-category','Fixture');
""");
        await CatalogInventoryFixture.ExecuteAsync(owner, sql);
        Assert.Equal(ExpectedMigrationHistory.UpToContent, await db.Database.GetAppliedMigrationsAsync());
        Assert.False(db.Database.HasPendingModelChanges());
        Assert.Equal(latestTables, await ContentTablesAsync(owner));
        Assert.Equal(baselineGrantsAndOwners, await BaselineGrantsAndOwnersAsync(owner));
        Assert.Equal(6, await CatalogInventoryFixture.ScalarAsync<int>(owner,
            "SELECT count(*)::int FROM pg_tables WHERE schemaname='content' AND tableowner='tp_owner'"));
        foreach (var table in AddedTables)
        {
            Assert.True(await CatalogInventoryFixture.ScalarAsync<bool>(owner,
                $"SELECT (SELECT bool_and(has_table_privilege('tp_app','content.{table}', p)) " +
                "FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) p) " +
                $"AND NOT has_table_privilege('tp_app','content.{table}','TRUNCATE,REFERENCES,TRIGGER,MAINTAIN') " +
                $"AND has_table_privilege('tp_readonly','content.{table}','SELECT') " +
                $"AND NOT has_table_privilege('tp_readonly','content.{table}','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN') " +
                "AND NOT EXISTS (SELECT FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a " +
                $"WHERE c.oid='content.{table}'::regclass AND (a.grantee=0 OR (a.is_grantable AND " +
                "a.grantee IN (SELECT oid FROM pg_roles WHERE rolname IN ('tp_app','tp_readonly')))))"));
            Assert.Equal(table == "article_categories" ? 1 : 0,
                await CatalogInventoryFixture.ScalarAsync<int>(backup, $"SELECT count(*)::int FROM content.{table}"));
        }
        Assert.True(await CatalogInventoryFixture.ScalarAsync<bool>(owner, """
SELECT EXISTS (SELECT FROM information_schema.columns WHERE table_schema = 'content' AND table_name = 'articles'
               AND column_name = 'cover_alt' AND data_type = 'text' AND is_nullable = 'YES')
"""));
        await CatalogInventoryFixture.ErrorAsync(backup, "DELETE FROM content.articles", "42501");
        await CatalogInventoryFixture.ErrorAsync(runtime, "TRUNCATE content.article_links", "42501");
        await CatalogInventoryFixture.ErrorAsync(runtime, "ALTER TABLE content.articles ADD COLUMN invalid int", "42501");
        Assert.Equal(1, await CatalogInventoryFixture.ScalarAsync<int>(runtime, "SELECT count(*)::int FROM content.redirects"));
        Assert.Equal("/kien-thuc", await CatalogInventoryFixture.ScalarAsync<string>(runtime,
            "SELECT target_path FROM content.redirects WHERE source_path='/fixture-old'"));
    }

    private static async Task<string[]> ContentTablesAsync(string connection) =>
        (await CatalogInventoryFixture.ScalarAsync<string[]>(connection, """
SELECT ARRAY(SELECT tablename::text FROM pg_tables WHERE schemaname='content')
""")).Order(StringComparer.Ordinal).ToArray();

    private static Task<string> BaselineGrantsAndOwnersAsync(string connection) =>
        CatalogInventoryFixture.ScalarAsync<string>(connection, """
SELECT jsonb_agg(jsonb_build_array(kind, identifier, owner, acl) ORDER BY kind, identifier)::text
FROM (
    SELECT 'database' AS kind, datname::text AS identifier, pg_get_userbyid(datdba) AS owner, datacl::text AS acl
    FROM pg_database WHERE datname=current_database()
    UNION ALL
    SELECT 'schema', nspname::text, pg_get_userbyid(nspowner), nspacl::text
    FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname <> 'information_schema'
    UNION ALL
    SELECT 'relation', n.nspname || '.' || c.relname, pg_get_userbyid(c.relowner), c.relacl::text
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND c.relkind IN ('r','p','S','v','m','f')
    AND NOT (n.nspname='content' AND c.relname IN ('article_categories','articles','article_links','authors','pages'))
    UNION ALL
    SELECT 'column', n.nspname || '.' || c.relname || '.' || a.attname, pg_get_userbyid(c.relowner), a.attacl::text
    FROM pg_attribute a JOIN pg_class c ON a.attrelid=c.oid JOIN pg_namespace n ON c.relnamespace=n.oid
    WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND a.attacl IS NOT NULL
    UNION ALL
    SELECT 'routine', p.oid::regprocedure::text, pg_get_userbyid(p.proowner), p.proacl::text
    FROM pg_proc p JOIN pg_namespace n ON p.pronamespace=n.oid
    WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
    UNION ALL
    SELECT 'default', coalesce(n.nspname::text,'') || '/' || d.defaclobjtype::text || '/' || pg_get_userbyid(d.defaclrole),
           pg_get_userbyid(d.defaclrole), d.defaclacl::text
    FROM pg_default_acl d LEFT JOIN pg_namespace n ON d.defaclnamespace=n.oid
) baseline
""");
}
