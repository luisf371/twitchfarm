from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
import contextlib
from dataclasses import dataclass
from datetime import datetime, timezone
import http.cookies
import json
import os
from pathlib import Path
import tempfile
from typing import Any

import aiohttp
from aiohttp import web
from yarl import URL

BASE_DIR = Path(__file__).resolve().parents[1]
STATIC_DIR = Path(__file__).resolve().parent / "static"
DROP_TRACKER_STREAM_INTERVAL = 2
DROP_TRACKER_HEARTBEAT_INTERVAL = 15
RELOAD_APPLIED_KEYS = {
    "priority",
    "exclude",
    "priority_mode",
    "mine_all",
    "enable_badges_emotes",
}

FILE_LOCKS: dict[Path, asyncio.Lock] = {}

import sys
sys.path.insert(0, str(BASE_DIR))

from constants import (
    ClientType,
    COOKIES_PATH,
    GQL_QUERIES,
    LOG_PATH,
    LOGIN_TOKEN_PATH,
    MINER_APPLY_REQUIRED_PATH,
    MINER_CONTROL_PATH,
    MINER_OVERRIDES_PATH,
    PriorityMode,
    SETTINGS_PATH,
    STATE_DIR,
)
from drop_tracker import DROP_TRACKER_PATH, empty_drop_tracker, load_drop_tracker
from settings import default_miner_overrides, default_settings
from utils import (
    CHARS_HEX_LOWER,
    _serialize,
    chunk,
    create_nonce,
    extract_access_token,
    implicit_login_url,
    isonow,
    json_load,
)


WEB_CACHE_PATH = STATE_DIR / "web_cache.json"
LOGIN_URL = implicit_login_url(ClientType.ANDROID_APP.CLIENT_ID)
ALT_LOG_PATH = STATE_DIR / "logs" / "miner.log"


@dataclass
class AuthContext:
    token: str
    user_id: str
    login: str
    client_id: str
    device_id: str | None
    session_id: str


@dataclass
class RefreshJob:
    token: str
    status: str
    message: str
    started_at: str
    finished_at: str | None = None
    progress: int = 0
    total: int = 0
    cache: dict[str, Any] | None = None
    error: str | None = None

    def serialize(self) -> dict[str, Any]:
        return {
            "token": self.token,
            "status": self.status,
            "message": self.message,
            "started_at": self.started_at,
            "finished_at": self.finished_at,
            "progress": self.progress,
            "total": self.total,
            "cache": self.cache,
            "error": self.error,
        }


def file_lock(file_path: Path) -> asyncio.Lock:
    path = file_path.resolve()
    lock = FILE_LOCKS.get(path)
    if lock is None:
        lock = asyncio.Lock()
        FILE_LOCKS[path] = lock
    return lock


def write_json_atomic_sync(file_path: Path, data: dict[str, Any], *, sort: bool = False) -> None:
    write_text_atomic_sync(
        file_path, json.dumps(data, default=_serialize, sort_keys=sort, indent=4)
    )


def write_text_atomic_sync(file_path: Path, text: str) -> None:
    # NamedTemporaryFile is created 0600, so the token never lands world-readable
    file_path.parent.mkdir(parents=True, exist_ok=True)
    temp_name = ""
    try:
        with tempfile.NamedTemporaryFile(
            "w",
            dir=file_path.parent,
            delete=False,
            encoding="utf-8",
            prefix=f".{file_path.name}.",
            suffix=".tmp",
        ) as temp_file:
            temp_file.write(text)
            temp_name = temp_file.name
        os.replace(temp_name, file_path)
    finally:
        if temp_name:
            with contextlib.suppress(FileNotFoundError):
                os.unlink(temp_name)


async def save_json_atomic(file_path: Path, data: dict[str, Any], *, sort: bool = False) -> None:
    async with file_lock(file_path):
        await asyncio.to_thread(write_json_atomic_sync, file_path, data, sort=sort)


def load_settings() -> dict[str, Any]:
    return json_load(SETTINGS_PATH, default_settings)


async def save_settings(settings: dict[str, Any]) -> None:
    await save_json_atomic(SETTINGS_PATH, settings, sort=True)


def load_miner_overrides() -> dict[str, Any]:
    return json_load(MINER_OVERRIDES_PATH, default_miner_overrides)


async def save_miner_overrides(overrides: dict[str, Any]) -> None:
    await save_json_atomic(MINER_OVERRIDES_PATH, overrides, sort=True)


def empty_apply_status() -> dict[str, Any]:
    return {
        "reload_required": False,
        "restart_required": False,
        "reload_keys": [],
        "restart_keys": [],
        "updated_at": None,
    }


def load_apply_status() -> dict[str, Any]:
    if not MINER_APPLY_REQUIRED_PATH.exists():
        return empty_apply_status()
    try:
        status = json_load(MINER_APPLY_REQUIRED_PATH, empty_apply_status(), merge=False)
    except Exception:
        return empty_apply_status()
    reload_keys = [str(key) for key in status.get("reload_keys") or []]
    restart_keys = [str(key) for key in status.get("restart_keys") or []]
    return {
        "reload_required": bool(reload_keys or status.get("reload_required", False)),
        "restart_required": bool(restart_keys or status.get("restart_required", False)),
        "reload_keys": reload_keys,
        "restart_keys": restart_keys,
        "updated_at": status.get("updated_at"),
    }


def load_pending_control_action() -> str | None:
    # The miner resets this file to "none" once it picks the request up, so a
    # value that stays set means nothing is running to act on it.
    try:
        control = json_load(MINER_CONTROL_PATH, {"action": "none"}, merge=False)
    except Exception:
        return None
    action = control.get("action") if isinstance(control, dict) else None
    return action if action in ("reload", "restart") else None


async def mark_apply_required(changed_keys: set[str]) -> None:
    if not changed_keys:
        return
    async with file_lock(MINER_APPLY_REQUIRED_PATH):
        current = load_apply_status()
        reload_keys = set(current.get("reload_keys") or [])
        restart_keys = set(current.get("restart_keys") or [])
        reload_keys.update(key for key in changed_keys if key in RELOAD_APPLIED_KEYS)
        status = {
            "reload_required": bool(reload_keys),
            "restart_required": bool(restart_keys),
            "reload_keys": sorted(reload_keys),
            "restart_keys": sorted(restart_keys),
            "updated_at": isonow(),
        }
        await asyncio.to_thread(
            write_json_atomic_sync,
            MINER_APPLY_REQUIRED_PATH,
            status,
            sort=True,
        )


async def queue_miner_action(action: str) -> dict[str, Any]:
    payload = {
        "action": action,
        "requested_at": isonow(),
    }
    async with file_lock(MINER_CONTROL_PATH):
        await asyncio.to_thread(
            write_json_atomic_sync,
            MINER_CONTROL_PATH,
            payload,
            sort=True,
        )
    return payload


def empty_drops_cache() -> dict[str, Any]:
    return {
        "refreshed_at": None,
        "campaigns": [],
        "games": [],
        "normal_order": [],
    }


def serialize_drops_cache(cache: dict[str, Any]) -> dict[str, Any]:
    refreshed_at = cache.get("refreshed_at")
    if isinstance(refreshed_at, datetime):
        refreshed_at = refreshed_at.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
    elif refreshed_at is not None:
        refreshed_at = str(refreshed_at)
    return {
        "refreshed_at": refreshed_at,
        "campaigns": list(cache.get("campaigns") or []),
        "games": list(cache.get("games") or []),
        "normal_order": list(cache.get("normal_order") or []),
    }


def load_drops_cache() -> dict[str, Any]:
    if not WEB_CACHE_PATH.exists():
        return empty_drops_cache()
    try:
        cache = json_load(WEB_CACHE_PATH, empty_drops_cache(), merge=False)
    except Exception:
        return empty_drops_cache()
    return serialize_drops_cache(cache)


async def save_drops_cache(data: dict[str, Any]) -> dict[str, Any]:
    async with file_lock(WEB_CACHE_PATH):
        previous_order = list(load_drops_cache().get("normal_order") or [])
        games = list(data.get("games") or [])
        known = {str(game.get("name")) for game in games if game.get("name")}
        cache = {
            "refreshed_at": isonow(),
            "campaigns": list(data.get("campaigns") or []),
            "games": games,
            "normal_order": [name for name in previous_order if name in known],
        }
        await asyncio.to_thread(write_json_atomic_sync, WEB_CACHE_PATH, cache, sort=True)
        return cache


async def save_normal_order(normal_order: list[str]) -> dict[str, Any]:
    async with file_lock(WEB_CACHE_PATH):
        cache = load_drops_cache()
        known = {str(game.get("name")) for game in cache.get("games", []) if game.get("name")}
        ordered = []
        seen = set()
        for name in normal_order:
            if name in known and name not in seen:
                ordered.append(name)
                seen.add(name)
        cache["normal_order"] = ordered
        await asyncio.to_thread(write_json_atomic_sync, WEB_CACHE_PATH, cache, sort=True)
        return cache


def serialize_settings(settings: dict[str, Any], overrides: dict[str, Any]) -> dict[str, Any]:
    priority_mode = settings.get("priority_mode", PriorityMode.PRIORITY_ONLY)
    if isinstance(priority_mode, PriorityMode):
        priority_mode_name = priority_mode.name
    else:
        priority_mode_name = str(priority_mode)
    return {
        "priority": list(settings.get("priority", [])),
        "exclude": list(settings.get("exclude", [])),
        "priority_mode": priority_mode_name,
        "mine_all": bool(overrides.get("mine_all", False)),
        "enable_badges_emotes": bool(overrides.get("enable_badges_emotes", False)),
    }


def parse_priority_mode(value: Any) -> PriorityMode:
    if isinstance(value, PriorityMode):
        return value
    if isinstance(value, int):
        return PriorityMode(value)
    if isinstance(value, str):
        try:
            return PriorityMode[value]
        except KeyError:
            return PriorityMode(int(value))
    raise ValueError("Unsupported priority_mode")


def extract_cookie_value(jar: aiohttp.CookieJar, url: URL, name: str) -> str | None:
    cookies = jar.filter_cookies(url)
    morsel = cookies.get(name)
    if morsel is None:
        return None
    return morsel.value


async def get_auth_context(session: aiohttp.ClientSession) -> AuthContext:
    jar = session.cookie_jar
    client_info = ClientType.ANDROID_APP
    token = extract_cookie_value(jar, client_info.CLIENT_URL, "auth-token")
    if token is None:
        token = extract_cookie_value(jar, URL("https://www.twitch.tv"), "auth-token")
    if token is None:
        raise web.HTTPUnauthorized(text="Not logged in.")

    device_id = extract_cookie_value(jar, client_info.CLIENT_URL, "unique_id")
    if device_id is None:
        device_id = extract_cookie_value(jar, URL("https://www.twitch.tv"), "unique_id")

    async with session.get(
        "https://id.twitch.tv/oauth2/validate",
        headers={"Authorization": f"OAuth {token}"},
    ) as response:
        if response.status != 200:
            raise web.HTTPUnauthorized(text="Saved login is no longer valid.")
        payload = await response.json()

    return AuthContext(
        token=token,
        user_id=str(payload.get("user_id", "")),
        login=str(payload.get("login", "")),
        client_id=str(payload.get("client_id", "")),
        device_id=device_id,
        session_id=create_nonce(CHARS_HEX_LOWER, 16),
    )


def gql_headers(auth: AuthContext) -> dict[str, str]:
    client_info = ClientType.ANDROID_APP
    headers = {
        "Accept": "*/*",
        "Accept-Encoding": "gzip",
        "Accept-Language": "en-US",
        "Pragma": "no-cache",
        "Cache-Control": "no-cache",
        "Client-Id": client_info.CLIENT_ID,
        "Origin": str(client_info.CLIENT_URL),
        "Referer": str(client_info.CLIENT_URL),
        "Authorization": f"OAuth {auth.token}",
        "User-Agent": client_info.USER_AGENT,
        "Client-Session-Id": auth.session_id,
    }
    if auth.device_id:
        headers["X-Device-Id"] = auth.device_id
    return headers


async def gql_request(
    session: aiohttp.ClientSession, ops: Any, headers: dict[str, str]
) -> Any:
    async with session.post(
        "https://gql.twitch.tv/gql",
        json=ops,
        headers=headers,
    ) as response:
        if response.status != 200:
            raise web.HTTPBadRequest(text=f"GQL request failed: {response.status}")
        return await response.json()


def dig(data: Any, *keys: str) -> Any:
    """Walk nested dicts; None if any level is missing, null or not a dict."""
    for key in keys:
        if not isinstance(data, dict):
            return None
        data = data.get(key)
    return data


def describe_missing(response: Any, *keys: str) -> str:
    """Say where a nested response path first breaks: missing, null or not an object."""
    if not isinstance(response, dict):
        return f"response is {type(response).__name__}, not an object"
    node: Any = response
    path: list[str] = []
    for key in keys:
        path.append(key)
        if not isinstance(node, dict):
            return f"{'.'.join(path[:-1])} is not an object"
        if key not in node:
            return f"{'.'.join(path)} is missing"
        node = node[key]
        if node is None:
            return f"{'.'.join(path)} is null"
    return "empty"


def gql_error_messages(response: Any) -> list[str]:
    """Twitch's own error text from a GQL response, if it carried any."""
    if not isinstance(response, dict):
        return []
    messages: list[str] = []
    for error in response.get("errors") or []:
        if isinstance(error, dict):
            messages.append(str(error.get("message") or error))
        else:
            messages.append(str(error))
    if response.get("error"):
        messages.append(f"{response['error']}: {response.get('message', '')}".rstrip(": "))
    return messages


def extract_game_name(game: dict[str, Any] | None) -> str:
    if not game:
        return "Unknown Game"
    return game.get("displayName") or game.get("name") or "Unknown Game"


def serialize_reward(edge: dict[str, Any]) -> dict[str, Any]:
    benefit = edge.get("benefit") or {}
    return {
        "id": benefit.get("id"),
        "name": benefit.get("name"),
        "type": benefit.get("distributionType"),
        "image_url": benefit.get("imageAssetURL"),
    }


def serialize_drop(drop: dict[str, Any]) -> dict[str, Any]:
    self_data = drop.get("self") or {}
    return {
        "id": drop.get("id"),
        "name": drop.get("name"),
        "is_claimed": bool(self_data.get("isClaimed")),
        "current_minutes": self_data.get("currentMinutesWatched") or 0,
        "required_minutes": (
            drop.get("requiredMinutesWatched")
            or drop.get("requiredMinutes")
            or 0
        ),
        "rewards": [
            serialize_reward(edge)
            for edge in (drop.get("benefitEdges") or [])
        ],
    }


def serialize_campaign(campaign: dict[str, Any]) -> dict[str, Any]:
    game = campaign.get("game") or {}
    linked = dig(campaign, "self", "isAccountConnected")
    return {
        "id": campaign.get("id"),
        "name": campaign.get("name"),
        "status": campaign.get("status"),
        "starts_at": campaign.get("startAt"),
        "ends_at": campaign.get("endAt"),
        # None when Twitch did not say, so the page does not claim "not linked"
        "linked": None if linked is None else bool(linked),
        "link_url": campaign.get("accountLinkURL"),
        "game": {
            "id": game.get("id"),
            "name": extract_game_name(game),
        },
        "drops": [
            serialize_drop(drop)
            for drop in (campaign.get("timeBasedDrops") or [])
        ],
    }


async def fetch_campaigns(
    progress_callback: Callable[[int, int, str], Awaitable[None]] | None = None,
) -> dict[str, Any]:
    cookie_jar = aiohttp.CookieJar()
    if COOKIES_PATH.exists():
        try:
            cookie_jar.load(COOKIES_PATH)
        except Exception:
            # Python 3.12 rejects the "partitioned" attribute during unpickle.
            http.cookies.Morsel._reserved.setdefault("partitioned", "Partitioned")
            try:
                cookie_jar.load(COOKIES_PATH)
            except Exception:
                cookie_jar.clear()

    timeout = aiohttp.ClientTimeout(total=15)
    connector = aiohttp.TCPConnector(limit=20)
    async with aiohttp.ClientSession(
        timeout=timeout,
        connector=connector,
        cookie_jar=cookie_jar,
    ) as session:
        auth = await get_auth_context(session)
        headers = gql_headers(auth)

        campaigns_response = await gql_request(
            session, GQL_QUERIES["Campaigns"], headers
        )
        current_user = dig(campaigns_response, "data", "currentUser")
        if not isinstance(current_user, dict):
            reason = "; ".join(gql_error_messages(campaigns_response)) or "no user in the response"
            raise web.HTTPBadGateway(
                text=f"Twitch returned no campaign data for this account ({reason})."
            )
        available_list = current_user.get("dropCampaigns") or []
        applicable_statuses = {"ACTIVE", "UPCOMING"}
        available_campaigns = [
            c for c in available_list if c.get("status") in applicable_statuses
        ]
        if progress_callback:
            await progress_callback(0, len(available_campaigns), "Loading campaign details")

        async def load_details(channel_login: str) -> tuple[list[dict[str, Any]], list[str]]:
            found: list[dict[str, Any]] = []
            problems: list[str] = []
            processed = 0
            for batch in chunk(available_campaigns, 20):
                ops = [
                    GQL_QUERIES["CampaignDetails"].with_variables(
                        {"channelLogin": channel_login, "dropID": c["id"]}
                    )
                    for c in batch
                ]
                response_list = await gql_request(session, ops, headers)
                if not isinstance(response_list, list):
                    response_list = [response_list]
                for response in response_list:
                    data = dig(response, "data", "user", "dropCampaign")
                    if data:
                        found.append(data)
                    else:
                        problems.extend(
                            gql_error_messages(response)
                            or [describe_missing(response, "data", "user", "dropCampaign")]
                        )
                processed += len(batch)
                if progress_callback:
                    await progress_callback(
                        processed, len(available_campaigns), "Loading campaign details"
                    )
            return found, problems

        detailed_campaigns: list[dict[str, Any]] = []
        detail_errors: list[str] = []
        # The miner passes the numeric user id as channelLogin; the login name is the fallback.
        channel_logins = [v for v in dict.fromkeys((auth.user_id, auth.login)) if v]
        for channel_login in channel_logins or [auth.user_id]:
            detailed_campaigns, problems = await load_details(channel_login)
            detail_errors.extend(problems)
            if detailed_campaigns or not available_campaigns:
                break

    if available_campaigns and not detailed_campaigns:
        reason = "; ".join(dict.fromkeys(detail_errors)) or "no campaign details in the responses"
        raise web.HTTPBadGateway(
            text=f"Twitch returned no details for {len(available_campaigns)} campaigns ({reason})."
        )

    games = {}
    for campaign in detailed_campaigns:
        game = campaign.get("game") or {}
        name = extract_game_name(game)
        if name not in games:
            games[name] = {
                "id": game.get("id"),
                "name": name,
                "image_url": game.get("boxArtURL"),
            }

    return {
        "campaigns": [serialize_campaign(c) for c in detailed_campaigns],
        "games": sorted(games.values(), key=lambda g: g["name"].lower()),
    }


async def handle_index(_request: web.Request) -> web.FileResponse:
    return web.FileResponse(STATIC_DIR / "index.html")


async def handle_settings_get(_request: web.Request) -> web.Response:
    settings = load_settings()
    overrides = load_miner_overrides()
    return web.json_response(serialize_settings(settings, overrides))


async def handle_settings_post(request: web.Request) -> web.Response:
    payload = await request.json()
    async with file_lock(SETTINGS_PATH):
        async with file_lock(MINER_OVERRIDES_PATH):
            settings = load_settings()
            overrides = load_miner_overrides()
            changed_keys: set[str] = set()

            if "priority" in payload:
                next_priority = [str(item) for item in payload["priority"]]
                if list(settings.get("priority", [])) != next_priority:
                    changed_keys.add("priority")
                settings["priority"] = next_priority
            if "exclude" in payload:
                next_exclude = {str(item) for item in payload["exclude"]}
                if set(settings.get("exclude", set())) != next_exclude:
                    changed_keys.add("exclude")
                settings["exclude"] = next_exclude
            if "priority_mode" in payload:
                next_priority_mode = parse_priority_mode(payload["priority_mode"])
                if settings.get("priority_mode") != next_priority_mode:
                    changed_keys.add("priority_mode")
                settings["priority_mode"] = next_priority_mode
            if "mine_all" in payload:
                next_mine_all = bool(payload["mine_all"])
                if bool(overrides.get("mine_all", False)) != next_mine_all:
                    changed_keys.add("mine_all")
                overrides["mine_all"] = next_mine_all
            if "enable_badges_emotes" in payload:
                next_enable_badges_emotes = bool(payload["enable_badges_emotes"])
                if bool(overrides.get("enable_badges_emotes", False)) != next_enable_badges_emotes:
                    changed_keys.add("enable_badges_emotes")
                overrides["enable_badges_emotes"] = next_enable_badges_emotes

            await asyncio.gather(
                asyncio.to_thread(write_json_atomic_sync, SETTINGS_PATH, settings, sort=True),
                asyncio.to_thread(
                    write_json_atomic_sync,
                    MINER_OVERRIDES_PATH,
                    overrides,
                    sort=True,
                ),
            )
            await mark_apply_required(changed_keys)
            return web.json_response(serialize_settings(settings, overrides))


async def handle_miner_status(_request: web.Request) -> web.Response:
    return web.json_response(
        {**load_apply_status(), "action_pending": load_pending_control_action()}
    )


async def handle_miner_reload(_request: web.Request) -> web.Response:
    payload = await queue_miner_action("reload")
    return web.json_response(
        {"status": "queued", **payload},
        status=202,
    )


async def handle_miner_restart(_request: web.Request) -> web.Response:
    payload = await queue_miner_action("restart")
    return web.json_response(
        {"status": "queued", **payload},
        status=202,
    )


async def handle_auth_get(_request: web.Request) -> web.Response:
    cookie_jar = aiohttp.CookieJar()
    if COOKIES_PATH.exists():
        try:
            cookie_jar.load(COOKIES_PATH)
        except Exception:
            http.cookies.Morsel._reserved.setdefault("partitioned", "Partitioned")
            try:
                cookie_jar.load(COOKIES_PATH)
            except Exception:
                cookie_jar.clear()

    timeout = aiohttp.ClientTimeout(total=8)
    async with aiohttp.ClientSession(timeout=timeout, cookie_jar=cookie_jar) as session:
        try:
            auth = await get_auth_context(session)
        except web.HTTPUnauthorized as exc:
            return web.json_response({
                "authenticated": False,
                "login_url": LOGIN_URL,
                "message": exc.text,
            })
        except Exception as exc:
            # a failed check (e.g. Twitch unreachable) is not the same as being logged out
            return web.json_response({
                "authenticated": False,
                "check_failed": True,
                "login_url": LOGIN_URL,
                "message": str(exc),
            })

    return web.json_response({
        "authenticated": True,
        "login": auth.login,
        "user_id": auth.user_id,
        "login_url": f"https://www.twitch.tv/{auth.login}" if auth.login else "https://www.twitch.tv",
    })


async def handle_auth_login(request: web.Request) -> web.Response:
    payload = await request.json()
    token = extract_access_token(str(payload.get("url", "")))
    if token is None:
        raise web.HTTPBadRequest(
            text="No access token found. Paste the full URL that starts with https://www.twitch.tv/#access_token="
        )
    timeout = aiohttp.ClientTimeout(total=8)
    async with aiohttp.ClientSession(timeout=timeout) as session:
        async with session.get(
            "https://id.twitch.tv/oauth2/validate",
            headers={"Authorization": f"OAuth {token}"},
        ) as response:
            if response.status != 200:
                raise web.HTTPBadRequest(text="Twitch rejected this token. Log in again and paste the new URL.")
            validated = await response.json()
    if validated.get("client_id") != ClientType.ANDROID_APP.CLIENT_ID:
        raise web.HTTPBadRequest(text="This token belongs to a different Twitch client. Use the Login link.")
    async with file_lock(LOGIN_TOKEN_PATH):
        await asyncio.to_thread(write_text_atomic_sync, LOGIN_TOKEN_PATH, token)
    return web.json_response({"status": "queued", "login": validated.get("login", "")}, status=202)


async def handle_drops_get(_request: web.Request) -> web.Response:
    return web.json_response(load_drops_cache())


async def handle_drops_normal_order(request: web.Request) -> web.Response:
    payload = await request.json()
    normal_order = [str(item) for item in payload.get("normal_order", [])]
    return web.json_response(await save_normal_order(normal_order))


def active_refresh_job(app: web.Application) -> RefreshJob | None:
    for job in app["refresh_jobs"].values():
        if job.status == "running":
            return job
    return None


def prune_finished_refresh_jobs(app: web.Application) -> None:
    # Drop completed/failed jobs (and their tasks) so the in-memory maps don't
    # grow without bound as refreshes are triggered over time. Running jobs are
    # always kept so an in-flight poll can still resolve its token.
    for token, job in list(app["refresh_jobs"].items()):
        if job.status == "running":
            continue
        task = app["refresh_tasks"].get(token)
        if task is not None and not task.done():
            continue
        app["refresh_tasks"].pop(token, None)
        del app["refresh_jobs"][token]


async def run_drops_refresh(_app: web.Application, job: RefreshJob) -> None:
    async def update_progress(progress: int, total: int, message: str) -> None:
        job.progress = progress
        job.total = total
        job.message = message

    try:
        data = await fetch_campaigns(update_progress)
        cache = await save_drops_cache(data)
    except web.HTTPException as exc:
        job.status = "failed"
        job.error = exc.text or exc.reason
        job.message = "Refresh failed"
    except Exception as exc:
        job.status = "failed"
        job.error = str(exc)
        job.message = "Refresh failed"
    else:
        job.status = "complete"
        job.message = "Refresh complete"
        job.cache = cache
        job.progress = max(job.progress, job.total)
    finally:
        job.finished_at = isonow()


async def handle_drops_refresh(request: web.Request) -> web.Response:
    async with request.app["refresh_lock"]:
        job = active_refresh_job(request.app)
        if job is None:
            prune_finished_refresh_jobs(request.app)
            token = create_nonce(CHARS_HEX_LOWER, 16)
            job = RefreshJob(
                token=token,
                status="running",
                message="Starting Twitch refresh",
                started_at=isonow(),
            )
            request.app["refresh_jobs"][token] = job
            request.app["refresh_tasks"][token] = asyncio.create_task(
                run_drops_refresh(request.app, job)
            )

    return web.json_response(
        job.serialize(),
        status=202,
        headers={"Location": f"/api/drops/refresh/{job.token}"},
    )


async def handle_drops_refresh_status(request: web.Request) -> web.Response:
    token = request.match_info["token"]
    job = request.app["refresh_jobs"].get(token)
    if job is None:
        raise web.HTTPNotFound(text="Refresh job not found")
    return web.json_response(job.serialize())


async def handle_drop_tracker_get(_request: web.Request) -> web.Response:
    try:
        tracker = load_drop_tracker()
    except Exception:
        tracker = empty_drop_tracker()
    return web.json_response(tracker)


def safe_load_drop_tracker() -> dict[str, Any]:
    try:
        return load_drop_tracker()
    except Exception:
        return empty_drop_tracker()


async def write_sse(response: web.StreamResponse, data: dict[str, Any]) -> None:
    payload = json.dumps(data, ensure_ascii=False)
    await response.write(f"data: {payload}\n\n".encode("utf-8"))


async def handle_drop_tracker_stream(request: web.Request) -> web.StreamResponse:
    response = web.StreamResponse(
        status=200,
        headers={
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
    await response.prepare(request)

    last_signature: tuple[int | None, int | None] | None = None
    last_heartbeat = asyncio.get_running_loop().time()

    try:
        while True:
            stat = None
            with contextlib.suppress(FileNotFoundError):
                stat = await asyncio.to_thread(
                    lambda: DROP_TRACKER_PATH.stat()
                )
            signature = (
                stat.st_mtime_ns if stat else None,
                stat.st_size if stat else None,
            )
            now = asyncio.get_running_loop().time()

            if signature != last_signature:
                tracker = await asyncio.to_thread(safe_load_drop_tracker)
                await write_sse(response, tracker)
                last_signature = signature
                last_heartbeat = now
            elif now - last_heartbeat >= DROP_TRACKER_HEARTBEAT_INTERVAL:
                await response.write(b": heartbeat\n\n")
                last_heartbeat = now

            await asyncio.sleep(DROP_TRACKER_STREAM_INTERVAL)
    except asyncio.CancelledError:
        raise
    except (ConnectionResetError, BrokenPipeError):
        pass
    finally:
        with contextlib.suppress(Exception):
            await response.write_eof()

    return response


def log_candidates() -> list[Path]:
    return [ALT_LOG_PATH, LOG_PATH]


def log_path() -> Path | None:
    for candidate in log_candidates():
        if candidate.exists():
            return candidate
    return None


def tail_lines(path: Path, limit: int) -> list[str]:
    # Read blocks backwards: the miner log grows for as long as the container runs,
    # and the console polls this every few seconds.
    block_size = 16384
    with open(path, "rb") as file:
        position = file.seek(0, os.SEEK_END)
        data = b""
        while position > 0 and data.count(b"\n") <= limit:
            read_size = min(block_size, position)
            position -= read_size
            file.seek(position)
            data = file.read(read_size) + data
    lines = data.decode("utf-8", errors="replace").split("\n")
    if lines and lines[-1] == "":
        lines.pop()
    if position > 0:
        # the first line was cut off by the block boundary
        lines = lines[1:]
    return [line.rstrip("\r") for line in lines[-limit:]]


def read_log(path: Path, limit: int) -> tuple[list[str], float]:
    lines = tail_lines(path, limit)
    return lines, path.stat().st_mtime


def display_path(path: Path) -> str:
    for base in (BASE_DIR, STATE_DIR):
        try:
            return str(path.relative_to(base))
        except ValueError:
            pass
    return str(path)


async def handle_logs_get(request: web.Request) -> web.Response:
    raw_limit = request.query.get("limit", "100")
    try:
        limit = max(1, min(int(raw_limit), 1000))
    except ValueError:
        limit = 100
    path = log_path()
    if path is None:
        return web.json_response({
            "path": None,
            "exists": False,
            "lines": [],
            "message": (
                "No miner log file found. Start the miner with --log, or recreate "
                "the Docker service so it uses the updated command."
            ),
            "candidates": [display_path(candidate) for candidate in log_candidates()],
        })

    try:
        lines, modified = await asyncio.to_thread(read_log, path, limit)
    except FileNotFoundError:
        # rotated or removed between the existence check and the read
        return web.json_response({
            "path": None,
            "exists": False,
            "lines": [],
            "message": "The miner log file disappeared. Reload to look for it again.",
            "candidates": [display_path(candidate) for candidate in log_candidates()],
        })
    return web.json_response({
        "path": display_path(path),
        "exists": True,
        "lines": lines,
        "modified": datetime.fromtimestamp(modified, timezone.utc)
        .isoformat()
        .replace("+00:00", "Z"),
    })


async def cleanup_refresh_tasks(app: web.Application) -> None:
    tasks = list(app["refresh_tasks"].values())
    for task in tasks:
        if not task.done():
            task.cancel()
    if tasks:
        await asyncio.gather(*tasks, return_exceptions=True)


@web.middleware
async def reject_cross_site_writes(
    request: web.Request, handler: Callable[[web.Request], Awaitable[web.StreamResponse]]
) -> web.StreamResponse:
    # Fetch Metadata CSRF guard: the page only calls itself, so a browser write
    # from any other origin (including other ports on this host) is refused.
    # Browsers too old to send the header are let through.
    if request.method not in ("GET", "HEAD", "OPTIONS") and request.headers.get(
        "Sec-Fetch-Site", "same-origin"
    ) not in ("same-origin", "none"):
        raise web.HTTPForbidden(text="Cross-site requests are not allowed.")
    return await handler(request)


def create_app() -> web.Application:
    app = web.Application(middlewares=[reject_cross_site_writes])
    app["refresh_jobs"] = {}
    app["refresh_tasks"] = {}
    app["refresh_lock"] = asyncio.Lock()
    app.router.add_get("/", handle_index)
    app.router.add_get("/api/auth", handle_auth_get)
    app.router.add_post("/api/auth/login", handle_auth_login)
    app.router.add_get("/api/settings", handle_settings_get)
    app.router.add_post("/api/settings", handle_settings_post)
    app.router.add_get("/api/miner/status", handle_miner_status)
    app.router.add_post("/api/miner/reload", handle_miner_reload)
    app.router.add_post("/api/miner/restart", handle_miner_restart)
    app.router.add_get("/api/drops", handle_drops_get)
    app.router.add_post("/api/drops/normal-order", handle_drops_normal_order)
    app.router.add_post("/api/drops/refresh", handle_drops_refresh)
    app.router.add_get("/api/drops/refresh/{token}", handle_drops_refresh_status)
    app.router.add_get("/api/drop-tracker", handle_drop_tracker_get)
    app.router.add_get("/api/drop-tracker/stream", handle_drop_tracker_stream)
    app.router.add_get("/api/logs", handle_logs_get)
    app.router.add_static("/static/", STATIC_DIR, show_index=False)
    app.on_cleanup.append(cleanup_refresh_tasks)
    return app


def main() -> None:
    app = create_app()
    web.run_app(app, host="0.0.0.0", port=8080)


if __name__ == "__main__":
    main()
