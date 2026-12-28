#!/usr/bin/env bash
# Installs or updates Side Pot on an Ubuntu or Debian VM.
#
#   sudo bash setup.sh                                          plain http on port 80
#   sudo bash setup.sh mypoker.centralindia.cloudapp.azure.com  https on that address
#
# Run it again after changing any file. Accounts, chips and results are kept.

set -euo pipefail

APP=/opt/side-pot
DATA=/var/lib/side-pot
SAVED=/etc/side-pot.domain
HERE="$(cd "$(dirname "$0")" && pwd)"

say()  { printf '\n\033[1;33m%s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31m%s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || fail "Run this with sudo: sudo bash setup.sh"
command -v apt-get >/dev/null || fail "This script is for Ubuntu and Debian."
export DEBIAN_FRONTEND=noninteractive

DOMAIN="${1:-}"
if [ -z "$DOMAIN" ] && [ -f "$SAVED" ]; then DOMAIN="$(cat "$SAVED")"; fi
if [ -n "$DOMAIN" ]; then
  DOMAIN="${DOMAIN#http://}"; DOMAIN="${DOMAIN#https://}"; DOMAIN="${DOMAIN%%/*}"
  [[ "$DOMAIN" =~ ^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || fail "'$DOMAIN' does not look like a domain name."
fi

# ----- Node.js -----
if ! node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 13) ? 0 : 1)' 2>/dev/null; then
  say "Installing Node.js 24"
  apt-get update -q
  apt-get install -yq curl ca-certificates
  curl -fsSL https://deb.nodesource.com/setup_24.x -o /tmp/nodesource_setup.sh
  bash /tmp/nodesource_setup.sh
  apt-get install -yq nodejs
fi
NODE="$(readlink -f "$(command -v node)")"

# ----- The app -----
say "Copying Side Pot to $APP"
id sidepot >/dev/null 2>&1 || useradd --system --home-dir "$DATA" --shell /usr/sbin/nologin sidepot
mkdir -p "$APP" "$DATA"
if [ "$HERE" != "$APP" ]; then
  rm -rf "$APP/server" "$APP/public" "$APP/scripts" "$APP/bots"
  cp -r "$HERE/server" "$HERE/public" "$HERE/scripts" "$HERE/bots" "$HERE/package.json" "$HERE/package-lock.json" "$APP/"
fi
(cd "$APP" && npm ci --omit=dev --no-audit --no-fund)
chmod -R a+rX "$APP"
chown -R sidepot:sidepot "$DATA"
chmod 750 "$DATA"

if [ -n "$DOMAIN" ]; then PORT=3000 LISTEN=127.0.0.1; else PORT=80 LISTEN=0.0.0.0; fi

cat > /etc/systemd/system/side-pot.service <<UNIT
[Unit]
Description=Side Pot poker server
After=network-online.target
Wants=network-online.target

[Service]
User=sidepot
WorkingDirectory=$APP
Environment=NODE_ENV=production HOST=$LISTEN PORT=$PORT DB_FILE=$DATA/poker.db
ExecStart=$NODE --disable-warning=ExperimentalWarning server/index.js
Restart=always
RestartSec=2
AmbientCapabilities=CAP_NET_BIND_SERVICE
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=$DATA

[Install]
WantedBy=multi-user.target
UNIT

# A short command for looking after players: sudo side-pot users
cat > /usr/local/bin/side-pot <<CMD
#!/bin/sh
cd $APP && exec runuser -u sidepot -- env DB_FILE=$DATA/poker.db $NODE --disable-warning=ExperimentalWarning scripts/admin.js "\$@"
CMD
chmod 755 /usr/local/bin/side-pot

# ----- HTTPS -----
if [ -n "$DOMAIN" ]; then
  if ! command -v caddy >/dev/null; then
    say "Installing Caddy, which takes care of https"
    apt-get update -q
    apt-get install -yq debian-keyring debian-archive-keyring apt-transport-https curl gnupg
    curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt > /etc/apt/sources.list.d/caddy-stable.list
    chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
    apt-get update -q
    apt-get install -yq caddy
  fi
  mkdir -p /etc/caddy
  printf '%s {\n\treverse_proxy 127.0.0.1:%s\n}\n' "$DOMAIN" "$PORT" > /etc/caddy/side-pot.caddy
  # Keep other sites in the Caddyfile, but drop the sample page that ships on port 80.
  if [ ! -f /etc/caddy/Caddyfile ] || grep -q '^:80 {' /etc/caddy/Caddyfile; then
    [ -f /etc/caddy/Caddyfile ] && cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.before-side-pot
    echo 'import side-pot.caddy' > /etc/caddy/Caddyfile
  elif ! grep -q '^import side-pot.caddy' /etc/caddy/Caddyfile; then
    printf '\nimport side-pot.caddy\n' >> /etc/caddy/Caddyfile
  fi
  echo "$DOMAIN" > "$SAVED"
fi

if command -v ufw >/dev/null && ufw status | grep -q 'Status: active'; then ufw allow 80/tcp; ufw allow 443/tcp; fi

# ----- Start -----
say "Starting"
systemctl daemon-reload
systemctl enable side-pot >/dev/null 2>&1
systemctl restart side-pot
if [ -n "$DOMAIN" ]; then systemctl enable --now caddy >/dev/null 2>&1 || true; systemctl reload-or-restart caddy; fi

for _ in $(seq 20); do
  if [ "$(curl -fs "http://127.0.0.1:$PORT/health" || true)" = ok ]; then
    if [ -n "$DOMAIN" ]; then URL="https://$DOMAIN"; else URL="http://YOUR-VM-PUBLIC-IP"; fi
    say "Side Pot is running. Open $URL"
    echo "If the page does not load, allow inbound ports 80 and 443 for this VM in the Azure portal (Networking)."
    exit 0
  fi
  sleep 0.5
done
journalctl -u side-pot -n 30 --no-pager || true
fail "Side Pot did not start. The lines above say why. If port $PORT is in use, stop the other web server first."
