# Plan: run twitchfarm in an LXC container

Status: proposal only. Nothing in this plan has been implemented or tested.
(`plan.md` is the existing multi-instance Docker plan; this file is separate.)

## Goal

Run the miner and the WebGUI inside one LXC container (assumed Proxmox, but any
LXC host works) with no Docker, and with the same behaviour as `docker-compose.yml`.

## Findings from the repo

- `Dockerfile` is `python:3.12-slim` plus `pip install -r requirements.txt`. There are
  no system libraries, so a venv is enough.
- Two processes share one directory and talk through files (`miner_control.json`,
  `miner_apply_required.json`, `login_token.txt`, `settings.json`, `miner_overrides.json`,
  `web_cache.json`, `drop_tracker.json`, `log.txt`). They must run in the same container
  or share the same state dir.
  - Miner: `python main.py --cli --all -vv --log`
  - WebGUI: `python web/server.py`
- `web/server.py:1042` hardcodes `host="0.0.0.0", port=8080`. Compose maps it to host 8048.
  In an LXC it listens on 8080 directly.
- `TWITCH_MINER_STATE_DIR` (account/runtime files) and `TWITCH_MINER_CACHE_DIR` (image
  cache) already exist, so state can live outside the code directory.
- `Full Restart` in the WebGUI exits the process with code 0, so it needs a restart
  policy to come back (`Restart=always` in systemd).
- `management.sh` and `docker-compose-multi.yml` are Docker-only and do not apply.

## Decisions (resolved)

1. One account per container (no port change needed).
2. Install in `/opt/twitchfarm` inside the container, code and state together.
3. Unprivileged LXC.

Original options, kept for reference:

1. **Single account or several?** (Recommended: one LXC per account.)
   - One LXC per account is the simplest and needs no code change. The port stays 8080
     in each container, and each container has its own IP.
   - Several accounts in one LXC need templated units and a configurable WebGUI port
     (a small change to `web/server.py`). Skip unless needed.
2. **Install location:** `/opt/twitchfarm` (code + state together, mirrors the compose
   `./:/app` mount) or code in `/opt/twitchfarm` and state in `/var/lib/twitchfarm`
   via `TWITCH_MINER_STATE_DIR`. Default: together, to match the current layout.
3. **Privileged or unprivileged LXC:** unprivileged is fine (outbound HTTPS and
   websockets only). Only the uid mapping on any bind-mounted folder matters.

## Steps

### 1. Create the container
- Template: Debian 12/13 or Ubuntu 24.04. 1 core, 512 MB RAM, 4 GB disk is plenty.
- Network: bridge with DHCP or a static IP. Needs outbound access to `*.twitch.tv`
  and `usher.ttvnw.net`.
- Set the timezone (compose uses `America/New_York`).

### 2. Install runtime
```bash
apt update && apt install -y python3 python3-venv git
useradd -m -u 1000 miner
git clone <fork-url> /opt/twitchfarm
python3 -m venv /opt/twitchfarm/.venv
/opt/twitchfarm/.venv/bin/pip install -r /opt/twitchfarm/requirements.txt
chown -R miner:miner /opt/twitchfarm
```
- Check the distro Python is 3.12 or newer (the Dockerfile uses 3.12). If the template
  ships an older one, install 3.12 from the distro backports or use `uv`.

### 3. systemd units
`/etc/systemd/system/twitch-miner.service`
```ini
[Unit]
Description=Twitch Drops Miner (headless)
After=network-online.target
Wants=network-online.target

[Service]
User=miner
WorkingDirectory=/opt/twitchfarm
Environment=HEADLESS=1 PYTHONUNBUFFERED=1 PYTHONIOENCODING=utf-8 LANG=C.UTF-8 TZ=America/New_York
ExecStart=/opt/twitchfarm/.venv/bin/python main.py --cli --all -vv --log
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
```
`/etc/systemd/system/twitch-web.service`: same, with `ExecStart=... python web/server.py`
and no `HEADLESS` needed.
```bash
systemctl daemon-reload
systemctl enable --now twitch-miner twitch-web
```

### 4. First login
- Open `http://<lxc-ip>:8080`, use the WebGUI login flow (paste the redirect URL),
  and confirm `/api/auth` shows the account.
- Check `journalctl -u twitch-miner -f` and `log.txt` for `Drop update from websocket`
  progress.

### 5. Updates
```bash
sudo -u miner git -C /opt/twitchfarm pull
sudo -u miner /opt/twitchfarm/.venv/bin/pip install -r /opt/twitchfarm/requirements.txt
systemctl restart twitch-miner twitch-web
```

### 6. Optional repo changes (only if wanted)
- Add `lxc/` (repo root, no `deploy/` parent) with the two unit files and an `install.sh` (idempotent: create user,
  venv, units).
- Add a short README section "Running in LXC".
- Multi-account in one LXC only: add a `WEB_PORT` env var to `web/server.py:1042`, then
  `twitch-miner@.service` / `twitch-web@.service` templates with per-instance
  `TWITCH_MINER_STATE_DIR`.

## Verification checklist
- [ ] `systemctl status` shows both units active after a reboot of the LXC.
- [ ] `kill -9` the miner process: systemd restarts it within about 10 s.
- [ ] WebGUI "Full Restart" brings the miner back.
- [ ] WebGUI saves persist across a service restart (state dir writable by `miner`).
- [ ] `/api/logs` shows miner output (`--log` writes `log.txt`).
- [ ] Miner progress advances on a real campaign (still unvalidated live per `memory.md`).

## Risks and unknowns
- Not tested on a real LXC host.
- Python version on the chosen template.
- Playlist watching sends about 15 HEADs per cycle per account; several LXCs on one IP
  multiply that (see `memory.md`, 2026-10-15).
- Moving from Docker: copy `settings.json`, `cookies.jar`, `miner_overrides.json`,
  `drop_tracker.json` over to keep the existing account and priority lists.
