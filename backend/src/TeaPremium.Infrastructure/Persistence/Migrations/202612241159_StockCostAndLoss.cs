using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace TeaPremium.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class StockCostAndLoss : Migration
    {
        private static readonly string[] VariantTimeColumns = ["variant_id", "occurred_at"];
        private static readonly bool[] VariantTimeDescending = [false, true];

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
                         OR ((n.nspname,c.relname) IN (('platform','audit_logs'),('platform','administrative_data_imports'),('inventory','stock_movements'),('inventory','cost_corrections')) AND a.privilege_type IN ('UPDATE','DELETE')))))) THEN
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

            migrationBuilder.DropIndex(
                name: "ux_shipment_active_order",
                schema: "sales",
                table: "shipments");

            migrationBuilder.DropCheckConstraint(
                name: "ck_shipments_status",
                schema: "sales",
                table: "shipments");

            migrationBuilder.AddColumn<DateTime>(
                name: "lost_at",
                schema: "sales",
                table: "shipments",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "cost_corrections",
                schema: "inventory",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    variant_id = table.Column<Guid>(type: "uuid", nullable: false),
                    movement_id = table.Column<Guid>(type: "uuid", nullable: false),
                    old_unit_cost_vnd = table.Column<long>(type: "bigint", nullable: false),
                    new_unit_cost_vnd = table.Column<long>(type: "bigint", nullable: false),
                    avg_cost_before_vnd = table.Column<long>(type: "bigint", nullable: true),
                    avg_cost_after_vnd = table.Column<long>(type: "bigint", nullable: false),
                    on_hand = table.Column<int>(type: "integer", nullable: false),
                    expensed_vnd = table.Column<long>(type: "bigint", nullable: false),
                    reason = table.Column<string>(type: "text", nullable: false),
                    actor_id = table.Column<Guid>(type: "uuid", nullable: false),
                    occurred_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_cost_corrections", x => x.id);
                    table.CheckConstraint("ck_cost_corrections_avg_cost_after_vnd", "avg_cost_after_vnd >= 0");
                    table.CheckConstraint("ck_cost_corrections_avg_cost_before_vnd", "avg_cost_before_vnd IS NULL OR avg_cost_before_vnd >= 0");
                    table.CheckConstraint("ck_cost_corrections_new_unit_cost_vnd", "new_unit_cost_vnd >= 0 AND new_unit_cost_vnd <> old_unit_cost_vnd");
                    table.CheckConstraint("ck_cost_corrections_old_unit_cost_vnd", "old_unit_cost_vnd >= 0");
                    table.CheckConstraint("ck_cost_corrections_on_hand", "on_hand >= 0");
                    table.CheckConstraint("ck_cost_corrections_reason", "length(trim(reason)) >= 3");
                    table.ForeignKey(
                        name: "fk_cost_corrections_movement_id",
                        column: x => x.movement_id,
                        principalSchema: "inventory",
                        principalTable: "stock_movements",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_cost_corrections_variant_id",
                        column: x => x.variant_id,
                        principalSchema: "catalog",
                        principalTable: "variants",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "ux_shipment_active_order",
                schema: "sales",
                table: "shipments",
                column: "order_id",
                unique: true,
                filter: "purpose = 'order' AND status NOT IN ('cancelled','failed','returned','lost')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_shipments_status",
                schema: "sales",
                table: "shipments",
                sql: "status IN ('created','picked_up','in_transit','delivered','failed','returned','lost','cancelled')");

            migrationBuilder.CreateIndex(
                name: "ix_cost_corrections_movement",
                schema: "inventory",
                table: "cost_corrections",
                column: "movement_id");

            migrationBuilder.CreateIndex(
                name: "ix_cost_corrections_time",
                schema: "inventory",
                table: "cost_corrections",
                column: "occurred_at");

            migrationBuilder.CreateIndex(
                name: "ix_cost_corrections_variant_time",
                schema: "inventory",
                table: "cost_corrections",
                columns: VariantTimeColumns,
                descending: VariantTimeDescending);

            migrationBuilder.Sql("""
                REVOKE ALL ON inventory.cost_corrections FROM PUBLIC,tp_app,tp_readonly;
                GRANT SELECT,INSERT ON inventory.cost_corrections TO tp_app;
                GRANT SELECT ON inventory.cost_corrections TO tp_readonly;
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
                         OR ((n.nspname,c.relname) IN (('platform','audit_logs'),('platform','administrative_data_imports'),('inventory','stock_movements'),('inventory','cost_corrections')) AND a.privilege_type IN ('UPDATE','DELETE')))))) THEN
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
            // Going back would drop money records and leave a status the old schema refuses. Fix forward instead.
            migrationBuilder.Sql("""
                DO $down$
                BEGIN
                  IF EXISTS (SELECT FROM inventory.cost_corrections)
                     OR EXISTS (SELECT FROM sales.shipments WHERE status = 'lost' OR lost_at IS NOT NULL) THEN
                    RAISE EXCEPTION 'Cost corrections or lost shipments exist; restore a backup or fix forward';
                  END IF;
                END
                $down$;
                """);

            migrationBuilder.DropTable(
                name: "cost_corrections",
                schema: "inventory");

            migrationBuilder.DropIndex(
                name: "ux_shipment_active_order",
                schema: "sales",
                table: "shipments");

            migrationBuilder.DropCheckConstraint(
                name: "ck_shipments_status",
                schema: "sales",
                table: "shipments");

            migrationBuilder.DropColumn(
                name: "lost_at",
                schema: "sales",
                table: "shipments");

            migrationBuilder.CreateIndex(
                name: "ux_shipment_active_order",
                schema: "sales",
                table: "shipments",
                column: "order_id",
                unique: true,
                filter: "purpose = 'order' AND status NOT IN ('cancelled','failed','returned')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_shipments_status",
                schema: "sales",
                table: "shipments",
                sql: "status IN ('created','picked_up','in_transit','delivered','failed','returned','cancelled')");
        }
    }
}
