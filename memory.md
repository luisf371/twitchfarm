# Lessons Learned

## 2026-05-17
- Upstream farming sync should preserve this fork's `mine_all` setting: `--all` bypasses account-link checks, but badge/emote reward campaigns remain separately controlled.
- `enable_badges_emotes` defaults to `False`; use `--enable-badges-emotes` or the settings API field to opt into badge/emote reward campaigns.
- `python -m compileall .` passes after the upstream farming sync; clean generated `__pycache__` folders afterward.
- Docker build context errors like `string field contains invalid UTF-8` can happen before any Dockerfile step; add/keep `.dockerignore` to exclude `.git`, venvs, caches, runtime state, and non-English translation filenames from image builds.
- WebGUI Twitch campaign data is cached in root-level `web_cache.json`; `GET /api/drops` reads cache and `POST /api/drops/refresh` is the explicit Twitch pull path.
- WebGUI page-load should not pull Twitch directly; use `Refresh from Twitch` to update cache, then stale games are computed from saved priority/exclude entries missing from cached games.
- WebGUI drag/drop should keep a `dragPlacement` target in JS and render before/after insertion markers; column-only highlights are not enough feedback for ordered lists.
- Fork-only mining toggles (`mine_all`, `enable_badges_emotes`) belong in root-level `miner_overrides.json`; keep upstream-style `settings.json` for priority/exclude/priority_mode.
- Drop tracker state belongs in root-level `drop_tracker.json`; use `TimedDrop._on_minutes_changed()` for current progress and successful `BaseDrop.claim()` for claim history.
- `python -m compileall constants.py settings.py drop_tracker.py inventory.py twitch.py web/server.py main.py` and `node --check web/static/app.js` pass after the WebGUI tracker/override changes; remove generated `__pycache__` folders afterward.
- WebGUI auth display uses `/api/auth`, which validates the saved `cookies.jar` token and falls back to `https://www.twitch.tv/login` when no miner login is available.

## 2026-05-18
- WebGUI writes now need atomic JSON saves for `settings.json`, `miner_overrides.json`, and `web_cache.json`; hold the matching async file lock across read-modify-write flows to avoid lost drag/drop updates.
- Drop refresh is a background job: `POST /api/drops/refresh` returns `202` plus a token and status is read from `/api/drops/refresh/{token}`.
- `node --check web/static/app.js` and `python -m compileall constants.py settings.py drop_tracker.py inventory.py twitch.py web/server.py main.py` pass after the SSE/background refresh/console WebGUI update; remove generated `__pycache__` folders afterward.
- WebGUI console only has miner logs when the miner writes a file log; Docker should run `main.py` with `--log`, which creates root-level `log.txt` for `/api/logs` to tail.
- WebGUI tab navigation should follow the WAI-ARIA tabs pattern: `role="tablist"`, `role="tab"`, `role="tabpanel"`, selected tabs with `aria-selected`, hidden inactive panels, and arrow/Home/End keyboard movement.
- Running miner settings saves must merge only dirty keys into the latest disk files; full stale writes from an old in-memory `Settings` object can resurrect WebGUI priority/exclude assignments after later inventory/shutdown saves.
- Campaign board mined counts should merge `/api/drops` campaign/drop data with `/api/drop-tracker` claims client-side, so live tracker SSE updates can refresh counts without a Twitch refresh.

## 2026-05-19
- WebGUI Current item position is derived client-side from cached campaign drops plus reward item counts; call `renderTracker()` after `/api/drops` updates so `Item X/Y` appears once campaign cache is available.
- Miner hot reload must refresh the existing `Settings` object from disk; `ReloadRequest` rebuilds Twitch state but does not create a new `Settings` instance by itself.
- WebGUI miner control uses root-level `miner_control.json` for queued `reload`/`restart` actions and `miner_apply_required.json` for refresh-persistent apply banners; miner startup/reload clears the apply-required file.
- `python -m compileall constants.py exceptions.py settings.py main.py twitch.py web/server.py` and `node --check web/static/app.js` pass after miner reload/restart controls; remove generated `__pycache__` folders afterward.
- WebGUI campaign-board drag/drop should use pointer-driven sorting rather than native `draggable`; this keeps mouse-wheel scroll working during drag and computes insertion from nearest list/item centers.
- WebGUI top-left save status should read persisted `miner_apply_required.json` state on refresh; do not overwrite reload/restart-required status with `Idle` after startup.
- Multi-instance Docker plan is captured in `plan.md`: keep `docker-compose.yml` for single deploy, add `docker-compose-multi.yml` plus interactive `management.sh`, isolate per-instance files under `state/<instance>`, and share derived cache assets through `shared-cache/`.
- Multi-instance create flow should let new instances auto-create settings/state and cookies through remote login; do not copy root-level `settings.json` or `cookies.jar` by default. Keep the initial WebGUI port range configurable near the top of `management.sh`.
- Multi-instance path support uses `TWITCH_MINER_STATE_DIR` for account/runtime files and `TWITCH_MINER_CACHE_DIR` for derived image cache; single-instance fallback keeps root state and honors legacy `cache/mapping.json` if present.
- `python -m compileall constants.py settings.py drop_tracker.py inventory.py twitch.py web/server.py main.py cache.py utils.py` and `node --check web/static/app.js` pass after the multi-instance path/compose/manager implementation; Docker/Bash validation requires a host with those tools installed.
- README now documents that `docker-compose.yml` stays single-instance and `management.sh` plus `docker-compose-multi.yml` drive isolated `state/<instance>` deployments with shared derived cache under `shared-cache/`.

## 2026-05-31
- Multi compose mounts `/app` read-only, so dev-only translation template writes to `lang/English.json` must be best-effort; ignore `EROFS`/permission errors during `Translator` startup.
- WebGUI log API must not call `relative_to(BASE_DIR)` directly for state-dir logs; `/state/log.txt` is valid in multi mode, so format paths relative to either `BASE_DIR` or `STATE_DIR`.
- Upstream commit `184abe2` JSON `.new` save/load should not be applied directly: this fork already uses stronger `NamedTemporaryFile` + `os.replace` atomic saves in `utils.json_save`; only ignore hidden `.*.tmp` leftovers.
- Upstream IRL special-game support should keep `Game.is_special_events()` as an alias to avoid breaking fork/local references while moving call sites to `Game.is_special()`.

## 2026-07-12
- Windows checkout cannot represent the legacy translation paths in Git (? names and single-byte encoded accents); keep only lang/English.json because DEFAULT_LANG is English and the Web GUI is English-only.
- The active watch path in channel.py uses Spade; keep GQL payload generation only as an unused fallback and re-raise ExitRequest/ReloadRequest from transport errors. (Superseded 2026-10-15: the active path is playlist HEAD requests again; Spade is the unused `_send_watch_spade`.)
- Headless `NullGUI.wait_until_closed()` must block on an `asyncio.Event`; a no-op wait turns `Twitch.request()` exponential backoff into a tight retry loop when Spade or another endpoint is unavailable.
- Direct Spade tracking requires `spade.twitch.tv` to resolve normally; DNS/ad-block sinkholes commonly return `0.0.0.0`/`::`, causing `ClientConnectionError` retries even while Twitch GQL and PubSub remain connected. (Only relevant if Spade is the active path again; the playlist path does not use that host.)

## 2026-08-21
- The last contiguous upstream sync boundary is `b5e1993` (2026-05-31); `184abe2` was intentionally superseded by the fork's stronger atomic JSON save, while `d7446a7` and `b5e1993` were adapted in local `4352ecf`.
- Local `3a8f343` later selectively adapted upstream `4148c71` (Spade watching), so it does not move the full-sync boundary past the missing `c5e6286` websocket compatibility fix.
- Resume upstream review at `c5e6286`; also apply/review the missing `7f09d3a` and `a3fda85` GQL hash updates. `38f880e` is optional WebGUI logout/revoke work; intervening cache/desktop-GUI/build/translation commits do not apply to this headless English-only fork.
- Upstream sync ledger (reviewed through `65d1092`, the 2026-08-06 upstream tip checked on 2026-08-21; next review starts after `65d1092`):
  - Applied/adapted: `d7446a7` and `b5e1993` via local `4352ecf`; `4148c71` via local `3a8f343`; `c5e6286`, `7f09d3a`, and `a3fda85` in the current sync.
  - Superseded: `184abe2` by the fork's stronger `utils.json_save` atomic-save implementation.
  - Not applied (fork-inapplicable): `6680bbb` (removed image cache), `cce367b`, `abadd53`, `f225638`, `c233d5a`, `866663c` (non-English translations), `98f166d`, `3aec843` (desktop GUI), `8ecedcb`, and `65d1092` (upstream desktop packaging/CI).
  - Optional/not applied: `38f880e`; port only as a WebGUI Twitch logout/token-revocation feature.
- `c5e6286`, `7f09d3a`, and `a3fda85` verification passed: `constants`/`websocket` import cleanly, the three `GQL_OPERATIONS` hashes match upstream, and `ClientConnectionResetError` is covered by `ClientConnectionError`.
- Multi-instance Compose services must declare `build: .`; `management.sh` passing `--build` does not make an image-only service build locally, so Compose otherwise tries to pull the local-only `twitch-drops-miner:v6` tag.

## 2026-10-15
- Policy: upstream is the reference. Where upstream and fork code overlap, take upstream verbatim and record every deviation below. Fork-only seams to preserve: `mine_all`/`enable_badges_emotes` gating (`_can_mine_rewards` in `DropsCampaign._base_can_earn`/`can_earn_within`), the WebGUI drop tracker, the headless `NullGUI`/`_NullProgress`, atomic JSON saves, and English-only translations.
- Upstream sync ledger (reviewed through `f693b0c`, the 2026-10-09 upstream tip checked 2026-10-15; next review starts after `f693b0c`):
  - Applied: `0e4bc43` (Campaigns hash), `825bde3` ("request cancelled" retry), `d21c0d2` (Chrome 153 user agents), `f693b0c` (playlist HEAD watching), `b441007` + `378697a` (campaign-wide progress model). Catch-ups from before the ledger started: `6e08d1e`, `1c58913`, `7ad84d5`. Upstream names adopted: `GQL_QUERIES` and `GQLPersistedQuery` (introduced by `40000cf`).
  - Not applied: `22d0c61` (whitespace in `gui.py`/`main.py` code this fork does not have).
  - Pre-ledger audit of upstream core-file commits from 2025-08 to 2026-05-25: GQL hashes are identical to upstream, `can_watch` and the Spade URL pattern match upstream master, the remaining differences are GUI/macOS/dark-mode/translation commits or superseded by later commits.
- Deviations from upstream:
  - `TimedDrop._update_real_minutes` uses `elif` so a negative delta stops at zero; upstream falls through and leaves negative minutes (2 minutes with a delta of -10 gave -10).
  - `Channel._send_watch_spade` keeps the fork's body (re-raises `ExitRequest`/`ReloadRequest`, catches `MinerException`) instead of upstream's `except RequestException`; it is unused.
  - `DropsCampaign._track_current_drop` feeds the WebGUI tracker once per campaign update; upstream has no equivalent.
  - `_base_can_earn`/`can_earn_within` keep `_can_mine_rewards()` instead of upstream's `eligible`.
  - `ignore_channel_status` exists but has no caller here: upstream's only caller is `Channel._check_drops_enabled`, which this fork does not have.
- Playlist watching sends one playlist GET plus one HEAD per chunk (about 15) each cycle per account; `WATCH_INTERVAL` is 20s and the loop waits 15s minus the send time before checking progress. No throttling was added, so keep this in mind for multi-instance setups on one IP.
- Progress model: `real_current_minutes` is what Twitch confirmed, `extra_current_minutes` is a local estimate capped by `MAX_EXTRA_MINUTES` (15). Hitting the cap requests `CHANNEL_SWITCH` and makes that drop un-earnable until the next inventory fetch (hourly, on a claim or on a notification); this is upstream's own noted trade-off. A zero-delta report must still call `display()` (restarts the countdown) and reset the estimate.
- `_NullInv.update_drop` logs one `Progress:` line per drop, so campaign-wide updates now log one line per drop in the campaign each minute (cosmetic).
- Tracker: `drop_tracker.json` `current` is the earnable drop with the least time left in the campaign with the least time left (`first_drop`). The WebGUI only shows a live progress bar for that drop (`currentDropProgress` matches on drop id).
- Priority order is only recomputed in `GAMES_UPDATE`, right after an inventory fetch, and `should_switch` compares rank only. `LOW_AVBL_FIRST` and `ENDING_SOONEST` can therefore move the miner off a nearly finished drop; an explicit priority list is ordered by the list and wins over availability. Twitch keeps the minutes, so the drop resumes later.
- Validation done: compile and import checks, pyflakes (no new warnings), a differential test of `send_watch` against upstream (identical AST and identical requests across 8 scenarios), and scratch simulations of the progress model and tracker wiring. Not validated live against Twitch: after deploying, check that `Drop update from websocket` minutes advance. If they do not, the Spade path is still in `channel.py` as `_send_watch_spade`.

## 2026-10-26
- Upstream sync ledger (reviewed through `3f6f0ef`, the 2026-10-26 upstream tip; next review starts after `3f6f0ef`). Nothing applied yet, pending user decision:
  - `bedc0a0`: non-English translation formatting only; not applicable.
  - `3f6f0ef`: login switched from device code flow to zendriver browser + implicit grant (ANDROID_APP client id). Required in spirit, but zendriver needs a local browser + display, so it does not fit the headless Docker fork.
- Verified 2026-10-26: `POST id.twitch.tv/oauth2/device` with the ANDROID_APP client id returns `400 invalid client`, so the fork's `_AuthState._oauth_login` dies with `KeyError: 'device_code'` on any fresh login. Existing `cookies.jar` tokens keep working.
- `id.twitch.tv/oauth2/authorize?client_id=<ANDROID_APP>&response_type=token&redirect_uri=https://www.twitch.tv/` 302s to the exact `twitch.tv/login?...redirect_params=...` URL upstream opens; after login the token is in the `#access_token=` fragment. Upstream PR #1205 (closed, same idea without a browser) has the user paste the redirect URL back, which suits headless.
- WebGUI runs as a separate container (`web/server.py`), so any WebGUI login input must reach the miner through a state file, like `miner_control.json`.
- Implemented (2026-10-26, uncommitted): headless adaptation of `3f6f0ef`. `_AuthState._browser_login` (upstream name) logs `utils.implicit_login_url()` and polls `LOGIN_TOKEN_PATH` (`STATE_DIR/login_token.txt`) every 2s via `gui.coro_unless_closed`, parses it with `utils.extract_access_token`, and deletes the file. WebGUI `POST /api/auth/login {url}` validates the token against `id.twitch.tv/oauth2/validate`, requires the ANDROID_APP client id, then writes the file; `/api/auth` `login_url` now points at the implicit-grant URL. Translation keys renamed `chrome` -> `browser` like upstream.
- Deviations from upstream `3f6f0ef`: no `zendriver` dependency or browser automation; the device-code `_oauth_login` and `_NullLoginForm.ask_enter_code` were deleted because the endpoint is dead. `test_login.py` checks token parsing and that the login URL matches Twitch's `/oauth2/authorize` redirect.
- Not verified with a real Twitch login yet: Twitch's SPA might strip the `#access_token=` fragment from the address bar before the user copies it. PR #1205 reports pasting works.
- Codex (gpt-6.1-sol, high) review of `1153053`, all three findings fixed in the follow-up commit:
  - CSRF: aiohttp `request.json()` accepts `text/plain`, so a cross-site simple POST could queue an attacker's token (and also hit `/api/settings` and the miner restart). `web/server.py` `reject_cross_site_writes` middleware refuses non-GET requests whose `Sec-Fetch-Site` is not `same-origin`/`none`. A missing header (old browsers, curl) is allowed. It does not depend on Host/Origin, so reverse proxies that rewrite Host still work.
  - Two-process race: the miner now `replace()`s `login_token.txt` to `login_token.claimed` before reading, so a paste that lands mid-read stays queued instead of being unlinked.
  - `.dockerignore` now excludes `.*.tmp` and `login_token.claimed`, because the WebGUI's atomic-write temp files (`.login_token.txt.*.tmp`) could otherwise be copied into images built from the single-instance repo-root state.
- Adopted upstream's `3f6f0ef` move of `client_info` to the top of `_AuthState._validate` (it was possibly unbound).
- `management.sh` review fixes (2026-10-26): instance names are lowercase-only because Compose rejects uppercase `-p` project names; remove asks before `down`; `trap ':' INT` around `logs -f` so Ctrl+C returns to the menu (the old script exited with 130); the "All" loop runs compose with `</dev/null` so compose can't swallow the instance list; `read_env_value` strips `\r`; menu/pause `read` EOF exits instead of looping at full CPU; the port range starts at 8049 (8048 is the single-instance port); bash 4+ guard at the top (`${var,,}` and `declare -A`); `container_can_write` warns on Linux when a bind-mounted folder isn't owned by uid 1000 or world-writable.
- `.gitattributes` forces `*.sh` to LF; the Windows checkout previously had CRLF `management.sh`, which fails on a Linux host as `env: 'bash\r'`.
- Testing `management.sh` without Docker: put a stub `docker` script first on PATH (convert the scratch path with `cygpath -u`, since a `C:/` path breaks PATH). For Ctrl+C tests, feed input from a file, not a pipe, because the SIGINT also kills a piped producer in the same process group.

## 2026-10-29
- Upstream sync status: last merged `69a4ff9` (2026-10-27). Last known upstream tip `99d12fd` (2026-10-28, checked 2026-10-29). Everything through `99d12fd` is reviewed; the next review starts after `99d12fd` (`git log 99d12fd..upstream/master`).
- Upstream sync ledger (`f693b0c..99d12fd`):
  - Applied: `69a4ff9` (Chrome 156 user agents for WEB/MOBILE_WEB/SMARTBOX, Android app 31.8.0/3108006), taken verbatim.
  - Adapted earlier: `3f6f0ef` (browser login via implicit grant) is covered by local `38254f9`, which reads a pasted redirect URL instead of driving zendriver. Its `chrome` -> `browser` key rename and the `client_info` move in `_AuthState._validate` are in too.
  - Not applied (fork-inapplicable): `bedc0a0` (non-English translations only), `99d12fd` (`not_found` message for a missing zendriver browser; the fork launches no browser, and its `_browser_login` uses `FileNotFoundError` to mean the token file is not there yet).
- Validation for `69a4ff9`: the staged diff matches upstream line for line, `constants` imports with all four `ClientType` user agents updated, and no `Chrome/153` or `android.app/25` strings remain anywhere in the repo.

## 2026-10-29
- WebGUI review pass (`web/static/*`, `web/server.py`). Reproduced on the original page with a headless browser, then fixed: the console re-set its text every 5s, which jumped the scroll position to the bottom and cleared any text selection even when the log had not changed; every tracker SSE message re-rendered the boards, which replayed the card entrance animation and detached the card being dragged (a claim arriving mid-drag lost the drag).
- Board redraws now happen only when the tracker's claim count / last claim / mined game / state changes (`trackerBoardKey`) and are deferred while a drag is active (`state.boardsDirty`, flushed in `clearPointerDrag`). Entrance animation is opt-in (`state.animateBoards`, class `enter`). Do not call `renderBoards()` from a per-minute path without going through that key.
- Console polls only redraw while the reader is at the bottom and has no selection inside the log; otherwise `state.logsBehind` is set and the "Jump to latest" button resumes. Log lines are built with `textContent` only (log text is untrusted); keep it that way. `navigator.clipboard` needs a secure context and the page is normally plain http on a LAN, so `copyToClipboard` falls back to `execCommand`.
- `/api/logs` now tails from the end of the file in blocks instead of `readlines()` (the log grows for as long as the container runs and is polled every 5s), returns `modified`, and accepts `limit` up to 1000.
- Campaign cache additions (`serialize_campaign`, games list): `starts_at`, `ends_at`, `linked` (`null` when Twitch does not say, so the page never claims "not linked" without evidence), `link_url`, and per-game `image_url` (`boxArtURL`). Caches written before this lack them; the page degrades (no deadline badges, stats show `-`) and the Campaign Sync card asks for one more refresh.
- The page mirrors the miner's skip rules in `campaignSkipReason`: a campaign with any BADGE/EMOTE reward needs `enable_badges_emotes`; otherwise it needs `linked` or `mine_all` (`_can_mine_rewards`). If `inventory.py` changes those rules, change that function too.
- `/api/miner/status` gained `action_pending` (the queued reload/restart in `miner_control.json`, which the miner resets to `none` when it picks the request up). The page waits for it to clear before reporting "applied"; if it never clears the miner is not running. `/api/auth` returns `check_failed: true` when the check itself errored (Twitch unreachable), which is not the same as logged out.
- Full Restart raises `ExitRequest(0)`: the process only comes back under a restart policy, hence the confirm dialog.
- The apply-pending notice moved from the Settings tab to a banner in the sticky header (`#applyBanner`), so edits made on the Campaigns tab can be applied without switching tabs.
- Verification used the real `web/server.py` against a fixture state dir (`TWITCH_MINER_STATE_DIR`) with Playwright; no Twitch access needed. A fake miner only has to reset `miner_control.json` to `{"action": "none"}` and delete `miner_apply_required.json`. Not validated against live Twitch: box art URL resizing (`-285x380` rewritten to `-90x120`, with a fallback to the original URL) and the `startAt`/`endAt`/`self.isAccountConnected` fields on the real `CampaignDetails` response (the miner reads the same fields from the merged inventory data, so they should be present).

## 2026-10-31
- Upstream review checked live GitHub master through `99d12fd` (2026-10-28). Exactly two commits follow the previous review boundary `3f6f0ef`; neither was applied in this review.
- Recommend `69a4ff9`: constants-only update of 16 user-agent strings (Chrome 153 -> 156; Android Twitch 25.3.0/2503006 -> 31.8.0/3108006). Both miner and WebGUI consume `ClientType.ANDROID_APP.USER_AGENT`; local `constants.py` still has the old values.
- Skip `99d12fd`: handles a missing zendriver browser executable and adds a translated error. This fork has no zendriver dependency or browser-launch path; its `_AuthState._browser_login` waits for a pasted token file. `3f6f0ef` is already adapted by local `38254f9`.
- Correction after fetching and fast-forwarding to `origin/main` at `6d8b06c`: the earlier 2026-10-31 recommendation above used stale local `c7298b6`. `69a4ff9` was already merged by `9263571` (PR #6, 2026-10-29); the complete `ClientType` AST now matches upstream `99d12fd`. No upstream commits currently need applying; keep skipping `99d12fd` and `bedc0a0`, and preserve the existing headless adaptation of `3f6f0ef`.
- Future upstream reviews: fetch `origin main` and `upstream master` before assessing missing changes. The fork adapts/squashes upstream commits, so compare code and the sync ledger rather than relying only on commit ancestry. Latest upstream tip remains `99d12fd` as verified live on 2026-10-31.

## 2026-11-04
- Added `lxc/` (install.sh + two systemd units) and a README "Running in LXC" section per `plan-lxc.md`. Not run on a real LXC host. install.sh requires the clone at `/opt/twitchfarm` and re-running it after `git pull` is the update path (pip install + service restart).
- Both compose files now tag the image `twitch-drops-miner:latest` (was v2 single / v6 multi, same Dockerfile). Same tag means one shared build; keep `build: .` on every service, since an image-only service would try to pull the local tag.

## 2026-11-05
- Added `lxc/twitchfarm.sh` (host-side interactive creator, whiptail Default/Advanced, `mode=` + `var_*` env overrides) and `lxc/README.md`. Standalone on purpose: the community-scripts `build.func` fetches its install script from the community-scripts repo, so a fork cannot reuse it without a PR there. `TWITCHFARM_REPO`/`TWITCHFARM_BRANCH` select what the CT clones (use the branch to test before merge).
- `lxc/install.sh` now takes optional `TZ=` (writes `<unit>.service.d/tz.conf` drop-ins; the unit files are re-copied on every run so editing them is lost) and installs `/usr/bin/update`, which pulls as `miner`. Root running `git pull` on the miner-owned `/opt/twitchfarm` hits git's "dubious ownership" refusal. Python warning threshold lowered to 3.10 (README minimum).
- Verified only with PATH stubs for `pct pvesm pveam pvesh pveversion whiptail id systemd-detect-virt` (the bridge check reads `/sys/class/net`, so use `var_bridge=lo` off-PVE; the stub `pvesm` returns the same storages for rootdir and vztmpl). Not run on a real PVE node or in a real container; `install.sh` TZ/update blocks are untested beyond `bash -n`.

## 2026-11-06
- PR #8 review fixes: `twitchfarm.sh` adds `--features nesting=1` for unprivileged CTs (Debian 13's systemd fails journald/getty with `243/CREDENTIALS` and a blank console without it; the PVE GUI enables it by default). Privileged CTs get no features.
- `install.sh` installs `tzdata` (its `TZ=` check needs `/usr/share/zoneinfo`; trixie also moved legacy names like `US/Eastern` to `tzdata-legacy`, so a host on a legacy zone can still fail inside the CT).
- `var_os=ubuntu` now defaults `var_version` to `24.04`; the Debian 12 template fallback only applies to debian.
- `.gitignore` covers the single-instance/LXC state files and `.venv/` in the repo root so `update` (`git pull --ff-only`) can't trip on them.
- Stub test note: on Windows/Git Bash there is no `/sys/class/net`, so stub `valid_bridge`/`valid_tz` in a scratch copy (sed) instead of using `var_bridge=lo`.
- Docs: the WebGUI login form takes the `twitch.tv/#access_token=...` redirect address, not the login URL (the Dashboard shows the login link via `/api/auth` `login_url`). A Proxmox host has no git by default, so the "read first" variant downloads the script with `curl -fsSLo`.

### 2026-12-03
- `pve-container` accepts Debian 13 point releases starting at 5.3.1 (PVE 8) and 6.0.10 (PVE 9). https://forum.proxmox.com/threads/debian-13-1-lxc-template-fails-to-create-start-fix.171435/
- `sys.argv[0]` points to each service's entry script. Resolve shared state relative to `constants.py` so the WebGUI and miner use the same folder. https://docs.python.org/3/library/sys.html#sys.argv

### 2026-12-04
- Log only approved metadata on Twitch requests and retries. Signed playlist URLs and exception messages can contain credentials. https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html#data-to-exclude
