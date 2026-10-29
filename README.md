# Twitch Drops Miner

This application allows you to AFK mine timed Twitch drops, without having to worry about switching channels when the one you were watching goes offline, claiming the drops, or even receiving the stream data itself. This helps you save on bandwidth and hassle.

### How It Works:

Every several seconds, the application pretends to watch a particular stream by fetching stream metadata - this is enough to advance the drops. Note that this completely bypasses the need to download any actual stream video and sound. To keep the status (ONLINE or OFFLINE) of the channels up-to-date, there's a websocket connection established that receives events about streams going up or down, or updates regarding the current amount of viewers.

### Features:

- Stream-less drop mining - save on bandwidth.
- Game priority and exclusion lists, allowing you to focus on mining what you want, in the order you want, and ignore what you don't want.
- Sharded websocket connection, allowing for tracking up to `199` channels at the same time.
- Automatic drop campaigns discovery based on linked accounts (requires you to do [account linking](https://www.twitch.tv/drops/campaigns) yourself though).
- Stream tags and drop campaign validation, to ensure you won't end up mining a stream that can't earn you the drop.
- Automatic channel stream switching, when the one you were currently watching goes offline, as well as when a channel streaming a higher priority game goes online.
- Login session is saved in a cookies file, so you don't need to login every time.
- Mining is automatically started as new campaigns appear, and stopped when the last available drops have been mined.

### Usage:

This fork runs **headless** (no desktop GUI) and is driven from the console and an optional Web GUI.

- Run the miner from source with `python main.py --cli -vv` (requires Python 3.10+). On first run, with no saved session, it logs a Twitch login URL and waits. Open the URL in any browser and log in; Twitch then sends you to `https://www.twitch.tv/#access_token=...`. Paste that full URL into the WebGUI Dashboard login form, or save it to `login_token.txt` in the state directory (for example `echo 'URL' > login_token.txt`). The miner picks it up within a few seconds, deletes the file, and saves the login session to `cookies.jar` for subsequent runs. Twitch no longer accepts the old device-activation code login for this client.
- Once logged in, it fetches all available campaigns/games and starts mining automatically. Manage the Priority List, Exclude List, Priority Mode, "mine all" and badge/emote options through the bundled Web GUI (`python web/server.py`, served on port `8080`) or by editing `settings.json` / `miner_overrides.json`.
- Use `--all` to mine campaigns even when the managed account isn't linked to them, and `--enable-badges-emotes` to include badge/emote reward campaigns.
- For more games, link your Twitch account to game accounts on the [campaigns page](https://www.twitch.tv/drops/campaigns).

### Web GUI:

- **Dashboard**: what is being mined and how long it has left, a live Mining / Stalled indicator, your Priority queue with deadlines, and the claim history. A first-run card walks through logging in, loading campaigns and choosing games.
- **Campaigns**: drag games between Priority (mined in the order shown), Normal and Blocked. Cards show a rank, deadlines, and a "Skipped" badge with the reason when the miner will pass on a game (account not linked, or badge/emote rewards switched off). Press `/` anywhere to search; filters hide finished games or show only those ending within 24 hours. On a phone one list is shown at a time.
- **Console**: the miner log with level colours, a text and level filter, and a copy button. It follows the newest line, and stops redrawing while you scroll up or select text. It needs the miner to run with `--log`.
- **Settings**: the "mine all" and badge/emote toggles, plus Reload / Full Restart. Whenever a saved change is not yet applied, a banner under the header offers Reload Miner from any tab. Full Restart exits the miner process, so it only comes back under a restart policy such as the one in the bundled compose files.
- The Campaigns tab reads a snapshot taken by the web server's own **Refresh from Twitch** button, separate from the miner's inventory. Deadlines, link status and box art are stored in that snapshot, so refresh once after upgrading to see them.

### Docker multi-instance usage:

The default `docker-compose.yml` remains the single-instance deployment path. For multiple isolated account instances from one app folder, run `./management.sh` on a Linux Docker host and use the interactive menu to create and start instances.

- Per-instance account/runtime files are stored under `state/<instance>/`.
- Shared derived image cache files are stored under `shared-cache/`.
- New instances do not copy root-level `settings.json` or `cookies.jar`; complete login separately for each instance.
- The WebGUI port range is configured near the top of `management.sh` with `PORT_RANGE_START` and `PORT_RANGE_SIZE`. It starts at 8049 so it never takes the single-instance port 8048.
- Instance names must be lowercase letters, numbers, `_` or `-` (a Docker Compose project name rule). The manager needs bash 4+, and on Linux each `state/<instance>` folder must be writable by the container user (uid 1000); `Doctor` checks this.
- Multi-instance compose uses `docker-compose-multi.yml` and exports `TWITCH_MINER_STATE_DIR=/state` plus `TWITCH_MINER_CACHE_DIR=/cache` inside each container.

### Notes:

> [!WARNING]  
> Due to how Twitch handles the drop progression on their side, watching a stream in the browser (or by any other means) on the same account that is actively being used by the miner, will usually cause the miner to misbehave, reporting false progress and getting stuck mining the current drop.  
> 
> Using the same account to watch other streams during mining is thus discouraged, in order to avoid any problems arising from it.

> [!CAUTION]  
> Persistent cookies will be stored in the `cookies.jar` file, from which the authorization (login) information will be restored on each subsequent run. Make sure to keep your cookies file safe, as the authorization information it stores can give another person access to your Twitch account, even without them knowing your password!

> [!IMPORTANT]  
> Successfully logging into your Twitch account in the application may cause Twitch to send you a "New Login" notification email. This is normal - you can verify that it comes from your own IP address. The detected browser during the login will be "Chrome", as that's what the miner currently presents itself to the Twitch server.

> [!NOTE]  
> The time remaining timer always countdowns a single minute and then stops - it is then restarted only after the application redetermines the remaining time. This "redetermination" can happen at any time Twitch decides to report on the drop's progress, but not later than 20 seconds after the timer reaches zero. The seconds timer is only an approximation and does not represent nor affect actual mining speed. The time variations are due to Twitch sometimes not reporting drop progress at all, or reporting progress for the wrong drop - these cases have all been accounted for in the application though.

> [!NOTE]  
> The source code requires Python 3.10 or higher to run.

### Notes about this fork (headless):

- This fork has **no desktop GUI**. The Tkinter/GTK/`pystray`/`Pillow` interface (and its system-tray, notifications and autostart features) has been removed so the miner can run headless in a container or on a server.
- Configuration that used to live in the GUI (priority list, exclude list, priority mode, "mine all", badge/emote campaigns) is managed through the bundled Web GUI / JSON API (`web/server.py`) or by editing `settings.json` / `miner_overrides.json` directly.
- The only runtime dependencies are `aiohttp` and `truststore` (see `requirements.txt`); no display server or GTK libraries are needed.
- Run the miner from source with `python main.py --cli -vv` (add `--log` to write `log.txt`, `--all` to mine campaigns the account isn't linked to), or use the provided `Dockerfile` / `docker-compose.yml`.

### Support

<div align="center">

[![Buy me a coffee](https://i.imgur.com/cL95gzE.png)](
    https://www.buymeacoffee.com/DevilXD
)
[![Support me on Patreon](https://i.imgur.com/Mdkb9jq.png)](
    https://www.patreon.com/bePatron?u=26937862
)

</div>

### Project goals:

Twitch Drops Miner (TDM for short) has been designed with a couple of simple goals in mind. These are, specifically:

- Twitch Drops oriented - it's in the name. That's what I made it for.
- Easy to use for an average person. Includes a nice looking GUI and is packaged as a ready-to-go executable, without requiring an existing Python installation to work.
- Intended as a helper tool that starts together with your PC, runs in the background through out the day, and then closes together with your PC shutting down at the end of the day. If it can run continuously for 24 hours at minimum, and not run into any errors, I'd call that good enough already.
- Requiring a minimum amount of attention during operation - check it once or twice through out the day to see if everything's fine with it.
- Underlying service friendly - the amount of interactions done with the Twitch site is kept to the minimum required for reliable operation, at a level achievable by a diligent site user.

TDM is not intended for/as:

- Mining channel points - again, it's about the drops: only.
- Mining anything else besides Twitch drops - no, I won't be adding support for a random 3rd party site that also happens to rely on watching Twitch streams.
- Unattended operation: worst case scenario, it'll stop working and you'll hopefully notice that at some point. Hopefully.
- 100% uptime application, due to the underlying nature of it, expect fatal errors to happen every so often.
- Being hosted on a remote server as a 24/7 miner.
- Being used with more than one managed account.
- Mining campaigns the managed account isn't linked to.

This means that features such as:

- It being possible to run it without a GUI, or with only a console attached.
- Any form of automatic restart when an error happens.
- Docker or any other form of remote deployment.
- Using it with more than one managed account.
- Making it possible to mine campaigns that the managed account isn't linked to.
- Anything that increases the site processing load caused by the application.
- Any form of additional notifications system (email, webhook, etc.), beyond what's already implemented.

..., are most likely not going to be a feature, ever. You're welcome to search through the existing issues to comment on your point of view on the relevant matters, where applicable. Otherwise, most of the new issues that go against these goals will be closed and the user will be pointed to this paragraph.

For more context about these goals, please check out these issues: [#161](https://github.com/DevilXD/TwitchDropsMiner/issues/161), [#105](https://github.com/DevilXD/TwitchDropsMiner/issues/105), [#84](https://github.com/DevilXD/TwitchDropsMiner/issues/84)

### Credits:

@guihkx - For the CI script, CI maintenance, and everything related to Linux builds.  

This fork ships the English translation only. The Web GUI is English-only, and the legacy
translation files were removed because several of their repository filenames cannot be
checked out safely on Windows.
