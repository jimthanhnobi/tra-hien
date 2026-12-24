#!/bin/sh
# Runs the production Caddyfile with every upstream missing and reads what Caddy logs (NFR-04).
# Needs Docker. Nothing is published to the host and the container has no network.
set -eu

here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
caddy_dir=${TP_TEST_CADDY_DIR:-$here/../caddy}
image=${TP_CADDY_IMAGE:-caddy:2-alpine}
work=$(mktemp -d)
container=''
cleanup() {
    [ -z "$container" ] || docker rm -f "$container" > /dev/null 2>&1 || true
    rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

die() {
    echo "FAIL: $1" >&2
    [ ! -s "$work/log" ] || cat "$work/log" >&2
    exit 1
}

# Only the waiting time differs from production.
mkdir "$work/caddy"
sed 's/lb_try_duration 30s/lb_try_duration 1s/' "$caddy_dir/Caddyfile" > "$work/caddy/Caddyfile"
cp "$caddy_dir/local-servers.caddy" "$work/caddy/servers.caddy"
cp "$caddy_dir/local-tls.caddy" "$work/caddy/tls.caddy"
cp "$caddy_dir/shop-robots.noindex.caddy" "$work/caddy/shop-robots.caddy"
chmod -R a+rX "$work/caddy"

container=$(docker create --network none -e TP_SHOP_HOST=shop.localhost -e TP_ADMIN_HOST=admin.localhost "$image")
docker cp "$work/caddy/." "$container:/etc/caddy/" > /dev/null
docker start "$container" > /dev/null

# shellcheck disable=SC2016 # Expanded inside the container.
docker exec "$container" sh -c '
    echo "127.0.0.1 shop.localhost admin.localhost" >> /etc/hosts
    n=0
    until wget -q -O /dev/null --no-check-certificate https://www.shop.localhost/ 2> /dev/null ||
        nc -z 127.0.0.1 443; do
        n=$((n + 1)); [ "$n" -lt 60 ] || exit 1; sleep 0.5
    done
    sleep 1
    get() {
        wget -q -O /dev/null --no-check-certificate --header "Referer: https://shop.localhost/danh-gia/SECRETREFERER" \
            --header "Cookie: a=SECRETCOOKIE" "$1" 2> /dev/null || true
    }
    get "https://shop.localhost/tim-kiem?q=0901234567"
    get "https://shop.localhost/tai-khoan/dat-lai-mat-khau?token=SECRETRESET"
    get "https://shop.localhost/tai-khoan/xac-minh-email?token=SECRETEMAIL"
    get "https://shop.localhost/danh-gia/SECRETREVIEW"
    get "https://shop.localhost/DANH-GIA/SECRETUPPER/anh?x=SECRETQUERY"
    get "https://shop.localhost/api/v1/store/reviews/request/SECRETAPI"
    get "https://admin.localhost/khach-hang?q=0907654321"
' || die 'Caddy did not start.'
docker logs "$container" > "$work/log" 2>&1

# Seven failed requests must still be there, with enough left to diagnose an outage.
errors=$(grep -c '"logger":"http.log.error' "$work/log" || true)
[ "$errors" -eq 7 ] || die "Expected 7 logged upstream failures, found $errors."
for kept in '"uri":"/tim-kiem***"' '"uri":"/tai-khoan/dat-lai-mat-khau***"' '"uri":"/danh-gia/***"' \
    '"uri":"/api/v1/store/reviews/request/***"' '"host":"admin.localhost"' '"status":50'
do
    grep -Fq -- "$kept" "$work/log" || die "The log lost a useful detail: $kept"
done
for private in 0901234567 0907654321 SECRET Referer Cookie '"remote_ip":"127.0.0.1"' '"client_ip":"127.0.0.1"'; do
    if grep -Fiq -- "$private" "$work/log"; then die "The log contains private data: $private"; fi
done
echo 'PASS: Caddy logs upstream failures without phone numbers, tokens, headers or full client addresses.'
