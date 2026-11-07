#!/usr/bin/env bash
# Idempotent installer for a Debian/Ubuntu LXC. Run as root from a clone at /opt/twitchfarm:
#   git clone <fork-url> /opt/twitchfarm && /opt/twitchfarm/lxc/install.sh
set -euo pipefail

APP=/opt/twitchfarm
[ "$(id -u)" -eq 0 ] || { echo "run as root" >&2; exit 1; }
[ "$(cd "$(dirname "$0")/.." && pwd)" = "$APP" ] || { echo "repo must be cloned to $APP" >&2; exit 1; }

apt-get update
apt-get install -y python3 python3-venv git tzdata
python3 -c 'import sys; sys.exit(sys.version_info < (3, 10))' ||
  echo "WARNING: python3 is older than 3.10 (the minimum this app supports); install a newer one if the miner fails" >&2

id miner >/dev/null 2>&1 || useradd -m -u 1000 miner
[ -d "$APP/.venv" ] || python3 -m venv "$APP/.venv"
"$APP/.venv/bin/pip" install -r "$APP/requirements.txt"
chown -R miner:miner "$APP"

install -m 644 "$APP"/lxc/twitch-miner.service "$APP"/lxc/twitch-web.service /etc/systemd/system/
# TZ=<zone> sets the timezone through a drop-in (the unit files are overwritten on every run)
if [ -n "${TZ:-}" ]; then
  [ -e "/usr/share/zoneinfo/$TZ" ] || { echo "unknown timezone: $TZ" >&2; exit 1; }
  for unit in twitch-miner twitch-web; do
    mkdir -p "/etc/systemd/system/$unit.service.d"
    printf '[Service]\nEnvironment=TZ=%s\n' "$TZ" > "/etc/systemd/system/$unit.service.d/tz.conf"
  done
fi

# git refuses root on a repo owned by miner ("dubious ownership"), so the helper pulls as miner
cat > /usr/bin/update <<'UPDATE'
#!/bin/sh
set -e
runuser -u miner -- git -C /opt/twitchfarm pull --ff-only
exec /opt/twitchfarm/lxc/install.sh
UPDATE
chmod 755 /usr/bin/update

systemctl daemon-reload
systemctl enable twitch-miner twitch-web
systemctl restart twitch-miner twitch-web
echo "Done. WebGUI: http://<lxc-ip>:8080 (timezone: re-run with TZ=Area/City; update: run 'update'; logs: journalctl -u twitch-miner -f)"
