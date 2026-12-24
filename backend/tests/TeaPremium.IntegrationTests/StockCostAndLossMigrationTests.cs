using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;
using static TeaPremium.IntegrationTests.CatalogInventoryFixture;

namespace TeaPremium.IntegrationTests;

public sealed class StockCostAndLossMigrationTests(CatalogInventoryFixture fixture) : IClassFixture<CatalogInventoryFixture>
{
    private const string Before = ExpectedMigrationHistory.ProductReviews;
    private const string Target = ExpectedMigrationHistory.StockCostAndLoss;
    private const string Tables = "('inventory.cost_corrections','sales.shipments')";
    private const string MovementId = "00000000-0000-0000-0000-000000000901";
    private const string Correction = $"""
INSERT INTO inventory.cost_corrections(id,variant_id,movement_id,old_unit_cost_vnd,new_unit_cost_vnd,avg_cost_before_vnd,avg_cost_after_vnd,on_hand,expensed_vnd,reason,actor_id,occurred_at)
VALUES (gen_random_uuid(),'{CrmSalesFinanceFixture.VariantId}','{MovementId}',100000,130000,100000,130000,6,120000,'Fixture correction',gen_random_uuid(),now());
""";

    [Fact]
    public async Task UpDownAndReapplyLeaveEveryOtherObjectAndGrantAlone()
    {
        var owner = await fixture.DatabaseAsync(target: Before);
        await using var db = Context(owner);
        Assert.False(db.Database.HasPendingModelChanges());
        Assert.Equal(ExpectedMigrationHistory.UpToProductReviews, await db.Database.GetAppliedMigrationsAsync());
        var (schema, others) = (await SchemaAsync(owner), await OtherGrantsAsync(owner));
        await SeedAsync(owner);
        await ExecuteAsync(owner, Shipment("returned", lostAt: null, migrated: false));

        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync(Target);
        Assert.Equal(ExpectedMigrationHistory.UpToStockCostAndLoss, await db.Database.GetAppliedMigrationsAsync());
        var upgraded = await SchemaAsync(owner);
        Assert.NotEqual(schema, upgraded);
        Assert.Equal(others, await OtherGrantsAsync(owner));

        await migrator.MigrateAsync(Before);
        Assert.Equal(ExpectedMigrationHistory.UpToProductReviews, await db.Database.GetAppliedMigrationsAsync());
        Assert.Equal(schema, await SchemaAsync(owner));
        Assert.Equal(others, await OtherGrantsAsync(owner));
        await ErrorAsync(owner, "UPDATE sales.shipments SET status='lost'", PostgresErrorCodes.CheckViolation, "ck_shipments_status");

        var script = migrator.GenerateScript(Before, Target, MigrationsSqlGenerationOptions.Idempotent);
        await ExecuteAsync(owner, script);
        await ExecuteAsync(owner, Correction);
        await ExecuteAsync(owner, script);
        Assert.Equal(ExpectedMigrationHistory.UpToStockCostAndLoss, await db.Database.GetAppliedMigrationsAsync());
        Assert.Equal(upgraded, await SchemaAsync(owner));
        Assert.Equal(others, await OtherGrantsAsync(owner));
        Assert.Equal(1, await ScalarAsync<int>(owner, "SELECT count(*)::int FROM inventory.cost_corrections"));
        Assert.Equal("returned", await ScalarAsync<string>(owner, "SELECT status FROM sales.shipments"));
        await ExecuteAsync(owner, "UPDATE sales.shipments SET status='lost', lost_at=now()");
    }

    [Fact]
    public async Task RuntimeMayOnlyReadAndAppendCostCorrections()
    {
        var owner = await fixture.DatabaseAsync();
        var runtime = DatabaseProvisioning.Login(owner, "tp_app");
        var backup = DatabaseProvisioning.Login(owner, "tp_readonly");
        await SeedAsync(owner);
        Assert.Equal("tp_app:INSERT,tp_app:SELECT,tp_readonly:SELECT", await ScalarAsync<string>(owner, """
SELECT string_agg(grantee, ',' ORDER BY grantee) FROM (
  SELECT CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee)::text END || ':' || a.privilege_type
    || CASE WHEN a.is_grantable THEN '*' ELSE '' END AS grantee
  FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
  WHERE c.oid='inventory.cost_corrections'::regclass AND a.grantee <> c.relowner) grants
"""));
        Assert.Equal("tp_owner", await ScalarAsync<string>(owner, "SELECT tableowner::text FROM pg_tables WHERE schemaname='inventory' AND tablename='cost_corrections'"));

        await ExecuteAsync(runtime, Correction);
        Assert.Equal(120_000L, await ScalarAsync<long>(runtime, "SELECT expensed_vnd FROM inventory.cost_corrections"));
        Assert.Equal(120_000L, await ScalarAsync<long>(backup, "SELECT expensed_vnd FROM inventory.cost_corrections"));
        foreach (var sql in new[] { "UPDATE inventory.cost_corrections SET expensed_vnd=0", "DELETE FROM inventory.cost_corrections", "TRUNCATE inventory.cost_corrections" })
        {
            await ErrorAsync(runtime, sql, PostgresErrorCodes.InsufficientPrivilege);
            await ErrorAsync(backup, sql, PostgresErrorCodes.InsufficientPrivilege);
        }
        await ErrorAsync(backup, Correction, PostgresErrorCodes.InsufficientPrivilege);
        Assert.Equal(1, await ScalarAsync<int>(owner, "SELECT count(*)::int FROM inventory.cost_corrections"));
    }

    [Theory]
    [InlineData("old_unit_cost_vnd", "-1", "ck_cost_corrections_old_unit_cost_vnd")]
    [InlineData("new_unit_cost_vnd", "-1", "ck_cost_corrections_new_unit_cost_vnd")]
    [InlineData("new_unit_cost_vnd", "old_unit_cost_vnd", "ck_cost_corrections_new_unit_cost_vnd")]
    [InlineData("avg_cost_before_vnd", "-1", "ck_cost_corrections_avg_cost_before_vnd")]
    [InlineData("avg_cost_after_vnd", "-1", "ck_cost_corrections_avg_cost_after_vnd")]
    [InlineData("on_hand", "-1", "ck_cost_corrections_on_hand")]
    [InlineData("reason", "' ab '", "ck_cost_corrections_reason")]
    public async Task ImpossibleCostCorrectionsAreRefusedByTheDatabase(string column, string value, string constraint)
    {
        var owner = await fixture.DatabaseAsync();
        await SeedAsync(owner);
        await ExecuteAsync(owner, Correction);
        await ErrorAsync(owner, $"UPDATE inventory.cost_corrections SET {column}={value}", PostgresErrorCodes.CheckViolation, constraint);
        await ExecuteAsync(owner, "UPDATE inventory.cost_corrections SET avg_cost_before_vnd=NULL, expensed_vnd=-1");
    }

    [Theory]
    [InlineData("correction")]
    [InlineData("lost")]
    [InlineData("found")]
    public async Task DownIsRefusedWhileMoneyRecordsWouldBeLost(string kind)
    {
        var owner = await fixture.DatabaseAsync(target: Target);
        await SeedAsync(owner);
        await ExecuteAsync(owner, kind switch
        {
            "correction" => Correction,
            "lost" => Shipment("lost", "now()"),
            _ => Shipment("returned", "now()")
        });
        var (schema, data) = (await SchemaAsync(owner), await DataAsync(owner));
        await using var db = Context(owner);

        var error = await Assert.ThrowsAsync<PostgresException>(() => db.GetService<IMigrator>().MigrateAsync(Before));

        Assert.Equal("P0001", error.SqlState);
        Assert.Contains("fix forward", error.MessageText, StringComparison.Ordinal);
        Assert.Equal(ExpectedMigrationHistory.UpToStockCostAndLoss, await db.Database.GetAppliedMigrationsAsync());
        Assert.Equal(schema, await SchemaAsync(owner));
        Assert.Equal(data, await DataAsync(owner));
    }

    [Fact]
    public async Task CostCorrectionsAndShipmentsMatchApprovedDdl()
    {
        var actual = await fixture.DatabaseAsync();
        var reference = await ReferenceAsync();
        Assert.Equal(await ExpectedAsync(actual, reference), await CatalogAsync(actual));
    }

    [Theory]
    [InlineData("ALTER TABLE inventory.cost_corrections ALTER COLUMN avg_cost_before_vnd SET NOT NULL")]
    [InlineData("ALTER TABLE inventory.cost_corrections ALTER COLUMN expensed_vnd TYPE integer")]
    [InlineData("DROP INDEX inventory.ix_cost_corrections_variant_time; CREATE INDEX ix_cost_corrections_variant_time ON inventory.cost_corrections(variant_id, occurred_at)")]
    [InlineData("ALTER TABLE sales.shipments DROP COLUMN lost_at")]
    [InlineData("DROP INDEX sales.ux_shipment_active_order; CREATE UNIQUE INDEX ux_shipment_active_order ON sales.shipments(order_id) WHERE purpose = 'order' AND status NOT IN ('cancelled','failed','returned')")]
    public async Task ParityDetectsDriftFromApprovedDdl(string mutation)
    {
        var actual = await fixture.DatabaseAsync();
        var reference = await ReferenceAsync();
        var expected = await ExpectedAsync(actual, reference);
        await ExecuteAsync(actual, mutation);
        Assert.NotEqual(expected, await CatalogAsync(actual));
    }

    private static Task SeedAsync(string owner) => ExecuteAsync(owner, CrmSalesFinanceFixture.CoreP2Seed + $"""
INSERT INTO inventory.stock_movements(id,variant_id,movement_type,quantity,unit_cost_vnd,on_hand_after,actor_type,occurred_at)
VALUES ('{MovementId}','{CrmSalesFinanceFixture.VariantId}','receipt',10,100000,10,'system',now());
""");

    private static string Shipment(string status, string? lostAt, bool migrated = true) =>
        $"INSERT INTO sales.shipments(id,order_id,carrier_name,status{(migrated ? ",lost_at" : "")}) "
        + $"VALUES (gen_random_uuid(),'{CrmSalesFinanceFixture.OrderId}','GHN','{status}'{(migrated ? "," + (lostAt ?? "NULL") : "")});";

    private static Task<string> DataAsync(string owner) => ScalarAsync<string>(owner, """
SELECT concat((SELECT jsonb_agg(to_jsonb(c)) FROM inventory.cost_corrections c),'|',(SELECT jsonb_agg(to_jsonb(s)) FROM sales.shipments s))
""");

    private async Task<string> ReferenceAsync()
    {
        var connection = await fixture.DatabaseAsync(migrate: false);
        // Statement boundaries come from the committed DDL, never from EF.
        var ddl = Regex.Replace(await DdlAsync(), @"--[^\n]*", "");
        var statements = Regex.Matches(ddl, @"(?:CREATE (?:TABLE|(?:UNIQUE )?INDEX)|ALTER TABLE)\s+.*?;", RegexOptions.Singleline)
            .Select(x => x.Value)
            .Where(x => Regex.IsMatch(x, @"^(?:CREATE TABLE|ALTER TABLE|CREATE (?:UNIQUE )?INDEX \w+ ON) (inventory\.cost_corrections|sales\.shipments)\W"))
            .ToArray();
        Assert.Equal(2, statements.Count(x => x.StartsWith("CREATE TABLE", StringComparison.Ordinal)));
        await ExecuteAsync(connection, """
CREATE SCHEMA catalog; CREATE SCHEMA inventory; CREATE SCHEMA sales;
CREATE TABLE catalog.variants (id uuid PRIMARY KEY);
CREATE TABLE inventory.stock_movements (id uuid PRIMARY KEY);
CREATE TABLE sales.orders (id uuid PRIMARY KEY);
CREATE TABLE sales.return_requests (id uuid PRIMARY KEY);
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

    private static Task<string> OtherGrantsAsync(string connection) => ScalarAsync<string>(connection, """
SELECT string_agg(entry, E'\n' ORDER BY entry) FROM (
  SELECT n.nspname||'.'||c.relname||'|'||pg_get_userbyid(c.relowner)||'|'||coalesce(c.relacl::text,'') AS entry
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND c.relkind IN ('r','S','v','m') AND c.relname <> 'cost_corrections'
  UNION ALL
  SELECT n.nspname||'|'||pg_get_userbyid(n.nspowner)||'|'||coalesce(n.nspacl::text,'') FROM pg_namespace n
  WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
  UNION ALL
  SELECT 'default|'||coalesce(d.defaclnamespace::regnamespace::text,'')||'|'||d.defaclobjtype::text||'|'||d.defaclacl::text FROM pg_default_acl d) entries
""");
}
