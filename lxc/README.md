# Running TwitchFarm in a Proxmox LXC

This folder deploys TwitchFarm into a Debian/Ubuntu LXC container without Docker. The miner and the WebGUI run as two systemd services inside the container.

| File | Purpose |
| --- | --- |
| `twitchfarm.sh` | Run on the **Proxmox VE host**. Interactive creator in the style of the community Proxmox VE Helper-Scripts: it builds the container and installs the app. |
| `install.sh` | Run **inside the container**. Installs Python, creates the `miner` user and venv, installs the units. Idempotent, also the update path. |
| `twitch-miner.service`, `twitch-web.service` | systemd units (`Restart=always`, so the WebGUI's Full Restart works). |

> Status: the host script was exercised against stubbed `pct`/`pvesm`/`pveam` commands only. It has not been run on a real Proxmox node yet. Try it with a throwaway container ID first.

## When to use LXC instead of Docker

LXC is lighter (no Docker daemon in the container, one small Debian CT per account) and shows up as a normal guest in the Proxmox UI with backups and snapshots. Docker (`docker-compose.yml`, `management.sh`) is better if you already run Docker or want the multi-instance manager. The app itself behaves the same.

## Requirements

- Proxmox VE 8 or 9, root shell on the node.
- Internet access from the node (template download) and from the container (apt, GitHub, Twitch).
- A storage with the `rootdir` content type (container disks) and one with `vztmpl` (templates, usually `local`).
- A network bridge (default `vmbr0`).

## Quick start

On the Proxmox host, as root:

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/luisf371/twitchfarm/main/lxc/twitchfarm.sh)"
```

Prefer to read it first (recommended, it runs as root on your host):

```bash
curl -fsSLo twitchfarm.sh https://raw.githubusercontent.com/luisf371/twitchfarm/main/lxc/twitchfarm.sh
less twitchfarm.sh
bash twitchfarm.sh
```

Pick **Default Install** (one confirm) or **Advanced Install** (every setting is prompted and validated). When it finishes it prints the WebGUI address, `http://<container-ip>:8080`.

First login (same flow as Docker): open the WebGUI, follow the Twitch login link on the Dashboard, then paste the address Twitch redirects you to (`https://www.twitch.tv/#access_token=...`) into the Dashboard form. The miner starts working once logged in.

## Defaults

The app is two small Python processes (aiohttp, no browser, no video), so the container is small.

| Setting | Default | Why |
| --- | --- | --- |
| OS template | Debian 13, or Debian 12 on nodes with older container packages | The script uses the newest template for the host architecture. It can use Debian 12 when a matching Debian 13 template is unavailable. |
| Type | unprivileged, `nesting=1` | Nothing needs privileges. Nesting is what the Proxmox GUI sets for unprivileged CTs; Debian 13's systemd needs it (without it journald and the console fail). No `keyctl`. |
| CPU / RAM / swap | 1 vCPU / 512 MiB / 256 MiB | Idle use is well under 200 MiB. |
| Disk | 4 GiB | OS, venv, logs and cache. |
| Network | `vmbr0`, DHCP, no VLAN | Use a DHCP reservation or a static address for a stable WebGUI URL. |
| Start at boot | yes | The miner should come back after a node reboot. |
| Hostname / tag | `twitchfarm` / `twitchfarm` | |
| Timezone | the host's timezone, else `America/New_York` | Used for the miner and web services. |
| Root password | none | Use `pct enter <id>`. |
| Container ID | next free ID (`pvesh get /cluster/nextid`) | |
| Storage | first active `rootdir` / `vztmpl` storage | Advanced mode lets you choose when there are several. |

## Non-interactive use

Set `mode=default` or `mode=advanced` to skip the menu. With either value the script never prompts; invalid values stop it before anything is created. Any of these can be overridden with environment variables:

| Variable | Meaning | Default |
| --- | --- | --- |
| `var_ctid` | container ID (>= 100, unused) | next free ID |
| `var_hostname` | hostname (lowercase letters, digits, `-`) | `twitchfarm` |
| `var_cpu` | cores (1-64) | `1` |
| `var_ram` | MiB (256-65536) | `512` |
| `var_disk` | GiB (2-4096) | `4` |
| `var_bridge` | bridge name | `vmbr0` |
| `var_net` | `dhcp` or `a.b.c.d/prefix` | `dhcp` |
| `var_gateway` | IPv4 gateway, required with a static `var_net` | empty |
| `var_vlan` | VLAN tag (1-4094) | none |
| `var_storage` | storage for the container disk | first `rootdir` storage |
| `var_template_storage` | storage for the template | first `vztmpl` storage |
| `var_tz` | timezone, e.g. `Europe/Paris` | host timezone |
| `var_os` / `var_version` | `debian` 13 or 12, or `ubuntu` 24.04 | See [Defaults](#defaults). Ubuntu defaults to `24.04`. |
| `var_unprivileged` | `1` or `0` | `1` |
| `var_pw` | root password (5+ characters) | none |
| `TWITCHFARM_REPO` / `TWITCHFARM_BRANCH` | source repo and branch cloned into the CT | this repo / `main` |

```bash
mode=default var_ctid=210 var_hostname=farm-alice var_net=192.168.1.50/24 var_gateway=192.168.1.1 \
  var_tz=Europe/Paris bash lxc/twitchfarm.sh
```

`TWITCHFARM_BRANCH=<branch>` is how to test a branch before it is merged to `main`.

## What the script does

1. Checks it runs as root on a PVE node (`pct`, `pvesm`, `pveam`, `pvesh`, `whiptail` present, not inside a container, PVE 8 or 9).
2. Collects and validates the settings (container ID free, bridge exists, storage has the right content type, IPs and timezone well formed).
3. Selects the newest template for the host architecture and downloads it if needed.
4. Creates the container with `pct create` and starts it with `pct start --debug`.
5. Waits up to 60 s for DNS in the container, then inside it: `apt-get install git ca-certificates`, `git clone --depth 1` into `/opt/twitchfarm`, and `lxc/install.sh` with `TZ` set.
6. `install.sh` installs `python3`, `python3-venv`, `tzdata`, creates user `miner` (uid 1000) and `/opt/twitchfarm/.venv`, installs `requirements.txt`, installs and starts both units, writes the timezone drop-in, and installs the `update` command.
7. Prints the container ID, address and next steps.

If anything fails after the container was created, the script offers to destroy it (`pct stop` + `pct destroy --purge`). It only ever touches the container ID it created itself. If you decline, the container stays for inspection.

## Day-to-day

```bash
pct enter <id>                                    # shell in the container
pct exec <id> -- systemctl status twitch-miner twitch-web
pct exec <id> -- journalctl -u twitch-miner -f    # live miner log
pct exec <id> -- update                           # update to the latest code
```

The miner also writes `/opt/twitchfarm/log.txt`, which the WebGUI Console tab reads.

### Updating

`update` (installed by `install.sh`) runs `git pull --ff-only` **as the `miner` user** and re-runs `install.sh`, then restarts both services. Your settings and login are kept. It pulls as `miner` because the checkout is owned by `miner` and recent git versions refuse to operate on a repository owned by another user (`detected dubious ownership`) when root runs `git pull`.

### Changing the timezone

Re-run the installer with `TZ` set; it writes a systemd drop-in (`/etc/systemd/system/<unit>.service.d/tz.conf`) that survives updates:

```bash
pct exec <id> -- env TZ=Europe/Paris /opt/twitchfarm/lxc/install.sh
```

Without `TZ`, the units use `America/New_York` unless a drop-in already exists.

### Backups and state

All state lives in `/opt/twitchfarm` inside the container: `settings.json`, `cookies.jar`, `miner_overrides.json`, `web_cache.json`, `drop_tracker.json`, `log.txt`, `cache/` and a few control files. Back the whole container up with `vzdump <id>` or the Proxmox backup schedule. `cookies.jar` grants access to the Twitch account, so treat backups like credentials.

### Multiple accounts

Run `twitchfarm.sh` again for each account: one container per account, each logs in separately.

### Static IP, VLAN, ports

Use `var_net`/`var_gateway`/`var_vlan` (or Advanced mode). The WebGUI listens on `0.0.0.0:8080`; host and port are fixed in `web/server.py`. To change the port from the outside, put a reverse proxy in front.

## Security

- The WebGUI has **no authentication**. Anyone who can reach port 8080 can change the settings and log the miner in or out. Keep the container on a trusted LAN/VLAN, never forward the port to the internet, and use a reverse proxy with auth or a firewall rule if you need remote access.
- The script runs as root on your host. Read it before running it, or use the download-and-read variant above.
- `var_pw` and the Advanced password prompt pass the password to `pct create --password`, which is briefly visible in the host's process list. The default (no password, `pct enter`) avoids this; set one later with `passwd` inside the container.
- The container is unprivileged; its only feature is `nesting=1` (needed by Debian 13's systemd, as in the Proxmox GUI default). A privileged CT (`var_unprivileged=0`) gets no features.

## Manual install (existing Debian/Ubuntu container)

```bash
apt update && apt install -y git ca-certificates
git clone https://github.com/luisf371/twitchfarm /opt/twitchfarm
TZ=Europe/Paris /opt/twitchfarm/lxc/install.sh      # TZ is optional
```

The clone must be at `/opt/twitchfarm`. Python 3.10 or newer is required (the installer warns when older). Debian/Ubuntu with systemd only; there is no Alpine variant.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| `no active storage with content type ...` | Under Datacenter > Storage, enable `Container` (rootdir) or `Container template` (vztmpl) on the storage you want to use. |
| No matching template found | Compare `dpkg --print-architecture` with the template filename suffix in `pveam available --section system`. Run `pveam update` to refresh the list. |
| `unsupported debian version` while creating the container | Check `apt-cache policy pve-container` and update `pve-container` from your node's configured Proxmox repository. To install without upgrading the host, run `mode=default var_version=12 bash twitchfarm.sh` from the directory where you saved the script. |
| `Failed to spawn container` | Keep the container when prompted. Read the startup output above the failure, or run `pct start <id> --debug` again on the Proxmox host. |
| `container has no network or DNS after 60s` | Bridge name, VLAN tag, DHCP server or gateway, firewall rules for the CT. `pct exec <id> -- ip a`. |
| apt or `git clone` fails | Same as above; also check `TWITCHFARM_REPO`/`TWITCHFARM_BRANCH`. The script offers to destroy the container. |
| A unit is `failed` | `pct exec <id> -- journalctl -u twitch-miner -n 100`. Python older than 3.10 prints a warning in `install.sh`. |
| WebGUI unreachable | `pct exec <id> -- systemctl is-active twitch-web`, then `ss -ltn` for port 8080 and your firewall. |
| `update` fails | It must run as root inside the container and needs GitHub access. |

## Uninstall

```bash
pct stop <id>
pct destroy <id> --purge
```
