using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace TeaPremium.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class P507ProductReviews : Migration
    {
        private static readonly string[] ProductReviewsProductCreatedColumns = ["product_id", "created_at"];
        private static readonly bool[] ProductReviewsProductCreatedDescending = [false, true];

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                -- Shared by provisioning, dev-migrate and GrantsSql (frozen into each migration).
                DO $preflight$
                DECLARE
                  provisioning boolean := coalesce(current_setting('teapremium.provisioning', true), '') = 'on';
                  target text := current_setting('teapremium.target', true);
                  obj record;
                BEGIN
                  IF provisioning THEN
                    IF NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN
                      RAISE EXCEPTION 'Provisioning requires an authorized cluster administrator';
                    END IF;
                  ELSIF current_user <> 'tp_owner' THEN
                    RAISE EXCEPTION 'Migrations require a direct tp_owner login';
                  END IF;
                  FOREACH target IN ARRAY ARRAY['tp_owner','tp_app','tp_readonly'] LOOP
                    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = target) THEN
                      IF NOT provisioning THEN
                        RAISE EXCEPTION 'Missing role %. Run infra/postgres/init-roles.sql first', target;
                      END IF;
                    ELSIF EXISTS (SELECT FROM pg_roles WHERE rolname = target AND
                      (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls OR NOT rolcanlogin OR rolinherit)) THEN
                      RAISE EXCEPTION 'Unexpected attributes for %. Stop for owner-approved remediation', target;
                    END IF;
                  END LOOP;
                  IF EXISTS (SELECT FROM pg_auth_members m JOIN pg_roles a ON a.oid=m.roleid
                    JOIN pg_roles b ON b.oid=m.member
                    WHERE a.rolname IN ('tp_owner','tp_app','tp_readonly') OR b.rolname IN ('tp_owner','tp_app','tp_readonly')) THEN
                    RAISE EXCEPTION 'Unexpected role membership. Stop for owner-approved remediation';
                  END IF;
                  IF provisioning AND current_database() <> current_setting('teapremium.target', true) THEN RETURN; END IF;
                  IF (SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database()) <> 'tp_owner' THEN
                    RAISE EXCEPTION 'Unexpected database owner. No automatic ownership transfer';
                  END IF;
                  FOR obj IN SELECT extname FROM pg_extension
                    WHERE extname <> 'plpgsql' AND pg_get_userbyid(extowner) <> 'tp_owner'
                  LOOP RAISE EXCEPTION 'Unexpected extension owner: %', obj.extname; END LOOP;
                  IF EXISTS (SELECT FROM pg_roles r WHERE r.rolname IN ('tp_app','tp_readonly') AND
                    (has_database_privilege(r.oid,current_database(),'CREATE') OR
                     (NOT provisioning AND has_database_privilege(r.oid,current_database(),'TEMP')) OR
                     EXISTS (SELECT FROM pg_namespace n WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
                       AND has_schema_privilege(r.oid,n.oid,'CREATE')))) THEN
                    RAISE EXCEPTION 'Runtime/backup has unexpected CREATE privileges';
                  END IF;
                  IF EXISTS (SELECT FROM pg_database db CROSS JOIN LATERAL aclexplode(db.datacl) a
                    JOIN pg_roles gr ON gr.oid=a.grantee
                    WHERE db.datname=current_database() AND gr.rolname IN ('tp_app','tp_readonly')
                      AND (a.is_grantable OR a.privilege_type IN ('CREATE','TEMPORARY'))) THEN
                    RAISE EXCEPTION 'Unexpected runtime/backup database privileges';
                  END IF;
                  IF EXISTS (SELECT FROM pg_namespace n CROSS JOIN LATERAL aclexplode(n.nspacl) a
                    JOIN pg_roles gr ON gr.oid=a.grantee
                    WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
                      AND gr.rolname IN ('tp_app','tp_readonly') AND a.is_grantable) THEN
                    RAISE EXCEPTION 'Unexpected runtime/backup schema grant option. Stop for owner-approved remediation';
                  END IF;
                  FOR obj IN SELECT nspname FROM pg_namespace
                    WHERE nspname !~ '^pg_' AND nspname <> 'information_schema'
                      AND NOT (nspname='public' AND pg_get_userbyid(nspowner)='pg_database_owner')
                      AND pg_get_userbyid(nspowner) <> 'tp_owner'
                  LOOP RAISE EXCEPTION 'Unexpected schema owner: %', obj.nspname; END LOOP;
                  FOR obj IN SELECT n.nspname || '.' || c.relname AS name FROM pg_class c
                    JOIN pg_namespace n ON n.oid=c.relnamespace
                    WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
                      AND pg_get_userbyid(c.relowner) <> 'tp_owner'
                      AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid='pg_class'::regclass AND d.objid=c.oid AND d.deptype='e')
                  LOOP RAISE EXCEPTION 'Unexpected object owner: %', obj.name; END LOOP;
                  FOR obj IN SELECT n.nspname || '.' || p.proname AS name FROM pg_proc p
                    JOIN pg_namespace n ON n.oid=p.pronamespace
                    WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
                      AND pg_get_userbyid(p.proowner) <> 'tp_owner'
                      AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e')
                  LOOP RAISE EXCEPTION 'Unexpected function owner: %', obj.name; END LOOP;
                  IF EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                    CROSS JOIN LATERAL aclexplode(c.relacl) a
                    WHERE n.nspname IN ('platform','iam','public','media','catalog','inventory','pricing','content','crm','sales','finance','marketing') AND a.grantee=0) THEN
                    RAISE EXCEPTION 'Unexpected PUBLIC object privileges';
                  END IF;
                  IF EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                    CROSS JOIN LATERAL aclexplode(c.relacl) a JOIN pg_roles gr ON gr.oid=a.grantee
                    WHERE n.nspname IN ('platform','iam','public','media','catalog','inventory','pricing','content','crm','sales','finance','marketing') AND
                      ((gr.rolname='tp_readonly' AND (a.privilege_type <> 'SELECT' OR a.is_grantable)) OR
                       (gr.rolname='tp_app' AND (a.is_grantable OR a.privilege_type IN ('TRUNCATE','TRIGGER','REFERENCES','MAINTAIN')
                         OR (c.relkind='S' AND a.privilege_type='UPDATE')
                         OR ((n.nspname,c.relname) IN (('sales','orders'),('sales','payments'),('sales','refunds'),('sales','order_status_history'),('crm','customers')) AND a.privilege_type='DELETE')
                         OR ((n.nspname,c.relname) IN (('platform','audit_logs'),('platform','administrative_data_imports'),('inventory','stock_movements')) AND a.privilege_type IN ('UPDATE','DELETE')))))) THEN
                    RAISE EXCEPTION 'Unexpected runtime/backup object privileges';
                  END IF;
                  IF EXISTS (SELECT FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid
                    JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(a.attacl) acl
                    WHERE n.nspname IN ('platform','iam','public','media','catalog','inventory','pricing','content','crm','sales','finance','marketing') AND
                      (acl.grantee=0 OR acl.grantee IN (SELECT oid FROM pg_roles WHERE rolname IN ('tp_app','tp_readonly')))) THEN
                    RAISE EXCEPTION 'Unexpected column grants; explicit migration table ACLs cannot revoke them';
                  END IF;
                  IF EXISTS (SELECT FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a
                    LEFT JOIN pg_roles gr ON gr.oid=a.grantee
                    WHERE a.grantee=0 OR (gr.rolname='tp_app' AND
                      NOT (d.defaclobjtype='S' AND a.privilege_type='USAGE' AND NOT a.is_grantable)) OR
                      (gr.rolname='tp_readonly' AND (a.privilege_type <> 'SELECT' OR a.is_grantable))) THEN
                    RAISE EXCEPTION 'Unexpected default privileges';
                  END IF;
                  IF EXISTS (SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a
                    JOIN pg_roles gr ON gr.oid=a.grantee
                    WHERE gr.rolname IN ('tp_app','tp_readonly') AND a.is_grantable) THEN
                    RAISE EXCEPTION 'Unexpected runtime/backup function grant option';
                  END IF;
                END
                $preflight$;
                """);

            // GAP-P5-10: expand media.assets and media.upload_sessions purpose checks to allow 'review' (images <= 5 MiB, no SVG/video).
            migrationBuilder.DropCheckConstraint(
                name: "ck_assets_purpose",
                schema: "media",
                table: "assets");

            migrationBuilder.DropCheckConstraint(
                name: "ck_assets_size_by_kind",
                schema: "media",
                table: "assets");

            migrationBuilder.DropCheckConstraint(
                name: "ck_upload_size_by_kind",
                schema: "media",
                table: "upload_sessions");

            migrationBuilder.AddCheckConstraint(
                name: "ck_assets_purpose",
                schema: "media",
                table: "assets",
                sql: "purpose IN ('catalog','content','evidence','branding','review')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_assets_size_by_kind",
                schema: "media",
                table: "assets",
                sql: "(mime_type IN ('image/jpeg','image/png','image/webp','image/avif') AND byte_size > 0 AND ((purpose = 'review' AND byte_size <= 5242880) OR (purpose <> 'review' AND byte_size <= 15728640))) OR\n    (purpose = 'evidence' AND mime_type IN ('video/mp4','video/quicktime') AND byte_size > 0 AND byte_size <= 52428800)");

            migrationBuilder.AddCheckConstraint(
                name: "ck_upload_size_by_kind",
                schema: "media",
                table: "upload_sessions",
                sql: "purpose IN ('catalog','content','evidence','branding','review') AND (\n      (mime_type IN ('image/jpeg','image/png','image/webp','image/avif') AND expected_bytes > 0 AND ((purpose = 'review' AND expected_bytes <= 5242880) OR (purpose <> 'review' AND expected_bytes <= 15728640))) OR\n      (purpose = 'evidence' AND mime_type IN ('video/mp4','video/quicktime') AND expected_bytes > 0 AND expected_bytes <= 52428800))");

            migrationBuilder.CreateTable(
                name: "product_reviews",
                schema: "catalog",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    product_id = table.Column<Guid>(type: "uuid", nullable: false),
                    order_line_id = table.Column<Guid>(type: "uuid", nullable: false),
                    customer_id = table.Column<Guid>(type: "uuid", nullable: false),
                    rating = table.Column<short>(type: "smallint", nullable: false),
                    content = table.Column<string>(type: "text", nullable: false),
                    display_name = table.Column<string>(type: "text", nullable: false),
                    status = table.Column<string>(type: "text", nullable: false, defaultValueSql: "'pending'"),
                    reject_reason = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "now()"),
                    moderated_by = table.Column<Guid>(type: "uuid", nullable: true),
                    moderated_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_product_reviews", x => x.id);
                    table.UniqueConstraint("ux_product_reviews_order_line_id", x => x.order_line_id);
                    table.CheckConstraint("ck_product_reviews_content", "length(trim(content)) >= 20 AND length(content) <= 3000");
                    table.CheckConstraint("ck_product_reviews_rating", "rating BETWEEN 1 AND 5");
                    table.CheckConstraint("ck_product_reviews_reject_reason", "status <> 'rejected' OR reject_reason IS NOT NULL");
                    table.CheckConstraint("ck_product_reviews_status", "status IN ('pending','approved','rejected')");
                    table.ForeignKey(
                        name: "fk_product_reviews_customer_id",
                        column: x => x.customer_id,
                        principalSchema: "crm",
                        principalTable: "customers",
                        principalColumn: "id");
                    table.ForeignKey(
                        name: "fk_product_reviews_order_line_id",
                        column: x => x.order_line_id,
                        principalSchema: "sales",
                        principalTable: "order_lines",
                        principalColumn: "id");
                    table.ForeignKey(
                        name: "fk_product_reviews_product_id",
                        column: x => x.product_id,
                        principalSchema: "catalog",
                        principalTable: "products",
                        principalColumn: "id");
                });

            migrationBuilder.CreateTable(
                name: "review_media",
                schema: "catalog",
                columns: table => new
                {
                    review_id = table.Column<Guid>(type: "uuid", nullable: false),
                    asset_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_review_media", x => new { x.review_id, x.asset_id });
                    table.ForeignKey(
                        name: "fk_review_media_asset_id",
                        column: x => x.asset_id,
                        principalSchema: "media",
                        principalTable: "assets",
                        principalColumn: "id");
                    table.ForeignKey(
                        name: "fk_review_media_review_id",
                        column: x => x.review_id,
                        principalSchema: "catalog",
                        principalTable: "product_reviews",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "ix_reviews_product",
                schema: "catalog",
                table: "product_reviews",
                columns: ProductReviewsProductCreatedColumns,
                descending: ProductReviewsProductCreatedDescending,
                filter: "status = 'approved'");

            migrationBuilder.Sql("""
                REVOKE ALL ON catalog.product_reviews,catalog.review_media FROM PUBLIC,tp_app,tp_readonly;
                GRANT SELECT,INSERT,UPDATE,DELETE ON catalog.product_reviews,catalog.review_media TO tp_app;
                REVOKE TRUNCATE,MAINTAIN ON catalog.product_reviews,catalog.review_media FROM tp_app;
                GRANT SELECT ON catalog.product_reviews,catalog.review_media TO tp_readonly;
                -- Shared by provisioning, dev-migrate and GrantsSql (frozen into each migration).
                DO $preflight$
                DECLARE
                  provisioning boolean := coalesce(current_setting('teapremium.provisioning', true), '') = 'on';
                  target text := current_setting('teapremium.target', true);
                  obj record;
                BEGIN
                  IF provisioning THEN
                    IF NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN
                      RAISE EXCEPTION 'Provisioning requires an authorized cluster administrator';
                    END IF;
                  ELSIF current_user <> 'tp_owner' THEN
                    RAISE EXCEPTION 'Migrations require a direct tp_owner login';
                  END IF;
                  FOREACH target IN ARRAY ARRAY['tp_owner','tp_app','tp_readonly'] LOOP
                    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = target) THEN
                      IF NOT provisioning THEN
                        RAISE EXCEPTION 'Missing role %. Run infra/postgres/init-roles.sql first', target;
                      END IF;
                    ELSIF EXISTS (SELECT FROM pg_roles WHERE rolname = target AND
                      (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls OR NOT rolcanlogin OR rolinherit)) THEN
                      RAISE EXCEPTION 'Unexpected attributes for %. Stop for owner-approved remediation', target;
                    END IF;
                  END LOOP;
                  IF EXISTS (SELECT FROM pg_auth_members m JOIN pg_roles a ON a.oid=m.roleid
                    JOIN pg_roles b ON b.oid=m.member
                    WHERE a.rolname IN ('tp_owner','tp_app','tp_readonly') OR b.rolname IN ('tp_owner','tp_app','tp_readonly')) THEN
                    RAISE EXCEPTION 'Unexpected role membership. Stop for owner-approved remediation';
                  END IF;
                  IF provisioning AND current_database() <> current_setting('teapremium.target', true) THEN RETURN; END IF;
                  IF (SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database()) <> 'tp_owner' THEN
                    RAISE EXCEPTION 'Unexpected database owner. No automatic ownership transfer';
                  END IF;
                  FOR obj IN SELECT extname FROM pg_extension
                    WHERE extname <> 'plpgsql' AND pg_get_userbyid(extowner) <> 'tp_owner'
                  LOOP RAISE EXCEPTION 'Unexpected extension owner: %', obj.extname; END LOOP;
                  IF EXISTS (SELECT FROM pg_roles r WHERE r.rolname IN ('tp_app','tp_readonly') AND
                    (has_database_privilege(r.oid,current_database(),'CREATE') OR
                     (NOT provisioning AND has_database_privilege(r.oid,current_database(),'TEMP')) OR
                     EXISTS (SELECT FROM pg_namespace n WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
                       AND has_schema_privilege(r.oid,n.oid,'CREATE')))) THEN
                    RAISE EXCEPTION 'Runtime/backup has unexpected CREATE privileges';
                  END IF;
                  IF EXISTS (SELECT FROM pg_database db CROSS JOIN LATERAL aclexplode(db.datacl) a
                    JOIN pg_roles gr ON gr.oid=a.grantee
                    WHERE db.datname=current_database() AND gr.rolname IN ('tp_app','tp_readonly')
                      AND (a.is_grantable OR a.privilege_type IN ('CREATE','TEMPORARY'))) THEN
                    RAISE EXCEPTION 'Unexpected runtime/backup database privileges';
                  END IF;
                  IF EXISTS (SELECT FROM pg_namespace n CROSS JOIN LATERAL aclexplode(n.nspacl) a
                    JOIN pg_roles gr ON gr.oid=a.grantee
                    WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
                      AND gr.rolname IN ('tp_app','tp_readonly') AND a.is_grantable) THEN
                    RAISE EXCEPTION 'Unexpected runtime/backup schema grant option. Stop for owner-approved remediation';
                  END IF;
                  FOR obj IN SELECT nspname FROM pg_namespace
                    WHERE nspname !~ '^pg_' AND nspname <> 'information_schema'
                      AND NOT (nspname='public' AND pg_get_userbyid(nspowner)='pg_database_owner')
                      AND pg_get_userbyid(nspowner) <> 'tp_owner'
                  LOOP RAISE EXCEPTION 'Unexpected schema owner: %', obj.nspname; END LOOP;
                  FOR obj IN SELECT n.nspname || '.' || c.relname AS name FROM pg_class c
                    JOIN pg_namespace n ON n.oid=c.relnamespace
                    WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
                      AND pg_get_userbyid(c.relowner) <> 'tp_owner'
                      AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid='pg_class'::regclass AND d.objid=c.oid AND d.deptype='e')
                  LOOP RAISE EXCEPTION 'Unexpected object owner: %', obj.name; END LOOP;
                  FOR obj IN SELECT n.nspname || '.' || p.proname AS name FROM pg_proc p
                    JOIN pg_namespace n ON n.oid=p.pronamespace
                    WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
                      AND pg_get_userbyid(p.proowner) <> 'tp_owner'
                      AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e')
                  LOOP RAISE EXCEPTION 'Unexpected function owner: %', obj.name; END LOOP;
                  IF EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                    CROSS JOIN LATERAL aclexplode(c.relacl) a
                    WHERE n.nspname IN ('platform','iam','public','media','catalog','inventory','pricing','content','crm','sales','finance','marketing') AND a.grantee=0) THEN
                    RAISE EXCEPTION 'Unexpected PUBLIC object privileges';
                  END IF;
                  IF EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                    CROSS JOIN LATERAL aclexplode(c.relacl) a JOIN pg_roles gr ON gr.oid=a.grantee
                    WHERE n.nspname IN ('platform','iam','public','media','catalog','inventory','pricing','content','crm','sales','finance','marketing') AND
                      ((gr.rolname='tp_readonly' AND (a.privilege_type <> 'SELECT' OR a.is_grantable)) OR
                       (gr.rolname='tp_app' AND (a.is_grantable OR a.privilege_type IN ('TRUNCATE','TRIGGER','REFERENCES','MAINTAIN')
                         OR (c.relkind='S' AND a.privilege_type='UPDATE')
                         OR ((n.nspname,c.relname) IN (('sales','orders'),('sales','payments'),('sales','refunds'),('sales','order_status_history'),('crm','customers')) AND a.privilege_type='DELETE')
                         OR ((n.nspname,c.relname) IN (('platform','audit_logs'),('platform','administrative_data_imports'),('inventory','stock_movements')) AND a.privilege_type IN ('UPDATE','DELETE')))))) THEN
                    RAISE EXCEPTION 'Unexpected runtime/backup object privileges';
                  END IF;
                  IF EXISTS (SELECT FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid
                    JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(a.attacl) acl
                    WHERE n.nspname IN ('platform','iam','public','media','catalog','inventory','pricing','content','crm','sales','finance','marketing') AND
                      (acl.grantee=0 OR acl.grantee IN (SELECT oid FROM pg_roles WHERE rolname IN ('tp_app','tp_readonly')))) THEN
                    RAISE EXCEPTION 'Unexpected column grants; explicit migration table ACLs cannot revoke them';
                  END IF;
                  IF EXISTS (SELECT FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a
                    LEFT JOIN pg_roles gr ON gr.oid=a.grantee
                    WHERE a.grantee=0 OR (gr.rolname='tp_app' AND
                      NOT (d.defaclobjtype='S' AND a.privilege_type='USAGE' AND NOT a.is_grantable)) OR
                      (gr.rolname='tp_readonly' AND (a.privilege_type <> 'SELECT' OR a.is_grantable))) THEN
                    RAISE EXCEPTION 'Unexpected default privileges';
                  END IF;
                  IF EXISTS (SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a
                    JOIN pg_roles gr ON gr.oid=a.grantee
                    WHERE gr.rolname IN ('tp_app','tp_readonly') AND a.is_grantable) THEN
                    RAISE EXCEPTION 'Unexpected runtime/backup function grant option';
                  END IF;
                END
                $preflight$;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "review_media",
                schema: "catalog");

            migrationBuilder.DropTable(
                name: "product_reviews",
                schema: "catalog");

            migrationBuilder.DropCheckConstraint(
                name: "ck_upload_size_by_kind",
                schema: "media",
                table: "upload_sessions");

            migrationBuilder.DropCheckConstraint(
                name: "ck_assets_size_by_kind",
                schema: "media",
                table: "assets");

            migrationBuilder.DropCheckConstraint(
                name: "ck_assets_purpose",
                schema: "media",
                table: "assets");

            migrationBuilder.AddCheckConstraint(
                name: "ck_assets_purpose",
                schema: "media",
                table: "assets",
                sql: "purpose IN ('catalog','content','evidence','branding')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_assets_size_by_kind",
                schema: "media",
                table: "assets",
                sql: "(mime_type IN ('image/jpeg','image/png','image/webp','image/avif') AND byte_size > 0 AND byte_size <= 15728640) OR\n    (purpose = 'evidence' AND mime_type IN ('video/mp4','video/quicktime') AND byte_size > 0 AND byte_size <= 52428800)");

            migrationBuilder.AddCheckConstraint(
                name: "ck_upload_size_by_kind",
                schema: "media",
                table: "upload_sessions",
                sql: "purpose IN ('catalog','content','evidence','branding') AND (\n      (mime_type IN ('image/jpeg','image/png','image/webp','image/avif') AND expected_bytes > 0 AND expected_bytes <= 15728640) OR\n      (purpose = 'evidence' AND mime_type IN ('video/mp4','video/quicktime') AND expected_bytes > 0 AND expected_bytes <= 52428800))");
        }
    }
}
