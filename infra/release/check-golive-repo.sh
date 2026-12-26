#!/bin/sh
# P3-12 Group 1 (Repo-Verifiable Gate) automated fail-closed verification.
# Proves repository hygiene, safe-by-default infra config, migration inventory,
# operational scripts, runbooks, CI contract, deploy rollback tests, and docs integrity.
# Does NOT sign off Group 2 (external VPS/TLS/legal/accounting/merchant operations).
set -eu

here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
root=$(CDPATH='' cd -- "$here/../.." && pwd)

pass() {
    printf 'PASS: %s\n' "$1"
}

fail() {
    printf 'FAIL: %s\n' "$1" >&2
    exit 1
}

require_file() {
    [ -f "$root/$1" ] || fail "Missing required file: $1"
}

# ---------------------------------------------------------------------------
# 1. Tracked secret / PII / backup hygiene
# ---------------------------------------------------------------------------
command -v git >/dev/null 2>&1 || fail 'git is required to inspect tracked repository files.'
secret_hits=$(git -C "$root" -c core.quotePath=false ls-files | awk '
{
    p = tolower($0)
    n = split(p, parts, "/")
    leaf = parts[n]
    bad = 0
    if ((leaf == ".env" || index(leaf, ".env.") == 1) && leaf !~ /\.example$/) bad = 1
    if (leaf ~ /\.(pem|key|pfx|p12|secret|dump|bak)$/ || leaf ~ /\.dump\.age$/ || leaf ~ /\.sql\.gz$/) bad = 1
    for (i = 1; i < n; i++) {
        if (parts[i] == "secrets") bad = 1
    }
    if (bad) print $0
}')
[ -z "$secret_hits" ] || fail "Tracked secret/backup-like files detected: $secret_hits"
pass '1/7 Git tracked tree has 0 secret/key/backup files.'

# ---------------------------------------------------------------------------
# 2. Caddyfile safe-by-default robots fragment & X-Store-Internal-Secret strip
# ---------------------------------------------------------------------------
caddyfile="$root/infra/caddy/Caddyfile"
noindex_frag="$root/infra/caddy/shop-robots.noindex.caddy"
indexable_frag="$root/infra/caddy/shop-robots.indexable.caddy"
require_file 'infra/caddy/Caddyfile'
require_file 'infra/caddy/shop-robots.noindex.caddy'
require_file 'infra/caddy/shop-robots.indexable.caddy'
require_file 'infra/caddy/direct.caddy'

awk '
function count_braces(line,    t, opens, closes) {
    t = line; opens = gsub(/\{/, "", t)
    t = line; closes = gsub(/\}/, "", t)
    return opens - closes
}
{
    line = $0
    if (block == "") {
        if (line ~ /^\(api\)[[:space:]]*\{/) { block = "api"; depth = count_braces(line); next }
        if (line ~ /^https:\/\/\{\$TP_SHOP_HOST\}[[:space:]]*\{/) { block = "shop"; depth = count_braces(line); next }
        if (line ~ /^https:\/\/\{\$TP_ADMIN_HOST\}[[:space:]]*\{/) { block = "admin"; depth = count_braces(line); next }
        next
    }
    if (block == "api") {
        if (line ~ /header_up[[:space:]]+-X-Store-Internal-Secret([[:space:]]|$)/) api_strip = 1
    } else if (block == "shop") {
        if (line ~ /import[[:space:]]+\/etc\/caddy\/shop-robots\.caddy([[:space:]]|$)/) shop_import = 1
        if (line ~ /X-Robots-Tag/) shop_hardcoded_robots = 1
        if (line ~ /reverse_proxy[[:space:]]+store:3000[[:space:]]*\{/) in_store_proxy = 1
        if (in_store_proxy && line ~ /header_up[[:space:]]+-X-Store-Internal-Secret([[:space:]]|$)/) store_strip = 1
    } else if (block == "admin") {
        if (line ~ /X-Robots-Tag[[:space:]]+"noindex, nofollow"/) admin_noindex = 1
    }
    depth += count_braces(line)
    if (block == "shop" && in_store_proxy && line ~ /^[[:space:]]*\}/) in_store_proxy = 0
    if (depth <= 0) { block = ""; depth = 0 }
}
END {
    if (!api_strip) { print "Missing header_up -X-Store-Internal-Secret in (api) block" > "/dev/stderr"; exit 1 }
    if (!shop_import) { print "Missing import /etc/caddy/shop-robots.caddy in shop block" > "/dev/stderr"; exit 1 }
    if (shop_hardcoded_robots) { print "Hardcoded X-Robots-Tag still present in shop block" > "/dev/stderr"; exit 1 }
    if (!store_strip) { print "Missing header_up -X-Store-Internal-Secret in reverse_proxy store:3000 block" > "/dev/stderr"; exit 1 }
    if (!admin_noindex) { print "Missing X-Robots-Tag noindex, nofollow in admin block" > "/dev/stderr"; exit 1 }
}
' "$caddyfile" || fail 'Caddyfile safe-by-default / secret-stripping verification failed.'

grep -Eq '^[[:space:]]*header[[:space:]]+X-Robots-Tag[[:space:]]+"noindex, nofollow"[[:space:]]*$' "$noindex_frag" ||
    fail 'infra/caddy/shop-robots.noindex.caddy must emit header X-Robots-Tag "noindex, nofollow".'
if grep -iFq 'noindex' "$indexable_frag"; then
    fail 'infra/caddy/shop-robots.indexable.caddy must not contain noindex.'
fi
# test-caddy-log.sh proves the effect with a real Caddy; this only stops the filter from being dropped.
for marker in \
    'log default {' \
    'request>headers delete' \
    'request>uri regexp' \
    'request>remote_ip ip_mask' \
    'request>client_ip ip_mask'
do
    grep -v '^[[:space:]]*#' "$caddyfile" | grep -Fq -- "$marker" || fail "Caddyfile log filter (NFR-04) missing: $marker"
done
pass '2/7 Caddyfile uses shop-robots fragment, strips X-Store-Internal-Secret on api+store, keeps admin noindex, filters its log.'

# ---------------------------------------------------------------------------
# 3. infra/compose.prod.yml safe-by-default & container hardening
# ---------------------------------------------------------------------------
compose_prod="$root/infra/compose.prod.yml"
require_file 'infra/compose.prod.yml'

awk '
/^services:/ { in_services = 1; next }
in_services && /^[^[:space:]]/ { in_services = 0; svc = "" }
in_services && /^  [a-z0-9_-]+:/ {
    svc = $1
    sub(/:$/, "", svc)
    next
}
/cap_drop:[[:space:]]*\[ALL\]/ { has_cap_drop = 1 }
/security_opt:[[:space:]]*\[no-new-privileges:true\]/ { has_no_new_priv = 1 }
in_services && svc == "caddy" {
    if ($0 ~ /\$\{TP_CADDY_SHOP_ROBOTS_FILE:-\.\/caddy\/shop-robots\.noindex\.caddy\}:\/etc\/caddy\/shop-robots\.caddy:ro/) caddy_robots = 1
}
in_services && svc == "api" {
    if ($0 ~ /SITE_INDEXABLE:[[:space:]]*\$\{TP_SITE_INDEXABLE:-false\}/) api_indexable = 1
    if ($0 ~ /^    ports:/) api_ports = 1
}
in_services && svc == "store" {
    if ($0 ~ /env_file:.*\/\.env\.store[[:space:]]*$/) store_env_file = 1
    if ($0 ~ /SITE_INDEXABLE:[[:space:]]*\$\{TP_SITE_INDEXABLE:-false\}/) store_indexable = 1
}
in_services && svc == "postgres" {
    if ($0 ~ /^    ports:/) pg_ports = 1
}
END {
    if (!caddy_robots) { print "caddy missing safe-by-default shop-robots.noindex.caddy volume mount" > "/dev/stderr"; exit 1 }
    if (!api_indexable) { print "api missing SITE_INDEXABLE: ${TP_SITE_INDEXABLE:-false}" > "/dev/stderr"; exit 1 }
    if (!store_indexable) { print "store missing SITE_INDEXABLE: ${TP_SITE_INDEXABLE:-false}" > "/dev/stderr"; exit 1 }
    if (!store_env_file) { print "store missing .env.store env_file" > "/dev/stderr"; exit 1 }
    if (api_ports) { print "api must not publish host ports in compose.prod.yml" > "/dev/stderr"; exit 1 }
    if (pg_ports) { print "postgres must not publish host ports in compose.prod.yml" > "/dev/stderr"; exit 1 }
    if (!has_cap_drop) { print "compose.prod.yml missing cap_drop: [ALL]" > "/dev/stderr"; exit 1 }
    if (!has_no_new_priv) { print "compose.prod.yml missing security_opt: [no-new-privileges:true]" > "/dev/stderr"; exit 1 }
}
' "$compose_prod" || fail 'infra/compose.prod.yml verification failed.'

# Limits that must agree across files: connections, memory of an 8 GB server, slow query log, image cache.
awk '
function megabytes(value) { return value ~ /g$/ ? value * 1024 : value * 1 }
/^services:/ { in_services = 1; next }
/^[^[:space:]]/ { in_services = 0; svc = "" }
in_services && /^  [a-z0-9_-]+:/ { svc = $1; sub(/:$/, "", svc); next }
svc != "" && $1 == "mem_limit:" { limit[svc] = megabytes($2); total += limit[svc] }
svc == "store" && $0 ~ /- store-images:\/app\/apps\/store\/\.next\/cache\/images$/ { image_cache = 1 }
svc == "store" && $0 ~ /:\/app\/apps\/store\/\.next(\/cache)?$/ { data_cache = 1 }
svc == "postgres" && $1 == "command:" {
    slow_log = $0 ~ /"log_min_duration_statement=500"/
    no_values = $0 ~ /"log_parameter_max_length=0"/ && $0 ~ /"log_parameter_max_length_on_error=0"/
    no_detail = $0 ~ /"log_error_verbosity=terse"/
    no_jit = $0 ~ /"jit=off"/
    if (match($0, /max_connections=[0-9]+/)) connections = substr($0, RSTART + 16, RLENGTH - 16)
}
END {
    count = split("caddy api store admin postgres", names, " ")
    for (i = 1; i <= count; i++) if (!limit[names[i]]) { print names[i] " has no mem_limit" > "/dev/stderr"; exit 1 }
    if (limit["store"] < 1024 || limit["api"] < 1024) { print "store and api need at least 1g" > "/dev/stderr"; exit 1 }
    if (total > 6144) { print "mem_limit values leave less than 2 GB of 8 GB to the system" > "/dev/stderr"; exit 1 }
    if (!image_cache) { print "store must keep its resized images in a volume" > "/dev/stderr"; exit 1 }
    if (data_cache) { print "store must not keep page data between releases" > "/dev/stderr"; exit 1 }
    if (!slow_log) { print "postgres must log slow statements" > "/dev/stderr"; exit 1 }
    if (!no_values) { print "postgres must not log parameter values" > "/dev/stderr"; exit 1 }
    if (!no_detail) { print "postgres must not log the DETAIL line of errors" > "/dev/stderr"; exit 1 }
    if (!no_jit) { print "postgres must run with jit=off" > "/dev/stderr"; exit 1 }
    # 40 for the API, 5 for migrations, 3 reserved for superusers, 10 for backup, health checks and operators.
    if (connections < 58) { print "max_connections is too low for the connection pools" > "/dev/stderr"; exit 1 }
}
' "$compose_prod" || fail 'infra/compose.prod.yml limits verification failed.'
grep -Fq 'Password=$runtime;Maximum Pool Size=40' "$root/infra/release/setup-host.sh" ||
    fail 'setup-host.sh must limit the API connection pool to 40.'
grep -Fq 'DefaultMaximumPoolSize = 40;' "$root/backend/src/TeaPremium.Infrastructure/Persistence/RuntimeConnectionString.cs" ||
    fail 'The API must limit its connection pool to 40 when the server configuration does not.'
grep -Fq ';Maximum Pool Size=5"' "$root/infra/release/migrate.sh" ||
    fail 'migrate.sh must limit its connection pool to 5.'
grep -Fq 'mkdir -p "/out/apps/store/.next/cache/images"' "$root/infra/Dockerfile.release-web" ||
    fail 'The store image must own the image cache directory, or its volume belongs to root.'
[ "$(grep -c '^[[:space:]]*import wait_for_release$' "$caddyfile")" -eq 3 ] ||
    fail 'Caddy must wait for api, store and admin while a release replaces them.'
grep -Eq '^[[:space:]]*header @adminNotStatic Cache-Control "no-store"$' "$caddyfile" &&
    grep -Eq '^[[:space:]]*@adminNotStatic not path /_next/static/\*$' "$caddyfile" ||
    fail 'Caddy must send no-store for everything in admin except /_next/static.'
pass '3/7 compose.prod.yml enforces safe-by-default indexable, .env.store, no DB/API ports, cap_drop + no-new-privileges.'

# ---------------------------------------------------------------------------
# 4. EF Core migrations (18) & PostgreSQL role/preflight SQL
# ---------------------------------------------------------------------------
mig_dir="$root/backend/src/TeaPremium.Infrastructure/Persistence/Migrations"
[ -d "$mig_dir" ] || fail 'Missing Migrations directory.'
require_file 'backend/src/TeaPremium.Infrastructure/Persistence/Migrations/202612061200_P3_17_NotFoundLogs.cs'
require_file 'backend/src/TeaPremium.Infrastructure/Persistence/Migrations/202612071000_P5_01_MarketingFoundation.cs'
require_file 'backend/src/TeaPremium.Infrastructure/Persistence/Migrations/202612081000_P5_07_ProductReviews.cs'
require_file 'backend/src/TeaPremium.Infrastructure/Persistence/Migrations/202612241159_StockCostAndLoss.cs'
require_file 'backend/src/TeaPremium.Infrastructure/Persistence/Migrations/202612241300_P1_05_NamedProductSku.cs'
require_file 'backend/src/TeaPremium.Infrastructure/Persistence/Migrations/202612250421_P1_09_CnyPurchasePrices.cs'

mig_count=0
for f in "$mig_dir"/*.cs; do
    [ -f "$f" ] || continue
    base=$(basename -- "$f")
    case "$base" in
        *.Designer.cs|AppDbContextModelSnapshot.cs) continue ;;
        *) mig_count=$((mig_count + 1)) ;;
    esac
done
[ "$mig_count" -eq 18 ] || fail "Expected 18 EF Core migrations, found $mig_count."

for sql in \
    infra/postgres/init-roles.sql \
    infra/postgres/preflight.sql \
    infra/postgres/protect-credentials.sql \
    infra/postgres/init-roles.sh
do
    require_file "$sql"
done
pass '4/7 18 EF Core migrations (through CnyPurchasePrices) and PostgreSQL role/preflight scripts verified.'

# ---------------------------------------------------------------------------
# 5. Operational release scripts & POSIX sh -n syntax checks
# ---------------------------------------------------------------------------
for rel_file in \
    infra/release/deploy.sh \
    infra/release/backup.sh \
    infra/release/restore.sh \
    infra/release/migrate.sh \
    infra/release/smoke.sh \
    infra/release/schema-status.sh \
    infra/release/test-deploy.sh \
    infra/release/remote-release.sh \
    infra/release/test-remote-release.sh \
    infra/release/test-caddy-log.sh \
    infra/release/setup-host.sh \
    infra/release/edge-firewall.sh \
    infra/release/check-golive-repo.sh \
    infra/release/local-drill.ps1 \
    infra/release/build-local.ps1 \
    infra/release/verify-restore.sql
do
    require_file "$rel_file"
done

sh_count=0
for script in "$root"/infra/release/*.sh "$root/infra/postgres/init-roles.sh"; do
    [ -f "$script" ] || continue
    sh -n "$script" || fail "POSIX shell syntax check failed: $script"
    sh_count=$((sh_count + 1))
done
[ "$sh_count" -ge 9 ] || fail "Expected at least 9 shell scripts under infra/, checked $sh_count."
pass "5/7 All operational scripts present and passed sh -n syntax check ($sh_count shell scripts)."

# ---------------------------------------------------------------------------
# 6. Required runbooks, E2E, Lighthouse & CI workflow contract
# ---------------------------------------------------------------------------
for doc_or_suite in \
    docs/operations/p3-10-infrastructure.md \
    docs/operations/p3-18-analytics-search-console-merchant.md \
    docs/operations/p3-12-golive-checklist.md \
    docs/operations/production-deploy.md \
    docs/plans/p0-closure-acceptance.md \
    tests/e2e/run-e2e.mjs \
    apps/store/tests/lighthouse/run-lighthouse.mjs \
    infra/Dockerfile.release-web \
    .github/workflows/ci.yml \
    .github/workflows/release-images.yml \
    .github/workflows/deploy.yml
do
    require_file "$doc_or_suite"
done

ci_yml="$root/.github/workflows/ci.yml"
for marker in \
    'name: Classify changes and validate docs' \
    'name: Backend and API contract' \
    'name: Frontend verification' \
    'name: Docker regression builds' \
    'name: Full-stack E2E verification' \
    "needs.scope.outputs.mode == 'full'"
do
    grep -Fq "$marker" "$ci_yml" || fail "CI workflow missing required marker: $marker"
done

# GAP-CAT-PREFIX-01: the seed never overwrites an existing type, so the operator must rename it by hand.
for doc in docs/operations/production-deploy.md docs/operations/p3-12-golive-checklist.md; do
    grep -F 'GAP-CAT-PREFIX-01' "$root/$doc" | grep -Fq '`ATS`' ||
        fail "$doc must tell the operator to change the teapot type to ATS (GAP-CAT-PREFIX-01)."
done

# setup-host.sh never rewrites an existing .env.store, so the operator must add this value by hand.
for doc in docs/operations/production-deploy.md docs/operations/p3-12-golive-checklist.md; do
    grep -Fq 'MEDIA_UPLOAD_ORIGIN' "$root/$doc" && grep -Fq 'CORS' "$root/$doc" ||
        fail "$doc must cover MEDIA_UPLOAD_ORIGIN and the CORS rule of the private bucket."
done
grep -Fq 'sh infra/release/check-golive-repo.sh' "$ci_yml" || fail 'CI must run check-golive-repo.sh.'

release_web="$root/infra/Dockerfile.release-web"
grep -Eq '^[[:space:]]*ARG[[:space:]]+MEDIA_PUBLIC_BASE_URL(=|$)' "$release_web" ||
    fail 'infra/Dockerfile.release-web missing ARG MEDIA_PUBLIC_BASE_URL.'
if grep -Eq '^[[:space:]]*ENV[[:space:]]+.*MEDIA_PUBLIC_BASE_URL' "$release_web"; then
    fail 'infra/Dockerfile.release-web must not set ENV MEDIA_PUBLIC_BASE_URL.'
fi

release_yml="$root/.github/workflows/release-images.yml"
for marker in \
    'vars.MEDIA_PUBLIC_BASE_URL' \
    '--build-arg "MEDIA_PUBLIC_BASE_URL=$MEDIA_PUBLIC_BASE_URL"' \
    "env.TP_BUILT_IMAGE != ''"
do
    grep -Fq -- "$marker" "$release_yml" || fail "Release images workflow missing required marker: $marker"
done
pass '6/7 Required runbooks, E2E/Lighthouse suites, CI 4+1 contract, and store MEDIA_PUBLIC_BASE_URL release wiring verified.'

# ---------------------------------------------------------------------------
# 7. Automated deploy rollback tests & Markdown docs validation
# ---------------------------------------------------------------------------
sh "$root/infra/release/test-deploy.sh" || fail 'infra/release/test-deploy.sh failed.'

py_cmd=''
for candidate in python3 python; do
    if command -v "$candidate" >/dev/null 2>&1 &&
        "$candidate" -c 'import sys; assert sys.version_info >= (3, 9)' >/dev/null 2>&1
    then
        py_cmd=$candidate
        break
    fi
done
if [ -z "$py_cmd" ] && command -v py >/dev/null 2>&1 &&
    py -3 -c 'import sys; assert sys.version_info >= (3, 9)' >/dev/null 2>&1
then
    py_cmd='py -3'
fi

if [ -n "$py_cmd" ]; then
    # shellcheck disable=SC2086
    $py_cmd - "$root" <<'PY' || fail 'Markdown validate_docs failed on Go-Live / infra documentation.'
import importlib.util
from pathlib import Path
import sys

root = Path(sys.argv[1]).resolve()
spec = importlib.util.spec_from_file_location("ci_fastpath", root / "scripts" / "ci-fastpath.py")
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
targets = [
    "docs/operations/p3-12-golive-checklist.md",
    "docs/operations/p3-10-infrastructure.md",
    "docs/operations/production-deploy.md",
    "docs/plans/p3-12-implementation.md",
    "infra/README.md",
]
mod.validate_docs(targets, root)
print(f"validate_docs PASS ({len(targets)} files)")
PY
else
    fail 'Python 3.9+ is required to run validate_docs.'
fi
pass '7/7 test-deploy.sh rollback tests and docs validation passed.'

printf 'GOLIVE_REPO_GATE=PASS\n'
