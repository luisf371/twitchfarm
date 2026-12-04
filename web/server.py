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
from uuid import uuid4

import aiohttp
from aiohttp import web
from yarl import URL

BASE_DIR = Path(__file__).resolve().parents[1]
STATIC_DIR = Path(__file__).resolve().parent / "static"
DROP_TRACKER_STREAM_INTERVAL = 2
DROP_TRACKER_HEARTBEAT_INTERVAL = 15
FILE_LOCKS: dict[Path, asyncio.Lock] = {}

import sys
sys.path.insert(0, str(BASE_DIR))

from constants import (
    ClientType,
    COOKIES_PATH,
    GQL_QUERIES,
    LOG_PATH,
    LOGIN_TOKEN_PATH,
    MINER_CONTROL_PATH,
    MINER_OVERRIDES_PATH,
    MINER_STATUS_PATH,
    PriorityMode,
    SETTINGS_PATH,
    STATE_DIR,
)
from drop_tracker import DROP_TRACKER_PATH, empty_drop_tracker, load_drop_tracker
from settings import (
    default_miner_overrides, default_settings, public_settings, read_miner_record,
    settings_fingerprint,
)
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


def load_settings() -> dict[str, Any]:
    return json_load(SETTINGS_PATH, default_settings)


def load_miner_overrides() -> dict[str, Any]:
    return json_load(MINER_OVERRIDES_PATH, default_miner_overrides)


def pending_control(status: dict[str, Any]) -> dict[str, Any]:
    control = read_miner_record(MINER_CONTROL_PATH)
    request_id = control.get("id")
    if (
        isinstance(request_id, str) and request_id and request_id != status.get("applied_id")
        and control.get("action") in ("reload", "restart")
    ):
        return control
    return {}


async def queue_miner_action(request: web.Request, action: str) -> web.Response:
    body = await request_object(request) if request.can_read_body else {}
    async with file_lock(MINER_CONTROL_PATH):
        status = read_miner_record(MINER_STATUS_PATH)
        pending = pending_control(status)
        if body.get("retry_id") != pending.get("id"):
            raise web.HTTPConflict(text="The pending miner request changed. Refresh its status before retrying.")
        control = {"id": uuid4().hex, "action": action, "boot_id": status.get("boot_id")}
        await asyncio.to_thread(write_json_atomic_sync, MINER_CONTROL_PATH, control)
    return web.json_response({"status": "queued", **control}, status=202)


def empty_drops_cache() -> dict[str, Any]:
    return {
        "refreshed_at": None,
        "campaigns": [],
        "games": [],
        "normal_order": [],
        "unavailable_campaigns": 0,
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
        "unavailable_campaigns": cache.get("unavailable_campaigns", 0),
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
        cache = {
            "refreshed_at": isonow(),
            **data,
            "normal_order": load_drops_cache()["normal_order"],
        }
        await asyncio.to_thread(write_json_atomic_sync, WEB_CACHE_PATH, cache, sort=True)
        return cache


async def save_normal_order(
    normal_order: list[str], base_normal_order: list[str] | None = None,
) -> dict[str, Any]:
    async with file_lock(WEB_CACHE_PATH):
        cache = load_drops_cache()
        previous_order = cache["normal_order"]
        if base_normal_order is not None and previous_order != base_normal_order:
            raise web.HTTPConflict(text="The Normal list changed. Reload the page and try again.")
        known = {str(game.get("name")) for game in cache.get("games", []) if game.get("name")}
        visible = iter(dict.fromkeys(name for name in normal_order if name in known))
        slots = [next(visible, None) if name in known else name for name in previous_order]
        cache["normal_order"] = [name for name in slots if name is not None] + list(visible)
        await asyncio.to_thread(write_json_atomic_sync, WEB_CACHE_PATH, cache, sort=True)
        return cache


def parse_priority_mode(value: Any) -> PriorityMode:
    if isinstance(value, PriorityMode):
        return value
    if type(value) is int:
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
    errors = response.get("errors", [])
    if not isinstance(errors, list):
        return ["malformed errors in Twitch response"]
    for error in errors:
        if isinstance(error, dict):
            messages.append(str(error.get("message") or error))
        else:
            messages.append(str(error))
    if "error" in response:
        messages.append(f"{response['error']}: {response.get('message', '')}".rstrip(": "))
    return messages


def campaign_detail(response: Any, campaign_id: str) -> dict[str, Any] | None:
    user = dig(response, "data", "user")
    data = dig(user, "dropCampaign")
    if data is not None and dig(data, "id") != campaign_id:
        raise ValueError("campaign ID is missing or does not match the request")
    if isinstance(response, dict) and "error" not in response:
        errors = response.get("errors", [])
        if errors == [] and isinstance(user, dict) and "dropCampaign" in user:
            return data
        if data is None and isinstance(errors, list) and errors and all(
            isinstance(error, dict)
            and error.get("message") == "server error"
            and isinstance(path := error.get("path"), list)
            and path[-1:] == ["dropCampaign"]
            for error in errors
        ):
            return None
    reason = "; ".join(gql_error_messages(response))
    raise ValueError(reason or describe_missing(response, "data", "user", "dropCampaign"))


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
    game = campaign.get("game")
    if not isinstance(game, dict) or not isinstance(game.get("displayName") or game.get("name"), str):
        raise ValueError("campaign game is missing or malformed")
    drops = campaign.get("timeBasedDrops")
    if drops is not None and not isinstance(drops, list):
        raise ValueError("campaign drops are malformed")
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
            for drop in (drops or [])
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
        available_list = dig(campaigns_response, "data", "currentUser", "dropCampaigns")
        errors = gql_error_messages(campaigns_response)
        if errors or not isinstance(available_list, list) or any(
            not isinstance(c, dict) or not all(
                isinstance(c.get(key), str) and c[key] for key in ("id", "status")
            )
            for c in (available_list or [])
        ):
            reason = "; ".join(errors) or "the campaign list is missing or malformed"
            raise web.HTTPBadGateway(
                text=f"Twitch returned no campaign data for this account ({reason})."
            )
        applicable_statuses = {"ACTIVE", "UPCOMING"}
        campaign_ids = list(dict.fromkeys(
            c["id"] for c in available_list if c["status"] in applicable_statuses
        ))
        total = len(campaign_ids)
        if progress_callback:
            await progress_callback(0, total, "Loading campaign details")

        details: dict[str, tuple[dict[str, Any], Any]] = {}
        problems: list[str] = []
        # The miner passes the numeric user id as channelLogin; the login name is the fallback.
        channel_logins = [v for v in dict.fromkeys((auth.user_id, auth.login)) if v]
        for channel_login in channel_logins:
            pending = [cid for cid in campaign_ids if cid not in details]
            if not pending:
                break
            problems = []
            processed = total - len(pending)
            for batch in chunk(pending, 20):
                ops = [
                    GQL_QUERIES["CampaignDetails"].with_variables(
                        {"channelLogin": channel_login, "dropID": cid}
                    )
                    for cid in batch
                ]
                try:
                    responses = await gql_request(session, ops, headers)
                except (aiohttp.ClientError, TimeoutError, web.HTTPException, ValueError) as exc:
                    problems.append(f"Twitch detail request failed ({str(exc) or type(exc).__name__})")
                else:
                    if not isinstance(responses, list):
                        responses = [responses]
                    if len(responses) != len(batch):
                        problems.append("Twitch returned the wrong number of campaign details")
                    if len(responses) <= len(batch):
                        for cid, response in zip(batch, responses):
                            try:
                                data = campaign_detail(response, cid)
                                if data is not None:
                                    details[cid] = (
                                        serialize_campaign(data), data["game"].get("boxArtURL")
                                    )
                            except (ValueError, TypeError, AttributeError) as exc:
                                problems.append(str(exc))
                processed += len(batch)
                if progress_callback:
                    await progress_callback(processed, total, "Loading campaign details")

    if problems or (campaign_ids and not channel_logins):
        reason = "; ".join(dict.fromkeys(problems)) or "Twitch returned no account login"
        raise web.HTTPBadGateway(
            text=f"Twitch did not provide campaign details ({reason}). The cached list was kept."
        )

    games: dict[str, dict[str, Any]] = {}
    campaigns = []
    for cid in campaign_ids:
        if cid in details:
            campaign, image_url = details[cid]
            campaigns.append(campaign)
            game = campaign["game"]
            games.setdefault(game["name"], {**game, "image_url": image_url})

    return {
        "campaigns": campaigns,
        "games": sorted(games.values(), key=lambda g: g["name"].lower()),
        "unavailable_campaigns": total - len(details),
    }


async def handle_index(_request: web.Request) -> web.FileResponse:
    return web.FileResponse(STATIC_DIR / "index.html")


async def handle_settings_get(_request: web.Request) -> web.Response:
    settings = load_settings()
    overrides = load_miner_overrides()
    return web.json_response(public_settings(settings, overrides))


async def request_object(request: web.Request) -> dict[str, Any]:
    try:
        payload = await request.json()
    except ValueError as exc:
        raise web.HTTPBadRequest(text="Expected a JSON object.") from exc
    if not isinstance(payload, dict):
        raise web.HTTPBadRequest(text="Expected a JSON object.")
    return payload


def parse_setting(key: str, value: Any) -> Any:
    if key in ("priority", "exclude"):
        if not isinstance(value, list) or not all(isinstance(item, str) for item in value):
            raise ValueError(f"{key} must be a list of game names.")
        return set(value) if key == "exclude" else value
    if key == "priority_mode":
        return parse_priority_mode(value)
    if not isinstance(value, bool):
        raise ValueError(f"{key} must be true or false.")
    return value


async def handle_settings_post(request: web.Request) -> web.Response:
    payload = await request_object(request)
    base = payload.get("base", {})
    if not isinstance(base, dict):
        raise web.HTTPBadRequest(text="The base settings must be a JSON object.")
    async with file_lock(SETTINGS_PATH):
        async with file_lock(MINER_OVERRIDES_PATH):
            settings = load_settings()
            overrides = load_miner_overrides()
            current = public_settings(settings, overrides)
            values = {**settings, **overrides}
            try:
                for key in base.keys() & current.keys():
                    if parse_setting(key, base[key]) != values[key]:
                        return web.json_response(current, status=409)
                changes = {
                    key: parse_setting(key, payload[key]) for key in payload.keys() & current.keys()
                }
            except ValueError as exc:
                raise web.HTTPBadRequest(text=str(exc)) from exc
            for path, destination in ((SETTINGS_PATH, settings), (MINER_OVERRIDES_PATH, overrides)):
                updates = {
                    key: value for key, value in changes.items()
                    if key in destination and destination[key] != value
                }
                if updates:
                    destination.update(updates)
                    await asyncio.to_thread(write_json_atomic_sync, path, destination, sort=True)
            return web.json_response(public_settings(settings, overrides))


async def handle_miner_status(_request: web.Request) -> web.Response:
    status = read_miner_record(MINER_STATUS_PATH)
    pending = pending_control(status)
    saved = public_settings(load_settings(), load_miner_overrides())
    applied = status.get("settings_fingerprint")
    if applied is None:
        applied = settings_fingerprint(public_settings(default_settings, default_miner_overrides))
    return web.json_response({
        "state": status.get("state"),
        "reload_required": settings_fingerprint(saved) != applied,
        "pending_id": pending.get("id"),
        "action_pending": pending.get("action"),
        "applied_id": status.get("applied_id"),
    })


async def handle_miner_reload(request: web.Request) -> web.Response:
    return await queue_miner_action(request, "reload")


async def handle_miner_restart(request: web.Request) -> web.Response:
    return await queue_miner_action(request, "restart")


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
    payload = await request_object(request)
    keys = ("normal_order", "base_normal_order") if "base_normal_order" in payload else ("normal_order",)
    if any(
        not isinstance(names := payload.get(key), list)
        or not all(isinstance(name, str) for name in names)
        for key in keys
    ):
        raise web.HTTPBadRequest(text="Expected Normal list orders as lists of game names.")
    cache = await save_normal_order(payload["normal_order"], payload.get("base_normal_order"))
    return web.json_response(cache)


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
        unavailable = cache["unavailable_campaigns"]
        noun = "campaign" if unavailable == 1 else "campaigns"
        job.message = (
            f"{unavailable} {noun} unavailable from Twitch"
            if unavailable else "Refresh complete"
        )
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
    return [LOG_PATH, ALT_LOG_PATH]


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


@web.middleware
async def always_revalidate_page_files(
    request: web.Request, handler: Callable[[web.Request], Awaitable[web.StreamResponse]]
) -> web.StreamResponse:
    # Without Cache-Control, browsers keep the page and its script for days by
    # heuristic freshness, so an update is not seen until the cache is cleared.
    # no-cache still allows the cheap 304 path through the ETag these responses carry.
    response = await handler(request)
    if request.path == "/" or request.path.startswith("/static/"):
        response.headers["Cache-Control"] = "no-cache"
    return response


def create_app() -> web.Application:
    app = web.Application(middlewares=[reject_cross_site_writes, always_revalidate_page_files])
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
