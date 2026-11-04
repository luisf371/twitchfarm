#!/usr/bin/env bash
# Idempotent installer for a Debian/Ubuntu LXC. Run as root from a clone at /opt/twitchfarm:
#   git clone <fork-url> /opt/twitchfarm && /opt/twitchfarm/lxc/install.sh
set -euo pipefail

APP=/opt/twitchfarm
[ "$(id -u)" -eq 0 ] || { echo "run as root" >&2; exit 1; }
[ "$(cd "$(dirname "$0")/.." && pwd)" = "$APP" ] || { echo "repo must be cloned to $APP" >&2; exit 1; }

apt-get update
apt-get install -y python3 python3-venv git
python3 -c 'import sys; sys.exit(sys.version_info < (3, 12))' ||
  echo "WARNING: python3 is older than 3.12 (the Dockerfile uses 3.12); install a newer one if the miner fails" >&2

id miner >/dev/null 2>&1 || useradd -m -u 1000 miner
[ -d "$APP/.venv" ] || python3 -m venv "$APP/.venv"
"$APP/.venv/bin/pip" install -r "$APP/requirements.txt"
chown -R miner:miner "$APP"

install -m 644 "$APP"/lxc/twitch-miner.service "$APP"/lxc/twitch-web.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable twitch-miner twitch-web
systemctl restart twitch-miner twitch-web
echo "Done. WebGUI: http://<lxc-ip>:8080 (set the timezone in the unit files if not America/New_York)"
