#!/bin/sh
set -eu
set -o pipefail

case "${1:-}" in
    ''|*[!0-9a-zA-Z-]*) echo 'Supply one backup directory name.' >&2; exit 2 ;;
esac
[ "$#" -eq 1 ] || exit 2
case "${PGDATABASE:-}" in
    teapremium_restore_*) ;;
    *) echo 'Restore requires a disposable restore database.' >&2; exit 2 ;;
esac
export PGHOST=restore-db PGPORT=5432 PGUSER=postgres PGCONNECT_TIMEOUT=5
: "${PGPASSWORD:?}"
cd "/backups/$1"
# Hash a fixed filename and compare the entire sidecar, avoiding arbitrary path reads.
[ "$(sha256sum database.dump.age)" = "$(cat database.dump.age.sha256)" ] ||
    { echo 'Encrypted backup checksum mismatch.' >&2; exit 1; }

[ "$(psql -XAt -v ON_ERROR_STOP=1 -c "SELECT to_regnamespace('platform') IS NULL AND pg_get_userbyid(datdba) = 'tp_owner' FROM pg_database WHERE datname = current_database()")" = t ] ||
    { echo 'Restore target must be a fresh, provisioned database.' >&2; exit 1; }
# Authenticate the entire age stream before sending any bytes to pg_restore.
# The archive is mounted read-only and must remain fixed throughout the drill.
age --decrypt --identity /run/teapremium/restore-key database.dump.age > /dev/null
age --decrypt --identity /run/teapremium/restore-key database.dump.age |
    pg_restore --exit-on-error --single-transaction --dbname "$PGDATABASE"

psql -X -v ON_ERROR_STOP=1 -f /opt/teapremium/verify-restore.sql
