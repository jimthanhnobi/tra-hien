#!/bin/sh
# deploy.sh           promote the verified candidate in TP_RELEASE_FILE
# deploy.sh reapply   start the recorded known-good release again (no database work)
# deploy.sh backup    run one backup with the recorded known-good backup image
# deploy.sh accept-database
#                     after a migration stopped part-way: record the finished migrations as applied
# Lines starting with "release:" are static progress messages, safe for a public CI log.
set -eu
umask 077
mode=${1:-deploy}
case "$#:$mode" in 0:deploy|1:reapply|1:backup|1:accept-database) ;; *) echo 'Unknown release mode.' >&2; exit 2 ;; esac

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
trap 'rm -f -- "$lock/candidate" "$lock/current" "$lock/previous" "$lock/next" "$lock/database" "$lock/migrating"; rmdir -- "$lock"' EXIT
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
record_database() {
    printf '%s\n%s\n' "$1" "$2" > "$lock/database"
    mv -f -- "$lock/database" "$database"
    rm -f -- "$migrating"
}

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
