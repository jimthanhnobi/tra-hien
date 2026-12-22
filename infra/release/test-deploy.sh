#!/bin/sh
# Isolated control-flow tests. Docker and curl are stubs beneath this private directory.
set -eu
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
mkdir "$work/bin" "$work/state"
export PATH="$work/bin:$PATH"
export COMPOSE_PROJECT_NAME=p310-test TP_COMPOSE_ENV="$work/.env"
export TP_RELEASE_REPOSITORY=ghcr.io/synthetic/teapremium TP_RELEASE_FILE="$work/release"
export TP_RELEASE_STATE_DIR="$work/state" TP_SHOP_URL=https://shop.test TP_ADMIN_URL=https://admin.test
export PROBE_LOG="$work/calls" FIXTURE="$work/fixture"
state="$work/state/known-good"
database="$work/state/database"
a=$(printf '%040d' 1)
b=$(printf '%040d' 2)
export OLD_COMMIT=$a NEW_COMMIT=$b
one=$(printf '%064d' 1)
two=$(printf '%064d' 2)

sha() { printf '%s' "$1" | sha256sum | cut -d ' ' -f 1; }
die() { echo "FAIL: $1" >&2; exit 1; }

# A bundle fixture is its migration list (id + source hash) and the matching plan.
bundle() {
    mkdir -p "$FIXTURE/$1"
    printf '%s\n' "$2" > "$FIXTURE/$1/list"
    printf '%s:%s\n' "$(sha "$2")" "$(sha "$(printf '%s\n' "$2" | cut -d ' ' -f 1)")" > "$FIXTURE/$1/plan"
}
base="001_A $one
002_B $one"
record() {
    printf 'format=1\ncommit=%s\nverification=17\nschema=%s\n' "$1" "$(cat "$FIXTURE/$3/plan")"
    for service in api store admin migrate backup; do
        printf '%s=%s-%s@sha256:%s\n' "$service" "$TP_RELEASE_REPOSITORY" "$service" "$2"
    done
}

# reset <candidate migration list>: known-good release 1 at two migrations, candidate release 2.
reset() {
    rm -rf -- "$FIXTURE" "$work/state"
    mkdir -p "$FIXTURE" "$work/state"
    bundle old "$base"
    bundle new "$1"
    printf '001_A\n002_B\n' > "$FIXTURE/applied"
    printf '%s' "$one" > "$FIXTURE/fingerprint"
    record "$a" "$one" old > "$state"
    printf 'live=%s\n' "$one" >> "$state"
    cp "$state" "$work/original"
    record "$b" "$two" new > "$TP_RELEASE_FILE"
    : > "$PROBE_LOG"
}

cat > "$work/bin/docker" <<'STUB'
#!/bin/sh
set -eu
printf '%s\n' "$*" >> "$PROBE_LOG"
bundle=new
case "${TP_MIGRATE_IMAGE:-}" in *1) bundle=old ;; esac
hash() { printf '%s' "$1" | sha256sum | cut -d ' ' -f 1; }
case "$*" in
    'image inspect '*)
        for value in "$@"; do ref=$value; done
        case "$*" in
            *RepoDigests*) printf '%s\n' "$ref" ;;
            *) case "$ref" in *1) printf '%s\n' "$OLD_COMMIT" ;; *) printf '%s\n' "$NEW_COMMIT" ;; esac ;;
        esac
        ;;
    *' pull api '*) if [ "$FAULT" = pull ]; then exit 31; fi ;;
    *' migrate plan') cat "$FIXTURE/$bundle/plan" ;;
    *' migrate list') cat "$FIXTURE/$bundle/list" ;;
    *' --no-deps backup status history') cat "$FIXTURE/applied" ;;
    *' --no-deps backup status') printf '%s:%s\n' "$(hash "$(cat "$FIXTURE/applied")")" "$(cat "$FIXTURE/fingerprint")" ;;
    *' --no-deps backup') if [ "$FAULT" = backup ]; then exit 32; fi ;;
    *' --no-deps migrate')
        if [ "$FAULT" = migrate ]; then exit 33; fi
        if [ "$FAULT" = partial ]; then
            head -n 3 "$FIXTURE/$bundle/list" | cut -d ' ' -f 1 > "$FIXTURE/applied"
            hash "$(cat "$FIXTURE/applied")" > "$FIXTURE/fingerprint"
            exit 33
        fi
        if ! cut -d ' ' -f 1 "$FIXTURE/$bundle/list" | cmp -s - "$FIXTURE/applied"; then
            cut -d ' ' -f 1 "$FIXTURE/$bundle/list" > "$FIXTURE/applied"
            hash "$(cat "$FIXTURE/applied")" > "$FIXTURE/fingerprint"
        fi
        ;;
    *' up -d '*)
        if [ "$FAULT" = app ] && [ "$bundle" = new ]; then exit 34; fi
        printf 'started=%s\n' "$bundle" >> "$PROBE_LOG"
        ;;
esac
STUB
cat > "$work/bin/curl" <<'STUB'
#!/bin/sh
for value in "$@"; do url=$value; done
case "$url" in
    https://shop.test/[aA][pP][iI]/[vV]1/[aA][dD]*|https://admin.test/api/*) printf 404 ;;
    *) printf 200 ;;
esac
STUB
chmod +x "$work/bin/docker" "$work/bin/curl"

run() {
    fault=$1
    shift
    code=0
    FAULT=$fault sh "$here/deploy.sh" "$@" > "$work/out" 2>&1 || code=$?
}
expect_code() { [ "$code" -eq "$1" ] || { cat "$work/out" >&2; die "$2: expected exit $1, got $code."; }; }
expect_unchanged() { cmp -s "$work/original" "$state" || die "$1: known-good changed."; }
called() { grep -q -- "$1" "$PROBE_LOG"; }

for entry in backup:32 pull:31 migrate:33; do
    fault=${entry%%:*}
    reset "$base"
    run "$fault"
    expect_code "${entry#*:}" "$fault"
    expect_unchanged "$fault"
    if called ' up -d '; then die "Application images switched after $fault."; fi
    if [ "$fault" != migrate ] && called ' --no-deps migrate$'; then die "Migration ran after $fault."; fi
    printf '%s failure preserved the previous release.\n' "$fault"
done

reset "$base"
run none
expect_code 0 'same-schema release'
[ "$(sed -n 2p "$state")" = "commit=$b" ] && [ "$(sed -n 12p "$state")" = "commit=$a" ] || die 'Promotion lost release history.'
[ "$(wc -l < "$state")" -eq 20 ] || die 'Unexpected known-good size.'
echo 'Release without migrations promoted.'

next="$base
003_C $two"
reset "$next"
run none
expect_code 0 'additive migration release'
[ "$(sed -n 2p "$state")" = "commit=$b" ] || die 'Migration release was not promoted.'
[ "$(cat "$database")" = "$(sha "$(cat "$FIXTURE/applied")"):$(cat "$FIXTURE/fingerprint")
$next" ] || die 'Database state was not recorded.'
backup_line=$(grep -n -- ' --no-deps backup$' "$PROBE_LOG" | head -n 1 | cut -d : -f 1)
migrate_line=$(grep -n -- ' --no-deps migrate$' "$PROBE_LOG" | head -n 1 | cut -d : -f 1)
[ "$backup_line" -lt "$migrate_line" ] || die 'Migration ran before the backup.'
echo 'Release with a new migration backed up first, then promoted.'

reset "$next"
run app
expect_code 1 'unhealthy migration release'
expect_unchanged 'unhealthy migration release'
[ "$(tail -n 1 "$PROBE_LOG")" = 'started=old' ] || die 'Previous images were not restored.'
grep -q 'Previous application images restored' "$work/out" || die 'Rollback was not verified.'
: > "$PROBE_LOG"
run none
expect_code 0 'retry after rollback'
[ "$(sed -n 2p "$state")" = "commit=$b" ] || die 'Retry after rollback was not promoted.'
echo 'Unhealthy migration release rolled back and a later release still deploys.'

refused() {
    run none
    expect_code 1 "$1"
    expect_unchanged "$1"
    grep -q "$2" "$work/out" || { cat "$work/out" >&2; die "$1: wrong refusal."; }
    if called ' --no-deps migrate$' || called ' up -d '; then die "$1: changed the system."; fi
    printf 'Refused: %s.\n' "$1"
}
reset "001_A $one"
refused 'a release missing an applied migration' 'not an extension'
reset "001_A $two
002_B $one
003_C $two"
refused 'a release that edited an applied migration' 'not an extension'
reset "$next"
run app
expect_code 1 'release that rolls back after migrating'
bundle new "$base
003_C $one"
record "$b" "$two" new > "$TP_RELEASE_FILE"
: > "$PROBE_LOG"
refused 'a release that edited a migration applied before a rollback' 'not an extension'
reset "001_A $one
0015_X $two
002_B $one"
refused 'a release that inserts a migration before an applied one' 'not an extension'
reset "$next"
printf '%s' "$two" > "$FIXTURE/fingerprint"
refused 'a database that drifted' 'Database drift'
reset "$next"
printf '001_A\n002_B\n003_C\n' > "$FIXTURE/applied"
refused 'an unrecorded migration' 'Database drift'
reset "$next"
printf '%s\n004_D %s\n' "$next" "$two" > "$FIXTURE/new/list"
refused 'a migration list that differs from its plan' 'Candidate migration list'

# A migration that stops part-way needs an operator before the next release.
reset "$next
004_D $one"
run partial
expect_code 33 'migration that stops part-way'
expect_unchanged 'migration that stops part-way'
: > "$PROBE_LOG"
refused 'a release after an unfinished migration' 'earlier migration did not finish'
printf '001_A\n002_B\n003_X\n' > "$FIXTURE/applied"
run none accept-database
expect_code 1 'accepting an unknown history'
printf '001_A\n002_B\n' > "$FIXTURE/applied"
run none accept-database
expect_code 1 'accepting a changed schema without a migration'
printf '001_A\n002_B\n003_C\n' > "$FIXTURE/applied"
run none accept-database
expect_code 0 'accepting the finished part'
expect_unchanged 'accepting the finished part'
if called ' --no-deps migrate$' || called ' up -d '; then die 'Accepting the database changed the system.'; fi
bundle new "$base
003_C $one
004_D $two"
record "$b" "$two" new > "$TP_RELEASE_FILE"
refused 'a release that edited the finished part' 'not an extension'
bundle new "$next
004_D $two"
record "$b" "$two" new > "$TP_RELEASE_FILE"
run none
expect_code 0 'corrected release after acceptance'
[ "$(sed -n 2p "$state")" = "commit=$b" ] && [ ! -e "$work/state/migrating" ] || die 'Corrected release was not promoted.'
run none accept-database
expect_code 1 'accepting without an unfinished migration'
echo 'An unfinished migration is accepted by an operator, then corrected.'

reset "$base"
run none reapply
expect_code 0 reapply
expect_unchanged reapply
if called ' --no-deps migrate' || called ' --no-deps backup'; then die 'Reapply touched the database.'; fi
[ "$(tail -n 1 "$PROBE_LOG")" = 'started=old' ] || die 'Reapply did not start the recorded release.'
reset "$base"
run none backup
expect_code 0 backup
called ' --no-deps backup$' || die 'Backup mode did not run a backup.'
if called ' up -d ' || called ' --no-deps migrate'; then die 'Backup mode changed the system.'; fi
[ ! -e "$work/state/.deploy-lock" ] || die 'Release lock was left behind.'
echo 'Reapply and backup use the recorded release only.'
