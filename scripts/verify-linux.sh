#!/usr/bin/env bash
# CI-equivalent local verification inside infra/Dockerfile.tools. Invoke via scripts/verify-linux.ps1.
# Modes:
#   backend  (default) = CI job "Backend and API contract": classifier tests, locked restore,
#            build -warnaserror, format whitespace, all backend tests on PostgreSQL 17 Testcontainers,
#            zero-skip check, idempotent migration SQL, check:api.
#   api      = regenerate OpenAPI + TypeScript client from the real API; outputs copied to /out/api-client.
#   frontend = CI job "Frontend verification": frozen install, lint, typecheck, builds, tests.
#   full     = backend + frontend.
#   docs     = fail-closed local docs-only candidate validation against read-only /src snapshot (no Docker socket, no PG).
#   e2e      = full-stack Playwright E2E against ephemeral PG17 + API + Store + Admin over HTTPS reverse proxy.
# Env: TEST_FILTER = dotnet test --filter expression for focused runs (backend/full only; never valid with -Manifest).
# The worktree is never mounted: /src (and optional /src.tar) is a read-only, filtered snapshot made by
# verify-linux.ps1 (tracked + untracked-not-ignored files only).
set -euo pipefail
exec 2>&1

MODE="${1:-backend}"
RAW_TEST_FILTER="${TEST_FILTER:-}"
TEST_FILTER="$(printf '%s' "$RAW_TEST_FILTER" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')"
SRC=/src
SRC_TAR=/src.tar
WORK=/work
OUT=/out
PNPM_STORE="${PNPM_STORE:-/cache/pnpm-store}"
WORKSPACE_INSTALLED=0
case "$MODE" in
  backend|api|frontend|full|docs|e2e) ;;
  *) echo "Usage: verify-linux.sh backend|api|frontend|full|docs|e2e"; exit 2 ;;
esac
if [ -n "$RAW_TEST_FILTER" ] && [ -z "$TEST_FILTER" ]; then
  echo "FAIL: TEST_FILTER cannot be whitespace-only"
  exit 2
fi
if [ -n "$TEST_FILTER" ] && [ "$MODE" != "backend" ] && [ "$MODE" != "full" ]; then
  echo "FAIL: TEST_FILTER is only valid with mode backend or full (got mode=$MODE)"
  exit 2
fi

case "$MODE" in
  backend)  COVERAGE="$( [ -n "$TEST_FILTER" ] && printf '%s' 'FOCUSED_BACKEND' || printf '%s' 'FULL_BACKEND' )" ;;
  full)     COVERAGE="$( [ -n "$TEST_FILTER" ] && printf '%s' 'FOCUSED_ALL' || printf '%s' 'FULL_ALL' )" ;;
  api)      COVERAGE="API" ;;
  frontend) COVERAGE="FRONTEND" ;;
  docs)     COVERAGE="DOCS" ;;
  e2e)      COVERAGE="E2E" ;;
esac

T0=$(date +%s)
step() { printf '\n=== [%4ss] %s ===\n' "$(( $(date +%s) - T0 ))" "$*"; }
pnpm_install() { corepack pnpm install --frozen-lockfile --store-dir "$PNPM_STORE" "$@"; }

check_no_secrets_in_dir() {
  local dir="$1"
  local secrets
  secrets="$(find "$dir" -type f \( \
    \( \( -iname '.env' -o -iname '.env.*' \) ! -iname '*.example' \) \
    -o -iname '*.pfx' -o -iname '*.p12' -o -iname '*.pem' -o -iname '*.key' -o -iname '*.secret' \
    -o -ipath '*/secrets/*' \
  \) -print)"
  if [ -n "$secrets" ]; then
    echo "FAIL: secret-like files must not enter the container:"
    echo "$secrets"
    exit 4
  fi
}

if [ "$MODE" = "backend" ] || [ "$MODE" = "full" ] || [ "$MODE" = "e2e" ]; then
  # Docker Desktop maps host.docker.internal to both IPv4 and IPv6; this container has no IPv6 route,
  # so Testcontainers connections fail intermittently with "Network is unreachable". Keep the host NAME
  # (application guards allowlist it) but drop its IPv6 entries from this throwaway container's /etc/hosts.
  if grep -qE '^[0-9a-fA-F:]*:[0-9a-fA-F:]*[[:space:]].*host\.docker\.internal' /etc/hosts 2>/dev/null; then
    grep -vE '^[0-9a-fA-F:]*:[0-9a-fA-F:]*[[:space:]].*host\.docker\.internal' /etc/hosts > /tmp/hosts.ipv4
    cat /tmp/hosts.ipv4 > /etc/hosts
  fi
  echo "Testcontainers host: ${TESTCONTAINERS_HOST_OVERRIDE:-<default>} -> $(getent hosts host.docker.internal | awk '{ print $1 }' | tr '\n' ' ')"
fi

summarize_trx() {
  python3 - "$1" <<'PY'
import collections, glob, sys, xml.etree.ElementTree as ET
ns = {"t": "http://microsoft.com/schemas/VisualStudio/TeamTest/2010"}
files = sorted(glob.glob(sys.argv[1] + "/**/*.trx", recursive=True))
if not files:
    print("No TRX files produced."); sys.exit(0)
by_class = collections.defaultdict(float)
for f in files:
    root = ET.parse(f).getroot()
    c = root.find(".//t:Counters", ns).attrib
    print(f"{f.rsplit('/', 1)[-1]}: total={c['total']} executed={c['executed']} passed={c['passed']} failed={c['failed']}")
    for r in root.findall(".//t:UnitTestResult", ns):
        h, m, s = r.attrib.get("duration", "0:0:0").split(":")
        by_class[r.attrib.get("testName", "").split("(")[0].rsplit(".", 1)[0]] += int(h) * 3600 + int(m) * 60 + float(s)
print("--- slowest test classes (sum of durations) ---")
for name, sec in sorted(by_class.items(), key=lambda x: -x[1])[:10]:
    print(f"  {sec:7.1f}s  {name}")
PY
}

backend() {
  if [ -z "$TEST_FILTER" ]; then
    step "CI scope classifier regression"
    python3 scripts/test-ci-fastpath.py
    step "Locked restore, build -warnaserror, format whitespace"
    dotnet restore backend/TeaPremium.sln --locked-mode
    dotnet build backend/TeaPremium.sln --no-restore -warnaserror
    dotnet format whitespace backend/TeaPremium.sln --verify-no-changes --no-restore
  else
    step "Locked restore and build -warnaserror (focused run)"
    dotnet restore backend/TeaPremium.sln --locked-mode
    dotnet build backend/TeaPremium.sln --no-restore -warnaserror
    echo "FOCUSED RUN: classifier regression and dotnet format whitespace NOT RUN."
  fi
  dotnet build-server shutdown >/dev/null 2>&1 || true
  step "Backend tests on PostgreSQL 17 Testcontainers${TEST_FILTER:+ (filter: $TEST_FILTER)}"
  for exe in ffmpeg ffprobe docker; do
    command -v "$exe" >/dev/null || { echo "FAIL: required executable '$exe' is missing in the tools image"; exit 1; }
  done
  local results="$WORK/artifacts/test-results" rc=0
  local args=(backend/TeaPremium.sln --no-build --no-restore --logger trx --results-directory "$results")
  if [ -n "$TEST_FILTER" ]; then args+=(--filter "$TEST_FILTER"); fi
  # Same parallelism as the 4-core GitHub runner. One thread per host core made the Docker VM swap, and
  # unrelated tests then hit their timeouts.
  args+=(-- xUnit.MaxParallelThreads=4)
  dotnet test "${args[@]}" || rc=$?
  summarize_trx "$results" || true
  mkdir -p "$OUT/test-results"
  cp "$results"/*.trx "$OUT/test-results/" 2>/dev/null || true
  if [ "$rc" -ne 0 ]; then echo "FAIL: dotnet test exited with $rc"; exit "$rc"; fi
  if [ -z "$TEST_FILTER" ]; then
    step "Reject skipped or empty test runs"
    pwsh -NoProfile -File scripts/check-test-results.ps1 -Directory "$results"
    step "Idempotent migration SQL without a database"
    pwsh -NoProfile -File scripts/migrations.ps1
    cp artifacts/migrations.sql "$OUT/"
    step "API contract matches the committed client"
    if [ "$MODE" = "full" ]; then
      pnpm_install
      WORKSPACE_INSTALLED=1
    else
      pnpm_install --filter '@teapremium/api-client...'
    fi
    corepack pnpm check:api
  else
    echo "FOCUSED RUN: zero-skip check, migrations.ps1, and check:api NOT RUN; run the full suite before READY_FOR_LOCAL_G4."
  fi
}

api() {
  step "Locked restore of the API project"
  dotnet restore backend/src/TeaPremium.Api --locked-mode
  step "Generate OpenAPI and TypeScript client from the real API"
  pnpm_install --filter '@teapremium/api-client...'
  corepack pnpm generate:api
  mkdir -p "$OUT/api-client"
  cp packages/api-client/openapi.json "$OUT/api-client/openapi.json"
  cp packages/api-client/src/generated/schema.ts "$OUT/api-client/schema.ts"
  sha256sum "$OUT/api-client/openapi.json" "$OUT/api-client/schema.ts"
  if cmp -s packages/api-client/openapi.json "$SRC/packages/api-client/openapi.json" \
    && cmp -s packages/api-client/src/generated/schema.ts "$SRC/packages/api-client/src/generated/schema.ts"; then
    echo "GENERATED CONTRACT: identical to the worktree."
  else
    echo "GENERATED CONTRACT: differs from the worktree (use -WriteBack to apply)."
  fi
}

frontend() {
  if [ "$WORKSPACE_INSTALLED" -ne 1 ]; then
    step "Frozen workspace install"
    pnpm_install
    WORKSPACE_INSTALLED=1
  else
    step "Frozen workspace install (reused from full mode)"
  fi
  step "Lint and typecheck (parallel)"
  corepack pnpm lint &
  local pid_lint=$!
  corepack pnpm typecheck &
  local pid_typecheck=$!
  local rc_lint=0 rc_typecheck=0
  wait "$pid_lint" || rc_lint=$?
  wait "$pid_typecheck" || rc_typecheck=$?
  if [ "$rc_lint" -ne 0 ] || [ "$rc_typecheck" -ne 0 ]; then
    echo "FAIL: lint (rc=$rc_lint) / typecheck (rc=$rc_typecheck)"
    exit 1
  fi
  step "Production builds"
  corepack pnpm build
  step "Playwright Chromium and frontend tests"
  if ! find "${PLAYWRIGHT_BROWSERS_PATH:-/cache/ms-playwright}" -maxdepth 4 -type f -name 'chrome' 2>/dev/null | grep -q .; then
    corepack pnpm --filter @teapremium/admin exec playwright install chromium
  else
    echo "Playwright Chromium binary found in cache (${PLAYWRIGHT_BROWSERS_PATH:-/cache/ms-playwright}); skipping download."
  fi
  PW_USE_NEXT_START=1 PW_WORKERS="${PW_WORKERS:-4}" corepack pnpm test
  step "Storefront Lighthouse CI and JS budget"
  corepack pnpm --filter @teapremium/store run test:lighthouse
}

docs() {
  step "Validate read-only docs-only candidate snapshot ($SRC)"
  check_no_secrets_in_dir "$SRC"
  local inventory="$OUT/candidate-inventory.json"
  if [ ! -f "$inventory" ]; then
    echo "FAIL: missing candidate inventory file: $inventory"
    exit 1
  fi
  if [ ! -f "$SRC/scripts/ci-fastpath.py" ]; then
    echo "FAIL: missing scripts/ci-fastpath.py in snapshot"
    exit 1
  fi
  python3 "$SRC/scripts/ci-fastpath.py" --local-inventory "$inventory" --root "$SRC"
}

e2e() {
  for exe in docker openssl python3 node; do
    command -v "$exe" >/dev/null || { echo "FAIL: required executable '$exe' is missing in the tools image"; exit 1; }
  done
  step "Locked restore and build API + Infrastructure for E2E"
  dotnet restore backend/TeaPremium.sln --locked-mode
  dotnet build backend/src/TeaPremium.Api --no-restore -warnaserror
  dotnet build-server shutdown >/dev/null 2>&1 || true
  step "Frozen workspace install and Next.js production builds"
  pnpm_install
  WORKSPACE_INSTALLED=1
  corepack pnpm build
  step "Ensure Playwright Chromium binary"
  if ! find "${PLAYWRIGHT_BROWSERS_PATH:-/cache/ms-playwright}" -maxdepth 4 -type f -name 'chrome' 2>/dev/null | grep -q .; then
    corepack pnpm --filter @teapremium/store exec playwright install chromium
  else
    echo "Playwright Chromium binary found in cache (${PLAYWRIGHT_BROWSERS_PATH:-/cache/ms-playwright}); skipping download."
  fi
  step "Run full-stack Playwright E2E suite (tests/e2e/run-e2e.mjs)"
  node tests/e2e/run-e2e.mjs
}

if [ "$MODE" = "docs" ]; then
  mkdir -p "$OUT"
  docs
else
  step "Snapshot read-only source into $WORK (mode=$MODE)"
  mkdir -p "$WORK" "$OUT"
  if [ -f "$SRC_TAR" ]; then
    tar -C "$WORK" -xf "$SRC_TAR"
  else
    # /src is already a filtered host snapshot (no git-ignored files); keep the excludes as defense in depth.
    tar -C "$SRC" \
      --exclude=.git \
      --exclude=artifacts \
      --exclude=node_modules \
      --exclude='backend/src/*/bin' \
      --exclude='backend/src/*/obj' \
      --exclude='backend/tests/*/bin' \
      --exclude='backend/tests/*/obj' \
      --exclude='apps/*/.next' \
      -cf - . | tar -C "$WORK" -xf -
  fi
  cd "$WORK"
  check_no_secrets_in_dir "."

  case "$MODE" in
    backend) backend ;;
    api) api ;;
    frontend) frontend ;;
    full) backend; frontend ;;
    e2e) e2e ;;
  esac
fi

if [ -n "$TEST_FILTER" ]; then
  step "FOCUSED RUN PASSED (mode=$MODE coverage=$COVERAGE)"
else
  step "VERIFICATION PASSED (mode=$MODE coverage=$COVERAGE)"
fi
