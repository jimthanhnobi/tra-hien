using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace TeaPremium.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class P105NamedProductSku : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // BR-CAT-14 (owner-approved 24/12/2026): base SKUs are read from the product name. Existing numbered bases stay valid.
            migrationBuilder.DropCheckConstraint(
                name: "ck_products_sku_base",
                schema: "catalog",
                table: "products");

            migrationBuilder.AddCheckConstraint(
                name: "ck_products_sku_base",
                schema: "catalog",
                table: "products",
                sql: "sku_base ~ '^[A-Z0-9][A-Z0-9-]{1,39}$'");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Rejected by PostgreSQL, leaving everything unchanged, while any name-based SKU exists: codes are never rewritten silently.
            migrationBuilder.DropCheckConstraint(
                name: "ck_products_sku_base",
                schema: "catalog",
                table: "products");

            migrationBuilder.AddCheckConstraint(
                name: "ck_products_sku_base",
                schema: "catalog",
                table: "products",
                sql: "sku_base ~ '^[A-Z]{2,4}-[A-Z]{2,3}-[0-9]{4,}$' AND length(sku_base) <= 40");
        }
    }
}
