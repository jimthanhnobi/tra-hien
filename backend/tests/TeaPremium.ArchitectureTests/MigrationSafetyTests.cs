using System.Reflection;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.EntityFrameworkCore.Migrations.Operations;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.ArchitectureTests;

// GAP-DEPLOY-03 / 06 §7: a failed release returns to the previous application on the new schema, so a
// migration may only add. Removing or renaming something takes two releases: first stop using it, then drop it.
public sealed partial class MigrationSafetyTests
{
    // To accept an intended change, add the exact line that the test prints and say in a comment why the
    // previous release still works with it. The pull request then shows the decision to the reviewer.
    private static readonly string[] Acknowledged =
    [
        // Applied before the first production release, so no earlier application could write to it.
        "202611260800_P2_07_RefundClassificationAndShipping: add required column without default sales.refunds.kind"
    ];

    [Fact]
    public void MigrationsOnlyAddUnlessAcknowledged()
    {
        var migrations = typeof(AppDbContext).Assembly.GetTypes()
            .Where(type => type.IsSubclassOf(typeof(Migration)) && !type.IsAbstract)
            .Select(type => (type.GetCustomAttribute<MigrationAttribute>()!.Id, Migration: (Migration)Activator.CreateInstance(type)!))
            .OrderBy(x => x.Id, StringComparer.Ordinal)
            .ToArray();
        Assert.NotEmpty(migrations);

        var found = migrations.SelectMany(x => BreakingChanges(x.Migration.UpOperations).Select(change => $"{x.Id}: {change}")).ToArray();

        Assert.Equal(Acknowledged.Order(StringComparer.Ordinal), found.Order(StringComparer.Ordinal));
    }

    public static TheoryData<string, Action<MigrationBuilder>> Breaking => new()
    {
        { "drop table sales.orders", m => m.DropTable("orders", "sales") },
        { "drop column sales.orders.note", m => m.DropColumn("note", "orders", "sales") },
        { "drop schema sales", m => m.DropSchema("sales") },
        { "rename table sales.orders", m => m.RenameTable("orders", "sales", "purchases", "sales") },
        { "rename column sales.orders.note", m => m.RenameColumn("note", "orders", "remark", "sales") },
        { "change type of sales.orders.note", m => m.AlterColumn<int>("note", "orders", "integer", schema: "sales", oldClrType: typeof(string), oldType: "text") },
        { "require sales.orders.note", m => m.AlterColumn<string>("note", "orders", "text", schema: "sales", oldClrType: typeof(string), oldType: "text", oldNullable: true) },
        { "add required column without default sales.orders.note", m => m.AddColumn<string>("note", "orders", "text", schema: "sales") },
        { "sql: drop table", m => m.Sql("drop table sales.orders;") },
        { "sql: DROP COLUMN", m => m.Sql("ALTER TABLE sales.orders\n  DROP  COLUMN note") },
        { "sql: DROP note", m => m.Sql("ALTER TABLE sales.orders DROP note") },
        { "sql: RENAME", m => m.Sql("ALTER TABLE sales.orders RENAME note TO remark") },
        { "sql: TRUNCATE sales", m => m.Sql("TRUNCATE sales.orders") },
        { "sql: SET NOT NULL", m => m.Sql("ALTER TABLE sales.orders ALTER COLUMN note SET  NOT NULL") },
        { "sql: ALTER COLUMN note TYPE", m => m.Sql("ALTER TABLE sales.orders ALTER COLUMN note TYPE integer USING note::integer") },
        { "sql: alter note set data type", m => m.Sql("alter table sales.orders alter note set data type integer") }
    };

    [Theory]
    [MemberData(nameof(Breaking))]
    public void ReportsAChangeThatThePreviousReleaseMayNotSurvive(string expected, Action<MigrationBuilder> change) =>
        Assert.Equal([expected], BreakingChanges(Operations(change)));

    [Fact]
    public void AcceptsAdditionsAndLooserRules() => Assert.Empty(BreakingChanges(Operations(m =>
    {
        m.CreateTable("notes", table => new { id = table.Column<Guid>("uuid") }, "sales");
        m.AddColumn<string>("note", "orders", "text", schema: "sales", nullable: true);
        m.AddColumn<int>("copies", "orders", "integer", schema: "sales", defaultValue: 1);
        m.AlterColumn<string>("code", "orders", "text", schema: "sales", nullable: true, oldClrType: typeof(string), oldType: "text");
        m.DropCheckConstraint("ck_status", "orders", "sales");
        m.DropIndex("ix_status", "orders", "sales");
        m.Sql("""
            ALTER TABLE sales.orders DROP CONSTRAINT ck_status;
            DROP INDEX sales.ix_status;
            ALTER TABLE sales.orders ALTER COLUMN code DROP NOT NULL;
            ALTER TABLE sales.orders ALTER COLUMN code SET DEFAULT '';
            ALTER TYPE sales.kind ADD VALUE 'gift';
            REVOKE DELETE,TRUNCATE,MAINTAIN ON sales.orders FROM tp_app;
            REVOKE TRUNCATE ON sales.orders FROM tp_app;
            """);
    })));

    private static List<MigrationOperation> Operations(Action<MigrationBuilder> change)
    {
        var builder = new MigrationBuilder("Npgsql.EntityFrameworkCore.PostgreSQL");
        change(builder);
        return builder.Operations;
    }

    private static IEnumerable<string> BreakingChanges(IEnumerable<MigrationOperation> operations) => operations.SelectMany(operation => operation switch
    {
        DropTableOperation x => [$"drop table {x.Schema}.{x.Name}"],
        DropColumnOperation x => [$"drop column {x.Schema}.{x.Table}.{x.Name}"],
        DropSchemaOperation x => [$"drop schema {x.Name}"],
        DropSequenceOperation x => [$"drop sequence {x.Schema}.{x.Name}"],
        RenameTableOperation x => [$"rename table {x.Schema}.{x.Name}"],
        RenameColumnOperation x => [$"rename column {x.Schema}.{x.Table}.{x.Name}"],
        RenameSequenceOperation x => [$"rename sequence {x.Schema}.{x.Name}"],
        AlterColumnOperation x when x.ColumnType != x.OldColumn.ColumnType => [$"change type of {x.Schema}.{x.Table}.{x.Name}"],
        AlterColumnOperation { IsNullable: false, OldColumn.IsNullable: true } x => [$"require {x.Schema}.{x.Table}.{x.Name}"],
        AddColumnOperation { IsNullable: false, DefaultValue: null, DefaultValueSql: null, ComputedColumnSql: null } x =>
            [$"add required column without default {x.Schema}.{x.Table}.{x.Name}"],
        SqlOperation x => BreakingSql().Matches(x.Sql).Select(match => "sql: " + Spaces().Replace(match.Value, " ")),
        _ => Enumerable.Empty<string>()
    });

    // Any DROP counts, except rules, indexes and defaults. This reads the usual statements only: SQL that
    // changes rows, adds a stricter rule or builds its text at run time still needs the reviewer.
    [GeneratedRegex(@"\bDROP\s+(?!CONSTRAINT\b|INDEX\b|DEFAULT\b|NOT\s+NULL\b)\w+|\bRENAME\b|\bTRUNCATE\s+(?!ON\b)\w+|\bSET\s+NOT\s+NULL\b|\bALTER\s+(?:COLUMN\s+)?[\w""]+\s+(?:SET\s+DATA\s+)?TYPE\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex BreakingSql();

    [GeneratedRegex(@"\s+")]
    private static partial Regex Spaces();
}
