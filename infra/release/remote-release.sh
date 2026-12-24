#!/bin/sh
# Installed on the VPS as /usr/local/bin/teapremium-release by setup-host.sh. The copy in the
# checkout is never executed there, so a push cannot change this gate.
#
# CI reaches it only as an SSH forced command: no arguments, release.txt on stdin.
# Operator commands, as the deploy user (sudo -u deploy):
#   teapremium-release --allow-older < release.txt   redeploy an older release without newer migrations
#   teapremium-release reapply                       restart Caddy and the recorded release after a config change
#   teapremium-release accept-database               record the finished part of an interrupted migration
# Operator and timer command, as root because the archives belong to the database user:
#   teapremium-release backup                        back up now, then expire old local archives
#   teapremium-release restore <backup> <key file>   replace the data with a backup, keep the old database
# Operator commands for the traffic mode; changing it needs root for the firewall:
#   teapremium-release edge                          show the current mode
#   teapremium-release edge direct                   work without Cloudflare: open 80/443, own certificates
#   teapremium-release edge cloudflare               return to Cloudflare only
# Used by the backup service when it fails: teapremium-release backup-alert
# Used by the hourly timer, as the deploy user: teapremium-release disk-check
set -eu
umask 077
self=$0
config=${TP_RELEASE_CONFIG:-/etc/teapremium/release.env}
[ -r "$config" ] || { echo 'release: Host configuration is missing.' >&2; exit 2; }
set -a
# shellcheck source=/dev/null
. "$config"
set +a
: "${TP_APP_DIR:?}" "${TP_LOG_DIR:?}" "${TP_RELEASE_STATE_DIR:?}" "${TP_RELEASE_REPOSITORY:?}"
: "${COMPOSE_PROJECT_NAME:?}" "${TP_COMPOSE_ENV:?}" "${TP_SHOP_URL:?}" "${TP_ADMIN_URL:?}"
state="$TP_RELEASE_STATE_DIR/known-good"

say() { echo "release: $1"; }
# For the server only: a line without the "release:" prefix never reaches the public CI log.
note() { echo "$1"; }
fail() { echo "release: $1" >&2; exit 1; }
compose() {
    docker compose --env-file "$TP_COMPOSE_ENV" -p "$COMPOSE_PROJECT_NAME" -f "$TP_APP_DIR/infra/compose.prod.yml" "$@"
}
deploy_script() { sh "$TP_APP_DIR/infra/release/deploy.sh" "$@"; }

settings_dir=$(dirname -- "$TP_COMPOSE_ENV")
free_kb() { df -Pk "$@" | awk 'NR > 1 && (least == "" || $4 < least) { least = $4 } END { print least }'; }
telegram_ready() {
    grep -Eq '^TELEGRAM_CHAT_ID=.' "$settings_dir/.env.backup" 2> /dev/null &&
        grep -Eq '^TELEGRAM_BOT_TOKEN=.' "$settings_dir/.env.backup"
}
# notify <static text>: the operator chat that also gets the backup results.
notify() {
    telegram_ready || fail 'Telegram is not configured.'
    chat=$(sed -n 's/^TELEGRAM_CHAT_ID=//p' "$settings_dir/.env.backup")
    token=$(sed -n 's/^TELEGRAM_BOT_TOKEN=//p' "$settings_dir/.env.backup")
    printf 'url = "https://api.telegram.org/bot%s/sendMessage"\n' "$token" |
        curl --config - --max-time 20 --retry 3 --fail --silent --output /dev/null \
            --data-urlencode "chat_id=$chat" --data-urlencode "text=$1"
}
# One message when the disk gets nearly full, the next one only after it has recovered. The limit is
# above the free space a release needs, so there is time to act.
disk_check() {
    low=${TP_LOW_FREE_KB:-8388608}
    marker="$TP_RELEASE_STATE_DIR/disk-low"
    free=$(free_kb "$TP_RELEASE_STATE_DIR" "${TP_BACKUP_DIR:?}")
    say "Free disk space: $((free / 1024)) MB."
    if [ "$free" -ge "$low" ]; then
        # A margin, so that a disk around the limit does not alert again and again.
        [ "$free" -lt "$((low + low / 8))" ] || rm -f -- "$marker"
        return 0
    fi
    [ ! -e "$marker" ] || return 0
    notify "TeaPremium: ổ đĩa máy chủ sắp đầy, còn $((free / 1024)) MB. Xem mục 6 của production-deploy.md."
    : > "$marker"
}

# env_value <name> <file>: the last value, without quotes or a slash at the end.
env_value() {
    sed -n "s/^$1=//p" "$2" 2> /dev/null | tail -n 1 | sed "s/^[\"']//; s/[\"']\$//; s|/\$||"
}
check_host() {
    if grep -lq 'CHANGE_ME' "$(dirname -- "$TP_COMPOSE_ENV")"/.env.* 2> /dev/null; then
        fail 'Host configuration still contains CHANGE_ME values.'
    fi
    free=$(free_kb "$TP_RELEASE_STATE_DIR")
    [ "$free" -ge "${TP_MIN_FREE_KB:-6291456}" ] || fail 'Not enough free disk space for a release.'
    settings="$settings_dir/.env.api"
    if grep -q '^SMTP_HOST=.' "$settings" 2> /dev/null &&
        ! grep -Eq "^Notifications__CustomerEmailEnabledFromUtc=[\"']?20.+Z[\"']?\$" "$settings"
    then
        say 'WARNING: SMTP_HOST is set, but Notifications__CustomerEmailEnabledFromUtc is not a UTC time ending in Z. Customers get no order emails.'
    fi
    incomplete=''
    if ! telegram_ready; then
        incomplete=yes
        note 'WARNING: Telegram is not set in .env.backup. Nobody is told when the nightly backup fails or the disk is nearly full.'
    fi
    if ! grep -q '^TELEGRAM_BOT_TOKEN=.' "$settings" 2> /dev/null; then
        incomplete=yes
        note 'WARNING: TELEGRAM_BOT_TOKEN is not set in .env.api. The shop gets no alerts, not even when a scheduled job keeps failing.'
    fi
    media=$(env_value MediaStorage__Endpoint "$settings")
    if [ -n "$media" ] && [ "$(env_value MEDIA_UPLOAD_ORIGIN "$settings_dir/.env.store")" != "$media" ]; then
        incomplete=yes
        note 'WARNING: MEDIA_UPLOAD_ORIGIN in .env.store does not match MediaStorage__Endpoint in .env.api. Customers cannot attach photos to a review.'
    fi
}

# Git runs as the owner of the checkout, also when root runs the nightly backup.
app_git() {
    owner=$(stat -c %U "$TP_APP_DIR")
    if [ "$(id -u)" -eq 0 ] && [ "$owner" != root ]; then
        runuser -u "$owner" -- git -C "$TP_APP_DIR" "$@"
    else
        git -C "$TP_APP_DIR" "$@"
    fi
}
# The checkout is world-readable on purpose: containers read its bind mounts as their own users.
checkout() { ( umask 022; app_git checkout --quiet --detach "$1" ); }

# Call with the host lock held. Every deploy.sh child inherits that lock, so a deployment lock
# found now belongs to a run that was killed, and the checkout may still be at its release.
recover_interrupted() {
    rm -rf -- "$TP_RELEASE_STATE_DIR/.deploy-lock"
    current=''
    if [ -f "$state" ]; then current=$(sed -n '2s/^commit=//p' "$state"); fi
    [ -n "$current" ] && [ "$(app_git rev-parse HEAD)" != "$current" ] || return 0
    [ -z "$(app_git status --porcelain)" ] || fail 'The server checkout has local changes.'
    checkout "$current"
}

# Caddy bind-mounts single files, so a changed configuration needs a new container.
edge_hash() { cat "$TP_APP_DIR"/infra/caddy/* "$TP_COMPOSE_ENV" | sha256sum | cut -d ' ' -f 1; }
apply_edge() {
    wanted=$(edge_hash)
    if [ "${1:-}" != force ] && [ "$wanted" = "$(cat "$TP_RELEASE_STATE_DIR/edge" 2> /dev/null)" ] &&
        [ -n "$(compose ps --status running --quiet caddy)" ]
    then
        return 0
    fi
    say 'Updating the edge proxy.'
    compose --profile tools run --rm --no-deps caddy-check || return 1
    compose up -d --no-deps --force-recreate --wait caddy || return 1
    printf '%s\n' "$wanted" > "$TP_RELEASE_STATE_DIR/edge"
}

# The mode is stored only in the Compose environment. The firewall reads it there on every boot.
edge_mode() {
    if grep -qx 'TP_CADDY_TLS_FILE=./caddy/direct.caddy' "$TP_COMPOSE_ENV"; then echo direct; else echo cloudflare; fi
}
edge_firewall() { "${TP_EDGE_FIREWALL:-/usr/local/sbin/teapremium-edge-firewall}"; }
set_edge_mode() {
    case "$1" in
        cloudflare) tls=production-tls servers=production-servers ;;
        direct) tls=direct servers=direct ;;
        *) return 1 ;;
    esac
    sed -i -e "s|^TP_CADDY_TLS_FILE=.*|TP_CADDY_TLS_FILE=./caddy/$tls.caddy|" \
        -e "s|^TP_CADDY_SERVERS_FILE=.*|TP_CADDY_SERVERS_FILE=./caddy/$servers.caddy|" "$TP_COMPOSE_ENV" &&
        grep -qx "TP_CADDY_TLS_FILE=./caddy/$tls.caddy" "$TP_COMPOSE_ENV" &&
        grep -qx "TP_CADDY_SERVERS_FILE=./caddy/$servers.caddy" "$TP_COMPOSE_ENV" &&
        edge_firewall
}
switch_edge() {
    saved=$(cat "$TP_COMPOSE_ENV")
    if set_edge_mode "$1" && { [ ! -f "$state" ] || apply_edge force; }; then
        say "Traffic mode: $1."
    else
        printf '%s\n' "$saved" > "$TP_COMPOSE_ENV"
        edge_firewall || :
        [ ! -f "$state" ] || apply_edge force || :
        fail "The change was rejected. Traffic mode: $(edge_mode)."
    fi
    [ -f "$state" ] || return 0
    tries=1
    until sh "$TP_APP_DIR/infra/release/smoke.sh"; do
        [ "$tries" -lt 6 ] || fail "The mode is $1, but the site check has not passed. Check the DNS records, then try again."
        tries=$((tries + 1))
        sleep "$((2 * ${TP_RETRY_SECONDS:-5}))"
    done
    say 'The site check passed.'
}

# Keep only the images of the current and previous releases; the disk is small.
prune_images() {
    docker image ls --digests --format '{{.Repository}}@{{.Digest}}' | sort -u | while read -r ref; do
        case "$ref" in
            "$TP_RELEASE_REPOSITORY"-*@sha256:*)
                grep -Fq "=$ref" "$state" || docker image rm "$ref" > /dev/null 2>&1 || :
                ;;
        esac
    done
}

fetch_main() {
    for attempt in 1 2 3; do
        app_git fetch --quiet --no-tags origin '+refs/heads/main:refs/remotes/origin/main' && return 0
        sleep "$((attempt * ${TP_RETRY_SECONDS:-5}))"
    done
    return 1
}

worker() {
    commit=$1
    TP_RELEASE_FILE=$2
    export TP_RELEASE_FILE
    trap 'rm -f -- "$TP_RELEASE_FILE"' EXIT
    recover_interrupted
    if [ "$commit" = "$current" ]; then
        say 'This release is already running. Nothing to do.'
        return 0
    fi
    check_host
    [ -z "$incomplete" ] || say 'WARNING: Host settings are incomplete, see the server log.'
    fetch_main || fail 'Could not fetch the main branch.'
    app_git merge-base --is-ancestor "$commit" origin/main || fail 'The release commit is not on main.'
    if [ -n "$current" ] && [ "$3" != older ]; then
        app_git merge-base --is-ancestor "$current" "$commit" ||
            fail 'The running release is newer than this one.'
    fi
    [ -z "$(app_git status --porcelain)" ] || fail 'The server checkout has local changes.'
    before=${current:-$(app_git rev-parse HEAD)}
    if [ -z "$current" ]; then
        [ -f "$TP_RELEASE_STATE_DIR/allow-bootstrap" ] ||
            fail 'First release: an operator must create the allow-bootstrap file first.'
        export TP_BOOTSTRAP=1
    fi

    say "Preparing release $commit."
    checkout "$commit"
    [ -n "$current" ] || compose up -d --wait postgres
    if apply_edge && deploy_script; then
        rm -f -- "$TP_RELEASE_STATE_DIR/allow-bootstrap"
        prune_images
        say "Release $commit is live."
        return 0
    fi

    checkout "$before"
    if [ -n "$current" ]; then
        if apply_edge && deploy_script reapply; then
            say "Release failed. The site is still running $current."
        else
            say 'Release failed and the previous release did not pass verification. Follow the recovery runbook now.'
        fi
    else
        say 'First release failed. Follow the recovery runbook.'
    fi
    return 1
}

case "$#:${1:-}" in
    0:) older=no ;;
    1:--allow-older) older=older ;;
    1:reapply|1:backup|1:accept-database|2:edge|3:restore) older='' ;;
    1:edge) say "Traffic mode: $(edge_mode)."; exit 0 ;;
    1:backup-alert)
        # The backup container reports its own failures; this covers a backup that never started.
        notify 'TeaPremium nightly backup did not finish. Check journalctl -u teapremium-backup.'
        exit 0
        ;;
    1:disk-check) disk_check; exit 0 ;;
    4:worker) shift; worker "$@"; exit ;;
    *) fail 'Unknown command.' ;;
esac

if [ "${1:-}" = edge ]; then
    case "$2" in cloudflare|direct) ;; *) fail 'Use edge cloudflare or edge direct.' ;; esac
    [ -w "$TP_COMPOSE_ENV" ] || fail 'Run this command with sudo.'
fi

# The worker inherits descriptor 9, so the lock outlives a dropped SSH connection.
exec 9> "$TP_RELEASE_STATE_DIR/.host-lock"
if [ "${1:-}" = backup ]; then
    flock -w 3600 9 || fail 'Another release operation is still running.'
    recover_interrupted
    deploy_script backup
    : "${TP_BACKUP_DIR:?}"
    find "$TP_BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '20[0-9][0-9][01][0-9][0-3][0-9]T*Z-*' \
        -mtime "+${TP_BACKUP_KEEP_DAYS:-14}" -exec rm -rf -- {} +
    exit 0
fi
flock -n 9 || fail 'Another release operation is running.'
if [ "${1:-}" = accept-database ]; then
    recover_interrupted
    deploy_script accept-database
    exit 0
fi
if [ "${1:-}" = restore ]; then
    [ -f "$state" ] || fail 'Deploy a release first, then restore the data.'
    [ -w "${TP_BACKUP_DIR:?}" ] || fail 'Run this command with sudo.'
    check_host
    recover_interrupted
    # Detached like a release: a closed terminal, Ctrl+C or a lost pipe must not leave the shop closed.
    log="$TP_LOG_DIR/$(date -u +%Y%m%dT%H%M%SZ)-restore.log"
    : > "$log"
    say "The restore continues if this connection drops. Log on the server: $log"
    setsid sh "$TP_APP_DIR/infra/release/deploy.sh" restore "$2" "$3" > "$log" 2>&1 < /dev/null &
    worker_pid=$!
    tail -n +1 -f --pid="$worker_pid" "$log" || :
    code=0
    wait "$worker_pid" || code=$?
    exit "$code"
fi
if [ "${1:-}" = edge ]; then
    recover_interrupted
    switch_edge "$2"
    exit 0
fi
if [ "${1:-}" = reapply ]; then
    check_host
    recover_interrupted
    apply_edge force || fail 'The edge proxy configuration was rejected.'
    deploy_script reapply
    exit 0
fi

incoming=$(mktemp "$TP_RELEASE_STATE_DIR/.incoming.XXXXXXXX")
trap 'rm -f -- "$incoming"' EXIT
head -c 4096 > "$incoming"
[ "$(wc -l < "$incoming")" -eq 9 ] || fail 'Invalid release record size.'
if LC_ALL=C grep -Eqv '^[a-z]+=[a-z0-9./:@_-]+$' "$incoming"; then fail 'Invalid release record.'; fi
commit=$(sed -n '2s/^commit=//p' "$incoming")
printf '%s\n' "$commit" | grep -Eq '^[a-f0-9]{40}$' || fail 'Invalid release commit.'

# Run detached: losing the connection must not interrupt a migration or a rollback. Only static
# "release:" lines go back to the public CI log; everything else stays in the host log.
log="$TP_LOG_DIR/$(date -u +%Y%m%dT%H%M%SZ)-$commit.log"
: > "$log"
trap - EXIT
setsid sh "$self" worker "$commit" "$incoming" "$older" > "$log" 2>&1 < /dev/null &
worker_pid=$!
tail -n +1 -f --pid="$worker_pid" "$log" | grep --line-buffered '^release: ' || :
code=0
wait "$worker_pid" || code=$?
[ "$code" -eq 0 ] || echo "release: Failed with exit $code. Full log on the server: $log"
exit "$code"
