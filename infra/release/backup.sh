#!/bin/sh
set -eu
set -o pipefail
umask 077

if [ "${1:-}" = status ]; then
    shift
    exec sh /opt/teapremium/schema-status.sh "$@"
fi
[ "$#" -eq 0 ] || exit 2

: "${PGDATABASE:?}"
: "${PGPASSWORD:?}"
: "${AGE_RECIPIENT:?}"
: "${PGHOST:?}"
[ "${PGUSER:-}" = tp_readonly ] || { echo 'Backup requires tp_readonly.' >&2; exit 2; }
if [ "${TP_BACKUP_LOCAL_ONLY:-0}" != 1 ]; then
    : "${S3_BACKUP_URI:?Approved offsite backup destination required}"
fi
export PGCONNECT_TIMEOUT=5 PGAPPNAME=teapremium-backup AWS_EC2_METADATA_DISABLED=true

backup() {
    directory=$(mktemp -d /backups/.pending.XXXXXXXX)
    trap 'rm -f "$directory/database.dump.age" "$directory/database.dump.age.sha256"; rmdir "$directory"' EXIT
    trap 'exit 1' HUP INT TERM
    name="$(date -u +%Y%m%dT%H%M%SZ)-${directory##*.}"
    cd "$directory"
    [ "$(psql -XAt --no-password -v ON_ERROR_STOP=1 -c 'SELECT current_user::text')" = tp_readonly ] ||
        { echo 'Incorrect database identity for backup.' >&2; return 1; }
    echo 'Backup database identity verified (tp_readonly).'
    pg_dump --format=custom --no-password | age --encrypt --recipient "$AGE_RECIPIENT" --output database.dump.age
    sha256sum database.dump.age > database.dump.age.sha256
    sha256sum -c database.dump.age.sha256 > /dev/null
    if [ -n "${S3_BACKUP_URI:-}" ]; then
        : "${S3_ENDPOINT:?}"
        case "$S3_BACKUP_URI" in s3://?*) ;; *) return 2 ;; esac
        case "$S3_ENDPOINT" in https://?*) ;; *) return 2 ;; esac
        aws --endpoint-url "$S3_ENDPOINT" s3 cp database.dump.age "$S3_BACKUP_URI/$name/database.dump.age" --only-show-errors
        aws --endpoint-url "$S3_ENDPOINT" s3 cp database.dump.age.sha256 "$S3_BACKUP_URI/$name/database.dump.age.sha256" --only-show-errors
    fi
    cd /backups
    mv "$directory" "$name"
    trap - EXIT HUP INT TERM
    printf 'Backup complete: %s\n' "$name"
}

# Only static notification text reaches Telegram.
notify() {
    if [ -n "${TELEGRAM_CHAT_ID:-}" ] && [ -n "${TELEGRAM_BOT_TOKEN:-}" ]; then
        if ! printf 'url = "https://api.telegram.org/bot%s/sendMessage"\n' "$TELEGRAM_BOT_TOKEN" |
            curl --config - --max-time 10 --fail --silent --output /dev/null \
                --data-urlencode "chat_id=$TELEGRAM_CHAT_ID" --data-urlencode "text=$1"
        then
            echo 'Backup Telegram notification failed.' >&2
        fi
    fi
}

# Run in a separate shell context so errexit stays active inside the backup function.
set +e
( set -e; backup )
result=$?
set -e
if [ "$result" -eq 0 ]; then
    notify 'TeaPremium database backup complete'
else
    notify 'TeaPremium database backup failed'
fi
exit "$result"
