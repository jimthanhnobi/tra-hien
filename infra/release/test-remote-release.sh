#!/bin/sh
# Tests for the VPS release gate. Real git, flock and setsid; Docker and deploy.sh are stubs.
set -eu
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
mkdir "$work/bin" "$work/state" "$work/logs" "$work/etc" "$work/backups"
export PATH="$work/bin:$PATH" CALLS="$work/calls" STUB="$work/stub" TP_RELEASE_CONFIG="$work/release.env"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid
state="$work/state/known-good"
mkdir "$STUB"
die() { echo "FAIL: $1" >&2; [ ! -f "$work/out" ] || cat "$work/out" >&2; cat "$work"/logs/*.log >&2 2> /dev/null || :; exit 1; }

cat > "$work/release.env" <<CONFIG
COMPOSE_PROJECT_NAME=gate-test
TP_COMPOSE_ENV=$work/etc/.env.compose
TP_RELEASE_REPOSITORY=ghcr.io/synthetic/teapremium
TP_RELEASE_STATE_DIR=$work/state
TP_APP_DIR=$work/app
TP_LOG_DIR=$work/logs
TP_BACKUP_DIR=$work/backups
TP_SHOP_URL=https://shop.test
TP_ADMIN_URL=https://admin.test
TP_MIN_FREE_KB=1
TP_RETRY_SECONDS=0
TP_EDGE_FIREWALL=$work/bin/firewall
CONFIG
cat > "$work/etc/.env.compose" <<'CONFIG'
TP_DATABASE=test
TP_CADDY_TLS_FILE=./caddy/production-tls.caddy
TP_CADDY_SERVERS_FILE=./caddy/production-servers.caddy
CONFIG

cat > "$work/bin/docker" <<'DOCKER'
#!/bin/sh
printf 'docker %s\n' "$*" >> "$CALLS"
case "$*" in
    *caddy-check) [ ! -e "$STUB/bad-caddy" ] ;;
    *'ps --status running --quiet caddy') echo caddy ;;
    'image ls '*) cat "$STUB/images" 2> /dev/null || : ;;
esac
DOCKER
cat > "$work/bin/curl" <<'CURL'
#!/bin/sh
printf 'curl %s\n' "$*" >> "$CALLS"
cat > "$STUB/curl-config"
[ ! -e "$STUB/no-telegram" ]
CURL
cat > "$work/bin/firewall" <<'FIREWALL'
#!/bin/sh
printf 'firewall %s\n' "$(sed -n 's/^TP_CADDY_TLS_FILE=//p' "$TP_COMPOSE_ENV")" >> "$CALLS"
FIREWALL
chmod +x "$work/bin/docker" "$work/bin/curl" "$work/bin/firewall"

git init --quiet --initial-branch=main "$work/origin"
mkdir -p "$work/origin/infra/release" "$work/origin/infra/caddy"
echo first > "$work/origin/infra/caddy/Caddyfile"
cat > "$work/origin/infra/release/deploy.sh" <<'DEPLOY'
#!/bin/sh
printf 'deploy.sh %s at %s\n' "${1:-deploy}" "$(cat "$(dirname "$0")/../version")" >> "$CALLS"
echo 'PRIVATE detail that must stay on the host'
case "${1:-deploy}" in
    reapply|backup) exit 0 ;;
    restore)
        printf '<%s>' "$@" > "$STUB/restore-arguments"
        # Real output comes before and after the moment at which a reader goes away.
        if [ -e "$STUB/slow" ]; then : > "$STUB/started"; sleep 2; fi
        echo 'release: Restore result.' >&2
        : > "$STUB/restored"
        [ ! -e "$STUB/fail" ] || exit 7
        exit 0
        ;;
esac
if [ -e "$STUB/slow" ]; then : > "$STUB/started"; sleep 2; fi
if [ -e "$STUB/fail" ]; then echo 'release: Candidate unhealthy.' >&2; exit 1; fi
cp "$TP_RELEASE_FILE" "$TP_RELEASE_STATE_DIR/known-good"
DEPLOY
printf '#!/bin/sh\n[ ! -e "$STUB/bad-site" ]\n' > "$work/origin/infra/release/smoke.sh"
commit() {
    echo "$1" > "$work/origin/infra/version"
    git -C "$work/origin" add -A
    git -C "$work/origin" commit --quiet -m "$1"
    git -C "$work/origin" rev-parse HEAD
}
one=$(commit one)
git clone --quiet "$work/origin" "$work/app"
two=$(commit two)
echo second > "$work/origin/infra/caddy/Caddyfile"
three=$(commit three)
four=$(commit four)
git -C "$work/origin" checkout --quiet -b side
side=$(commit side)
git -C "$work/origin" checkout --quiet main

digest=$(printf '%064d' 7)
release() {
    printf 'format=1\ncommit=%s\nverification=17\nschema=%s:%s\n' "$1" "$digest" "$digest"
    for service in api store admin migrate backup; do
        printf '%s=ghcr.io/synthetic/teapremium-%s@sha256:%s\n' "$service" "$service" "$digest"
    done
}
send() {
    record=$1
    shift
    : > "$CALLS"
    code=0
    release "$record" | timeout 30 sh "$here/remote-release.sh" "$@" > "$work/out" 2>&1 || code=$?
}
ok() { [ "$code" -eq 0 ] || die "$1 (exit $code)"; echo "PASS: $1"; }
refused() {
    [ "$code" -ne 0 ] || die "$1 was accepted"
    grep -q "$2" "$work/out" || die "$1: wrong message"
    if grep -q '^deploy.sh deploy' "$CALLS"; then die "$1 reached deploy.sh"; fi
    echo "PASS: refused $1"
}
running() { sed -n '2s/^commit=//p' "$state"; }
head_of() { git -C "$work/app" rev-parse HEAD; }

backup=20260102T030405Z-AbCd1234
code=0
: > "$CALLS"
sh "$here/remote-release.sh" restore "$backup" "$work/my key" > "$work/out" 2>&1 || code=$?
refused 'a restore before the first release' 'Deploy a release first'
[ ! -s "$CALLS" ] || die 'A refused restore changed the system.'

send "$one"
refused 'a first release without operator consent' 'allow-bootstrap'
: > "$work/state/allow-bootstrap"
send "$one"
ok 'first release with operator consent'
[ "$(running)" = "$one" ] && [ ! -e "$work/state/allow-bootstrap" ] || die 'Bootstrap consent was not consumed.'
grep -q 'up -d --wait postgres' "$CALLS" || die 'Bootstrap did not start PostgreSQL.'
[ "$(stat -c %a "$work/app/infra/version")" = 644 ] || die 'Containers cannot read the checkout.'
if grep -q PRIVATE "$work/out"; then die 'Host-only output reached the CI log.'; fi
grep -q PRIVATE "$work"/logs/*.log || die 'Host log is incomplete.'

send "$one"
ok 'repeating the running release is a no-op'
if grep -q '^deploy.sh' "$CALLS"; then die 'The no-op ran a deployment.'; fi

old_digest=$(printf '%064d' 8)
printf 'ghcr.io/synthetic/teapremium-api@sha256:%s\nghcr.io/synthetic/teapremium-api@sha256:%s\npostgres@sha256:%s\n' \
    "$digest" "$old_digest" "$old_digest" > "$STUB/images"
printf 'SMTP_HOST=smtp.private.test\n# Notifications__CustomerEmailEnabledFromUtc=2030-01-31T00:00:00Z\n' > "$work/etc/.env.api"
send "$two"
ok 'a newer release deploys'
grep -q '^release: WARNING: SMTP_HOST is set, but Notifications__CustomerEmailEnabledFromUtc is not' "$work/out" ||
    die 'Disabled customer emails were not reported.'
if grep -q 'smtp.private.test' "$work/out"; then die 'A setting value reached the CI log.'; fi
grep -q '^release: WARNING: Host settings are incomplete' "$work/out" || die 'Missing host settings were not reported.'
if grep -q 'TELEGRAM\|Telegram' "$work/out"; then die 'Which host setting is missing reached the CI log.'; fi
grep -q '^WARNING: Telegram is not set' "$work"/logs/*-"$two".log || die 'The host log does not name the missing setting.'
[ "$(running):$(head_of)" = "$two:$two" ] || die 'Checkout and release differ.'
if grep -q 'force-recreate' "$CALLS"; then die 'Caddy restarted without a configuration change.'; fi
[ "$(grep -c 'docker image rm' "$CALLS")" -eq 1 ] && grep -q "image rm .*-api@sha256:$old_digest" "$CALLS" ||
    die 'Image pruning removed the wrong images.'
rm "$STUB/images"

send "$one"
refused 'an older release' 'newer than this one'
send "$side"
refused 'a commit that is not on main' 'not on main'
send "$(printf '%040d' 9)"
refused 'an unknown commit' 'not on main'
echo edited > "$work/app/infra/version"
send "$three"
refused 'a modified server checkout' 'local changes'
git -C "$work/app" checkout --quiet -- infra/version
echo 'KEY=CHANGE_ME' > "$work/etc/.env.backup"
send "$three"
refused 'unfinished host configuration' 'CHANGE_ME'
rm "$work/etc/.env.backup"

: > "$CALLS"
code=0
printf 'format=1\ncommit=%s\n$(touch %s)\n' "$three" "$work/pwned" | sh "$here/remote-release.sh" > "$work/out" 2>&1 || code=$?
refused 'a truncated record' 'Invalid release record'
code=0
release "$three" | sed 's/^api=.*/api=$(id);x/' | sh "$here/remote-release.sh" > "$work/out" 2>&1 || code=$?
refused 'shell syntax in the record' 'Invalid release record'
[ ! -e "$work/pwned" ] || die 'Release record was executed.'
code=0
release "$three" | sh "$here/remote-release.sh" anything > "$work/out" 2>&1 || code=$?
refused 'an unknown command' 'Unknown command'

: > "$STUB/bad-caddy"
send "$three"
[ "$code" -ne 0 ] || die 'Rejected Caddy configuration was deployed.'
if grep -Eq '^deploy.sh deploy|force-recreate' "$CALLS"; then die 'Rejected Caddy configuration changed the site.'; fi
[ "$(running):$(head_of)" = "$two:$two" ] || die 'Checkout was not restored.'
grep -q "still running $two" "$work/out" || die 'Missing rollback report.'
rm "$STUB/bad-caddy"
echo 'PASS: an invalid Caddy configuration changes nothing'

: > "$STUB/fail"
send "$three"
[ "$code" -ne 0 ] || die 'Failed release reported success.'
[ "$(running):$(head_of)" = "$two:$two" ] || die 'Failed release was not rolled back.'
[ "$(grep -c 'force-recreate' "$CALLS")" -eq 2 ] || die 'Caddy did not return to the previous configuration.'
[ "$(tail -n 1 "$CALLS")" = 'deploy.sh reapply at two' ] || die 'Previous release was not started again.'
grep -q "still running $two" "$work/out" || die 'Missing rollback report.'
rm "$STUB/fail"
echo 'PASS: a failed release restores the checkout, Caddy and the images'

: > "$STUB/slow"
: > "$CALLS"
release "$three" > "$work/record"
setsid sh "$here/remote-release.sh" < "$work/record" > /dev/null 2>&1 &
client=$!
tries=0
until [ -e "$STUB/started" ]; do
    tries=$((tries + 1))
    [ "$tries" -lt 100 ] || die 'Slow release did not start.'
    sleep 0.1
done
code=0
sh "$here/remote-release.sh" < "$work/record" > "$work/out" 2>&1 || code=$?
[ "$code" -ne 0 ] && grep -q 'Another release operation' "$work/out" || die 'Concurrent release was accepted.'
echo 'PASS: refused a concurrent release'
kill -HUP "-$client"
tries=0
until [ "$(running)" = "$three" ]; do
    tries=$((tries + 1))
    [ "$tries" -lt 100 ] || die 'Release stopped with its SSH connection.'
    sleep 0.1
done
rm "$STUB/slow"
flock -w 10 "$work/state/.host-lock" true || die 'Host lock was not released.'
echo 'PASS: a dropped connection does not interrupt the release'

send "$two" --allow-older
ok 'operator can return to an older release'
[ "$(running)" = "$two" ] || die 'Older release is not running.'

# A server that lost power while deploying release three: release two is recorded, but the
# checkout, the Caddy configuration and the deployment lock are left over from three.
interrupt() {
    git -C "$work/app" checkout --quiet --detach "$three"
    mkdir "$work/state/.deploy-lock"
    : > "$work/state/.deploy-lock/candidate"
    : > "$CALLS"
    code=0
}
interrupt
sh "$here/remote-release.sh" reapply > "$work/out" 2>&1 || code=$?
ok 'reapply after an interrupted release'
grep -q '^deploy.sh reapply at two$' "$CALLS" && [ "$(head_of)" = "$two" ] || die 'Reapply used the interrupted checkout.'
[ ! -e "$work/state/.deploy-lock" ] || die 'Stale deployment lock was kept.'
interrupt
: > "$STUB/fail"
send "$four"
[ "$code" -ne 0 ] && [ "$(running):$(head_of)" = "$two:$two" ] || die 'Rollback used the interrupted checkout.'
rm "$STUB/fail"
echo 'PASS: a release after an interrupted one rolls back to the recorded release'
interrupt
if [ "$(id -u)" -eq 0 ]; then
    chmod 755 "$work"
    chown -R nobody "$work/app"
else
    echo 'SKIPPED (needs root): a checkout that is owned by another user than the one running the backup.'
fi
sh "$here/remote-release.sh" backup > "$work/out" 2>&1 || code=$?
ok 'root backup after an interrupted release, checkout owned by another user'
grep -q '^deploy.sh backup at two$' "$CALLS" && [ ! -e "$work/state/.deploy-lock" ] || die 'Backup used the interrupted state.'
[ -z "$(find "$work/app" -user root)" ] || [ "$(id -u)" -ne 0 ] || die 'Backup left root-owned files in the checkout.'

printf 'TELEGRAM_CHAT_ID=42\nTELEGRAM_BOT_TOKEN=synthetic-token\n' > "$work/etc/.env.backup"
: > "$CALLS"
sh "$here/remote-release.sh" backup-alert > "$work/out" 2>&1 || code=$?
ok 'backup alert'
grep -q 'chat_id=42' "$CALLS" && grep -q 'botsynthetic-token/sendMessage' "$STUB/curl-config" || die 'Backup alert was not sent.'
if grep -q 'synthetic-token' "$CALLS"; then die 'Bot token appeared in the process list.'; fi

# disk <limit in KB>: run the hourly check. The real disk is always below the first limit used here.
disk() {
    : > "$CALLS"
    code=0
    TP_LOW_FREE_KB=$1 sh "$here/remote-release.sh" disk-check > "$work/out" 2>&1 || code=$?
}
full=999999999999
: > "$STUB/no-telegram"
disk "$full"
[ "$code" -ne 0 ] && [ ! -e "$work/state/disk-low" ] || die 'A disk alert that was not sent counted as sent.'
rm "$STUB/no-telegram"
disk "$full"
ok 'disk alert'
[ "$(grep -c 'chat_id=42 .*ổ đĩa máy chủ sắp đầy' "$CALLS")" -eq 1 ] || die 'The disk alert was not sent.'
disk "$full"
ok 'the disk is still nearly full'
[ ! -s "$CALLS" ] || die 'The disk alert was repeated.'
disk 1
ok 'the disk has space again'
[ ! -s "$CALLS" ] && [ ! -e "$work/state/disk-low" ] || die 'The disk alert was not reset.'
disk "$full"
[ "$(grep -c '^curl' "$CALLS")" -eq 1 ] || die 'A disk that fills up again was not reported.'
rm "$work/etc/.env.backup" "$work/state/disk-low"
disk "$full"
[ "$code" -ne 0 ] && grep -q 'Telegram is not configured' "$work/out" || die 'A disk alert without a channel was hidden.'
echo 'PASS: a nearly full disk is reported once, and a missing channel is not hidden'
[ "$(id -u)" -ne 0 ] || chown -R root "$work/app"

mkdir "$work/backups/20200101T000000Z-aaaaaaaa" "$work/backups/20990101T000000Z-bbbbbbbb" "$work/backups/keep-me"
touch -d '2020-01-01' "$work/backups/20200101T000000Z-aaaaaaaa" "$work/backups/keep-me"
: > "$CALLS"
code=0
sh "$here/remote-release.sh" backup > "$work/out" 2>&1 || code=$?
ok 'nightly backup'
[ "$(ls "$work/backups" | tr '\n' ' ')" = '20990101T000000Z-bbbbbbbb keep-me ' ] || die 'Backup expiry removed the wrong directories.'
code=0
sh "$here/remote-release.sh" reapply > "$work/out" 2>&1 || code=$?
ok 'operator reapply'
grep -q 'force-recreate' "$CALLS" || die 'Reapply did not reload Caddy.'

# expect_warning <yes or no> <settings>
expect_warning() {
    printf '%s\n' "$2" > "$work/etc/.env.api"
    code=0
    sh "$here/remote-release.sh" reapply > "$work/out" 2>&1 || code=$?
    [ "$code" -eq 0 ] || die 'The email check stopped a reapply.'
    if grep -q 'WARNING: SMTP_HOST' "$work/out"; then found=yes; else found=no; fi
    [ "$found" = "$1" ] || die "Wrong email warning for: $2"
}
expect_warning no '# SMTP_HOST='
expect_warning no 'SMTP_HOST='
expect_warning yes 'SMTP_HOST=smtp.private.test'
expect_warning yes 'SMTP_HOST=smtp.private.test
Notifications__CustomerEmailEnabledFromUtc='
expect_warning yes 'SMTP_HOST=smtp.private.test
Notifications__CustomerEmailEnabledFromUtc=2030-01-31T07:00:00+07:00'
expect_warning no 'SMTP_HOST=smtp.private.test
Notifications__CustomerEmailEnabledFromUtc=2030-01-31T00:00:00Z'
echo 'PASS: a mail server without a customer email start time is reported'

# expect_alert_warnings <count>
expect_alert_warnings() {
    code=0
    sh "$here/remote-release.sh" reapply > "$work/out" 2>&1 || code=$?
    [ "$code" -eq 0 ] || die 'The alert check stopped a reapply.'
    [ "$(grep -c '^WARNING: T.*\(Nobody is told\|gets no alerts\)' "$work/out")" -eq "$1" ] || die "Expected $1 warnings about alerts."
}
printf '# TELEGRAM_BOT_TOKEN=\n' > "$work/etc/.env.api"
printf '# TELEGRAM_BOT_TOKEN=\n# TELEGRAM_CHAT_ID=\n' > "$work/etc/.env.backup"
expect_alert_warnings 2
printf 'TELEGRAM_BOT_TOKEN=synthetic-token\n' > "$work/etc/.env.api"
printf 'TELEGRAM_BOT_TOKEN=synthetic-token\nTELEGRAM_CHAT_ID=42\n' > "$work/etc/.env.backup"
expect_alert_warnings 0
if grep -q synthetic-token "$work/out"; then die 'A token reached the log.'; fi
echo 'PASS: missing alert channels are reported'

# expect_media_warning <yes or no> <MediaStorage__Endpoint> <line in .env.store>
expect_media_warning() {
    printf 'TELEGRAM_BOT_TOKEN=synthetic-token\nMediaStorage__Endpoint=%s\n' "$2" > "$work/etc/.env.api"
    printf '%s\n' "$3" > "$work/etc/.env.store"
    code=0
    sh "$here/remote-release.sh" reapply > "$work/out" 2>&1 || code=$?
    [ "$code" -eq 0 ] || die 'The review photo check stopped a reapply.'
    if grep -q '^WARNING: MEDIA_UPLOAD_ORIGIN' "$work/out"; then found=yes; else found=no; fi
    [ "$found" = "$1" ] || die "Wrong review photo warning for: $3"
}
expect_media_warning no '' '# MEDIA_UPLOAD_ORIGIN='
expect_media_warning yes 'https://r2.private.test' '# MEDIA_UPLOAD_ORIGIN='
expect_media_warning yes 'https://r2.private.test' 'MEDIA_UPLOAD_ORIGIN=https://other.private.test'
expect_media_warning no 'https://r2.private.test' 'MEDIA_UPLOAD_ORIGIN=https://r2.private.test'
expect_media_warning no "'https://r2.private.test/'" 'MEDIA_UPLOAD_ORIGIN="https://r2.private.test"'
if grep -q 'r2.private.test' "$work/out"; then die 'The storage address reached the log.'; fi
rm "${work:?}/etc/.env.store"
printf 'TELEGRAM_BOT_TOKEN=synthetic-token\n' > "$work/etc/.env.api"
echo 'PASS: a missing review photo address is reported'

: > "$CALLS"
code=0
sh "$here/remote-release.sh" restore "$backup" "$work/my key" > "$work/out" 2>&1 || code=$?
ok 'operator restore'
[ "$(cat "$STUB/restore-arguments")" = "<restore><$backup><$work/my key>" ] || die 'Restore changed its arguments.'
[ "$(cat "$CALLS")" = 'deploy.sh restore at two' ] || die 'Restore ran something else.'
[ "$(tail -n 1 "$work/out")" = 'release: Restore result.' ] || die 'The result of the restore was not shown.'
log=$(ls "$work"/logs/*-restore.log)
[ "$(stat -c %a "$log")" = 600 ] && grep -q "Log on the server: $log" "$work/out" || die 'Wrong restore log.'
: > "$STUB/fail"
code=0
sh "$here/remote-release.sh" restore "$backup" "$work/my key" > "$work/out" 2>&1 || code=$?
rm "${STUB:?}/fail"
[ "$code" -eq 7 ] && [ "$(tail -n 1 "$work/out")" = 'release: Restore result.' ] || die "A failed restore was hidden (exit $code)."
echo 'PASS: a failed restore keeps its result and exit code'
code=0
sh "$here/remote-release.sh" restore "$backup" > "$work/out" 2>&1 || code=$?
refused 'a restore without a key file' 'Unknown command'

# Root can write everywhere, so a directory that does not exist stands for one that is not writable.
sed "s|^TP_BACKUP_DIR=.*|TP_BACKUP_DIR=$work/absent|" "$work/release.env" > "$work/other.env"
: > "$CALLS"
code=0
TP_RELEASE_CONFIG="$work/other.env" sh "$here/remote-release.sh" restore "$backup" "$work/my key" > "$work/out" 2>&1 || code=$?
refused 'a restore without sudo' 'Run this command with sudo'
[ ! -s "$CALLS" ] || die 'A restore without sudo changed the system.'

# wait_for <file> <message>
wait_for() {
    tries=0
    until [ -e "$1" ]; do
        tries=$((tries + 1))
        [ "$tries" -lt 100 ] || die "$2"
        sleep 0.1
    done
}
: > "$STUB/slow"
rm -f "${STUB:?}/started" "${STUB:?}/restored"
sh "$here/remote-release.sh" restore "$backup" "$work/my key" 2>&1 | head -n 1 > "$work/out"
wait_for "$STUB/restored" 'A lost output pipe stopped the restore.'
flock -w 10 "$work/state/.host-lock" true || die 'Host lock was not released.'
echo 'PASS: a lost output pipe does not interrupt a restore'
for signal in HUP INT; do
    rm -f "${STUB:?}/started" "${STUB:?}/restored"
    # The new session stands for a terminal: the signal reaches everything that belongs to it.
    # "env" gives back the signals that a shell ignores in its background jobs.
    setsid env --default-signal=INT,QUIT sh "$here/remote-release.sh" restore "$backup" "$work/my key" > "$work/out" 2>&1 &
    client=$!
    wait_for "$STUB/started" 'Slow restore did not start.'
    code=0
    sh "$here/remote-release.sh" reapply > "$work/second" 2>&1 || code=$?
    [ "$code" -ne 0 ] && grep -q 'Another release operation' "$work/second" || die 'A second operation ran during a restore.'
    kill "-$signal" "-$client"
    code=0
    wait "$client" || code=$?
    [ "$code" -ge 128 ] && [ ! -e "$STUB/restored" ] || die "The terminal did not close before the restore (exit $code)."
    wait_for "$STUB/restored" "A restore stopped with $signal."
    flock -w 10 "$work/state/.host-lock" true || die 'Host lock was not released.'
    echo "PASS: $signal in the terminal does not interrupt a restore"
done
rm "${STUB:?}/slow"

edge() {
    : > "$CALLS"
    code=0
    sh "$here/remote-release.sh" edge "$@" > "$work/out" 2>&1 || code=$?
}
cp "$work/etc/.env.compose" "$work/cloudflare.env"
edge
ok 'operator can read the traffic mode'
grep -q 'Traffic mode: cloudflare' "$work/out" || die 'Wrong default traffic mode.'
edge anything
refused 'an unknown traffic mode' 'Use edge cloudflare'
: > "$STUB/bad-caddy"
edge direct
refused 'a traffic mode that Caddy rejects' 'Traffic mode: cloudflare'
cmp -s "$work/cloudflare.env" "$work/etc/.env.compose" || die 'Rejected mode changed the configuration.'
[ "$(grep '^firewall' "$CALLS" | tail -n 1)" = 'firewall ./caddy/production-tls.caddy' ] || die 'Rejected mode left the firewall open.'
rm "$STUB/bad-caddy"
edge direct
ok 'switch to direct traffic'
[ "$(cat "$work/etc/.env.compose")" = 'TP_DATABASE=test
TP_CADDY_TLS_FILE=./caddy/direct.caddy
TP_CADDY_SERVERS_FILE=./caddy/direct.caddy' ] || die 'Direct mode wrote the wrong configuration.'
[ "$(grep -n -m 1 '^firewall ./caddy/direct.caddy' "$CALLS" | cut -d : -f 1)" -lt "$(grep -n -m 1 'force-recreate' "$CALLS" | cut -d : -f 1)" ] ||
    die 'Caddy asked for certificates before the ports were open.'
: > "$STUB/bad-site"
edge cloudflare
[ "$code" -ne 0 ] && grep -q 'The mode is cloudflare, but the site check has not passed' "$work/out" || die 'A failing site was not reported.'
rm "$STUB/bad-site"
cmp -s "$work/cloudflare.env" "$work/etc/.env.compose" || die 'Return to Cloudflare wrote the wrong configuration.'
[ "$(grep '^firewall' "$CALLS")" = 'firewall ./caddy/production-tls.caddy' ] || die 'Return to Cloudflare left the firewall open.'
echo 'PASS: return to Cloudflare and report a site that does not answer'

[ -z "$(find "$work/state" -name '.incoming.*')" ] || die 'Temporary release records were left behind.'
echo 'REMOTE_RELEASE_TESTS=PASS'
