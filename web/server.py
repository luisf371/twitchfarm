from __future__ import annotations

from dataclasses import dataclass
import http.cookies
from pathlib import Path
from typing import Any

import aiohttp
from aiohttp import web
from yarl import URL

BASE_DIR = Path(__file__).resolve().parents[1]
STATIC_DIR = Path(__file__).resolve().parent / "static"
COOKIES_PATH = BASE_DIR / "cookies.jar"
SETTINGS_PATH = BASE_DIR / "settings.json"

import sys
sys.path.insert(0, str(BASE_DIR))

from constants import ClientType, GQL_OPERATIONS, PriorityMode
from settings import default_settings
from utils import CHARS_HEX_LOWER, chunk, create_nonce, json_load, json_save


@dataclass
class AuthContext:
    token: str
    user_id: str
    login: str
    client_id: str
    device_id: str | None
    session_id: str


def load_settings() -> dict[str, Any]:
    return json_load(SETTINGS_PATH, default_settings)


def save_settings(settings: dict[str, Any]) -> None:
    json_save(SETTINGS_PATH, settings, sort=True)


def serialize_settings(settings: dict[str, Any]) -> dict[str, Any]:
    priority_mode = settings.get("priority_mode", PriorityMode.PRIORITY_ONLY)
    if isinstance(priority_mode, PriorityMode):
        priority_mode_name = priority_mode.name
    else:
        priority_mode_name = str(priority_mode)
    return {
        "priority": list(settings.get("priority", [])),
        "exclude": list(settings.get("exclude", [])),
        "priority_mode": priority_mode_name,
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
        raise web.HTTPUnauthorized(text="Missing auth-token cookie. Log in via the miner first.")

    device_id = extract_cookie_value(jar, client_info.CLIENT_URL, "unique_id")
    if device_id is None:
        device_id = extract_cookie_value(jar, URL("https://www.twitch.tv"), "unique_id")

    async with session.get(
        "https://id.twitch.tv/oauth2/validate",
        headers={"Authorization": f"OAuth {token}"},
    ) as response:
        if response.status != 200:
            raise web.HTTPUnauthorized(text="Auth token is invalid. Re-login via the miner.")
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


def extract_game_name(game: dict[str, Any] | None) -> str:
    if not game:
        return "Unknown Game"
    return game.get("displayName") or game.get("name") or "Unknown Game"


def serialize_campaign(campaign: dict[str, Any]) -> dict[str, Any]:
    game = campaign.get("game") or {}
    return {
        "id": campaign.get("id"),
        "name": campaign.get("name"),
        "status": campaign.get("status"),
        "game": {
            "id": game.get("id"),
            "name": extract_game_name(game),
        },
        "drops": [
            {
                "id": drop.get("id"),
                "name": drop.get("name"),
                "requiredMinutes": drop.get("requiredMinutes"),
            }
            for drop in (campaign.get("timeBasedDrops") or [])
        ],
    }


async def fetch_campaigns() -> dict[str, Any]:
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
            session, GQL_OPERATIONS["Campaigns"], headers
        )
        available_list = (
            campaigns_response.get("data", {})
            .get("currentUser", {})
            .get("dropCampaigns")
            or []
        )
        applicable_statuses = {"ACTIVE", "UPCOMING"}
        available_campaigns = [
            c for c in available_list if c.get("status") in applicable_statuses
        ]

        detailed_campaigns: list[dict[str, Any]] = []
        channel_login = auth.login or auth.user_id
        for batch in chunk(available_campaigns, 20):
            ops = [
                GQL_OPERATIONS["CampaignDetails"].with_variables(
                    {"channelLogin": channel_login, "dropID": c["id"]}
                )
                for c in batch
            ]
            response_list = await gql_request(session, ops, headers)
            for response in response_list:
                data = response.get("data", {}).get("user", {}).get("dropCampaign")
                if data:
                    detailed_campaigns.append(data)

    games = {}
    for campaign in detailed_campaigns:
        game = campaign.get("game") or {}
        name = extract_game_name(game)
        if name not in games:
            games[name] = {
                "id": game.get("id"),
                "name": name,
            }

    return {
        "campaigns": [serialize_campaign(c) for c in detailed_campaigns],
        "games": sorted(games.values(), key=lambda g: g["name"].lower()),
    }


async def handle_index(_request: web.Request) -> web.FileResponse:
    return web.FileResponse(STATIC_DIR / "index.html")


async def handle_settings_get(_request: web.Request) -> web.Response:
    settings = load_settings()
    return web.json_response(serialize_settings(settings))


async def handle_settings_post(request: web.Request) -> web.Response:
    payload = await request.json()
    settings = load_settings()

    if "priority" in payload:
        settings["priority"] = [str(item) for item in payload["priority"]]
    if "exclude" in payload:
        settings["exclude"] = {str(item) for item in payload["exclude"]}
    if "priority_mode" in payload:
        settings["priority_mode"] = parse_priority_mode(payload["priority_mode"])

    save_settings(settings)
    return web.json_response(serialize_settings(settings))


async def handle_drops_get(_request: web.Request) -> web.Response:
    data = await fetch_campaigns()
    return web.json_response(data)


def create_app() -> web.Application:
    app = web.Application()
    app.router.add_get("/", handle_index)
    app.router.add_get("/api/settings", handle_settings_get)
    app.router.add_post("/api/settings", handle_settings_post)
    app.router.add_get("/api/drops", handle_drops_get)
    app.router.add_static("/static/", STATIC_DIR, show_index=False)
    return app


def main() -> None:
    app = create_app()
    web.run_app(app, host="0.0.0.0", port=8080)


if __name__ == "__main__":
    main()
