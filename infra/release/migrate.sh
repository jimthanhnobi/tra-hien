#!/bin/sh
set -eu

case "${1:-}" in
    plan) cat /app/schema-plan; exit 0 ;;
    list) cat /app/migration-list; exit 0 ;;
esac

: "${PGDATABASE:?}"
: "${PGPASSWORD:?}"
export PGHOST=postgres PGPORT=5432 PGUSER=tp_owner PGCONNECT_TIMEOUT=5
case "$PGDATABASE" in
    ''|*[!a-z0-9_]*) echo 'Invalid application database name.' >&2; exit 2 ;;
esac
export ConnectionStrings__Default="Host=$PGHOST;Port=$PGPORT;Database=$PGDATABASE;Username=$PGUSER;Timeout=5;Maximum Pool Size=5"
psql -X -q -v ON_ERROR_STOP=1 -f /app/preflight.sql

[ "$#" -eq 0 ] || exit 2
echo 'Migration database identity verified (tp_owner).'
exec /app/efbundle
