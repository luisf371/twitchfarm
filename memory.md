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
- The active watch path in channel.py uses Spade; keep GQL payload generation only as an unused fallback and re-raise ExitRequest/ReloadRequest from transport errors.
- Headless `NullGUI.wait_until_closed()` must block on an `asyncio.Event`; a no-op wait turns `Twitch.request()` exponential backoff into a tight retry loop when Spade or another endpoint is unavailable.
- Direct Spade tracking requires `spade.twitch.tv` to resolve normally; DNS/ad-block sinkholes commonly return `0.0.0.0`/`::`, causing `ClientConnectionError` retries even while Twitch GQL and PubSub remain connected.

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
