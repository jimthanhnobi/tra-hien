using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.EntityFrameworkCore.Migrations.Operations;

namespace TeaPremium.IntegrationTests;

public sealed class LandingPagesMigrationTests(CatalogInventoryFixture fixture) : IClassFixture<CatalogInventoryFixture>
{
    [Fact]
    public async Task P314MigrationAddsLandingPagesOwnedTableAndReappliesWithoutChangingPriorContent()
    {
        const string baseline = ExpectedMigrationHistory.Content;
        var owner = await fixture.DatabaseAsync(target: baseline);
        var runtime = DatabaseProvisioning.Login(owner, "tp_app");
        var backup = DatabaseProvisioning.Login(owner, "tp_readonly");
        await using var db = CatalogInventoryFixture.Context(owner);
        Assert.False(db.Database.HasPendingModelChanges());
        Assert.Equal(ExpectedMigrationHistory.UpToLandingPages, db.Database.GetMigrations().Take(ExpectedMigrationHistory.UpToLandingPages.Count).ToArray());
        Assert.Equal(ExpectedMigrationHistory.UpToContent, await db.Database.GetAppliedMigrationsAsync());
        Assert.DoesNotContain("landing_pages", await ContentTablesAsync(owner));

        var baselineGrantsAndOwners = await BaselineGrantsAndOwnersAsync(owner);
        await CatalogInventoryFixture.ExecuteAsync(runtime, """
INSERT INTO content.authors(id,slug,name,status)
VALUES ('00000000-0000-0000-0000-000000000314','tac-gia-goc','Tác giả gốc','published');
INSERT INTO content.redirects(source_path,target_path) VALUES ('/cu-314','/kien-thuc');
""");

        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync(ExpectedMigrationHistory.LandingPages);
        Assert.Equal(ExpectedMigrationHistory.UpToLandingPages, await db.Database.GetAppliedMigrationsAsync());
        Assert.Contains("landing_pages", await ContentTablesAsync(owner));
        Assert.Equal(baselineGrantsAndOwners, await BaselineGrantsAndOwnersAsync(owner));

        await migrator.MigrateAsync(baseline);
        Assert.Equal(ExpectedMigrationHistory.UpToContent, await db.Database.GetAppliedMigrationsAsync());
        Assert.DoesNotContain("landing_pages", await ContentTablesAsync(owner));
        Assert.Equal(baselineGrantsAndOwners, await BaselineGrantsAndOwnersAsync(owner));
        Assert.Equal("tac-gia-goc", await CatalogInventoryFixture.ScalarAsync<string>(runtime,
            "SELECT slug FROM content.authors WHERE id='00000000-0000-0000-0000-000000000314'"));

        var sql = migrator.GenerateScript(baseline, ExpectedMigrationHistory.LandingPages, MigrationsSqlGenerationOptions.Idempotent);
        await CatalogInventoryFixture.ExecuteAsync(owner, sql);
        await CatalogInventoryFixture.ExecuteAsync(runtime, """
INSERT INTO content.landing_pages(id,slug,title,h1,intro_json,intro_html,filter)
VALUES ('00000000-0000-0000-0000-000000000315','am-chu-ne','Ấm chu nê','Ấm tử sa chu nê',
        '{"type":"doc","content":[]}'::jsonb,'<p>Giới thiệu</p>','{"inStockOnly":true}'::jsonb);
""");
        await CatalogInventoryFixture.ExecuteAsync(owner, sql);

        Assert.Equal(ExpectedMigrationHistory.UpToLandingPages, await db.Database.GetAppliedMigrationsAsync());
        Assert.False(db.Database.HasPendingModelChanges());
        Assert.Equal(7, await CatalogInventoryFixture.ScalarAsync<int>(owner,
            "SELECT count(*)::int FROM pg_tables WHERE schemaname='content' AND tableowner='tp_owner'"));
        Assert.Equal(baselineGrantsAndOwners, await BaselineGrantsAndOwnersAsync(owner));
        Assert.True(await CatalogInventoryFixture.ScalarAsync<bool>(owner, """
SELECT (SELECT bool_and(has_table_privilege('tp_app','content.landing_pages', p))
        FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) p)
  AND NOT has_table_privilege('tp_app','content.landing_pages','TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
  AND has_table_privilege('tp_readonly','content.landing_pages','SELECT')
  AND NOT has_table_privilege('tp_readonly','content.landing_pages','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
  AND NOT EXISTS (SELECT FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
                  WHERE c.oid='content.landing_pages'::regclass AND (a.grantee=0 OR (a.is_grantable AND
                    a.grantee IN (SELECT oid FROM pg_roles WHERE rolname IN ('tp_app','tp_readonly')))))
"""));
        Assert.Equal(1, await CatalogInventoryFixture.ScalarAsync<int>(backup, "SELECT count(*)::int FROM content.landing_pages"));
        await CatalogInventoryFixture.ErrorAsync(backup, "DELETE FROM content.landing_pages", "42501");
        await CatalogInventoryFixture.ErrorAsync(runtime, "TRUNCATE content.landing_pages", "42501");
        await CatalogInventoryFixture.ErrorAsync(runtime, "ALTER TABLE content.landing_pages ADD COLUMN invalid int", "42501");
        Assert.Equal("/kien-thuc", await CatalogInventoryFixture.ScalarAsync<string>(runtime,
            "SELECT target_path FROM content.redirects WHERE source_path='/cu-314'"));
    }

    [Fact]
    public void AdjacentContentToLandingPagesMigrationDiffContainsOnlyLandingPagesStructure()
    {
        using var db = CatalogInventoryFixture.Context("Host=127.0.0.1;Port=1;Database=design_only;Username=fixture");
        var assembly = db.GetService<IMigrationsAssembly>();
        var previous = assembly.CreateMigration(assembly.Migrations[ExpectedMigrationHistory.Content], db.Database.ProviderName!);
        var landing = assembly.CreateMigration(assembly.Migrations[ExpectedMigrationHistory.LandingPages], db.Database.ProviderName!);
        var initializer = db.GetService<IModelRuntimeInitializer>();
        var previousModel = initializer.Initialize(previous.TargetModel, designTime: true);
        var landingModel = initializer.Initialize(landing.TargetModel, designTime: true);

        var actual = db.GetService<IMigrationsModelDiffer>().GetDifferences(previousModel.GetRelationalModel(), landingModel.GetRelationalModel());
        var sql = db.GetService<IMigrationsSqlGenerator>();
        // Zero-DDL virtual PostgreSQL system columns (e.g., xmin xid added on Shipment in P2-15) emit 0 SQL statements.
        var zeroDdl = actual.Where(op => sql.Generate([op], landingModel).Count == 0).ToArray();
        Assert.All(zeroDdl, op => Assert.True(op is AddColumnOperation { ColumnType: "xid", Name: "xmin" },
            $"Unexpected zero-DDL delta in Content -> LandingPages: {op.GetType().Name}"));
        var ddl = actual.Where(op => sql.Generate([op], landingModel).Count > 0).ToArray();
        var approved = landing.UpOperations.Where(operation => operation is not SqlOperation).ToArray();
        Assert.Equal(["landing_pages"], ddl.OfType<CreateTableOperation>().Select(table => table.Name).ToArray());
        Assert.All(ddl, operation => Assert.True(operation switch
        {
            CreateTableOperation table => table.Schema == "content" && table.Name == "landing_pages",
            CreateIndexOperation index => index.Schema == "content" && index.Table == "landing_pages" && index.Name == "ux_landing_pages_slug",
            _ => false
        }, $"Unexpected structural delta in Content -> LandingPages: {operation.GetType().Name}"));

        Assert.Equal(Statements(sql, approved, landingModel), Statements(sql, ddl, landingModel));
    }

    private static string[] Statements(IMigrationsSqlGenerator sql, IEnumerable<MigrationOperation> operations, Microsoft.EntityFrameworkCore.Metadata.IModel model) =>
        operations.SelectMany(operation => sql.Generate([operation], model))
            .Select(command => NormalizeStatement(command.CommandText)).Order(StringComparer.Ordinal).ToArray();

    private static string NormalizeStatement(string statement)
    {
        var normalized = statement.Replace("\r\n", "\n", StringComparison.Ordinal).Trim();
        if (!normalized.StartsWith("CREATE TABLE ", StringComparison.Ordinal)) return normalized;
        var open = normalized.IndexOf("(\n", StringComparison.Ordinal);
        var close = normalized.LastIndexOf("\n);", StringComparison.Ordinal);
        if (open < 0 || close <= open) return normalized;
        var header = normalized[..(open + 2)];
        var inner = normalized[(open + 2)..close]
            .Split('\n')
            .Select(line => line.Trim().TrimEnd(','))
            .Order(StringComparer.Ordinal);
        return header + string.Join(",\n", inner) + "\n);";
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
    AND NOT (n.nspname='content' AND c.relname='landing_pages')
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
