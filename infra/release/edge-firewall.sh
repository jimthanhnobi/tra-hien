#!/bin/sh
# Allow published container ports 80/443 from Cloudflare only. Docker bypasses UFW, so the rules
# live in DOCKER-USER, before Docker's own accept rules. setup-host.sh installs it to run before
# every Docker start: if it fails, Docker and the site stay down instead of open to everyone.
# Only the direct mode set by "teapremium-release edge direct" opens the ports to everyone.
set -eu
ranges=${1:-/etc/teapremium/cloudflare-ipv4}
compose_env=${TP_COMPOSE_ENV:-/etc/teapremium/.env.compose}
default_interface() { ip -4 route show default | awk '{ for (i = 1; i < NF; i++) if ($i == "dev") { print $(i + 1); exit } }'; }
interface=${TP_EDGE_INTERFACE:-$(default_interface)}
tries=0
while [ -z "$interface" ] && [ "$tries" -lt 30 ]; do
    sleep 1
    tries=$((tries + 1))
    interface=$(default_interface)
done
[ -n "$interface" ] || { echo 'No default network interface.' >&2; exit 1; }
[ "$(grep -Ec '^[0-9]{1,3}(\.[0-9]{1,3}){3}/[0-9]{1,2}$' "$ranges")" -ge 10 ] &&
    ! grep -Eqv '^[0-9]{1,3}(\.[0-9]{1,3}){3}/[0-9]{1,2}$' "$ranges" ||
    { echo 'Invalid Cloudflare range list.' >&2; exit 1; }

ipt() { iptables -w 10 "$@"; }
ipt -N DOCKER-USER 2> /dev/null || :
ipt -N TP-EDGE 2> /dev/null || :
# Close first and fill the allow list afterwards, so a failure leaves the origin closed.
ipt -F TP-EDGE
ipt -A TP-EDGE -j DROP
for port in 80 443; do
    ipt -C DOCKER-USER -i "$interface" -p tcp -m conntrack --ctorigdstport "$port" --ctdir ORIGINAL -j TP-EDGE 2> /dev/null ||
        ipt -I DOCKER-USER -i "$interface" -p tcp -m conntrack --ctorigdstport "$port" --ctdir ORIGINAL -j TP-EDGE
done
if grep -qx 'TP_CADDY_TLS_FILE=./caddy/direct.caddy' "$compose_env" 2> /dev/null; then
    ipt -I TP-EDGE -j RETURN
    echo "Origin ports 80/443 on $interface accept every address (direct mode)."
    exit 0
fi
while read -r range; do
    ipt -I TP-EDGE -s "$range" -j RETURN
done < "$ranges"
echo "Origin ports 80/443 on $interface accept Cloudflare only."
