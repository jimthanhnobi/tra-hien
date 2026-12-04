using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace TeaPremium.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class P307Content : Migration
    {
        private static readonly string[] SearchOperators = ["gin_trgm_ops"];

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
                    WHERE n.nspname IN ('platform','iam','public','media','catalog','inventory','pricing','content','crm','sales','finance') AND a.grantee=0) THEN
                    RAISE EXCEPTION 'Unexpected PUBLIC object privileges';
                  END IF;
                  IF EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                    CROSS JOIN LATERAL aclexplode(c.relacl) a JOIN pg_roles gr ON gr.oid=a.grantee
                    WHERE n.nspname IN ('platform','iam','public','media','catalog','inventory','pricing','content','crm','sales','finance') AND
                      ((gr.rolname='tp_readonly' AND (a.privilege_type <> 'SELECT' OR a.is_grantable)) OR
                       (gr.rolname='tp_app' AND (a.is_grantable OR a.privilege_type IN ('TRUNCATE','TRIGGER','REFERENCES','MAINTAIN')
                         OR (c.relkind='S' AND a.privilege_type='UPDATE')
                         OR ((n.nspname,c.relname) IN (('sales','orders'),('sales','payments'),('sales','refunds'),('sales','order_status_history'),('crm','customers')) AND a.privilege_type='DELETE')
                         OR ((n.nspname,c.relname) IN (('platform','audit_logs'),('platform','administrative_data_imports'),('inventory','stock_movements')) AND a.privilege_type IN ('UPDATE','DELETE')))))) THEN
                    RAISE EXCEPTION 'Unexpected runtime/backup object privileges';
                  END IF;
                  IF EXISTS (SELECT FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid
                    JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(a.attacl) acl
                    WHERE n.nspname IN ('platform','iam','public','media','catalog','inventory','pricing','content','crm','sales','finance') AND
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
            migrationBuilder.CreateTable(
                name: "article_categories",
                schema: "content",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    slug = table.Column<string>(type: "text", nullable: false),
                    name = table.Column<string>(type: "text", nullable: false),
                    description = table.Column<string>(type: "text", nullable: true),
                    sort_order = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_article_categories", x => x.id);
                    table.CheckConstraint("ck_article_categories_slug", "slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'");
                });

            migrationBuilder.CreateTable(
                name: "authors",
                schema: "content",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    staff_id = table.Column<Guid>(type: "uuid", nullable: true),
                    slug = table.Column<string>(type: "text", nullable: false),
                    name = table.Column<string>(type: "text", nullable: false),
                    job_title = table.Column<string>(type: "text", nullable: true),
                    bio_html = table.Column<string>(type: "text", nullable: true),
                    avatar_media_id = table.Column<Guid>(type: "uuid", nullable: true),
                    status = table.Column<string>(type: "text", nullable: false, defaultValue: "draft"),
                    created_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "now()"),
                    updated_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "now()"),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_authors", x => x.id);
                    table.CheckConstraint("ck_authors_slug", "slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'");
                    table.CheckConstraint("ck_authors_status", "status IN ('draft','published')");
                    table.ForeignKey(
                        name: "FK_authors_assets_avatar_media_id",
                        column: x => x.avatar_media_id,
                        principalSchema: "media",
                        principalTable: "assets",
                        principalColumn: "id");
                });

            migrationBuilder.CreateTable(
                name: "pages",
                schema: "content",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    slug = table.Column<string>(type: "text", nullable: false),
                    kind = table.Column<string>(type: "text", nullable: false),
                    title = table.Column<string>(type: "text", nullable: false),
                    content_json = table.Column<string>(type: "jsonb", nullable: false),
                    content_html = table.Column<string>(type: "text", nullable: false),
                    status = table.Column<string>(type: "text", nullable: false, defaultValue: "draft"),
                    seo_title = table.Column<string>(type: "text", nullable: true),
                    seo_description = table.Column<string>(type: "text", nullable: true),
                    updated_by = table.Column<Guid>(type: "uuid", nullable: true),
                    updated_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "now()"),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_pages", x => x.id);
                    table.CheckConstraint("ck_pages_kind", "kind IN ('about','policy_return','policy_shipping','policy_payment','policy_privacy','terms','custom')");
                    table.CheckConstraint("ck_pages_slug", "slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'");
                    table.CheckConstraint("ck_pages_status", "status IN ('draft','published')");
                });

            migrationBuilder.CreateTable(
                name: "articles",
                schema: "content",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    slug = table.Column<string>(type: "text", nullable: false),
                    title = table.Column<string>(type: "text", nullable: false),
                    excerpt = table.Column<string>(type: "text", nullable: true),
                    content_json = table.Column<string>(type: "jsonb", nullable: false),
                    content_html = table.Column<string>(type: "text", nullable: false),
                    cover_media_id = table.Column<Guid>(type: "uuid", nullable: true),
                    cover_alt = table.Column<string>(type: "text", nullable: true),
                    category_id = table.Column<Guid>(type: "uuid", nullable: true),
                    author_id = table.Column<Guid>(type: "uuid", nullable: false),
                    created_by_staff_id = table.Column<Guid>(type: "uuid", nullable: false),
                    status = table.Column<string>(type: "text", nullable: false, defaultValue: "draft"),
                    published_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    focus_keyword = table.Column<string>(type: "text", nullable: true),
                    search_text = table.Column<string>(type: "text", nullable: false, defaultValue: ""),
                    seo_title = table.Column<string>(type: "text", nullable: true),
                    seo_description = table.Column<string>(type: "text", nullable: true),
                    canonical_url = table.Column<string>(type: "text", nullable: true),
                    robots_noindex = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    og_media_id = table.Column<Guid>(type: "uuid", nullable: true),
                    created_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "now()"),
                    updated_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "now()"),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_articles", x => x.id);
                    table.CheckConstraint("ck_articles_published", "status <> 'published' OR published_at IS NOT NULL");
                    table.CheckConstraint("ck_articles_slug", "slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'");
                    table.CheckConstraint("ck_articles_status", "status IN ('draft','in_review','published','archived')");
                    table.ForeignKey(
                        name: "FK_articles_article_categories_category_id",
                        column: x => x.category_id,
                        principalSchema: "content",
                        principalTable: "article_categories",
                        principalColumn: "id");
                    table.ForeignKey(
                        name: "FK_articles_assets_cover_media_id",
                        column: x => x.cover_media_id,
                        principalSchema: "media",
                        principalTable: "assets",
                        principalColumn: "id");
                    table.ForeignKey(
                        name: "FK_articles_assets_og_media_id",
                        column: x => x.og_media_id,
                        principalSchema: "media",
                        principalTable: "assets",
                        principalColumn: "id");
                    table.ForeignKey(
                        name: "FK_articles_authors_author_id",
                        column: x => x.author_id,
                        principalSchema: "content",
                        principalTable: "authors",
                        principalColumn: "id");
                });

            migrationBuilder.CreateTable(
                name: "article_links",
                schema: "content",
                columns: table => new
                {
                    article_id = table.Column<Guid>(type: "uuid", nullable: false),
                    target_type = table.Column<string>(type: "text", nullable: false),
                    target_id = table.Column<Guid>(type: "uuid", nullable: false),
                    sort_order = table.Column<int>(type: "integer", nullable: false, defaultValue: 0)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_article_links", x => new { x.article_id, x.target_type, x.target_id });
                    table.CheckConstraint("ck_article_links_target_type", "target_type IN ('product','material','artisan','category','product_type')");
                    table.ForeignKey(
                        name: "FK_article_links_articles_article_id",
                        column: x => x.article_id,
                        principalSchema: "content",
                        principalTable: "articles",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "ux_article_categories_slug",
                schema: "content",
                table: "article_categories",
                column: "slug",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_article_links_target",
                schema: "content",
                table: "article_links",
                columns: ["target_type", "target_id"]);

            migrationBuilder.CreateIndex(
                name: "ix_articles_search",
                schema: "content",
                table: "articles",
                column: "search_text")
                .Annotation("Npgsql:IndexMethod", "gin")
                .Annotation("Npgsql:IndexOperators", SearchOperators);

            migrationBuilder.CreateIndex(
                name: "ix_articles_status_pub",
                schema: "content",
                table: "articles",
                columns: ["status", "published_at"],
                descending: [false, true]);

            migrationBuilder.CreateIndex(
                name: "ux_articles_slug",
                schema: "content",
                table: "articles",
                column: "slug",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ux_authors_slug",
                schema: "content",
                table: "authors",
                column: "slug",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ux_authors_staff_id",
                schema: "content",
                table: "authors",
                column: "staff_id",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ux_pages_kind",
                schema: "content",
                table: "pages",
                column: "kind",
                unique: true,
                filter: "kind <> 'custom'");

            migrationBuilder.CreateIndex(
                name: "ux_pages_slug",
                schema: "content",
                table: "pages",
                column: "slug",
                unique: true);
            migrationBuilder.Sql("""
                REVOKE ALL ON content.article_categories, content.authors, content.articles, content.article_links, content.pages FROM PUBLIC, tp_app, tp_readonly;
                GRANT SELECT, INSERT, UPDATE, DELETE ON content.article_categories, content.authors, content.articles, content.article_links, content.pages TO tp_app;
                GRANT SELECT ON content.article_categories, content.authors, content.articles, content.article_links, content.pages TO tp_readonly;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "article_links",
                schema: "content");

            migrationBuilder.DropTable(
                name: "pages",
                schema: "content");

            migrationBuilder.DropTable(
                name: "articles",
                schema: "content");

            migrationBuilder.DropTable(
                name: "article_categories",
                schema: "content");

            migrationBuilder.DropTable(
                name: "authors",
                schema: "content");
        }
    }
}
