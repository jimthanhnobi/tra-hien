#!/bin/sh
# deploy.sh           promote the verified candidate in TP_RELEASE_FILE
# deploy.sh reapply   start the recorded known-good release again (no database work)
# deploy.sh backup    run one backup with the recorded known-good backup image
# deploy.sh accept-database
#                     after a migration stopped part-way: record the finished migrations as applied
# deploy.sh restore <backup name> <age key file>
#                     replace the application database with a backup; the old database is kept
# Lines starting with "release:" are static progress messages, safe for a public CI log.
set -eu
umask 077
mode=${1:-deploy}
case "$#:$mode" in 0:deploy|1:reapply|1:backup|1:accept-database|3:restore) ;; *) echo 'Unknown release mode.' >&2; exit 2 ;; esac
# A reader that goes away would kill Docker or this script while the shop is closed.
if [ "$mode" = restore ] && { [ -p /dev/stdout ] || [ -p /dev/stderr ]; }; then
    echo 'release: Write the output of a restore to a file, not to a pipe.' >&2
    exit 2
fi

: "${COMPOSE_PROJECT_NAME:?Compose project required}"
: "${TP_COMPOSE_ENV:?Compose environment file required}"
: "${TP_RELEASE_REPOSITORY:?Expected image repository prefix required}"
[ "$mode" != deploy ] || : "${TP_RELEASE_FILE:?Verified candidate release metadata required}"
state_dir=${TP_RELEASE_STATE_DIR:?Release state directory required}
[ -z "${TP_PREVIOUS_VERSION:-}" ] || { echo 'Arbitrary rollback tags are forbidden.' >&2; exit 2; }

case "$COMPOSE_PROJECT_NAME" in [a-z0-9]*) ;; *) exit 2 ;; esac
case "$COMPOSE_PROJECT_NAME" in *[!a-z0-9_-]*) exit 2 ;; esac
case "$TP_RELEASE_REPOSITORY" in ''|*[!a-z0-9._:/-]*) exit 2 ;; esac
case "${TP_LOCAL_RELEASE:-0}" in
    0) case "$TP_RELEASE_REPOSITORY" in ghcr.io/*/teapremium) ;; *) exit 2 ;; esac ;;
    1)
        case "$COMPOSE_PROJECT_NAME:$TP_RELEASE_REPOSITORY:${DOCKER_CONTEXT:-}" in p310-*:tra-hien-p3-10*:desktop-linux) ;; *) exit 2 ;; esac
        case "${TP_SHOP_URL:-}:${TP_ADMIN_URL:-}" in https://shop.localhost:*:https://admin.localhost:*) ;; *) exit 2 ;; esac
        ;;
    *) exit 2 ;;
esac

mkdir -p -- "$state_dir"
lock="$state_dir/.deploy-lock"
mkdir -- "$lock" || { echo 'release: Release state is locked.' >&2; exit 1; }
trap 'rm -f -- "$lock/candidate" "$lock/current" "$lock/previous" "$lock/next" "$lock/database" "$lock/migrating" "$lock/decrypted"; rmdir -- "$lock"' EXIT
# Backup and restore run as root, but the release account must keep control of its own state.
own() { [ "$(id -u)" -ne 0 ] || chown "$(stat -c %u:%g "$state_dir")" "$1"; }
own "$lock"
trap 'exit 1' HUP INT TERM
state="$state_dir/known-good"
# Line 1: <history hash>:<schema hash> after the last verified migration. Then the applied
# migrations with their source hashes. It can be ahead of known-good when a release migrated the
# database and then rolled back only its application images.
database="$state_dir/database"
# The migration list being applied. Left behind only when a migration did not finish.
migrating="$state_dir/migrating"
here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)

say() { echo "release: $1"; }
fail() { echo "release: $1" >&2; exit 1; }
field() { sed -n "${1}s/^${2}=//p" "$3"; }
hex() { printf '%s\n' "$1" | grep -Eq "^[a-f0-9]{$2}$"; }

load() {
    record=$1
    [ "$(wc -l < "$record")" -eq 9 ] || fail 'Invalid release record size.'
    [ "$(field 1 format "$record")" = 1 ] || fail 'Invalid release record format.'
    commit=$(field 2 commit "$record")
    hex "$commit" 40 || fail 'Invalid release commit.'
    verification=$(field 3 verification "$record")
    if [ "${TP_LOCAL_RELEASE:-0}" = 1 ]; then
        [ "$verification" = local ] || fail 'Invalid drill evidence.'
    else
        printf '%s\n' "$verification" | grep -Eq '^[1-9][0-9]*$' || fail 'Missing verified CI run.'
    fi

    schema=$(field 4 schema "$record")
    hex "${schema%%:*}" 64 && hex "${schema#*:}" 64 || fail 'Invalid schema metadata.'
    line=5
    for service in api store admin migrate backup; do
        ref=$(field "$line" "$service" "$record")
        [ "${ref%@*}" = "$TP_RELEASE_REPOSITORY-$service" ] &&
            hex "${ref##*@sha256:}" 64 || fail 'Invalid immutable image reference.'
        line=$((line + 1))
    done

    export TP_API_IMAGE="$(field 5 api "$record")"
    export TP_STORE_IMAGE="$(field 6 store "$record")"
    export TP_ADMIN_IMAGE="$(field 7 admin "$record")"
    export TP_MIGRATE_IMAGE="$(field 8 migrate "$record")"
    export TP_BACKUP_IMAGE="$(field 9 backup "$record")"
}

compose() {
    docker compose --env-file "$TP_COMPOSE_ENV" -p "$COMPOSE_PROJECT_NAME" -f "$here/../compose.prod.yml" "$@"
}

verify_images() {
    for ref in "$TP_API_IMAGE" "$TP_STORE_IMAGE" "$TP_ADMIN_IMAGE" "$TP_MIGRATE_IMAGE" "$TP_BACKUP_IMAGE"; do
        refs=$(docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$ref") || fail 'Release image is unavailable.'
        printf '%s\n' "$refs" | grep -Fqx "$ref" || fail 'Release image digest mismatch.'
        if [ "${TP_LOCAL_RELEASE:-0}" != 1 ]; then
            revision=$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$ref")
            [ "$revision" = "$commit" ] || fail 'Release image revision mismatch.'
        fi
    done
}

migrate() { compose --profile tools run --rm --no-deps migrate "$@"; }
status() { compose --profile tools run --rm --no-deps backup status "$@"; }
pull() { [ "${TP_LOCAL_RELEASE:-0}" = 1 ] || compose --profile tools pull api store admin migrate backup; }
start() { compose up -d --no-deps --wait --wait-timeout "${TP_RELEASE_WAIT_SECONDS:-120}" api store admin; }

# extends <old lines> <new lines>: the old list must be an exact prefix of the new one.
extends() {
    [ -n "$1" ] || return 0
    case "$2
" in "$1
"*) return 0 ;; *) return 1 ;; esac
}

ids() { printf '%s\n' "$1" | cut -d ' ' -f 1; }
digest() { printf '%s' "$1" | sha256sum | cut -d ' ' -f 1; }
# Flushed, so that a power cut right after the rename cannot leave an empty record.
prepare_record() { printf '%s\n%s\n' "$1" "$2" > "$lock/database" && own "$lock/database" && sync "$lock/database"; }
commit_record() { mv -f -- "$lock/database" "$database" && rm -f -- "$migrating"; }
record_database() { prepare_record "$1" "$2" && commit_record; }

applied_list=''
if [ "$mode" = deploy ]; then
    cp -- "$TP_RELEASE_FILE" "$lock/candidate"
    load "$lock/candidate"
    candidate_commit=$commit
fi
if [ -f "$state" ]; then
    case "$(wc -l < "$state")" in
        10) ;;
        20)
            sed -n '11,19p' "$state" > "$lock/previous"
            load "$lock/previous"
            hex "$(field 20 live "$state")" 64 || fail 'Malformed previous known-good schema.'
            ;;
        *) fail 'Malformed known-good state.' ;;
    esac
    sed -n '1,9p' "$state" > "$lock/current"
    known_live=$(field 10 live "$state")
    hex "$known_live" 64 || fail 'Missing known-good live schema fingerprint.'
    load "$lock/current"
    known_database="${schema#*:}:$known_live"
    if [ -f "$database" ]; then
        known_database=$(sed -n 1p "$database")
        applied_list=$(sed 1d "$database")
        hex "${known_database%%:*}" 64 && hex "${known_database#*:}" 64 && [ -n "$applied_list" ] ||
            fail 'Malformed recorded database state.'
    fi
    [ "$mode" != deploy ] || [ "$commit" != "$candidate_commit" ] || fail 'Candidate already recorded.'
else
    [ "$mode:${TP_BOOTSTRAP:-0}" = deploy:1 ] || fail 'Missing known-good release.'
fi

# The recorded images are kept on the host, so a nightly backup does not depend on the registry.
if [ "$mode" = deploy ] || ! ( verify_images ) > /dev/null 2>&1; then pull; fi
verify_images
if [ "$mode" = backup ]; then
    compose --profile tools run --rm --no-deps backup
    exit 0
fi
if [ "$mode" = reapply ]; then
    start && sh "$here/smoke.sh" || fail 'The recorded release did not pass smoke verification.'
    say 'Recorded release is running and passed smoke verification.'
    exit 0
fi
if [ "$mode" = restore ]; then
    # Restore next to the running database, check it, then swap the names in one transaction.
    # Nothing is deleted: the operator drops the replaced database after checking the shop.
    # The first test also rejects a second line, which grep alone would let through.
    case "$2" in *[!A-Za-z0-9-]*) fail 'Invalid backup name.' ;; esac
    printf '%s\n' "$2" | grep -Eq '^20[0-9]{6}T[0-9]{6}Z-[A-Za-z0-9]{8}$' || fail 'Invalid backup name.'
    # It is read twice, so it must be a regular file.
    [ -f "$3" ] && [ -s "$3" ] || fail 'The age key file is missing or empty.'
    archive="${TP_BACKUP_DIR:?Backup directory required}/$2"
    key=$3
    [ "$(grep -c '^TP_DATABASE=' "$TP_COMPOSE_ENV")" = 1 ] ||
        fail 'The Compose environment file must have exactly one TP_DATABASE line.'
    live_name=$(sed -n 's/^TP_DATABASE=//p' "$TP_COMPOSE_ENV")
    printf '%s\n' "$live_name" | grep -Eq '^[a-z][a-z0-9_]{0,30}$' || fail 'Invalid application database name.'
    stamp=$(date -u +%Y%m%d%H%M%S)
    fresh_name="${live_name}_restore_$stamp"
    kept_name="${live_name}_before_$stamp"
    admin_sql() { compose exec -T postgres psql -qXAt -v ON_ERROR_STOP=1 -U postgres -d postgres "$@"; }
    # The key goes in through standard input: it is never mounted, and the container has no network.
    # Without "--log-driver none" Docker would write the decrypted database to its log on the disk.
    decrypt() {
        docker run --rm --interactive --log-driver none --network none --cap-drop ALL --volume "$archive:/backup:ro" \
            --entrypoint age "$TP_BACKUP_IMAGE" --decrypt --identity - /backup/database.dump.age < "$key"
    }

    if [ ! -s "$archive/database.dump.age" ] || [ ! -s "$archive/database.dump.age.sha256" ]; then
        say 'Downloading the backup.'
        compose --profile tools run --rm --no-deps --entrypoint sh backup -euc '
            umask 077
            for file in database.dump.age database.dump.age.sha256; do
                aws --endpoint-url "${S3_ENDPOINT:?}" s3 cp "${S3_BACKUP_URI:?}/$1/$file" "/backups/$1/$file" --only-show-errors
            done' sh "$2" || fail 'Could not download the backup.'
        [ -s "$archive/database.dump.age" ] && [ -s "$archive/database.dump.age.sha256" ] || fail 'The backup is incomplete.'
    fi
    # Hash a fixed filename and compare the entire sidecar, avoiding arbitrary path reads.
    [ "$(cd "$archive" && sha256sum database.dump.age)" = "$(cat "$archive/database.dump.age.sha256")" ] ||
        fail 'Encrypted backup checksum mismatch.'
    # Authenticate the whole archive before the shop closes.
    decrypt > /dev/null || fail 'The key does not open this backup, or the backup file cannot be read.'

    # An interrupted client can leave its session open on the server, hence FORCE.
    drop_fresh() {
        admin_sql -c "DROP DATABASE IF EXISTS $fresh_name WITH (FORCE)" ||
            echo "release: Could not drop $fresh_name. Drop it by hand." >&2
    }
    undo() {
        trap '' HUP INT TERM
        drop_fresh || :
        # Closed before this command, for example after a restore that stopped half-way: opening it
        # now could take orders on a database that the next restore replaces.
        [ -n "$was_open" ] || fail "$1 The previous database is still in use. The shop was already closed and stays closed."
        start || fail "$1 The previous database is still in use, but the shop did not start. Run reapply."
        fail "$1 The previous database is still in use."
    }
    # The health check logs in to the application database, so it also fails when that is missing.
    compose up -d --no-recreate --wait postgres ||
        fail 'PostgreSQL is not healthy. If the application database is missing, create an empty one first (runbook, section 7).'
    was_open=$(compose ps --status running --quiet api store admin) || fail 'Could not read the state of the shop.'
    say 'Closing the shop and restoring next to the current database.'
    trap 'undo "Interrupted."' HUP INT TERM
    compose stop api store admin || undo 'Could not close the shop.'
    compose exec -T -e "TP_DATABASE=$fresh_name" postgres sh /docker-entrypoint-initdb.d/10-roles.sh ||
        undo 'Could not create the restore database.'
    # A pipe reports only its last command, so the marker proves that the decryption finished too.
    { decrypt && : > "$lock/decrypted"; } |
        compose exec -T postgres pg_restore -U postgres --exit-on-error --single-transaction --dbname "$fresh_name" ||
        undo 'The restore failed.'
    [ -e "$lock/decrypted" ] || undo 'The restore failed.'
    # An older backup is brought up to the release that is running.
    compose --profile tools run --rm --no-deps -e "PGDATABASE=$fresh_name" migrate || undo 'The migrations failed.'
    restored=$(compose --profile tools run --rm --no-deps -e "PGDATABASE=$fresh_name" backup status) ||
        undo 'Could not read the restored database.'
    # The history must be that of the running release, or the recorded one when a later release left
    # its migrations behind. The schema text may differ after a dump and restore, because PostgreSQL
    # prints some expressions in another form, so the new text is recorded below.
    case "${restored%%:*}" in
        "${schema#*:}") applied_list=$(migrate list) || undo 'Could not read the migration list.' ;;
        "${known_database%%:*}") ;;
        *) undo 'The backup does not belong to the running release.' ;;
    esac
    # Everything that can fail in recording the new state happens before the swap, except one rename.
    prepare_record "$restored" "$applied_list" || undo 'Could not write the release state.'
    # From here a signal must not separate the swap from its record and from starting the shop.
    trap '' HUP INT TERM
    admin_sql -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('$live_name', '$fresh_name')" > /dev/null || :
    # The answer can be lost after the commit. Without the new database a late swap cannot succeed,
    # so after the drop the catalog, not the exit code, tells which database is in use.
    admin_sql -c "BEGIN; ALTER DATABASE $live_name RENAME TO $kept_name; ALTER DATABASE $fresh_name RENAME TO $live_name; COMMIT" ||
        drop_fresh || :
    swapped=$(admin_sql -c "SELECT count(*) FROM pg_database WHERE datname = '$kept_name'") || swapped=unknown
    case "$swapped" in
        1) ;;
        0) undo 'Could not swap the databases.' ;;
        # The shop stays closed in both cases below: orders taken now would be left behind in a
        # replaced database when the restore runs again.
        *) fail "Could not confirm the swap. The shop stays closed. List the databases: if $kept_name exists, run this restore again, otherwise run reapply." ;;
    esac
    say "The restored database is in use. The previous one is kept as $kept_name." || :
    commit_record || fail 'The state of the restored database was not recorded. The shop stays closed. Run this restore again, not reapply.'
    start && sh "$here/smoke.sh" || fail 'The backup is restored, but the site check has not passed.'
    say 'The site check passed.'
    exit 0
fi
if [ -f "$lock/current" ]; then
    # Verify the rollback bundle independently of the recorded schema claim.
    [ "$(migrate plan)" = "$schema" ] || fail 'Known-good bundle schema mismatch.'
    [ -n "$applied_list" ] || applied_list=$(migrate list)
    live=$(status)
fi
if [ "$mode" = accept-database ]; then
    # Only whole migrations of the interrupted list may be accepted, and at least one new one.
    [ -f "$migrating" ] || fail 'No unfinished migration is recorded.'
    history=$(status history)
    finished=$(head -n "$(printf '%s\n' "$history" | wc -l)" "$migrating")
    [ "$(digest "$history")" = "${live%%:*}" ] && [ "$(ids "$finished")" = "$history" ] &&
        extends "$applied_list" "$finished" && [ "$finished" != "$applied_list" ] ||
        fail 'The database does not match the finished part of the interrupted migration.'
    record_database "$live" "$finished"
    say 'Recorded the finished migrations. Deploy a corrected release next.'
    exit 0
fi
if [ -f "$lock/current" ]; then
    if [ "$live" != "$known_database" ]; then
        [ ! -f "$migrating" ] || fail 'An earlier migration did not finish. Follow the recovery runbook.'
        fail 'Database drift from the recorded known-good schema.'
    fi
    say 'Backing up the database.'
    compose --profile tools run --rm --no-deps backup
fi

load "$lock/candidate"
pull
verify_images
[ "$(migrate plan)" = "$schema" ] || fail 'Candidate bundle schema mismatch.'
candidate_list=$(migrate list)
planned=$(ids "$candidate_list")
[ "$(digest "$planned")" = "${schema#*:}" ] ||
    fail 'Candidate migration list differs from its verified plan.'
if [ -f "$lock/current" ]; then
    # New migrations may only be appended. An edited, removed or inserted one cannot be proven
    # compatible with the images that a rollback would start again.
    # The list holds source hashes, including migrations applied by a release that rolled back.
    [ "$(ids "$applied_list")" = "$(status history)" ] || fail 'Recorded migrations differ from the database history.'
    extends "$applied_list" "$candidate_list" ||
        fail 'Candidate migrations are not an extension of the applied migrations.'
fi
if [ ! -f "$lock/current" ]; then
    live=$(status bootstrap)
    empty=$(printf '' | sha256sum | cut -d ' ' -f1)
    [ "${live%%:*}" = "$empty" ] || fail 'Bootstrap requires a new database with no applied migrations.'
    say 'Backing up the new database.'
    compose --profile tools run --rm --no-deps backup
fi

say 'Applying migrations.'
printf '%s\n' "$candidate_list" > "$lock/migrating"
mv -f -- "$lock/migrating" "$migrating"
migrate
migrated=$(status)
[ "${migrated%%:*}" = "${schema#*:}" ] || fail 'Post-migration history differs from verified bundle.'
if [ -f "$lock/current" ] && [ "${migrated%%:*}" = "${live%%:*}" ]; then
    [ "$migrated" = "$live" ] || fail 'Schema changed without a new migration.'
fi
live=$migrated
record_database "$live" "$candidate_list"

say 'Starting the new release.'
if start && sh "$here/smoke.sh"; then
    { cat "$lock/candidate"; printf 'live=%s\n' "${live#*:}"; if [ -f "$lock/current" ]; then sed -n '1,10p' "$state"; fi; } > "$lock/next"
    mv -f -- "$lock/next" "$state"
    say 'Release promoted after smoke verification.'
    exit 0
fi

if [ -f "$lock/current" ]; then
    load "$lock/current"
    verify_images
    say 'Candidate unhealthy. Restoring recorded application image digests.' >&2
    if start && sh "$here/smoke.sh"; then
        say 'Previous application images restored and smoke tests passed.' >&2
    else
        say 'Rollback failed. Keep traffic closed and follow the recovery runbook.' >&2
    fi
else
    compose stop api store admin
    say 'Bootstrap failed. Keep traffic closed and follow the recovery runbook.' >&2
fi
exit 1
