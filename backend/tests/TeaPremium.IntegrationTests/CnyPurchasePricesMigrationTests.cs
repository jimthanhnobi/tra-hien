using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;
using static TeaPremium.IntegrationTests.CatalogInventoryFixture;

namespace TeaPremium.IntegrationTests;

// BR-INV-15: yuan prices on receipts, the ledger and cost corrections.
public sealed class CnyPurchasePricesMigrationTests(CatalogInventoryFixture fixture) : IClassFixture<CatalogInventoryFixture>
{
    private const string Before = ExpectedMigrationHistory.NamedProductSku;
    private const string Target = ExpectedMigrationHistory.CnyPurchasePrices;
    private const string Tables = "('inventory.cost_corrections','inventory.stock_movements','inventory.receipts','inventory.receipt_lines')";
    private const string Variant = CrmSalesFinanceFixture.VariantId;
    private const string Receipt = "00000000-0000-0000-0000-000000000911";
    private const string Movement = "00000000-0000-0000-0000-000000000912";

    [Fact]
    public async Task UpDownAndReapplyKeepOldReceiptsAsDongReceiptsAndLeaveGrantsAlone()
    {
        var owner = await fixture.DatabaseAsync(target: Before);
        await using var db = Context(owner);
        Assert.False(db.Database.HasPendingModelChanges());
        await SeedAsync(owner);
        var (schema, grants, data) = (await SchemaAsync(owner), await GrantsAsync(owner), await DataAsync(owner));

        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync(Target);
        Assert.Equal(ExpectedMigrationHistory.UpToCnyPurchasePrices, await db.Database.GetAppliedMigrationsAsync());
        var upgraded = await SchemaAsync(owner);
        Assert.NotEqual(schema, upgraded);
        Assert.Equal(grants, await GrantsAsync(owner));
        Assert.Equal("VND", await ScalarAsync<string>(owner, "SELECT currency FROM inventory.receipts WHERE exchange_rate IS NULL"));

        await migrator.MigrateAsync(Before);
        Assert.Equal((schema, grants, data), (await SchemaAsync(owner), await GrantsAsync(owner), await DataAsync(owner)));

        var script = migrator.GenerateScript(Before, Target, MigrationsSqlGenerationOptions.Idempotent);
        await ExecuteAsync(owner, script);
        await ExecuteAsync(owner, script);
        Assert.Equal(ExpectedMigrationHistory.UpToCnyPurchasePrices, await db.Database.GetAppliedMigrationsAsync());
        Assert.Equal((upgraded, grants), (await SchemaAsync(owner), await GrantsAsync(owner)));
    }

    [Theory]
    [InlineData("UPDATE inventory.receipts SET currency='CNY', exchange_rate=3650.5")]
    [InlineData("UPDATE inventory.receipt_lines SET unit_cost_cny=1")]
    [InlineData("UPDATE inventory.stock_movements SET unit_cost_cny=100, exchange_rate=1000")]
    [InlineData("INSERT INTO inventory.cost_corrections(id,variant_id,movement_id,old_unit_cost_vnd,new_unit_cost_vnd,new_unit_cost_cny,new_exchange_rate,avg_cost_after_vnd,on_hand,expensed_vnd,reason,actor_id,occurred_at) VALUES (gen_random_uuid(),'" + Variant + "','" + Movement + "',100000,365000,100,3650,365000,10,0,'Fixture',gen_random_uuid(),now())")]
    public async Task DownIsRefusedWhileYuanPricesWouldBeLost(string yuan)
    {
        var owner = await fixture.DatabaseAsync(target: Target);
        await SeedAsync(owner);
        await ExecuteAsync(owner, yuan);
        var (schema, data) = (await SchemaAsync(owner), await DataAsync(owner));
        await using var db = Context(owner);

        var error = await Assert.ThrowsAsync<PostgresException>(() => db.GetService<IMigrator>().MigrateAsync(Before));

        Assert.Equal("P0001", error.SqlState);
        Assert.Equal((schema, data), (await SchemaAsync(owner), await DataAsync(owner)));
    }

    [Theory]
    [InlineData("UPDATE inventory.receipts SET currency='USD'", "ck_receipts_currency")]
    [InlineData("UPDATE inventory.receipts SET currency='CNY'", "ck_receipts_exchange_rate")]
    [InlineData("UPDATE inventory.receipts SET exchange_rate=3650", "ck_receipts_exchange_rate")]
    [InlineData("UPDATE inventory.receipts SET currency='CNY', exchange_rate=0", "ck_receipts_exchange_rate")]
    [InlineData("UPDATE inventory.receipts SET currency='CNY', exchange_rate=365", "ck_receipts_exchange_rate")]
    [InlineData("UPDATE inventory.receipts SET currency='CNY', exchange_rate=36500", "ck_receipts_exchange_rate")]
    [InlineData("UPDATE inventory.receipt_lines SET unit_cost_cny=-1", "ck_receipt_lines_unit_cost_cny")]
    [InlineData("UPDATE inventory.stock_movements SET unit_cost_cny=100", "ck_mv_cny")]
    [InlineData("UPDATE inventory.stock_movements SET exchange_rate=1000", "ck_mv_cny")]
    [InlineData("UPDATE inventory.stock_movements SET unit_cost_cny=100, exchange_rate=1000.01", "ck_mv_cny")]
    [InlineData("UPDATE inventory.stock_movements SET unit_cost_vnd=NULL, unit_cost_cny=100, exchange_rate=1000", "ck_mv_cny")]
    [InlineData("UPDATE inventory.stock_movements SET movement_type='return_restock', unit_cost_cny=100, exchange_rate=1000", "ck_mv_cny")]
    public async Task TheDatabaseRefusesPricesThatDoNotAddUp(string sql, string constraint)
    {
        var owner = await fixture.DatabaseAsync();
        await SeedAsync(owner);
        await ErrorAsync(owner, sql, PostgresErrorCodes.CheckViolation, constraint);
    }

    // The application and the database must round the same way, or a valid receipt could not be posted.
    [Theory]
    [InlineData("0.01", "1050")]
    [InlineData("0.03", "1150")]
    [InlineData("1.15", "3650")]
    [InlineData("128.55", "3650.5")]
    [InlineData("9999999.99", "9999.99")]
    public async Task TheDatabaseRoundsLikeTheApplication(string cny, string rate)
    {
        var owner = await fixture.DatabaseAsync();
        await SeedAsync(owner);
        var cost = TeaPremium.Domain.Inventory.CnyCosts.ToVnd(decimal.Parse(cny, System.Globalization.CultureInfo.InvariantCulture), decimal.Parse(rate, System.Globalization.CultureInfo.InvariantCulture));
        await ExecuteAsync(owner, $"UPDATE inventory.stock_movements SET unit_cost_vnd={cost}, unit_cost_cny={cny}, exchange_rate={rate}");
        await ErrorAsync(owner, $"UPDATE inventory.stock_movements SET unit_cost_vnd={cost - 1}", PostgresErrorCodes.CheckViolation, "ck_mv_cny");
    }

    [Fact]
    public async Task TheRuntimeStillCannotRewriteTheLedger()
    {
        var owner = await fixture.DatabaseAsync();
        await SeedAsync(owner);
        await ErrorAsync(DatabaseProvisioning.Login(owner, "tp_app"), "UPDATE inventory.stock_movements SET unit_cost_cny=1", PostgresErrorCodes.InsufficientPrivilege);
    }

    [Fact]
    public async Task ChangedTablesMatchApprovedDdl()
    {
        var actual = await fixture.DatabaseAsync();
        Assert.Equal(await ExpectedAsync(actual, await ReferenceAsync()), await CatalogAsync(actual));
    }

    [Theory]
    [InlineData("ALTER TABLE inventory.stock_movements ALTER COLUMN unit_cost_cny TYPE numeric(12,3)")]
    [InlineData("ALTER TABLE inventory.stock_movements DROP CONSTRAINT ck_mv_cny")]
    [InlineData("ALTER TABLE inventory.receipts ALTER COLUMN currency SET DEFAULT 'CNY'")]
    public async Task ParityDetectsDriftFromApprovedDdl(string mutation)
    {
        var actual = await fixture.DatabaseAsync();
        var expected = await ExpectedAsync(actual, await ReferenceAsync());
        await ExecuteAsync(actual, mutation);
        Assert.NotEqual(expected, await CatalogAsync(actual));
    }

    private static Task SeedAsync(string owner) => ExecuteAsync(owner, CrmSalesFinanceFixture.CoreP2Seed + $"""
INSERT INTO inventory.receipts(id,code,created_by) VALUES ('{Receipt}','PN-261225-001',gen_random_uuid());
INSERT INTO inventory.receipt_lines(id,receipt_id,variant_id,quantity,unit_cost_vnd) VALUES (gen_random_uuid(),'{Receipt}','{Variant}',10,100000);
INSERT INTO inventory.stock_movements(id,variant_id,movement_type,quantity,unit_cost_vnd,on_hand_after,actor_type,occurred_at)
VALUES ('{Movement}','{Variant}','receipt',10,100000,10,'system',now());
""");

    private static Task<string> DataAsync(string owner) => ScalarAsync<string>(owner, """
SELECT concat((SELECT jsonb_agg(to_jsonb(r)) FROM inventory.receipts r),'|',(SELECT jsonb_agg(to_jsonb(l)) FROM inventory.receipt_lines l),'|',
 (SELECT jsonb_agg(to_jsonb(m)) FROM inventory.stock_movements m),'|',(SELECT jsonb_agg(to_jsonb(c)) FROM inventory.cost_corrections c))
""");

    private async Task<string> ReferenceAsync()
    {
        var connection = await fixture.DatabaseAsync(migrate: false);
        // Statement boundaries come from the committed DDL, never from EF.
        var ddl = Regex.Replace(await DdlAsync(), @"--[^\n]*", "");
        var statements = Regex.Matches(ddl, @"(?:CREATE (?:TABLE|(?:UNIQUE )?INDEX)|ALTER TABLE)\s+.*?;", RegexOptions.Singleline)
            .Select(x => x.Value)
            .Where(x => Regex.IsMatch(x, @"^(?:CREATE TABLE|ALTER TABLE|CREATE (?:UNIQUE )?INDEX \w+ ON) inventory\.(cost_corrections|stock_movements|receipts|receipt_lines)\W"))
            .ToArray();
        Assert.Equal(4, statements.Count(x => x.StartsWith("CREATE TABLE", StringComparison.Ordinal)));
        await ExecuteAsync(connection, """
CREATE SCHEMA catalog; CREATE SCHEMA inventory;
CREATE TABLE catalog.variants (id uuid PRIMARY KEY);
""" + string.Join('\n', statements));
        return connection;
    }

    private static Task<string> DdlAsync() => File.ReadAllTextAsync(Path.Combine(AppContext.BaseDirectory, "Specifications", "schema.sql"));

    // Constraints the DDL leaves unnamed take the EF name of the constraint with the same definition.
    private static async Task<List<string>> ExpectedAsync(string actual, string reference)
    {
        var target = await CatalogAsync(actual);
        var expected = await CatalogAsync(reference);
        var named = Regex.Matches(await DdlAsync(), @"CONSTRAINT (\w+)").Select(x => x.Groups[1].Value).ToHashSet(StringComparer.Ordinal);
        foreach (var row in expected.Where(x => x.StartsWith("constraint|", StringComparison.Ordinal)).ToArray())
        {
            var fields = row.Split('|', 4);
            if (named.Contains(fields[2])) continue;
            var match = Assert.Single(target, x => x.StartsWith($"constraint|{fields[1]}|", StringComparison.Ordinal) && x.Split('|', 4)[3] == fields[3]).Split('|', 4);
            Assert.Matches("^(pk|fk|ux|ck)_", match[2]);
            expected = expected.Select(x => Regex.Replace(x, @"\b" + Regex.Escape(fields[2]) + @"\b", match[2])).ToList();
        }
        expected.Sort(StringComparer.Ordinal);
        return expected;
    }

    private static Task<List<string>> CatalogAsync(string connection) => RowsAsync(connection, $"n.nspname||'.'||t.relname IN {Tables}");

    private static async Task<string> SchemaAsync(string connection) =>
        string.Join('\n', await RowsAsync(connection, "n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'"));

    private static async Task<List<string>> RowsAsync(string connection, string scope)
    {
        await using var cn = new NpgsqlConnection(connection);
        await cn.OpenAsync();
        await using var command = new NpgsqlCommand($"""
SELECT 'column|'||n.nspname||'.'||t.relname||'|'||a.attname||'|'||format_type(a.atttypid,a.atttypmod)||'|'||a.attnotnull||'|'||
 coalesce(pg_get_expr(d.adbin,d.adrelid),'')||'|'||a.attidentity::text||'|'||a.attgenerated::text
FROM pg_class t JOIN pg_namespace n ON n.oid=t.relnamespace JOIN pg_attribute a ON a.attrelid=t.oid
LEFT JOIN pg_attrdef d ON d.adrelid=t.oid AND d.adnum=a.attnum
WHERE {scope} AND t.relkind='r' AND a.attnum>0 AND NOT a.attisdropped
UNION ALL
SELECT 'constraint|'||n.nspname||'.'||t.relname||'|'||c.conname||'|'||c.contype::text||'|'||pg_get_constraintdef(c.oid,true)||'|'||
 c.condeferrable||'|'||c.condeferred||'|'||c.convalidated
FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE {scope}
UNION ALL
SELECT 'index|'||n.nspname||'.'||t.relname||'|'||i.relname||'|'||pg_get_indexdef(i.oid)
FROM pg_index x JOIN pg_class i ON i.oid=x.indexrelid JOIN pg_class t ON t.oid=x.indrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE {scope}
""", cn);
        await using var reader = await command.ExecuteReaderAsync();
        var rows = new List<string>();
        while (await reader.ReadAsync()) rows.Add(Regex.Replace(reader.GetString(0), @"\s+", " ").Trim());
        rows.Sort(StringComparer.Ordinal);
        return rows;
    }

    private static Task<string> GrantsAsync(string connection) => ScalarAsync<string>(connection, """
SELECT string_agg(n.nspname||'.'||c.relname||'|'||pg_get_userbyid(c.relowner)||'|'||coalesce(c.relacl::text,''), E'\n' ORDER BY n.nspname, c.relname)
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND c.relkind IN ('r','S','v','m')
""");
}
