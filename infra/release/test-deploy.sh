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
export PROBE_LOG="$work/calls"
a=$(printf '%040d' 1)
b=$(printf '%040d' 2)
export OLD_COMMIT=$a NEW_COMMIT=$b
digest=$(printf '%064d' 1)
export PLAN="$digest:$digest" LIVE="$digest:$digest"

record() {
    printf 'format=1\ncommit=%s\nverification=17\nschema=%s\n' "$1" "$PLAN"
    for service in api store admin migrate backup; do
        printf '%s=%s-%s@sha256:%s\n' "$service" "$TP_RELEASE_REPOSITORY" "$service" "$2"
    done
}
record "$a" "$digest" > "$work/state/known-good"
printf 'live=%s\n' "$digest" >> "$work/state/known-good"
cp "$work/state/known-good" "$work/original"
record "$b" "$(printf '%064d' 2)" > "$TP_RELEASE_FILE"

cat > "$work/bin/docker" <<'STUB'
#!/bin/sh
set -eu
printf '%s\n' "$*" >> "$PROBE_LOG"
case "$*" in
    'image inspect '*)
        for value in "$@"; do ref=$value; done
        case "$*" in
            *RepoDigests*) printf '%s\n' "$ref" ;;
            *) case "$ref" in *1) printf '%s\n' "$OLD_COMMIT" ;; *) printf '%s\n' "$NEW_COMMIT" ;; esac ;;
        esac
        ;;
    *' pull api '*) if [ "$FAULT" = pull ]; then exit 31; fi ;;
    *' migrate plan') printf '%s\n' "$PLAN" ;;
    *' --no-deps backup status') printf '%s\n' "$LIVE" ;;
    *' --no-deps backup') if [ "$FAULT" = backup ]; then exit 32; fi ;;
    *' --no-deps migrate') if [ "$FAULT" = migrate ]; then exit 33; fi ;;
esac
STUB
chmod +x "$work/bin/docker"

for entry in backup:32 pull:31 migrate:33; do
    fault=${entry%%:*}
    : > "$PROBE_LOG"
    code=0
    FAULT=$fault sh "$here/deploy.sh" || code=$?
    if [ "$code" -ne "${entry#*:}" ]; then
        echo "Expected $fault failure, got exit $code." >&2
        exit 1
    fi
    cmp -s "$work/original" "$work/state/known-good"
    if grep -q ' up -d ' "$PROBE_LOG"; then
        echo "Application images switched after $fault." >&2
        exit 1
    fi
    if [ "$fault" != migrate ] && grep -q ' --no-deps migrate$' "$PROBE_LOG"; then
        echo "Migration ran after $fault." >&2
        exit 1
    fi
    printf '%s failure preserved the previous release.\n' "$fault"
done
