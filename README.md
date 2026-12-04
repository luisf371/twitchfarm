# Twitch Drops Miner (headless fork)

> **This is a fork of [DevilXD/TwitchDropsMiner](https://github.com/DevilXD/TwitchDropsMiner).**
> All the credit for the original miner goes to DevilXD. That repository is used as the upstream for this fork, and its changes are reviewed and brought in here as they appear.

Twitch Drops Miner (TDM) lets you AFK mine timed Twitch drops, without having to worry about switching channels when the one you were watching goes offline, claiming the drops, or even receiving the stream data itself. This helps you save on bandwidth and hassle.

## What this fork adds

- **Headless / CLI only.** The desktop GUI (Tkinter/GTK, tray icon, notifications, autostart) is removed, so the miner runs in a container or on a server with no display. The only runtime dependencies are `aiohttp` and `truststore`.
- **Web GUI** (`web/server.py`, port `8080`) to manage everything from a browser, including from a phone. See [Web GUI](#web-gui).
- **Mine campaigns your account isn't linked to** with "Mine all", which is on by default. The `--all` flag forces it on for manual runs. Badge and emote rewards are optional.
- **Priority, Normal and Blocked game lists** edited by drag and drop, stored in `miner_overrides.json`.
- **Deployment options:** Docker, Docker multi-instance (several accounts from one folder, managed by `management.sh`) or a plain LXC container with systemd.
- **Pasted-URL login.** Twitch no longer accepts the old device-code login for this client, so the login is a pasted `access_token` URL, which works fine on a machine with no browser.
- **Restart-friendly.** Settings reload without restarting, and a Full restart button relies on the restart policy of Docker or systemd.
- English only (the legacy translation files were removed because several of their filenames cannot be checked out on Windows).

## How it works

Every several seconds, the application pretends to watch a particular stream by fetching stream metadata. That is enough to advance the drops, and it completely bypasses downloading any stream video or sound. To keep the ONLINE / OFFLINE status of channels up to date, a websocket connection receives events about streams going up or down, and updates to viewer counts.

Inherited from upstream:

- Stream-less drop mining, which saves bandwidth.
- Sharded websocket connection, tracking up to `199` channels at the same time.
- Stream tags and drop campaign validation, so it won't mine a stream that can't earn the drop.
- Automatic channel switching when the current one goes offline, or when a channel streaming a higher priority game goes online.
- The login session is saved in `cookies.jar`, so you don't need to log in every time.
- Mining starts as new campaigns appear, and stops when the last available drops have been mined.

## Installation

Pick one. The WebGUI is served on port `8080` in every case.

### Docker (single instance)

```bash
git clone https://github.com/luisf371/twitchfarm
cd twitchfarm
docker compose up -d --build
```

`docker-compose.yml` starts two containers (miner and WebGUI) sharing the repo folder, so settings, cookies and logs persist there. The WebGUI is mapped to host port `8048`. Both containers restart automatically (`unless-stopped`). Set `TZ` in the compose file to your timezone. To update, run `git pull --ff-only && docker compose up -d --build` in the folder.

### Docker multi-instance

For several isolated accounts from one app folder, run `./management.sh` on a Linux Docker host and use the interactive menu to create and start instances.

- To update, use menu entry 6. It runs `git pull --ff-only` first, then rebuilds the image and recreates the containers. If the pull fails, nothing is rebuilt.

- Per-instance account and runtime files are stored under `state/<instance>/`.
- New instances do not copy root-level `settings.json` or `cookies.jar`; complete login separately for each instance.
- The WebGUI port range is set near the top of `management.sh` (`PORT_RANGE_START`, `PORT_RANGE_SIZE`). It starts at 8049 so it never takes the single-instance port 8048.
- Instance names must be lowercase letters, numbers, `_` or `-`. The manager needs bash 4+, and on Linux each `state/<instance>` folder must be writable by the container user (uid 1000); `Doctor` checks this.
- Multi-instance compose uses `docker-compose-multi.yml` and sets `TWITCH_MINER_STATE_DIR=/state` inside each container.

### LXC (Proxmox, no Docker)

On a Proxmox VE host, as root, run the interactive creator (Default or Advanced install, defaults: unprivileged with nesting, 1 vCPU, 512 MiB, 4 GiB, Debian 13):

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/luisf371/twitchfarm/main/lxc/twitchfarm.sh)"
```

It builds the container, installs the app and prints the WebGUI address. To install into an existing Debian/Ubuntu container instead (one container per account), run as root inside it:

```bash
apt update && apt install -y git ca-certificates
git clone https://github.com/luisf371/twitchfarm /opt/twitchfarm && /opt/twitchfarm/lxc/install.sh
```

Either way this creates the `miner` user and a venv, then enables the `twitch-miner` and `twitch-web` systemd units from `lxc/` (`Restart=always`, so Full restart works). Update by running `update` inside the container. Logs: `journalctl -u twitch-miner -f`. Options, timezone, backups and troubleshooting are in [`lxc/README.md`](lxc/README.md). Not yet tested on a real Proxmox host.

### From source

Requires Python 3.10 or newer (the Docker image uses 3.12).

```bash
pip install -r requirements.txt
python main.py --cli -vv --log            # the miner
python web/server.py                     # the WebGUI, in a second terminal
```

Both processes share the same folder and talk through files, so run them from the same directory (or set the same `TWITCH_MINER_STATE_DIR`).

## First login

1. Start the miner. With no saved session it logs a Twitch login URL and waits.
2. Open the URL in any browser and log in. Twitch then sends you to `https://www.twitch.tv/#access_token=...`.
3. Paste that full URL into the WebGUI Dashboard login form. Alternatively save it to `login_token.txt` in the state directory (`echo 'URL' > login_token.txt`).
4. The miner picks it up within a few seconds, deletes the file, and saves the session to `cookies.jar` for later runs.

Once logged in, it fetches all available campaigns and starts mining. For more games, link your Twitch account to game accounts on the [campaigns page](https://www.twitch.tv/drops/campaigns).

## Command line options

| Option | Effect |
|---|---|
| `--cli` | Run headless. Always used in this fork. |
| `-v`, `-vv` | More verbose output. |
| `--log` | Write `log.txt` (needed for the WebGUI Console). |
| `--all` | Mine campaigns even when the account isn't linked to them. |
| `--enable-badges-emotes` | Include badge/emote reward campaigns. |
| `--dump` | Extra debug dumps. |

With `--log`, each miner keeps `log.txt` and two backups, at about 10 MiB per file by default. Set `TWITCH_MINER_LOG_MAX_MB` in the miner's environment to a whole number from 1 to 1024 to change the per-file size. An existing oversized file rolls into the backups on the next write. Archive it before an update if you need to free disk space immediately.

## Web GUI

- **Dashboard**: what is being mined and how long it has left, a live Mining / Stalled indicator, your Priority queue with deadlines, and the claim history. A Block button moves the game being mined to Blocked. A first-run card walks through logging in, loading campaigns and choosing games.
- **Campaigns**: drag games between Priority (mined in the order shown), Normal and Blocked. Cards show a rank, deadlines, and a "Skipped" badge with the reason when the miner will pass on a game (account not linked, or badge/emote rewards switched off). Games that the latest campaign list no longer mentions stay in Priority or Blocked, marked Stale, so a surprise campaign is mined at once; **Hide stale** tucks them away without removing them. Press `/` anywhere to search; filters hide finished games or show only those ending within 24 hours. On a phone one list is shown at a time.
- **Console**: the miner log with level colours, a text and level filter, and a copy button. It follows the newest line, and stops redrawing while you scroll up or select text. It needs the miner to run with `--log`.
- **Settings**: the "mine all" and badge/emote toggles, plus Reload miner / Full restart. Whenever a saved change is not yet applied, a banner under the header offers Reload miner from any tab. Full restart exits the miner process, so it only comes back under a restart policy (Docker or systemd).
- The Campaigns tab reads a snapshot taken by the web server's own **Refresh from Twitch** button, separate from the miner's inventory. Refresh once after upgrading to see deadlines, link status and box art.

You can also edit `settings.json` / `miner_overrides.json` directly.

## Notes

> [!WARNING]
> Due to how Twitch handles the drop progression on their side, watching a stream in the browser (or by any other means) on the same account that is actively being used by the miner, will usually cause the miner to misbehave, reporting false progress and getting stuck mining the current drop.
>
> Using the same account to watch other streams during mining is thus discouraged, in order to avoid any problems arising from it.

> [!CAUTION]
> Persistent cookies will be stored in the `cookies.jar` file, from which the authorization (login) information will be restored on each subsequent run. Make sure to keep your cookies file safe, as the authorization information it stores can give another person access to your Twitch account, even without them knowing your password!
>
> The WebGUI has no login of its own. Don't expose port `8080` (or `8048`) to the internet.

> [!IMPORTANT]
> Successfully logging into your Twitch account in the application may cause Twitch to send you a "New Login" notification email. This is normal - you can verify that it comes from your own IP address. The detected browser during the login will be "Chrome", as that's what the miner currently presents itself to the Twitch server.

> [!NOTE]
> The time remaining timer always countdowns a single minute and then stops - it is then restarted only after the application redetermines the remaining time. This "redetermination" can happen at any time Twitch decides to report on the drop's progress, but not later than 20 seconds after the timer reaches zero. The seconds timer is only an approximation and does not represent nor affect actual mining speed.

## Support the original author

<div align="center">

[![Buy me a coffee](https://i.imgur.com/cL95gzE.png)](
    https://www.buymeacoffee.com/DevilXD
)
[![Support me on Patreon](https://i.imgur.com/Mdkb9jq.png)](
    https://www.patreon.com/bePatron?u=26937862
)

</div>

## Credits

- [DevilXD](https://github.com/DevilXD) for Twitch Drops Miner.
