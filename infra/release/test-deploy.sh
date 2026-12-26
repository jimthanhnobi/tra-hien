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
export TP_RETRY_SECONDS=0
export ARGS_LOG="$work/arguments" TP_BACKUP_DIR="$work/back ups" OFFSITE="$work/offsite"
echo 'TP_DATABASE=shop' > "$TP_COMPOSE_ENV"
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
    rm -rf -- "${work:?}/back ups" "${work:?}/offsite"
    mkdir -p "$FIXTURE" "$work/state" "$TP_BACKUP_DIR" "$OFFSITE"
    echo shop > "$FIXTURE/databases"
    bundle old "$base"
    bundle new "$1"
    printf '001_A\n002_B\n' > "$FIXTURE/applied"
    printf '%s' "$one" > "$FIXTURE/fingerprint"
    record "$a" "$one" old > "$state"
    printf 'live=%s\n' "$one" >> "$state"
    cp "$state" "$work/original"
    record "$b" "$two" new > "$TP_RELEASE_FILE"
    : > "$PROBE_LOG"
    : > "$ARGS_LOG"
}

cat > "$work/bin/docker" <<'STUB'
#!/bin/sh
set -eu
printf '%s\n' "$*" >> "$PROBE_LOG"
printf '<%s>' "$@" >> "$ARGS_LOG"
echo >> "$ARGS_LOG"
for last in "$@"; do :; done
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
    # Restore: databases are lines in one file, and a dump is the list of its applied migrations.
    'run --rm --interactive '*' --entrypoint age '*)
        [ "$(cat)" = "$(cat "$FIXTURE/key")" ] || exit 40
        for value in "$@"; do case "$value" in *:/backup:ro) cat "${value%:/backup:ro}/database.dump.age" ;; esac; done
        if [ "$FAULT" = decrypt ] && [ -e "$FIXTURE/authenticated" ]; then exit 41; fi
        : > "$FIXTURE/authenticated"
        ;;
    *' --entrypoint sh backup '*)
        while [ "$1" != backup ]; do shift; done
        shift
        S3_ENDPOINT=https://offsite.test S3_BACKUP_URI=s3://bucket/prefix sh "$@"
        ;;
    *' up -d --no-recreate --wait postgres') if [ "$FAULT" = postgres ]; then exit 36; fi ;;
    *' ps --status running --quiet api store admin')
        if [ "$FAULT" = ps ]; then exit 37; fi
        [ -e "$FIXTURE/closed" ] || echo container
        ;;
    *' stop api store admin')
        echo stopped >> "$PROBE_LOG"
        : > "$FIXTURE/closed"
        if [ "$FAULT" = stop ]; then exit 42; fi
        ;;
    *' sh /docker-entrypoint-initdb.d/10-roles.sh')
        for value in "$@"; do case "$value" in TP_DATABASE=*) echo "${value#*=}" >> "$FIXTURE/databases" ;; esac; done
        if [ "$FAULT" = provision ]; then exit 43; fi
        ;;
    *' pg_restore '*)
        cat > "$FIXTURE/fresh"
        if [ "$FAULT" = restore ]; then exit 44; fi
        ;;
    *' -e PGDATABASE='*' migrate')
        if [ "$FAULT" = restore-migrate ]; then exit 45; fi
        if [ "$FAULT" = signal ]; then kill -TERM "$PPID"; fi
        if [ "$(wc -l < "$FIXTURE/fresh")" -lt "$(wc -l < "$FIXTURE/$bundle/list")" ]; then
            cut -d ' ' -f 1 "$FIXTURE/$bundle/list" > "$FIXTURE/fresh"
        fi
        ;;
    *' -e PGDATABASE='*' backup status')
        if [ "$FAULT" = restore-status ]; then exit 46; fi
        printf '%s:%s\n' "$(hash "$(cat "$FIXTURE/fresh")")" "$(hash restored)"
        ;;
    *' psql '*)
        case "$last" in
            'DROP DATABASE IF EXISTS '*' WITH (FORCE)')
                if [ "$ALSO" = drop ]; then exit 38; fi
                name=${last#DROP DATABASE IF EXISTS }
                grep -vx "${name% WITH (FORCE)}" "$FIXTURE/databases" > "$FIXTURE/databases.new" || :
                mv "$FIXTURE/databases.new" "$FIXTURE/databases"
                ;;
            'BEGIN; ALTER DATABASE '*'; COMMIT')
                if [ "$FAULT" = swap ]; then exit 47; fi
                if [ "$FAULT" = swap-signal ]; then kill -HUP "$PPID"; fi
                set -- $last
                sed -i -e "s/^$4\$/${7%;}/" -e "s/^${10}\$/${13%;}/" "$FIXTURE/databases"
                mv "$FIXTURE/fresh" "$FIXTURE/applied"
                hash restored > "$FIXTURE/fingerprint"
                if [ "$FAULT" = swap-reply ]; then exit 48; fi
                ;;
            'SELECT count(*) FROM pg_database '*)
                if [ "$FAULT" = swap-unknown ]; then exit 49; fi
                name=${last%\'}
                grep -cx "${name##*\'}" "$FIXTURE/databases" || :
                ;;
        esac
        ;;
    *' pull api '*) if [ "$FAULT" = pull ]; then exit 31; fi ;;
    *' migrate plan') cat "$FIXTURE/$bundle/plan" ;;
    *' migrate list') cat "$FIXTURE/$bundle/list" ;;
    *' --no-deps backup status history') cat "$FIXTURE/applied" ;;
    *' --no-deps backup status') printf '%s:%s\n' "$(hash "$(cat "$FIXTURE/applied")")" "$(cat "$FIXTURE/fingerprint")" ;;
    *' --no-deps backup')
        if [ "$FAULT" = backup ]; then exit 32; fi
        if [ "$FAULT" = power-cut ]; then kill -KILL "$PPID"; fi
        ;;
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
        if [ "$ALSO" = start ]; then exit 35; fi
        rm -f "$FIXTURE/closed"
        printf 'started=%s\n' "$bundle" >> "$PROBE_LOG"
        ;;
esac
STUB
curl_stub() {
cat > "$work/bin/curl" <<'STUB'
#!/bin/sh
for value in "$@"; do url=$value; done
case "$url" in
    https://shop.test/[aA][pP][iI]/[vV]1/[aA][dD]*|https://admin.test/api/*) printf 404 ;;
    *) printf 200 ;;
esac
STUB
}
curl_stub
cat > "$work/bin/aws" <<'STUB'
#!/bin/sh
[ "$1 $2 $3 $4 $7" = '--endpoint-url https://offsite.test s3 cp --only-show-errors' ] || exit 50
target="$TP_BACKUP_DIR/${6#/backups/}"
mkdir -p "$(dirname "$target")"
cp "$OFFSITE/${5#s3://bucket/prefix/}" "$target"
STUB
chmod +x "$work/bin/docker" "$work/bin/curl" "$work/bin/aws"

# A second fault, for a problem while another one is being handled.
export ALSO=''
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

# Restore of a backup into the running installation.
backup=20260102T030405Z-AbCd1234
key="$work/my key"
# archive <directory> <applied migrations>: one encrypted backup, which the stub decrypts as it is.
archive() {
    mkdir -p "$1/$backup"
    printf '%s\n' "$2" > "$1/$backup/database.dump.age"
    ( cd "$1/$backup" && sha256sum database.dump.age > database.dump.age.sha256 )
}
two_applied='001_A
002_B'
# prepare [directory]: release 1 is running, and a matching backup is stored in the directory.
prepare() {
    reset "$next"
    echo 'AGE-SECRET-KEY-SYNTHETIC' > "$key"
    cp "$key" "$FIXTURE/key"
    archive "${1:-$TP_BACKUP_DIR}" "$two_applied"
}
line_of() { grep -n -- "$1" "$PROBE_LOG" | tail -n 1 | cut -d : -f 1; }
expect_message() { grep -q -- "$1" "$work/out" || { cat "$work/out" >&2; die "$2: missing message '$1'."; }; }
expect_untouched() {
    expect_unchanged "$1"
    [ ! -e "$database" ] && [ ! -e "$work/state/.deploy-lock" ] || die "$1: recorded state changed."
    [ "$(cat "$FIXTURE/databases")" = shop ] || die "$1: databases changed."
}
# The shop never closed.
restore_refused() {
    expect_code 1 "$1"
    expect_untouched "$1"
    expect_message "$2" "$1"
    if called '^stopped$' || called ' pg_restore '; then die "$1: the shop was closed."; fi
    printf 'Refused: restore with %s.\n' "$1"
}
# The shop closed and opened again on the previous database.
restore_undone() {
    expect_code 1 "$1"
    expect_untouched "$1"
    expect_message "$2" "$1"
    expect_message 'The previous database is still in use' "$1"
    called '^stopped$' && [ "$(tail -n 1 "$PROBE_LOG")" = 'started=old' ] || die "$1: the shop was not started again."
    printf 'Restore undone after %s.\n' "$1"
}
expect_restored() {
    expect_code 0 "$1"
    expect_unchanged "$1"
    [ "$(cat "$database")" = "$(sha "$(cat "$FIXTURE/applied")"):$(sha restored)
$2" ] || die "$1: wrong recorded database state."
    grep -qx shop "$FIXTURE/databases" && grep -Eqx 'shop_before_[0-9]{14}' "$FIXTURE/databases" &&
        [ "$(wc -l < "$FIXTURE/databases")" -eq 2 ] || die "$1: wrong databases."
    [ "$(line_of '^started=old$')" -gt "$(line_of 'BEGIN; ALTER DATABASE')" ] || die "$1: the shop was not started."
    [ ! -e "$work/state/.deploy-lock" ] || die "$1: release lock was left behind."
}

prepare
# The operator is root, while the state belongs to the release account.
[ "$(id -u)" -ne 0 ] || chown -R 12345:12345 "$work/state"
run none restore "$backup" "$key"
expect_restored restore "$base"
expect_message 'The site check passed' restore
[ "$(stat -c %u "$database")" = "$(stat -c %u "$state")" ] || die 'Restore took the recorded state from the release account.'
[ "$(grep -n -- '--entrypoint age' "$PROBE_LOG" | head -n 1 | cut -d : -f 1)" -lt "$(line_of '^stopped$')" ] ||
    die 'The shop closed before the archive was authenticated.'
previous=0
for step in '^stopped$' '10-roles.sh$' ' pg_restore ' ' -e PGDATABASE=.* migrate$' ' -e PGDATABASE=.* backup status$' 'BEGIN; ALTER DATABASE'; do
    current=$(line_of "$step")
    [ -n "$current" ] && [ "$current" -gt "$previous" ] || die "Restore step out of order: $step"
    previous=$current
done
fresh=$(sed -n 's/.*<TP_DATABASE=\(shop_restore_[0-9]\{14\}\)>.*/\1/p' "$ARGS_LOG")
kept=$(grep before "$FIXTURE/databases")
image="$TP_RELEASE_REPOSITORY-backup@sha256:$one"
for expected in \
    "<--log-driver><none><--network><none><--cap-drop><ALL><--volume><$TP_BACKUP_DIR/$backup:/backup:ro><--entrypoint><age><$image><--decrypt><--identity><-></backup/database.dump.age>" \
    "<exec><-T><-e><TP_DATABASE=$fresh><postgres><sh></docker-entrypoint-initdb.d/10-roles.sh>" \
    "<exec><-T><postgres><pg_restore><-U><postgres><--exit-on-error><--single-transaction><--dbname><$fresh>" \
    "<-e><PGDATABASE=$fresh><migrate>" \
    "<-e><PGDATABASE=$fresh><backup><status>" \
    "<-c><BEGIN; ALTER DATABASE shop RENAME TO $kept; ALTER DATABASE $fresh RENAME TO shop; COMMIT>"
do
    grep -Fq -- "$expected" "$ARGS_LOG" || die "Docker did not get these arguments: $expected"
done
if grep -q 'AGE-SECRET-KEY' "$ARGS_LOG" "$work/out"; then die 'The age key was shown.'; fi
echo 'Restore checks the archive first, swaps last, records the state and starts the shop.'
: > "$PROBE_LOG"
run none
expect_code 0 'release after a restore'
echo 'The next release deploys on the restored database.'

prepare
archive "$TP_BACKUP_DIR" 001_A
run none restore "$backup" "$key"
expect_restored 'restore of an older backup' "$base"
prepare
run app
expect_code 1 'release that rolls back before a restore'
run none restore "$backup" "$key"
expect_restored 'restore of a backup from before a rolled back release' "$base"
prepare
run app
archive "$TP_BACKUP_DIR" "$two_applied
003_C"
run none restore "$backup" "$key"
expect_restored 'restore of a backup from after a rolled back release' "$next"
echo 'Restore accepts backups from before and after a rolled back migration.'

prepare "$OFFSITE"
run none restore "$backup" "$key"
expect_restored 'restore of a downloaded backup' "$base"
prepare "$OFFSITE"
mkdir "$TP_BACKUP_DIR/$backup"
echo partial > "$TP_BACKUP_DIR/$backup/database.dump.age"
run none restore "$backup" "$key"
expect_restored 'restore after an interrupted download' "$base"
echo 'Restore downloads a backup that is not complete on the server.'

prepare "$work/elsewhere"
run none restore "$backup" "$key"
restore_refused 'a backup that exists nowhere' 'Could not download the backup'
prepare
echo changed >> "$TP_BACKUP_DIR/$backup/database.dump.age"
run none restore "$backup" "$key"
restore_refused 'a wrong checksum' 'checksum mismatch'
prepare
echo 'AGE-SECRET-KEY-OTHER' > "$key"
run none restore "$backup" "$key"
restore_refused 'a wrong key' 'The key does not open this backup, or the backup file cannot be read'
prepare
run none restore "$backup" "$work/missing"
restore_refused 'a missing key file' 'key file is missing'
for name in '' '../state' "../$backup" "$backup/.." "x$backup" "$backup
../state" '20260102T030405Z-AbCd123;'; do
    prepare
    run none restore "$name" "$key"
    restore_refused "the name '$name'" 'Invalid backup name'
done
for lines in '' 'TP_DATABASE=shop
TP_DATABASE=other' 'TP_DATABASE=shop
TP_DATABASE=shop' 'TP_DATABASE=Shop'; do
    prepare
    printf '%s\n' "$lines" > "$TP_COMPOSE_ENV"
    run none restore "$backup" "$key"
    restore_refused "the database setting '$(printf %s "$lines" | tr '\n' ' ')'" 'TP_DATABASE line\|Invalid application database name'
done
echo 'TP_DATABASE=shop' > "$TP_COMPOSE_ENV"
prepare
run postgres restore "$backup" "$key"
restore_refused 'an unhealthy or missing live database' 'create an empty one first (runbook, section 7)'
prepare
run ps restore "$backup" "$key"
restore_refused 'an unknown state of the shop' 'Could not read the state of the shop'
# Without the refusal, "head" would end the output while the shop is closed.
prepare
( code=0; sh "$here/deploy.sh" restore "$backup" "$key" 2>&1 || code=$?; echo "$code" > "$work/piped" ) | head -n 1 > "$work/out"
code=$(cat "$work/piped")
[ "$code" -eq 2 ] || die "Restore wrote to a pipe (exit $code)."
expect_untouched 'an output pipe'
expect_message 'not to a pipe' 'an output pipe'
if called .; then die 'Restore into a pipe called Docker.'; fi
echo 'Refused: restore with its output in a pipe.'
prepare
mv "$state" "$work/removed"
run none restore "$backup" "$key"
expect_code 1 'restore without a recorded release'
expect_message 'Missing known-good release' 'restore without a recorded release'
if called .; then die 'Restore without a recorded release called Docker.'; fi
echo 'Refused: restore without a recorded release.'

for entry in 'stop:Could not close the shop' 'provision:Could not create the restore database' \
    'restore:The restore failed' 'decrypt:The restore failed' 'restore-migrate:The migrations failed' \
    'restore-status:Could not read the restored database' 'swap:Could not swap the databases' signal:Interrupted
do
    prepare
    run "${entry%%:*}" restore "$backup" "$key"
    restore_undone "fault ${entry%%:*}" "${entry#*:}"
done
prepare
archive "$TP_BACKUP_DIR" '001_A
002_X'
run none restore "$backup" "$key"
restore_undone 'a history mismatch' 'does not belong to the running release'

# Problems while undoing.
prepare
ALSO=start
run restore restore "$backup" "$key"
expect_code 1 'undo without a start'
expect_untouched 'undo without a start'
expect_message 'The restore failed. The previous database is still in use, but the shop did not start. Run reapply' 'undo without a start'
prepare
ALSO=drop
run restore restore "$backup" "$key"
expect_code 1 'undo without a drop'
expect_message 'Could not drop shop_restore_[0-9]\{14\}. Drop it by hand' 'undo without a drop'
expect_message 'The restore failed. The previous database is still in use.$' 'undo without a drop'
[ "$(tail -n 1 "$PROBE_LOG")" = 'started=old' ] && grep -qx shop "$FIXTURE/databases" && [ ! -e "$database" ] ||
    die 'A failed drop stopped the undo.'
ALSO=''
prepare
: > "$FIXTURE/closed"
run restore restore "$backup" "$key"
expect_code 1 'undo in a closed shop'
expect_untouched 'undo in a closed shop'
expect_message 'The shop was already closed and stays closed' 'undo in a closed shop'
if called '^started='; then die 'Undo opened a shop that was closed before.'; fi
echo 'Undo reports a failed start or drop, and leaves a closed shop closed.'

# The state belongs to the release account although root restores; root and chown are played here,
# so this also runs without root. A chown that fails must stop the restore before the swap.
mkdir "$work/shim"
printf '#!/bin/sh\necho 0\n' > "$work/shim/id"
cat > "$work/shim/chown" <<'STUB'
#!/bin/sh
printf 'chown <%s><%s>\n' "$1" "$2" >> "$ARGS_LOG"
case "$ALSO:$2" in chown:*/database) exit 1 ;; esac
STUB
cat > "$work/shim/mv" <<'STUB'
#!/bin/sh
for last in "$@"; do :; done
case "$ALSO:$last" in record:*/state/database) exit 1 ;; esac
exec "$REAL_MV" "$@"
STUB
chmod +x "$work/shim/id" "$work/shim/chown" "$work/shim/mv"
REAL_MV=$(command -v mv)
export REAL_MV
plain=$PATH
PATH="$work/shim:$PATH"
prepare
run none restore "$backup" "$key"
expect_restored 'restore as root' "$base"
account=$(stat -c %u:%g "$work/state")
for file in .deploy-lock .deploy-lock/database; do
    grep -Fqx "chown <$account><$work/state/$file>" "$ARGS_LOG" || die "Restore did not hand over $file."
done
prepare
ALSO=chown
run none restore "$backup" "$key"
restore_undone 'a state that cannot be written' 'Could not write the release state'
if called 'BEGIN; ALTER DATABASE'; then die 'The swap ran before the state was ready.'; fi

# closed_after <name> <message>: the swap happened or may have, and no order can be taken.
closed_after() {
    expect_code 1 "$1"
    expect_unchanged "$1"
    expect_message "$2" "$1"
    [ ! -e "$database" ] && [ ! -e "$work/state/.deploy-lock" ] || die "$1: recorded state changed."
    if grep -q 'is still in use' "$work/out"; then die "$1: reported as undone."; fi
    [ -e "$FIXTURE/closed" ] && ! called '^started=' || die "$1: the shop was opened."
}
prepare
ALSO=record
run none restore "$backup" "$key"
closed_after 'unrecorded state' 'was not recorded. The shop stays closed. Run this restore again, not reapply'
grep -Eqx 'shop_before_[0-9]{14}' "$FIXTURE/databases" || die 'The unrecorded restore did not swap.'
ALSO=''
sleep 1
run restore restore "$backup" "$key"
expect_code 1 'failed second restore'
expect_message 'The shop was already closed and stays closed' 'failed second restore'
[ -e "$FIXTURE/closed" ] && ! called '^started=' || die 'A failed second restore opened the shop.'
sleep 1
run none restore "$backup" "$key"
expect_code 0 'second restore after an unrecorded state'
[ "$(cat "$database")" = "$(sha "$(cat "$FIXTURE/applied")"):$(sha restored)
$base" ] && [ ! -e "$FIXTURE/closed" ] && [ "$(grep -Ec '^shop_before_[0-9]{14}$' "$FIXTURE/databases")" -eq 2 ] &&
    grep -qx shop "$FIXTURE/databases" || die 'The second restore did not finish the first one.'
PATH=$plain
: > "$PROBE_LOG"
run none
expect_code 0 'release after a repeated restore'
echo 'An unrecorded state keeps the shop closed until the restore has run again.'

for fault in swap-reply swap-signal; do
    prepare
    run "$fault" restore "$backup" "$key"
    expect_restored "$fault" "$base"
done
echo 'A lost reply or a signal during the swap still records and starts the restored database.'
prepare
run swap-unknown restore "$backup" "$key"
closed_after 'unconfirmed swap' 'Could not confirm the swap. The shop stays closed. .*if shop_before_[0-9]\{14\} exists, run this restore again, otherwise run reapply'
prepare
printf '#!/bin/sh\nexit 7\n' > "$work/bin/curl"
run none restore "$backup" "$key"
expect_code 1 'restore with a failing site'
expect_message 'The backup is restored, but the site check has not passed' 'restore with a failing site'
[ "$(sed -n 1p "$database")" = "$(sha "$(cat "$FIXTURE/applied")"):$(sha restored)" ] || die 'A failing site lost the recorded state.'
curl_stub
echo 'Problems after the swap are reported as they are.'

reset "$next
004_D $one"
run partial
expect_code 33 'migration that stops before a restore'
cp "$key" "$FIXTURE/key"
archive "$TP_BACKUP_DIR" "$two_applied"
[ -e "$work/state/migrating" ] || die 'The unfinished migration was not recorded.'
run none restore "$backup" "$key"
expect_restored 'restore after an unfinished migration' "$base"
[ ! -e "$work/state/migrating" ] || die 'Restore kept the unfinished migration.'
run none
expect_code 0 'release after an unfinished migration and a restore'
echo 'Restore clears an unfinished migration.'

# The site answers only after the given number of failed requests.
slow_site() {
    echo "$1" > "$FIXTURE/failures"
    mv "$work/bin/curl" "$work/bin/curl-answer"
    cat > "$work/bin/curl" <<'STUB'
#!/bin/sh
echo request >> "$PROBE_LOG"
left=$(cat "$FIXTURE/failures")
if [ "$left" -gt 0 ]; then
    echo "$((left - 1))" > "$FIXTURE/failures"
    printf 502
    exit 0
fi
exec curl-answer "$@"
STUB
    chmod +x "$work/bin/curl"
}
reset "$base"
slow_site 3
run none
expect_code 0 'release on a site that needs a moment'
[ "$(sed -n 2p "$state")" = "commit=$b" ] || die 'A site that needed a moment was rolled back.'
mv "$work/bin/curl-answer" "$work/bin/curl"
reset "$base"
slow_site 5
run none
expect_code 1 'release on a site that stays down'
expect_unchanged 'release on a site that stays down'
# Five requests for the new release, then the checks of the restored one.
[ "$(sed '/^started=old$/,$d' "$PROBE_LOG" | grep -c '^request$')" -eq 5 ] || die 'The retries of the site check are not bounded.'
mv "$work/bin/curl-answer" "$work/bin/curl"
echo 'The site check waits briefly for a new release, and only briefly.'

# Power lost while root runs the nightly backup. The deploy account must be able to clean up.
if [ "$(id -u)" -eq 0 ]; then
    chmod 755 "$work"
    reset "$base"
    chown -R nobody "$work/state"
    run power-cut backup
    expect_code 137 'interrupted backup'
    [ -e "$work/state/.deploy-lock/current" ] || die 'The interrupted backup left no lock to test.'
    runuser -u nobody -- rm -rf -- "$work/state/.deploy-lock" || die 'The deploy account cannot remove the lock of a root backup.'
    # The moment before the handover: a directory that still belongs to root.
    mkdir -m 0700 "$work/state/.deploy-lock"
    runuser -u nobody -- rm -rf -- "$work/state/.deploy-lock" || die 'The deploy account cannot remove an empty lock of root.'
    [ ! -e "$work/state/.deploy-lock" ] || die 'The lock of an interrupted backup was kept.'
    echo 'The deploy account can clean up after an interrupted root backup.'
else
    echo 'SKIPPED (needs root): the deploy account cleans up after an interrupted root backup.'
fi
echo 'DEPLOY_TESTS=PASS'
