#!/bin/sh
set -eu
export LC_ALL=C PGCONNECT_TIMEOUT=5
[ "$(psql -XAt --no-password -v ON_ERROR_STOP=1 -c 'SELECT current_user::text')" = tp_readonly ] ||
    { echo 'Incorrect database identity for schema inspection.' >&2; exit 1; }

exists=$(psql -XAt -v ON_ERROR_STOP=1 -c "
    SELECT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                   WHERE n.nspname='public' AND c.relname='__EFMigrationsHistory')")
if [ "${1:-}" = bootstrap ]; then
    fresh=$(psql -XAt -v ON_ERROR_STOP=1 -c "
        SELECT NOT EXISTS (
            SELECT 1 FROM pg_namespace WHERE nspname NOT IN ('public','information_schema') AND nspname !~ '^pg_'
        ) AND NOT EXISTS (
            SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'
        )")
    [ "$exists:$fresh" = f:t ] || { echo 'Bootstrap requires a freshly provisioned database.' >&2; exit 1; }
fi
history=''
if [ "$exists" = t ]; then
    history=$(psql -XAt -v ON_ERROR_STOP=1 -c 'SELECT "MigrationId" FROM public."__EFMigrationsHistory" ORDER BY "MigrationId" COLLATE "C"')
fi
if [ "${1:-}" = history ]; then
    [ -z "$history" ] || printf '%s\n' "$history"
    exit 0
fi
history_hash=$(printf '%s' "$history" | sha256sum | cut -d ' ' -f 1)
dump=$(pg_dump --schema-only --no-owner --no-privileges --no-comments --no-password)
schema_hash=$(printf '%s\n' "$dump" | sed '/^\\restrict /d; /^\\unrestrict /d; /^--/d' | sha256sum | cut -d ' ' -f 1)
printf '%s:%s\n' "$history_hash" "$schema_hash"
