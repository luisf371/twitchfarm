# Multi-Instance Docker Deployment Plan

## Purpose

This plan describes how to support multiple concurrent deployments of this `twitch_miner_cli` Docker stack from one application folder, while keeping account/config/runtime files isolated per instance and sharing only safe derived cache assets.

The plan is intentionally self-contained so it can be used in a fresh LLM context without relying on prior discussion.

## Current Project Context

This project is a CLI/WebGUI fork of TwitchDropsMiner. The current Docker Compose stack has two services:

- `twitch-drops-miner`: runs the miner with `python main.py --cli --all -vv --log`
- `twitch-drops-web`: runs the WebGUI with `python web/server.py` on container port `8080`

The current `docker-compose.yml` is single-deployment oriented:

- It hard-codes container names.
- It exposes host port `8048`.
- It bind-mounts the app folder as `/app`.
- Runtime files are currently written beside the app code.

Important current mutable files include:

- `settings.json`
- `settings.bk.json`
- `cookies.jar`
- `cookies.jar.old`
- `miner_overrides.json`
- `web_cache.json`
- `drop_tracker.json`
- `miner_control.json`
- `miner_apply_required.json`
- `log.txt`
- `lock.file`
- `dump.dat`
- `cache/`

These files cannot be shared between concurrent account instances, except for derived image/cache assets if made safe.

New instance behavior decisions:

- `settings.json` should not be copied from the root-level single deployment by default.
- A fresh instance should allow the app to create default settings/state files on first run.
- `cookies.jar` should not be copied from the root-level single deployment by default.
- A fresh instance should create its own auth/cookie state when the user completes remote login for that instance.
- The WebGUI port range should be configurable near the top of `management.sh`.

## Final Architecture

Keep the existing `docker-compose.yml` for normal single deployment.

Add a separate multi-instance compose file:

- `docker-compose-multi.yml`

Add an interactive management script:

- `management.sh`

Use one app folder on the Docker host:

```text
twitch_miner_cli/
  docker-compose.yml
  docker-compose-multi.yml
  management.sh
  main.py
  web/
  constants.py
  ...
  state/
    account1/
      instance.env
      settings.json
      cookies.jar
      miner_overrides.json
      web_cache.json
      drop_tracker.json
      miner_control.json
      miner_apply_required.json
      log.txt
      lock.file
      dump.dat
    account2/
      instance.env
      settings.json
      cookies.jar
      ...
  shared-cache/
    cache.json
    ...
```

The multi-instance model uses:

- Host per-instance state root: `./state/<instance>`
- Container per-instance state path: `/state`
- Host shared cache root: `./shared-cache`
- Container shared cache path: `/cache`
- App state env var: `TWITCH_MINER_STATE_DIR=/state`
- App cache env var: `TWITCH_MINER_CACHE_DIR=/cache`

The manager script provides `INSTANCE` and `WEB_PORT` to Compose before interpolation.

## Naming

Use these names consistently:

```yaml
host_state_root: ./state
host_instance_state_dir: ./state/<instance>
host_shared_cache_dir: ./shared-cache
container_state_dir: /state
container_cache_dir: /cache
state_env_var: TWITCH_MINER_STATE_DIR
cache_env_var: TWITCH_MINER_CACHE_DIR
single_compose_file: docker-compose.yml
multi_compose_file: docker-compose-multi.yml
manager_script: management.sh
compose_project_name: twitch_miner_cli_<instance>
miner_container_name: twitch-drops-miner_<instance>
web_container_name: twitch-drops-web_<instance>
```

## Single Deployment Behavior

The existing `docker-compose.yml` should remain the default single-deployment path.

Backward compatibility rule:

- If `TWITCH_MINER_STATE_DIR` is not set, the app should keep using the current root-level behavior for mutable state files.
- If `TWITCH_MINER_CACHE_DIR` is not set, the app should keep using the current root-level `cache/` behavior.

This keeps existing local and single-container workflows working.

## Multi Deployment Behavior

`docker-compose-multi.yml` should be used only by `management.sh`.

Required variables provided by `management.sh`:

```env
INSTANCE=<instance-folder-name>
WEB_PORT=<assigned-host-port>
```

Optional per-instance variable:

```env
TZ=America/New_York
```

Fixed container environment in `docker-compose-multi.yml`:

```env
TWITCH_MINER_STATE_DIR=/state
TWITCH_MINER_CACHE_DIR=/cache
HEADLESS=1
PYTHONUNBUFFERED=1
PYTHONIOENCODING=utf-8
LANG=C.UTF-8
```

Multi compose mounts:

```yaml
volumes:
  code_mount: ./:/app:ro
  state_mount: ./state/${INSTANCE}:/state
  shared_cache_mount: ./shared-cache:/cache
```

Multi compose web port:

```yaml
ports:
  - "${WEB_PORT}:8080"
```

Use explicit readable container names:

```yaml
container_name: twitch-drops-miner_${INSTANCE}
container_name: twitch-drops-web_${INSTANCE}
```

Use Compose variable guards:

```yaml
${INSTANCE:?INSTANCE is required}
${WEB_PORT:?WEB_PORT is required}
```

Important Compose rule:

- Compose interpolation happens on the host before containers start.
- `INSTANCE` and `WEB_PORT` must be exported by `management.sh` or provided through `docker compose --env-file ./state/<instance>/instance.env`.
- Do not rely on container-only env values for Compose substitutions.

## Per-Instance State Plan

These files must live under `./state/<instance>` in multi-instance mode:

```text
settings.json
settings.bk.json
cookies.jar
cookies.jar.old
miner_overrides.json
web_cache.json
drop_tracker.json
miner_control.json
miner_apply_required.json
log.txt
lock.file
dump.dat
instance.env
```

Rationale:

- These files can contain account-specific auth, preferences, progress, control commands, logs, or lock state.
- Sharing them across deployments would cause conflicts.

## Shared Cache Plan

Use a shared cache for non-secret derived assets to avoid duplicate downloads/storage across instances.

```yaml
cache_plan:
  default: shared cache
  host_path: ./shared-cache
  container_path: /cache
  env_var: TWITCH_MINER_CACHE_DIR
  requirement: cache writes must be atomic or safely recoverable
```

Additional rules:

- Shared cache must not contain Twitch cookies, tokens, account settings, drop progress, control files, or logs.
- If shared cache is corrupted, it should be safe to delete and rebuild.
- Cache writes should use atomic replace or tolerate concurrent writers.
- `./shared-cache` should be created by `management.sh` and also tolerated/created by app startup.

## App Changes

### `constants.py`

Make `constants.py` the single source of truth for mutable paths.

Add:

```python
STATE_DIR = Path(os.environ.get("TWITCH_MINER_STATE_DIR", WORKING_DIR))
CACHE_PATH = Path(os.environ.get("TWITCH_MINER_CACHE_DIR", Path(WORKING_DIR, "cache")))
CACHE_DB = Path(CACHE_PATH, "cache.json")
```

Exact implementation can vary, but behavior must match:

- `STATE_DIR` defaults to `WORKING_DIR` when env var is absent.
- `CACHE_PATH` defaults to `WORKING_DIR/cache` when env var is absent.
- In multi mode, `STATE_DIR=/state` and `CACHE_PATH=/cache`.

Move these paths to `STATE_DIR`:

```text
LOG_PATH
COOKIES_PATH
SETTINGS_PATH
MINER_OVERRIDES_PATH
DROP_TRACKER_PATH
MINER_CONTROL_PATH
MINER_APPLY_REQUIRED_PATH
LOCK_PATH
DUMP_PATH
```

Move these paths to `CACHE_PATH`:

```text
CACHE_PATH
CACHE_DB
```

Ensure required directories exist before writing:

- `STATE_DIR`
- `CACHE_PATH`

### `web/server.py`

Stop independently redefining shared mutable paths where possible.

Import shared paths from `constants.py`, such as:

```text
COOKIES_PATH
SETTINGS_PATH
MINER_OVERRIDES_PATH
DROP_TRACKER_PATH
MINER_CONTROL_PATH
MINER_APPLY_REQUIRED_PATH
LOG_PATH
STATE_DIR
```

Define web-only mutable state against `STATE_DIR`:

```text
WEB_CACHE_PATH = STATE_DIR / "web_cache.json"
```

Important:

- `web/static` must remain code-relative.
- Static assets must not move to `STATE_DIR`.
- Any `STATIC_DIR` or similar path should remain based on `server.py` or the app code directory.

### `drop_tracker.py`

Stop deriving `DROP_TRACKER_PATH` locally from the file location.

Import it from `constants.py` instead.

### `utils.py`

Reduce JSON corruption risk by making JSON writes atomic where practical.

Preferred pattern:

- Write to a temp file in the same directory.
- Flush/close it.
- Replace the target with `os.replace`.

This especially matters for files read/written by separate miner and web processes, such as:

- `settings.json`
- `miner_overrides.json`
- `web_cache.json`
- `drop_tracker.json`
- shared cache index files

### Startup Bootstrap

At app startup or before first write, ensure:

```text
STATE_DIR exists
CACHE_PATH exists
parent directories for target files exist
```

This prevents fresh instances from failing on missing directories.

## `docker-compose-multi.yml` Requirements

The multi compose file should:

- Use image `twitch-drops-miner:v2`.
- Mount app code read-only as `./:/app:ro`.
- Mount per-instance state as `./state/${INSTANCE}:/state`.
- Mount shared cache as `./shared-cache:/cache`.
- Set `TWITCH_MINER_STATE_DIR=/state`.
- Set `TWITCH_MINER_CACHE_DIR=/cache`.
- Expose web as `${WEB_PORT}:8080`.
- Use readable container names:
  - `twitch-drops-miner_${INSTANCE}`
  - `twitch-drops-web_${INSTANCE}`
- Fail loudly if `INSTANCE` or `WEB_PORT` is missing.

Potential skeleton:

```yaml
services:
  twitch-drops-miner:
    image: twitch-drops-miner:v2
    container_name: twitch-drops-miner_${INSTANCE:?INSTANCE is required}
    environment:
      TWITCH_MINER_STATE_DIR: /state
      TWITCH_MINER_CACHE_DIR: /cache
      HEADLESS: "1"
      PYTHONUNBUFFERED: "1"
      PYTHONIOENCODING: "utf-8"
      LANG: "C.UTF-8"
      TZ: "${TZ:-America/New_York}"
    volumes:
      - ./:/app:ro
      - ./state/${INSTANCE:?INSTANCE is required}:/state
      - ./shared-cache:/cache
    command: ["python", "main.py", "--cli", "--all", "-vv", "--log"]
    restart: unless-stopped

  twitch-drops-web:
    image: twitch-drops-miner:v2
    container_name: twitch-drops-web_${INSTANCE:?INSTANCE is required}
    environment:
      TWITCH_MINER_STATE_DIR: /state
      TWITCH_MINER_CACHE_DIR: /cache
      PYTHONUNBUFFERED: "1"
      PYTHONIOENCODING: "utf-8"
      LANG: "C.UTF-8"
      TZ: "${TZ:-America/New_York}"
    volumes:
      - ./:/app:ro
      - ./state/${INSTANCE:?INSTANCE is required}:/state
      - ./shared-cache:/cache
    ports:
      - "${WEB_PORT:?WEB_PORT is required}:8080"
    command: ["python", "web/server.py"]
    restart: unless-stopped
```

Note:

- A top-level `name:` can be omitted because `management.sh` should pass `-p twitch_miner_cli_<instance>`.
- Explicit `container_name` is acceptable here because instance names will be validated.

## `management.sh` Requirements

`management.sh` should be interactive, not primarily argument-driven.

The script's source of truth is folders under:

```text
./state/*
```

Each folder is considered an instance if it has or can have:

```text
./state/<instance>/instance.env
```

### Instance Env File

Minimum file:

```env
INSTANCE=account1
WEB_PORT=8052
TZ=America/New_York
```

Do not store secrets in `instance.env`.

Do not store `TWITCH_MINER_STATE_DIR` or `TWITCH_MINER_CACHE_DIR` in `instance.env`; those are fixed internal compose settings.

### Port Assignment

Initial default port range:

```yaml
port_range:
  default_start: 8048
  default_size: 10
  default_end: 8057
  assignment: random free port inside range
```

On create:

- Read the configured port range from variables near the top of `management.sh`.
- Scan existing `./state/*/instance.env` files for used `WEB_PORT` values.
- Check whether ports are already bound on the host.
- Randomly select an unused port in the configured range.
- If no port is free, refuse creation and explain that the range is exhausted.

### Menu Actions

Provide an interactive menu with:

```text
List instances
Create instance
Start instance
Stop instance
Restart instance
View logs
Show status
Remove instance
Doctor/check setup
Exit
```

### Create Flow

Steps:

1. Prompt for instance name.
2. Validate name with a safe pattern:

   ```regex
   ^[a-zA-Z0-9_-]+$
   ```

3. Reject duplicate `./state/<instance>`.
4. Create `./state/<instance>`.
5. Create `./shared-cache` if missing.
6. Pick random unused `WEB_PORT` from the configured port range.
7. Write `./state/<instance>/instance.env`.
8. Do not copy root-level `settings.json` by default; allow the app to create defaults for the new instance.
9. Do not copy root-level `cookies.jar` by default; allow the instance to create its own cookie state when remote login is completed.
10. Warn if `cookies.jar` is missing, but make clear this is expected before first login.

### Start Flow

Steps:

1. Load/export `./state/<instance>/instance.env`.
2. Ensure `INSTANCE` and `WEB_PORT` are available to Compose before interpolation.
3. Run:

   ```bash
   docker compose -p "twitch_miner_cli_${INSTANCE}" -f docker-compose-multi.yml up -d
   ```

### Stop Flow

Run:

```bash
docker compose -p "twitch_miner_cli_${INSTANCE}" -f docker-compose-multi.yml down
```

### Restart Flow

Run:

```bash
docker compose -p "twitch_miner_cli_${INSTANCE}" -f docker-compose-multi.yml restart
```

### Logs Flow

Run:

```bash
docker compose -p "twitch_miner_cli_${INSTANCE}" -f docker-compose-multi.yml logs -f
```

### Status Flow

Show:

- Instance name
- Configured `WEB_PORT`
- Web URL, such as `http://localhost:<WEB_PORT>`
- Whether miner container exists/runs
- Whether web container exists/runs
- Whether `cookies.jar` exists
- Last modified time of key state files if useful

### Remove Flow

Recommended behavior:

1. Stop the instance via Compose.
2. Ask for confirmation before deleting `./state/<instance>`.
3. Never delete `./shared-cache` during normal instance removal.

### Doctor Checks

Check:

- Invalid instance folder names.
- Missing `instance.env`.
- Missing `WEB_PORT`.
- Duplicate `WEB_PORT` values.
- Ports already bound on host.
- Missing `cookies.jar`.
- Missing `docker-compose-multi.yml`.
- Missing `./shared-cache`.
- Containers without matching `./state/<instance>` folder.
- State folders without matching Compose project.
- Mutable files unexpectedly appearing in app root after multi-mode runs.

## `.dockerignore` Changes

Add:

```text
state/
shared-cache/
```

Reason:

- Prevent cookies, logs, settings, account state, and cache files from entering the Docker build context.

## Security and Auth Rules

Cookies:

- Each instance should ideally have its own `cookies.jar`.
- Sharing Twitch cookies across concurrently running miners can cause unreliable progress/session behavior.

Secrets:

- Do not store cookies, tokens, passwords, or personal auth material in `instance.env`.
- Keep auth in `cookies.jar`.

Shared cache:

- Must not contain account-specific secrets.
- Must be safe to delete and rebuild.

Permissions:

- `./state/<instance>` must be writable by the container.
- `./shared-cache` must be writable by the container.

## Implementation Order

1. Add `TWITCH_MINER_STATE_DIR` and `TWITCH_MINER_CACHE_DIR` support.
2. Consolidate mutable path definitions through `constants.py`.
3. Move per-instance mutable paths to `STATE_DIR`.
4. Move cache paths to `CACHE_PATH`.
5. Update `web/server.py` to import shared mutable paths from `constants.py`.
6. Keep static web assets code-relative.
7. Update `drop_tracker.py` to import `DROP_TRACKER_PATH` from `constants.py`.
8. Make JSON/cache writes atomic or safely recoverable where practical.
9. Ensure `STATE_DIR` and `CACHE_PATH` are created at startup or before writes.
10. Add `docker-compose-multi.yml`.
11. Add `state/` and `shared-cache/` to `.dockerignore`.
12. Add interactive `management.sh`.
13. Test single deployment fallback with existing `docker-compose.yml`.
14. Test two concurrent multi deployments with separate state folders, shared cache, and separate web ports.
15. Document usage, port range, shared cache behavior, and cookie bootstrapping.

## Verification

Static checks:

```bash
python -m compileall constants.py settings.py drop_tracker.py inventory.py twitch.py web/server.py main.py
node --check web/static/app.js
```

Single deployment checks:

```bash
docker compose up -d
```

Verify:

- Existing root-level behavior still works when `TWITCH_MINER_STATE_DIR` is unset.
- Existing root-level cache behavior still works when `TWITCH_MINER_CACHE_DIR` is unset.

Multi deployment checks:

```bash
./management.sh
```

Through the interactive menu:

1. Create `account1`.
2. Create `account2`.
3. Confirm assigned ports are different and inside the configured `management.sh` port range.
4. Start `account1`.
5. Start `account2`.
6. Confirm containers are named:
   - `twitch-drops-miner_account1`
   - `twitch-drops-web_account1`
   - `twitch-drops-miner_account2`
   - `twitch-drops-web_account2`
7. Confirm `account1` writes only under `state/account1` for account state.
8. Confirm `account2` writes only under `state/account2` for account state.
9. Confirm shared cache writes under `shared-cache`.
10. Confirm each WebGUI opens on its assigned port.

Additional safety check:

- After multi-mode runs, inspect the app root for newly created mutable files that should have gone to `state/<instance>` or `shared-cache`.

## Known Risks

- Hard-coded path leftovers could still write into the app root.
- Shared cache could corrupt if writes are not atomic or recoverable.
- Duplicate container names can happen if instance name validation is weak.
- The initial 10-port range limits concurrent instances to 10 unless expanded.
- Missing `cookies.jar` means an instance may start but cannot authenticate correctly.
- Sharing Twitch account cookies across instances may cause unreliable Twitch progress.
- Compose interpolation fails if `management.sh` does not export or pass `INSTANCE` and `WEB_PORT` correctly.
- `./:/app:ro` in multi mode will fail if any mutable write still targets `/app`.

## Open Questions

These are the remaining human decisions before implementation:

1. Should per-instance miner flags remain fixed in `docker-compose-multi.yml`, or should a future version allow per-instance command options?
2. Should `management.sh` be pure Bash for Linux Docker hosts, or should it eventually become Python for easier menus, port checks, and env parsing?

Settled decisions:

- `management.sh create` should not copy root-level `settings.json`; new instances should auto-create default settings/state.
- `management.sh create` should not copy root-level `cookies.jar`; new instances should create their own cookie state after remote login.
- The port range should be configurable near the top of `management.sh`, with the initial default remaining `8048-8057`.

## Final Decision

Proceed with:

- Backwards-compatible state-dir support.
- Shared cache-dir support.
- Existing `docker-compose.yml` preserved for single deployment.
- New `docker-compose-multi.yml` for multi deployment.
- Interactive `management.sh` that treats `./state/<instance>` folders as instances.
- Shared derived cache assets through `./shared-cache`.
