#!/bin/sh
# Prepare one Ubuntu 24.04 VPS for TeaPremium. Run as root from the checkout at /opt/teapremium/app.
#   ADMIN_SSH_KEY='ssh-ed25519 ...' DEPLOY_SSH_KEY='ssh-ed25519 ...' sh infra/release/setup-host.sh install
#   sh infra/release/setup-host.sh config      only create missing configuration files
#   sudo sh infra/release/setup-host.sh lock-ssh   from a Tailscale session of the admin user
# Safe to repeat: existing configuration, secrets, certificates and data are never overwritten.
set -eu
umask 077
mode=${1:-}
domain=${TP_DOMAIN:-tratamgiao.vn}
admin_user=tpadmin
etc=/etc/teapremium
lib=/var/lib/teapremium
app=/opt/teapremium/app
backups=/var/backups/teapremium
logs=/var/log/teapremium
repository=ghcr.io/jimthanhnobi/teapremium
here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
infra=$(dirname -- "$here")

step() { printf '\n== %s\n' "$1"; }
fail() { echo "$1" >&2; exit 1; }
[ "$(id -u)" = 0 ] || fail 'Run as root.'
printf '%s' "$domain" | grep -Eq '^[a-z0-9-]+(\.[a-z0-9-]+)+$' || fail 'Invalid TP_DOMAIN.'

valid_key() {
    [ "$(printf '%s\n' "$1" | wc -l)" -eq 1 ] && printf '%s\n' "$1" | grep -Eq '^(ssh-ed25519|ecdsa-sha2-nistp256|ssh-rsa) [A-Za-z0-9+/=]+( .*)?$'
}

# write <path> <owner:group> <mode>: create a file from stdin only when it does not exist yet.
write() {
    if [ -e "$1" ]; then
        cat > /dev/null
        echo "kept    $1"
        return 0
    fi
    cat > "$1.new"
    chown "$2" "$1.new"
    chmod "$3" "$1.new"
    mv -- "$1.new" "$1"
    echo "created $1"
}
secret() { openssl rand -hex 24; }
pinned() {
    docker pull --quiet "$1" > /dev/null
    docker image inspect --format '{{index .RepoDigests 0}}' "$1"
}

create_config() {
    step 'Directories and configuration'
    install -d -m 0750 -o root -g deploy "$etc"
    install -d -m 0750 -o root -g 1654 "$etc/iam"
    install -d -m 0755 -o root -g root "$lib"
    install -d -m 0700 -o deploy -g deploy "$lib/release"
    install -d -m 0700 -o 10001 -g 10001 "$lib/caddy" "$lib/caddy/origin"
    install -d -m 0700 -o 70 -g 70 "$backups"
    install -d -m 0750 -o deploy -g deploy "$logs"
    # Created here so that the root backup timer never becomes the owner of the shared lock.
    [ -e "$lib/release/.host-lock" ] || install -m 0600 -o deploy -g deploy /dev/null "$lib/release/.host-lock"

    # The passwords in these four files must match, so they are created together or not at all.
    present=0
    for name in postgres api migrate backup store; do [ ! -e "$etc/.env.$name" ] || present=$((present + 1)); done
    case "$present" in 0|5) ;; *) fail "Only some of $etc/.env.* exist. Restore the missing files instead of generating new passwords." ;; esac
    owner=$(secret) runtime=$(secret) readonly=$(secret) revalidate=$(secret) internal=$(secret)

    write "$etc/release.env" root:deploy 0640 <<CONFIG
COMPOSE_PROJECT_NAME=teapremium
TP_COMPOSE_ENV=$etc/.env.compose
TP_RELEASE_REPOSITORY=$repository
TP_RELEASE_STATE_DIR=$lib/release
TP_APP_DIR=$app
TP_LOG_DIR=$logs
TP_BACKUP_DIR=$backups
TP_SHOP_URL=https://$domain
TP_ADMIN_URL=https://admin.$domain
CONFIG
    if [ ! -e "$etc/.env.compose" ]; then
        caddy_image=$(pinned caddy:2-alpine)
        postgres_image=$(pinned postgres:17-alpine)
    fi
    write "$etc/.env.compose" root:deploy 0640 <<CONFIG
TP_IMAGE_PREFIX=$repository
APP_VERSION=managed-by-release
TP_CADDY_IMAGE=${caddy_image:-}
TP_POSTGRES_IMAGE=${postgres_image:-}
TP_CONFIG_DIR=$etc
TP_IAM_CERT_DIR=$etc/iam
TP_DATABASE=teapremium
TP_BACKUP_DIR=$backups
TP_CADDY_STATE_DIR=$lib/caddy
TP_CADDY_TLS_FILE=./caddy/production-tls.caddy
TP_CADDY_SERVERS_FILE=./caddy/production-servers.caddy
TP_BIND_ADDRESS=0.0.0.0
TP_SHOP_HOST=$domain
TP_ADMIN_HOST=admin.$domain
# Change both lines only at the P3-12 cutover, after the Owner sign-off.
TP_SITE_INDEXABLE=false
TP_CADDY_SHOP_ROBOTS_FILE=./caddy/shop-robots.noindex.caddy
CONFIG
    write "$etc/.env.postgres" root:deploy 0640 <<CONFIG
POSTGRES_PASSWORD=$(secret)
TP_OWNER_PASSWORD=$owner
TP_APP_PASSWORD=$runtime
TP_READONLY_PASSWORD=$readonly
CONFIG
    write "$etc/.env.migrate" root:deploy 0640 <<CONFIG
PGPASSWORD=$owner
CONFIG
    write "$etc/.env.api" root:deploy 0640 <<CONFIG
ConnectionStrings__Default=Host=postgres;Port=5432;Database=teapremium;Username=tp_app;Password=$runtime;Maximum Pool Size=40
REVALIDATE_SECRET=$revalidate
STORE_INTERNAL_SECRET=$internal
# Email (STARTTLS, port 587). Fill in and uncomment all lines together:
# SMTP_HOST=
# SMTP_PORT=587
# SMTP_USERNAME=
# SMTP_PASSWORD=
# SMTP_FROM_EMAIL=
# SMTP_FROM_NAME=Trà Tâm Giao
# Customers get order emails only for events after this moment. Write the time in UTC, ending in Z,
# and keep it: moving it later stops the emails of earlier orders.
# Notifications__CustomerEmailEnabledFromUtc=2030-01-31T00:00:00Z
# Alerts for the shop and the operator (new orders, a scheduled job that keeps failing). Without it
# nothing is sent. The chat id is a setting in Admin.
# TELEGRAM_BOT_TOKEN=
# Product media on Cloudflare R2, two buckets with separate credentials:
# MediaStorage__Provider=R2
# MediaStorage__Environment=Production
# MediaStorage__Endpoint=
# MediaStorage__PublicBaseUrl=https://media.$domain
# MediaStorage__Public__Bucket=
# MediaStorage__Public__AccessKeyId=
# MediaStorage__Public__SecretAccessKey=
# MediaStorage__Private__Bucket=
# MediaStorage__Private__AccessKeyId=
# MediaStorage__Private__SecretAccessKey=
CONFIG
    write "$etc/.env.store" root:deploy 0640 <<CONFIG
REVALIDATE_SECRET=$revalidate
STORE_INTERNAL_SECRET=$internal
MEDIA_PUBLIC_BASE_URL=https://media.$domain
# Same address as MediaStorage__Endpoint in .env.api. Without it customers cannot attach photos to a review:
# MEDIA_UPLOAD_ORIGIN=
# GA4_MEASUREMENT_ID=
CONFIG
    write "$etc/.env.backup" root:deploy 0640 <<CONFIG
PGPASSWORD=$readonly
# Public half of an age key created on another computer. Never copy the private key to this server.
AGE_RECIPIENT=CHANGE_ME
S3_BACKUP_URI=CHANGE_ME
S3_ENDPOINT=CHANGE_ME
AWS_ACCESS_KEY_ID=CHANGE_ME
AWS_SECRET_ACCESS_KEY=CHANGE_ME
AWS_DEFAULT_REGION=auto
AWS_REQUEST_CHECKSUM_CALCULATION=WHEN_REQUIRED
# Without both lines nobody is told when the backup fails or the disk is nearly full:
# TELEGRAM_BOT_TOKEN=
# TELEGRAM_CHAT_ID=
CONFIG

    if [ ! -e "$etc/iam/active.pfx" ]; then
        work=$(mktemp -d)
        secret | tr -d '\n' > "$work/password"
        openssl req -x509 -newkey rsa:3072 -sha256 -days 3650 -nodes -subj '/CN=TeaPremium Data Protection' \
            -keyout "$work/key" -out "$work/cert" 2> /dev/null
        openssl pkcs12 -export -inkey "$work/key" -in "$work/cert" -passout "file:$work/password" -out "$work/pfx"
        install -m 0640 -o root -g 1654 "$work/password" "$etc/iam/active.password"
        install -m 0640 -o root -g 1654 "$work/pfx" "$etc/iam/active.pfx"
        rm -rf -- "$work"
        echo "created $etc/iam/active.pfx (copy it and its password off the server, apart from the backups)"
    else
        echo "kept    $etc/iam/active.pfx"
    fi

    grep -Eo '[0-9]{1,3}(\.[0-9]{1,3}){3}/[0-9]{1,2}' "$infra/caddy/production-servers.caddy" > "$etc/cloudflare-ipv4"
    chmod 0644 "$etc/cloudflare-ipv4"
}

install_host() {
    . /etc/os-release
    [ "$ID:$VERSION_ID" = ubuntu:24.04 ] || fail 'Ubuntu 24.04 is required.'
    [ "$(dirname -- "$infra")" = "$app" ] || fail "Clone the repository to $app first."
    valid_key "${ADMIN_SSH_KEY:-}" || fail 'ADMIN_SSH_KEY must be one public SSH key.'
    valid_key "${DEPLOY_SSH_KEY:-}" || fail 'DEPLOY_SSH_KEY must be one public SSH key.'
    [ "$ADMIN_SSH_KEY" != "$DEPLOY_SSH_KEY" ] || fail 'Use separate admin and deploy keys.'

    step 'Packages'
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -q
    apt-get install -yq ca-certificates curl git iptables openssl openssh-server sudo ufw fail2ban unattended-upgrades
    install -m 0755 -d /etc/apt/keyrings
    ( umask 022
      curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
      curl -fsSL https://pkgs.tailscale.com/stable/ubuntu/noble.noarmor.gpg -o /etc/apt/keyrings/tailscale.gpg
      echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu noble stable" > /etc/apt/sources.list.d/docker.list
      echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/tailscale.gpg] https://pkgs.tailscale.com/stable/ubuntu noble main" > /etc/apt/sources.list.d/tailscale.list
      printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' > /etc/apt/apt.conf.d/20auto-upgrades )
    apt-get update -q
    apt-get install -yq docker-ce docker-ce-cli containerd.io docker-compose-plugin tailscale
    systemctl enable --now docker fail2ban unattended-upgrades

    step 'Swap'
    if [ -z "$(swapon --show --noheadings)" ] && [ ! -e /swapfile ]; then
        fallocate -l 2G /swapfile
        mkswap /swapfile > /dev/null
        if swapon /swapfile; then
            echo '/swapfile none swap sw 0 0' >> /etc/fstab
        else
            rm -f /swapfile
            echo 'Swap is not available on this host; continuing without it.' >&2
        fi
    fi

    step 'Accounts'
    id deploy > /dev/null 2>&1 || useradd --create-home --shell /bin/sh deploy
    usermod -aG docker deploy
    id "$admin_user" > /dev/null 2>&1 || useradd --create-home --shell /bin/bash "$admin_user"
    printf '%s ALL=(ALL) NOPASSWD:ALL\n' "$admin_user" > /etc/sudoers.d/teapremium
    chmod 0440 /etc/sudoers.d/teapremium
    install -d -m 0755 /etc/ssh/authorized_keys.d
    printf '%s\n' "$ADMIN_SSH_KEY" > "/etc/ssh/authorized_keys.d/$admin_user"
    printf '%s\n' "$DEPLOY_SSH_KEY" > /etc/ssh/authorized_keys.d/deploy
    chmod 0644 "/etc/ssh/authorized_keys.d/$admin_user" /etc/ssh/authorized_keys.d/deploy
    # Every deploy login runs the release gate, whatever key or command the client sends.
    cat > /etc/ssh/sshd_config.d/10-teapremium.conf <<CONFIG
Match User $admin_user,deploy
    AuthorizedKeysFile /etc/ssh/authorized_keys.d/%u
    PasswordAuthentication no
    KbdInteractiveAuthentication no
Match User deploy
    ForceCommand /usr/local/bin/teapremium-release
    DisableForwarding yes
    PermitTTY no
CONFIG
    mkdir -p /run/sshd
    sshd -t
    systemctl reload ssh 2> /dev/null || systemctl restart ssh

    chown -R deploy:deploy "$app"
    chmod -R u=rwX,go=rX "$app"
    install -m 0755 "$here/remote-release.sh" /usr/local/bin/teapremium-release
    install -m 0755 "$here/edge-firewall.sh" /usr/local/sbin/teapremium-edge-firewall
    create_config

    step 'Firewall and scheduled backup'
    published=$(curl -fsS --max-time 20 https://www.cloudflare.com/ips-v4 | sort) || published=''
    [ "$published" = "$(sort "$etc/cloudflare-ipv4")" ] ||
        echo 'WARNING: Cloudflare publishes a different IPv4 list. Update infra/caddy/production-servers.caddy.' >&2
    ufw default deny incoming > /dev/null
    ufw default allow outgoing > /dev/null
    [ -e "$etc/ssh-locked" ] || ufw allow 22/tcp > /dev/null
    ufw allow in on tailscale0 to any port 22 proto tcp > /dev/null
    ufw --force enable
    # Before Docker restores any container, and required: no rules means no Docker.
    mkdir -p /etc/systemd/system/docker.service.d
    cat > /etc/systemd/system/docker.service.d/10-teapremium-firewall.conf <<CONFIG
[Service]
ExecStartPre=/usr/local/sbin/teapremium-edge-firewall
CONFIG
    cat > /etc/systemd/system/teapremium-backup.service <<CONFIG
[Unit]
Description=TeaPremium encrypted database backup
After=docker.service network-online.target
OnFailure=teapremium-backup-alert.service
[Service]
Type=oneshot
ExecCondition=/usr/bin/test -f $lib/release/known-good
ExecStart=/usr/local/bin/teapremium-release backup
CONFIG
    cat > /etc/systemd/system/teapremium-backup-alert.service <<CONFIG
[Unit]
Description=Report a failed TeaPremium backup
After=network-online.target
[Service]
Type=oneshot
ExecStart=/usr/local/bin/teapremium-release backup-alert
CONFIG
    cat > /etc/systemd/system/teapremium-backup.timer <<CONFIG
[Unit]
Description=Nightly TeaPremium backup
[Timer]
OnCalendar=*-*-* 02:30:00 Asia/Ho_Chi_Minh
Persistent=true
[Install]
WantedBy=timers.target
CONFIG
    cat > /etc/systemd/system/teapremium-disk-check.service <<CONFIG
[Unit]
Description=Report a nearly full disk
After=network-online.target
[Service]
Type=oneshot
User=deploy
ExecStart=/usr/local/bin/teapremium-release disk-check
CONFIG
    cat > /etc/systemd/system/teapremium-disk-check.timer <<CONFIG
[Unit]
Description=Hourly TeaPremium disk check
[Timer]
OnCalendar=hourly
Persistent=true
[Install]
WantedBy=timers.target
CONFIG
    systemctl daemon-reload
    /usr/local/sbin/teapremium-edge-firewall
    systemctl enable --now teapremium-backup.timer teapremium-disk-check.timer

    step 'Next'
    echo "1. Run 'tailscale up', then log in as $admin_user over Tailscale and run 'lock-ssh'."
    echo "2. Replace every CHANGE_ME in $etc/.env.backup and place the origin certificate in $lib/caddy/origin."
    echo '3. Follow docs/operations/production-deploy.md for the first release.'
}

lock_ssh() {
    # Reaching this through sudo from the admin account proves that key login works.
    [ "${SUDO_USER:-}" = "$admin_user" ] || fail "Log in as $admin_user with the SSH key and run this with sudo."
    tailscale ip -4 > /dev/null 2>&1 || fail 'Tailscale is not connected.'
    cat > /etc/ssh/sshd_config.d/05-teapremium-lock.conf <<CONFIG
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
CONFIG
    mkdir -p /run/sshd
    sshd -t || { rm -f /etc/ssh/sshd_config.d/05-teapremium-lock.conf; fail 'SSH configuration rejected.'; }
    touch "$etc/ssh-locked"
    systemctl reload ssh 2> /dev/null || systemctl restart ssh
    ufw delete allow 22/tcp > /dev/null
    echo 'SSH now accepts keys only, through Tailscale only. Keep this session open and test a new login.'
}

case "$#:$mode" in
    1:install) install_host ;;
    1:config) id deploy > /dev/null 2>&1 || fail 'Run install first.'; create_config ;;
    1:lock-ssh) lock_ssh ;;
    *) fail 'Usage: setup-host.sh install | config | lock-ssh' ;;
esac
