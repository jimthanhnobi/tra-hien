using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace TeaPremium.Infrastructure.Persistence.Migrations
{
    // BR-INV-15 (owner-approved 25/12/2026): purchases may be priced in yuan at one typed rate per receipt.
    // Every existing receipt is a đồng receipt. No new table, so the table grants already in place cover the new columns.
    /// <inheritdoc />
    public partial class P109CnyPurchasePrices : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<decimal>(
                name: "exchange_rate",
                schema: "inventory",
                table: "stock_movements",
                type: "numeric(7,2)",
                nullable: true);

            migrationBuilder.AddColumn<decimal>(
                name: "unit_cost_cny",
                schema: "inventory",
                table: "stock_movements",
                type: "numeric(12,2)",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "currency",
                schema: "inventory",
                table: "receipts",
                type: "text",
                nullable: false,
                defaultValueSql: "'VND'");

            migrationBuilder.AddColumn<decimal>(
                name: "exchange_rate",
                schema: "inventory",
                table: "receipts",
                type: "numeric(7,2)",
                nullable: true);

            migrationBuilder.AddColumn<decimal>(
                name: "unit_cost_cny",
                schema: "inventory",
                table: "receipt_lines",
                type: "numeric(12,2)",
                nullable: true);

            migrationBuilder.AddColumn<decimal>(
                name: "new_exchange_rate",
                schema: "inventory",
                table: "cost_corrections",
                type: "numeric(7,2)",
                nullable: true);

            migrationBuilder.AddColumn<decimal>(
                name: "new_unit_cost_cny",
                schema: "inventory",
                table: "cost_corrections",
                type: "numeric(12,2)",
                nullable: true);

            migrationBuilder.AddCheckConstraint(
                name: "ck_mv_cny",
                schema: "inventory",
                table: "stock_movements",
                sql: "num_nonnulls(unit_cost_cny, exchange_rate) = 0 OR\n    (num_nonnulls(unit_cost_cny, exchange_rate, unit_cost_vnd) = 3 AND movement_type IN ('receipt','opening') AND unit_cost_cny >= 0\n     AND exchange_rate BETWEEN 1000 AND 10000 AND unit_cost_vnd = round(unit_cost_cny * exchange_rate))");

            migrationBuilder.AddCheckConstraint(
                name: "ck_receipts_currency",
                schema: "inventory",
                table: "receipts",
                sql: "currency IN ('VND','CNY')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_receipts_exchange_rate",
                schema: "inventory",
                table: "receipts",
                sql: "(currency = 'CNY') = (exchange_rate IS NOT NULL) AND (exchange_rate IS NULL OR exchange_rate BETWEEN 1000 AND 10000)");

            migrationBuilder.AddCheckConstraint(
                name: "ck_receipt_lines_unit_cost_cny",
                schema: "inventory",
                table: "receipt_lines",
                sql: "unit_cost_cny IS NULL OR unit_cost_cny >= 0");

            migrationBuilder.AddCheckConstraint(
                name: "ck_cost_corrections_cny",
                schema: "inventory",
                table: "cost_corrections",
                sql: "num_nonnulls(new_unit_cost_cny, new_exchange_rate) = 0 OR\n    (num_nonnulls(new_unit_cost_cny, new_exchange_rate) = 2 AND new_unit_cost_cny >= 0\n     AND new_exchange_rate BETWEEN 1000 AND 10000 AND new_unit_cost_vnd = round(new_unit_cost_cny * new_exchange_rate))");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Going back would forget the yuan prices and rates that were typed in. Fix forward instead.
            migrationBuilder.Sql("""
                DO $down$
                BEGIN
                  IF EXISTS (SELECT FROM inventory.receipts WHERE currency = 'CNY')
                     OR EXISTS (SELECT FROM inventory.receipt_lines WHERE unit_cost_cny IS NOT NULL)
                     OR EXISTS (SELECT FROM inventory.stock_movements WHERE unit_cost_cny IS NOT NULL)
                     OR EXISTS (SELECT FROM inventory.cost_corrections WHERE new_unit_cost_cny IS NOT NULL) THEN
                    RAISE EXCEPTION 'Yuan purchase prices exist; restore a backup or fix forward';
                  END IF;
                END
                $down$;
                """);

            migrationBuilder.DropCheckConstraint(
                name: "ck_mv_cny",
                schema: "inventory",
                table: "stock_movements");

            migrationBuilder.DropCheckConstraint(
                name: "ck_receipts_currency",
                schema: "inventory",
                table: "receipts");

            migrationBuilder.DropCheckConstraint(
                name: "ck_receipts_exchange_rate",
                schema: "inventory",
                table: "receipts");

            migrationBuilder.DropCheckConstraint(
                name: "ck_receipt_lines_unit_cost_cny",
                schema: "inventory",
                table: "receipt_lines");

            migrationBuilder.DropCheckConstraint(
                name: "ck_cost_corrections_cny",
                schema: "inventory",
                table: "cost_corrections");

            migrationBuilder.DropColumn(
                name: "exchange_rate",
                schema: "inventory",
                table: "stock_movements");

            migrationBuilder.DropColumn(
                name: "unit_cost_cny",
                schema: "inventory",
                table: "stock_movements");

            migrationBuilder.DropColumn(
                name: "currency",
                schema: "inventory",
                table: "receipts");

            migrationBuilder.DropColumn(
                name: "exchange_rate",
                schema: "inventory",
                table: "receipts");

            migrationBuilder.DropColumn(
                name: "unit_cost_cny",
                schema: "inventory",
                table: "receipt_lines");

            migrationBuilder.DropColumn(
                name: "new_exchange_rate",
                schema: "inventory",
                table: "cost_corrections");

            migrationBuilder.DropColumn(
                name: "new_unit_cost_cny",
                schema: "inventory",
                table: "cost_corrections");
        }
    }
}
