#!/bin/sh
set -eu
umask 077

: "${COMPOSE_PROJECT_NAME:?Compose project required}"
: "${TP_COMPOSE_ENV:?Compose environment file required}"
: "${TP_RELEASE_REPOSITORY:?Expected image repository prefix required}"
: "${TP_RELEASE_FILE:?Verified candidate release metadata required}"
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
mkdir -- "$lock" || { echo 'Release state is locked.' >&2; exit 1; }
trap 'rm -f -- "$lock/candidate" "$lock/current" "$lock/previous" "$lock/next"; rmdir -- "$lock"' EXIT
trap 'exit 1' HUP INT TERM
cp -- "$TP_RELEASE_FILE" "$lock/candidate"
state="$state_dir/known-good"
here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)

fail() { echo "$1" >&2; exit 1; }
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

load "$lock/candidate"
candidate_commit=$commit
candidate_schema=$schema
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
    [ "$commit" != "$candidate_commit" ] || fail 'Candidate already recorded.'
    [ "$schema" = "$candidate_schema" ] || fail 'Rollback schema compatibility cannot be established.'
else
    [ "${TP_BOOTSTRAP:-0}" = 1 ] || fail 'Missing known-good release.'
fi

if [ "${TP_LOCAL_RELEASE:-0}" != 1 ]; then
    compose --profile tools pull api store admin migrate backup
fi
verify_images
if [ -f "$lock/current" ]; then
    # Verify the rollback bundle independently of the recorded schema claim.
    [ "$(migrate plan)" = "$schema" ] || fail 'Known-good bundle schema mismatch.'
    live=$(status)
    [ "$live" = "${schema#*:}:$known_live" ] || fail 'Database drift from the recorded known-good schema.'
    compose --profile tools run --rm --no-deps backup
fi

load "$lock/candidate"
if [ "${TP_LOCAL_RELEASE:-0}" != 1 ]; then
    compose --profile tools pull api store admin migrate backup
fi
verify_images
[ "$(migrate plan)" = "$schema" ] || fail 'Candidate bundle schema mismatch.'
if [ ! -f "$lock/current" ]; then
    live=$(status bootstrap)
    empty=$(printf '' | sha256sum | cut -d ' ' -f1)
    [ "${live%%:*}" = "$empty" ] || fail 'Bootstrap requires a new database with no applied migrations.'
    compose --profile tools run --rm --no-deps backup
fi

migrate
live=$(status)
[ "${live%%:*}" = "${schema#*:}" ] || fail 'Post-migration history differs from verified bundle.'
if [ -f "$lock/current" ]; then
    [ "${live#*:}" = "$known_live" ] || fail 'Post-migration schema differs from the known-good fingerprint.'
fi

if compose up -d --no-deps --wait --wait-timeout "${TP_RELEASE_WAIT_SECONDS:-120}" api store admin &&
    sh "$here/smoke.sh"
then
    { cat "$lock/candidate"; printf 'live=%s\n' "${live#*:}"; if [ -f "$lock/current" ]; then sed -n '1,10p' "$state"; fi; } > "$lock/next"
    mv -f -- "$lock/next" "$state"
    echo 'Release promoted after smoke verification.'
    exit 0
fi

if [ -f "$lock/current" ]; then
    load "$lock/current"
    verify_images
    echo 'Candidate unhealthy. Restoring recorded application image digests.' >&2
    if compose up -d --no-deps --wait --wait-timeout "${TP_RELEASE_WAIT_SECONDS:-120}" api store admin &&
        sh "$here/smoke.sh"
    then
        echo 'Previous application images restored and smoke tests passed.' >&2
    else
        echo 'Rollback failed. Keep traffic closed and follow the recovery runbook.' >&2
    fi
else
    compose stop api store admin
    echo 'Bootstrap failed. Keep traffic closed and follow the recovery runbook.' >&2
fi
exit 1
