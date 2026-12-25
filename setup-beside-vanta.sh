#!/usr/bin/env bash
# Runs Side Pot on a VM where VANTA's Docker stack already owns ports 80 and 443.
# Side Pot gets its own container with no public port, and VANTA's Caddy serves
# it over https on a second hostname.
#
#   sudo bash setup-beside-vanta.sh                    side-pot.<vm-ip>.sslip.io
#   sudo bash setup-beside-vanta.sh poker.example.me   your own DNS name
#
# Run it again after updating Side Pot, and after every VANTA rebuild.
set -euo pipefail
cd "$(dirname "$0")"
fail() { echo "ERROR: $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || fail "Run with sudo."
command -v docker >/dev/null || fail "Docker is not installed."

WEB="$(docker ps -q --filter publish=443 | head -n1)"
[ -n "$WEB" ] || fail "No running container is using port 443. Is VANTA up?"
docker exec "$WEB" caddy version >/dev/null 2>&1 || fail "The container on port 443 is not Caddy."

SAVED=/etc/side-pot.domain
DOMAIN="${1:-}"
[ -n "$DOMAIN" ] || DOMAIN="$(cat "$SAVED" 2>/dev/null || true)"
if [ -z "$DOMAIN" ]; then
  IP="$(curl -4 -fsS https://ifconfig.me)" || fail "Could not find the public IP."
  DOMAIN="side-pot.${IP//./-}.sslip.io"
fi
[[ "$DOMAIN" =~ ^[A-Za-z0-9.-]+$ ]] || fail "'$DOMAIN' is not a hostname."

# An earlier run of setup.sh would fight for port 80.
systemctl disable --now side-pot >/dev/null 2>&1 || true

docker build -t side-pot .
docker network inspect side-pot >/dev/null 2>&1 || docker network create side-pot >/dev/null
docker rm -f side-pot >/dev/null 2>&1 || true
docker run -d --name side-pot --network side-pot --restart unless-stopped \
  -v side-pot-data:/data --memory 512m --cap-drop ALL --security-opt no-new-privileges side-pot >/dev/null
docker network connect side-pot "$WEB" 2>/dev/null || true

# Add our site to Caddy's config, and check it before touching the live one.
TMP="$(mktemp)"; trap 'rm -f "$TMP" "$TMP.old"' EXIT
docker exec "$WEB" cat /etc/caddy/Caddyfile > "$TMP.old"
sed '/^# side-pot begin$/,/^# side-pot end$/d' "$TMP.old" > "$TMP"
printf '# side-pot begin\n%s {\n\treverse_proxy side-pot:3000\n}\n# side-pot end\n' "$DOMAIN" >> "$TMP"
chmod 644 "$TMP" "$TMP.old"
docker cp "$TMP" "$WEB:/tmp/Caddyfile.new"
docker exec "$WEB" caddy validate --adapter caddyfile --config /tmp/Caddyfile.new >/dev/null 2>&1 \
  || fail "The new Caddy config is invalid. VANTA was not changed."
docker cp "$TMP" "$WEB:/etc/caddy/Caddyfile"
if ! docker exec "$WEB" caddy reload --adapter caddyfile --config /etc/caddy/Caddyfile; then
  docker cp "$TMP.old" "$WEB:/etc/caddy/Caddyfile"
  fail "Caddy refused the reload. The old config is back."
fi
echo "$DOMAIN" > "$SAVED"
echo "Side Pot: https://$DOMAIN  (the certificate can take a minute)"
