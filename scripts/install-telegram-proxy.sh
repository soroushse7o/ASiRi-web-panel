#!/usr/bin/env bash
# Install and run an MTProto Telegram proxy (mtg) and print tg:// / t.me links.
# Usage: sudo ./install-telegram-proxy.sh [--port 443] [--domain www.google.com]
#        [--public-ip IP] [--version 2.3.0] [--rotate] [--uninstall]
set -euo pipefail

MTG_VERSION="${MTG_VERSION:-2.3.0}"
PORT="${PORT:-443}"
DOMAIN="${DOMAIN:-www.google.com}"
PUBLIC_IP="${PUBLIC_IP:-}"
CONFIG_DIR="${CONFIG_DIR:-/etc/mtg}"
BIN_DIR="${BIN_DIR:-/usr/local/bin}"
SERVICE_NAME="${SERVICE_NAME:-mtg-proxy}"
UNINSTALL=0
ROTATE=0

log() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

usage() {
  cat <<EOF
Install/run an MTProto proxy with mtg.

  --port PORT        port to bind (default 443; use 8443 behind a web server on 443)
  --domain DOMAIN    FakeTLS SNI domain (default www.google.com)
  --public-ip IP     public IPv4 (auto-detected with api.ipify.org if omitted)
  --version VERSION  mtg release to install (default 2.3.0)
  --rotate           generate a new secret and restart
  --uninstall        stop/disable the service and remove config
  -h, --help         this help
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --port) PORT="${2:?}"; shift 2 ;;
    --domain) DOMAIN="${2:?}"; shift 2 ;;
    --public-ip) PUBLIC_IP="${2:?}"; shift 2 ;;
    --version) MTG_VERSION="${2:?}"; shift 2 ;;
    --rotate) ROTATE=1; shift ;;
    --uninstall) UNINSTALL=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "unknown option: $1 (try --help)" ;;
  esac
done

case "$(uname -s)" in
  Linux) ;;
  *) die "this script supports Linux only" ;;
esac

case "$(uname -m)" in
  x86_64|amd64) ARCH=amd64 ;;
  aarch64|arm64) ARCH=arm64 ;;
  *) die "unsupported architecture: $(uname -m)" ;;
esac

CONFIG="${CONFIG_DIR}/config.toml"
PID_FILE="${CONFIG_DIR}/mtg.pid"

if [ "$UNINSTALL" = "1" ]; then
  if command -v systemctl >/dev/null && [ "$(id -u)" -eq 0 ] && [ -d /run/systemd/system ] && [ "$(ps -p 1 -o comm=)" = "systemd" ]; then
    systemctl disable --now "$SERVICE_NAME" 2>/dev/null || true
    rm -f "/etc/systemd/system/${SERVICE_NAME}.service"
    systemctl daemon-reload
  fi
  if [ -f "$PID_FILE" ]; then kill "$(cat "$PID_FILE")" 2>/dev/null || true; fi
  rm -f "$CONFIG" "${CONFIG_DIR}/links.json"
  log "removed service/config (binary kept in ${BIN_DIR}/mtg)"
  exit 0
fi

if [ "$PORT" -lt 1024 ] && [ "$(id -u)" -ne 0 ]; then
  die "port $PORT needs root; re-run with sudo or use --port 8443"
fi

for bin in curl tar install; do
  command -v "$bin" >/dev/null || die "missing dependency: $bin"
done

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

log "installing mtg v${MTG_VERSION} (linux/${ARCH})"
curl -fsSL --retry 3 -o "$TMP/mtg.tgz" \
  "https://github.com/9seconds/mtg/releases/download/v${MTG_VERSION}/mtg-${MTG_VERSION}-linux-${ARCH}.tar.gz" \
  || die "download failed (check the version/architecture)"
tar -xzf "$TMP/mtg.tgz" -C "$TMP"
MTG_BIN="$(find "$TMP" -type f -name mtg | head -n1)"
[ -n "$MTG_BIN" ] || die "mtg binary not found in the archive"
install -d "$BIN_DIR"
install -m 0755 "$MTG_BIN" "$BIN_DIR/mtg"
"$BIN_DIR/mtg" --version

if [ -z "$PUBLIC_IP" ]; then
  PUBLIC_IP="$(curl -fsSL --max-time 10 https://api.ipify.org || true)"
fi
[ -n "$PUBLIC_IP" ] || die "could not detect the public IPv4; pass --public-ip"

if command -v ss >/dev/null && ss -ltn "sport = :${PORT}" | grep -q LISTEN; then
  die "port $PORT is already in use; pick another (e.g. --port 8443)"
fi

install -d -m 700 "$CONFIG_DIR"
if [ -f "$CONFIG" ] && [ "$ROTATE" != "1" ]; then
  log "reusing the existing secret in $CONFIG (use --rotate to change it)"
else
  SECRET="$("$BIN_DIR/mtg" generate-secret --hex "$DOMAIN")"
  umask 077
  cat > "$CONFIG" <<EOF
# managed by install-telegram-proxy.sh
secret = "${SECRET}"
bind-to = "0.0.0.0:${PORT}"
public-ipv4 = "${PUBLIC_IP}"
EOF
  log "wrote $CONFIG"
fi

if command -v systemctl >/dev/null && [ "$(id -u)" -eq 0 ] && [ -d /run/systemd/system ] && [ "$(ps -p 1 -o comm=)" = "systemd" ]; then
  unit="/etc/systemd/system/${SERVICE_NAME}.service"
  cat > "$unit" <<EOF
[Unit]
Description=MTProto Telegram proxy (mtg)
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=${BIN_DIR}/mtg run ${CONFIG}
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable --now "$SERVICE_NAME"
else
  log "systemd not found; starting with nohup (not persistent after reboot)"
  if [ -f "$PID_FILE" ]; then kill "$(cat "$PID_FILE")" 2>/dev/null || true; fi
  nohup "$BIN_DIR/mtg" run "$CONFIG" >"${CONFIG_DIR}/mtg.log" 2>&1 &
  echo $! > "$PID_FILE"
fi

sleep 2
log "links"
"$BIN_DIR/mtg" access "$CONFIG" | tee "${CONFIG_DIR}/links.json"
if command -v python3 >/dev/null; then
  python3 - "${CONFIG_DIR}/links.json" <<'PY'
import json, sys
data = json.load(open(sys.argv[1]))
for key in ("ipv4", "ipv6"):
    entry = data.get(key)
    if not entry:
        continue
    print(f"\n[{key}] server: {entry.get('ip')}  port: {entry.get('port')}")
    print(entry.get("tg_url", ""))
    print(entry.get("tme_url", ""))
PY
fi

log "done"
printf 'Save one of the links above (tg:// opens Telegram).\n'
