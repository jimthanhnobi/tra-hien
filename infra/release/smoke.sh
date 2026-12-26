#!/bin/sh
set -eu
: "${TP_SHOP_URL:?}"
: "${TP_ADMIN_URL:?}"
for url in "$TP_SHOP_URL" "$TP_ADMIN_URL"; do
    case "$url" in https://?*) ;; *) echo 'Smoke tests require HTTPS origins.' >&2; exit 2 ;; esac
done

# Right after a start or a change of the edge proxy a request can still fail for a moment. All checks
# share these retries, so a release that really is broken is still rolled back within seconds.
retries=4
expect() {
    until probe "$@"; do
        [ "$retries" -gt 0 ] || return 1
        retries=$((retries - 1))
        sleep "${TP_RETRY_SECONDS:-5}"
    done
}
probe() {
    expected=$1
    url=$2
    set --
    if [ -n "${TP_SMOKE_CA_FILE:-}" ]; then
        set -- --cacert "$TP_SMOKE_CA_FILE"
        if curl --version | grep -q Schannel; then
            set -- "$@" --ssl-revoke-best-effort
        fi
    fi
    status=$(curl "$@" --silent --show-error --max-time 10 --output /dev/null --write-out '%{http_code}' "$url") || :
    [ "$status" = "$expected" ] || { printf 'Expected %s, got %s for %s\n' "$expected" "$status" "$url" >&2; return 1; }
    printf '%s %s\n' "$status" "$url"
}

expect 200 "$TP_SHOP_URL/health/ready"
expect 200 "$TP_SHOP_URL/api/v1/store/settings"
expect 200 "$TP_SHOP_URL/"
expect 200 "$TP_ADMIN_URL/"
expect 404 "$TP_SHOP_URL/api/v1/admin/auth/csrf"
expect 404 "$TP_SHOP_URL/API/V1/ADMIN/auth/csrf"
expect 404 "$TP_ADMIN_URL/api/v1/store/settings"
expect 404 "$TP_ADMIN_URL/api/v1/account/auth/csrf"
