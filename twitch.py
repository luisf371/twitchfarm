from __future__ import annotations

import json
import asyncio
import logging
from time import time
from copy import deepcopy
from itertools import chain
from functools import partial
from collections import abc, deque, OrderedDict
from datetime import datetime, timedelta, timezone
from contextlib import suppress, asynccontextmanager
from typing import Any, Literal, Final, NoReturn, overload, cast, TYPE_CHECKING
from uuid import uuid4

import aiohttp
from yarl import URL

from translate import _
from channel import Channel
from drop_tracker import update_current_drop
from settings import read_miner_record
from websocket import WebsocketPool
from inventory import DropsCampaign
from exceptions import (
    ExitRequest,
    GQLException,
    ReloadRequest,
    LoginException,
    MinerException,
    RequestInvalid,
    CaptchaRequired,
    RequestException,
)
from utils import (
    CHARS_HEX_LOWER,
    chunk,
    timestamp,
    create_nonce,
    task_wrapper,
    implicit_login_url,
    extract_access_token,
    RateLimiter,
    AwaitableValue,
    ExponentialBackoff,
    json_save,
)
from constants import (
    CALL,
    MAX_INT,
    DUMP_PATH,
    COOKIES_PATH,
    MAX_CHANNELS,
    LOGIN_TOKEN_PATH,
    GQL_QUERIES,
    WATCH_INTERVAL,
    MINER_CONTROL_PATH,
    MINER_STATUS_PATH,
    MINER_CONTROL_POLL_INTERVAL,
    State,
    ClientType,
    PriorityMode,
    WebsocketTopic,
)

if TYPE_CHECKING:
    from utils import Game
    from channel import Stream
    from settings import Settings
    from inventory import TimedDrop
    from constants import ClientInfo, JsonType, GQLPersistedQuery, GQLQuery

logger = logging.getLogger("TwitchDrops")
gql_logger = logging.getLogger("TwitchDrops.gql")


def _log_url(url: URL | str) -> str:
    try:
        return str(URL(url).with_user(None).with_query(None).with_fragment(None))
    except (TypeError, ValueError):
        return "<invalid URL>"


# =========================
# Headless GUI
# =========================
# The desktop GUI (Tkinter/GTK/pystray) has been removed from this fork, which
# runs headless (CLI) with an optional separate Web GUI. ``NullGUI`` is a
# logging-only stand-in that implements the exact surface the miner core
# (twitch/channel/inventory/websocket) calls, so no desktop toolkit is required.
class _NullSink:
    """Callable & attribute sink (returns itself; call is a no-op)."""
    def __call__(self, *a: Any, **k: Any) -> None:
        return None
    def __getattr__(self, _name: str) -> "_NullSink":
        return self

class _NullTray:
    def change_icon(self, *a: Any, **k: Any) -> None:
        pass
    def notify(self, message: str, title: str | None = None) -> None:
        if title:
            logger.info("NOTIFY: %s — %s", title, message)
        else:
            logger.info("NOTIFY: %s", message)
    def __getattr__(self, _name: str) -> _NullSink:
        return _NullSink()

class _NullStatus:
    def update(self, *args: Any, **kwargs: Any) -> None:
        if args:
            logger.info("STATUS: %s", args[0])
    def __getattr__(self, _name: str) -> _NullSink:
        return _NullSink()

class _NullLoginForm:
    async def ask_login(self) -> NoReturn:
        # GUI-only flow; in headless we should not hit this (we use the pasted URL login)
        raise LoginException("Username/password login is not supported in headless mode.")

    def update(self, text: Any = "", *_a: Any) -> None:
        if text:
            logger.info("LOGIN: %s", text)

    def clear(self, **_kw: Any) -> None:
        pass

    def __getattr__(self, _name: str) -> _NullSink:
        return _NullSink()

class _NullInv:
    def clear(self) -> None: pass
    async def add_campaign(self, _campaign: Any) -> None: return
    def update_drop(self, drop: Any) -> None:
        try:
            game = getattr(drop.campaign, "game", None)
            game_name = getattr(game, "name", "?") if game is not None else "?"
            logger.info(
                "Progress: %s - %s: %s/%s min",
                game_name, drop.name, drop.current_minutes, drop.required_minutes,
            )
        except Exception:
            pass
    def __getattr__(self, _name: str) -> _NullSink:
        return _NullSink()

class _NullChannels:
    def clear(self) -> None: pass
    def clear_watching(self) -> None: pass
    def set_watching(self, _channel: Any) -> None: pass
    def get_selection(self) -> None:
        return None
    # added for headless compatibility with channel.Channel.display/remove
    def display(self, _channel: Any, *, add: bool = False) -> None: pass
    def remove(self, _channel: Any) -> None: pass
    def __getattr__(self, _name: str) -> _NullSink:
        return _NullSink()

class _NullProgress:
    # Mirrors gui.CampaignProgress's per-minute countdown so the headless watch
    # loop can tell when a watched minute is (almost) complete. Without a real
    # timer here, minute_almost_done() would always be False and the watch loop
    # would never poll/bump drop progress.
    ALMOST_DONE_SECONDS = 10

    def __init__(self) -> None:
        self._drop: Any = None
        self._seconds: int = 0
        self._timer_task: asyncio.Task[None] | None = None

    async def _timer_loop(self) -> None:
        self._seconds = 60
        while self._seconds > 0:
            await asyncio.sleep(1)
            self._seconds -= 1
        self._timer_task = None

    def start_timer(self) -> None:
        if self._timer_task is None:
            if self._drop is None or getattr(self._drop, "remaining_minutes", 0) <= 0:
                self._seconds = 60
            else:
                self._timer_task = asyncio.create_task(self._timer_loop())

    def stop_timer(self) -> None:
        if self._timer_task is not None:
            self._timer_task.cancel()
            self._timer_task = None

    def minute_almost_done(self) -> bool:
        # already or almost done
        return self._timer_task is None or self._seconds <= self.ALMOST_DONE_SECONDS

    def display(self, drop: Any, *, countdown: bool = True, subone: bool = False) -> None:
        self._drop = drop
        self.stop_timer()
        if drop is None:
            self._seconds = 0
            return
        if countdown:
            self.start_timer()
        elif subone:
            # the watch loop will subtract this minute right after the first
            # watch payload returns with a time update
            self._seconds = 0
        else:
            self._seconds = 60

    def __getattr__(self, _name: str) -> _NullSink:
        return _NullSink()

class NullGUI:
    """
    Headless-safe stand-in that mirrors the surface area used by the miner core.
    All methods/attributes are inert (logging-only); unknown attrs route to a
    no-op sink so any uncovered call degrades to a no-op instead of raising.
    """
    root: Any = None

    def __init__(self) -> None:
        self._close_requested = asyncio.Event()
        self.tray = _NullTray()
        self.status = _NullStatus()
        self.login = _NullLoginForm()
        self.inv = _NullInv()
        self.channels = _NullChannels()
        self.progress = _NullProgress()
        self.websockets = _NullSink()

    @property
    def close_requested(self) -> bool:
        return self._close_requested.is_set()

    # lifecycle used in twitch.py
    def start(self) -> None: pass
    def stop(self) -> None: pass
    def close(self) -> None:
        self._close_requested.set()
    def close_window(self) -> None: pass
    def prevent_close(self) -> None:
        self._close_requested.clear()

    # drop display used by inventory.py
    def display_drop(self, drop: Any, *, countdown: bool = True, subone: bool = False) -> None:
        # Drive the per-minute progress timer (as the desktop GUI used to), so the
        # watch loop's minute_almost_done() gating keeps working in headless mode.
        self.progress.display(drop, countdown=countdown, subone=subone)
        try:
            game = getattr(drop.campaign, "game", None)
            game_name = getattr(game, "name", "?") if game is not None else "?"
            logger.info(
                "Active drop: %s - %s (%s/%s min)%s",
                game_name,
                drop.name,
                getattr(drop, "current_minutes", "?"),
                getattr(drop, "required_minutes", "?"),
                " (-1m pre-display)" if subone else "",
            )
        except Exception:
            pass

    # UX helpers referenced around shutdown/error flows
    def grab_attention(self, *a: Any, **k: Any) -> None: pass
    def clear_drop(self, *a: Any, **k: Any) -> None:
        self.progress.display(None)

    # async wait used in shutdown and in request() timeout handling
    async def wait_until_closed(self) -> None:
        await self._close_requested.wait()

    # pass-through coro wrapper used in request()
    async def coro_unless_closed(self, awaitable: Any) -> Any:
        request_task = asyncio.ensure_future(awaitable)
        close_task = asyncio.create_task(self._close_requested.wait())
        try:
            done, _ = await asyncio.wait(
                (request_task, close_task),
                return_when=asyncio.FIRST_COMPLETED,
            )
            if close_task in done:
                raise ExitRequest()
            return await request_task
        finally:
            for task in (request_task, close_task):
                if not task.done():
                    task.cancel()
            await asyncio.gather(request_task, close_task, return_exceptions=True)

    # small helpers used in inventory fetch (no-op here)
    def set_games(self, *_a: Any, **_k: Any) -> None:
        pass

    # GUI-print/save adapters
    def print(self, message: str) -> None:
        logger.info(message)
    def save(self, *, force: bool = False) -> None:
        pass

    def __getattr__(self, _name: str) -> Any:
        return _NullSink()


class SkipExtraJsonDecoder(json.JSONDecoder):
    def decode(self, s: str, *args):
        # skip whitespace check
        obj, end = self.raw_decode(s)
        return obj

SAFE_LOADS = lambda s: json.loads(s, cls=SkipExtraJsonDecoder)


class _AuthState:
    def __init__(self, twitch: "Twitch"):
        self._twitch: Twitch = twitch
        self._lock = asyncio.Lock()
        self._logged_in = asyncio.Event()
        self.user_id: int
        self.device_id: str
        self.session_id: str
        self.access_token: str
        self.client_version: str

    def _hasattrs(self, *attrs: str) -> bool:
        return all(hasattr(self, attr) for attr in attrs)

    def _delattrs(self, *attrs: str) -> None:
        for attr in attrs:
            if hasattr(self, attr):
                delattr(self, attr)

    def clear(self) -> None:
        self._delattrs(
            "user_id",
            "device_id",
            "session_id",
            "access_token",
            "client_version",
        )
        self._logged_in.clear()

    async def _browser_login(self) -> str:
        # Upstream drives a zendriver browser through this implicit grant flow.
        # Headless, the user logs in with their own browser and pastes the redirect
        # URL into the WebGUI, which writes it to LOGIN_TOKEN_PATH.
        self._twitch._report_status("waiting_login")
        gui_print = self._twitch.gui.print
        client_info: "ClientInfo" = self._twitch._client_type

        if client_info.CLIENT_ID != ClientType.ANDROID_APP.CLIENT_ID:
            # NOTE: The ANDROID_APP client uses "https://www.twitch.tv/" exactly
            # as the redirect URL (including the trailing slash).
            # Other clients may use different redirect URLs instead,
            # but this would have to be tested first. This below is a reminder to do that first.
            raise RuntimeError("Browser login has only been tested for the ANDROID_APP client")

        logger.info(
            "Login required. Open %s in a browser and log in, then paste the URL you end up on "
            "(https://www.twitch.tv/#access_token=...) into the WebGUI login form, "
            "or save it to %s",
            implicit_login_url(client_info.CLIENT_ID),
            LOGIN_TOKEN_PATH,
        )
        claimed = LOGIN_TOKEN_PATH.with_suffix(".claimed")
        while True:
            try:
                # claim the file first, so a newer paste landing mid-read isn't deleted
                LOGIN_TOKEN_PATH.replace(claimed)
            except FileNotFoundError:
                await self._twitch.gui.coro_unless_closed(asyncio.sleep(2))
                continue
            pasted = claimed.read_text(encoding="utf8")
            claimed.unlink(missing_ok=True)
            if (token := extract_access_token(pasted)) is not None:
                return token
            gui_print(_("login", "browser", "no_token"))

    async def _login(self) -> str:
        # GUI username/password flow — unused in headless; kept for completeness
        logger.info("Login flow started")
        gui_print = self._twitch.gui.print
        login_form: Any = self._twitch.gui.login
        client_info: "ClientInfo" = self._twitch._client_type

        token_kind: str = ''
        use_chrome: bool = False
        payload: "JsonType" = {
            "client_id": client_info.CLIENT_ID,
            "undelete_user": False,
            "remember_me": True,
        }

        while True:
            login_data = await login_form.ask_login()
            payload["username"] = login_data.username
            payload["password"] = login_data.password
            payload.pop("authy_token", None)
            payload.pop("twitchguard_code", None)
            if login_data.token:
                if not token_kind:
                    token_kind = "authy"
                if token_kind == "authy":
                    payload["authy_token"] = login_data.token
                elif token_kind == "email":
                    payload["twitchguard_code"] = login_data.token

            headers = {
                "Accept": "application/vnd.twitchtv.v3+json",
                "Accept-Encoding": "gzip",
                "Accept-Language": "en-US",
                "Client-Id": client_info.CLIENT_ID,
                "Content-Type": "application/json; charset=UTF-8",
                "Host": "passport.twitch.tv",
                "User-Agent": client_info.USER_AGENT,
                "X-Device-Id": self.device_id,
            }
            async with self._twitch.request(
                "POST", "https://passport.twitch.tv/login", headers=headers, json=payload
            ) as response:
                login_response: "JsonType" = await response.json(loads=SAFE_LOADS)

            if "captcha_proof" in login_response:
                payload["captcha"] = {"proof": login_response["captcha_proof"]}

            if "error_code" in login_response:
                error_code = login_response["error_code"]
                if not isinstance(error_code, int):
                    raise LoginException("Twitch returned an invalid login error code")
                logger.info("Login error code: %s", error_code)
                if error_code == 1000:
                    logger.info("1000: CAPTCHA is required")
                    use_chrome = True
                    break
                elif error_code in (2004, 3001):
                    logger.info("3001: Login failed due to incorrect username or password")
                    gui_print(_("login", "incorrect_login_pass"))
                    if error_code == 2004:
                        login_form.clear(login=True)
                    login_form.clear(password=True)
                    continue
                elif error_code in (3012, 3023):
                    logger.info("3012/23: Login failed due to incorrect 2FA code")
                    if error_code == 3023:
                        token_kind = "email"
                        gui_print(_("login", "incorrect_email_code"))
                    else:
                        token_kind = "authy"
                        gui_print(_("login", "incorrect_twofa_code"))
                    login_form.clear(token=True)
                    continue
                elif error_code in (3011, 3022):
                    logger.info("3011/22: 2FA token required")
                    if error_code == 3022:
                        token_kind = "email"
                        gui_print(_("login", "email_code_required"))
                    else:
                        token_kind = "authy"
                        gui_print(_("login", "twofa_code_required"))
                    continue
                elif error_code >= 5000:
                    gui_print(_("login", "error_code").format(error_code=error_code))
                    use_chrome = True
                    break
                else:
                    raise LoginException(f"Login failed (code {error_code})")

            if "access_token" in login_response:
                self.access_token = cast(str, login_response["access_token"])
                logger.info("Access token granted")
                login_form.clear()
                break

        if use_chrome:
            raise CaptchaRequired()

        if hasattr(self, "access_token"):
            return self.access_token
        raise LoginException("Login flow finished without setting the access token")

    def headers(self, *, user_agent: str = '', gql: bool = False) -> "JsonType":
        client_info: "ClientInfo" = self._twitch._client_type
        headers = {
            "Accept": "*/*",
            "Accept-Encoding": "gzip",
            "Accept-Language": "en-US",
            "Pragma": "no-cache",
            "Cache-Control": "no-cache",
            "Client-Id": client_info.CLIENT_ID,
        }
        if user_agent:
            headers["User-Agent"] = user_agent
        if hasattr(self, "session_id"):
            headers["Client-Session-Id"] = self.session_id
        if hasattr(self, "device_id"):
            headers["X-Device-Id"] = self.device_id
        if gql:
            headers["Origin"] = str(client_info.CLIENT_URL)
            headers["Referer"] = str(client_info.CLIENT_URL)
            headers["Authorization"] = f"OAuth {self.access_token}"
        return headers

    async def validate(self):
        async with self._lock:
            await self._validate()

    async def _validate(self):
        client_info: "ClientInfo" = self._twitch._client_type
        if not hasattr(self, "session_id"):
            self.session_id = create_nonce(CHARS_HEX_LOWER, 16)
        if not self._hasattrs("device_id", "access_token", "user_id"):
            session = await self._twitch.get_session()
            jar = cast(aiohttp.CookieJar, session.cookie_jar)
        if not self._hasattrs("device_id"):
            async with self._twitch.request(
                "GET", client_info.CLIENT_URL, headers=self.headers()
            ) as response:
                page_html = await response.text("utf8")
                assert page_html is not None
            cookie = jar.filter_cookies(client_info.CLIENT_URL)
            self.device_id = cookie["unique_id"].value
        if not self._hasattrs("access_token", "user_id"):
            login_form: Any = self._twitch.gui.login
            logger.info("Checking login")
            login_form.update(_("gui", "login", "logging_in"), None)
            for client_mismatch_attempt in range(2):
                for invalid_token_attempt in range(2):
                    cookie = jar.filter_cookies(client_info.CLIENT_URL)
                    if "auth-token" not in cookie:
                        self.access_token = await self._browser_login()
                        cookie["auth-token"] = self.access_token
                    elif not hasattr(self, "access_token"):
                        logger.info("Restoring session from cookie")
                        self.access_token = cookie["auth-token"].value
                    async with self._twitch.request(
                        "GET",
                        "https://id.twitch.tv/oauth2/validate",
                        headers={"Authorization": f"OAuth {self.access_token}"}
                    ) as response:
                        if response.status == 401:
                            logger.info("Restored session is invalid")
                            assert client_info.CLIENT_URL.host is not None
                            jar.clear_domain(client_info.CLIENT_URL.host)
                            continue
                        elif response.status == 200:
                            validate_response = await response.json()
                            break
                else:
                    raise RuntimeError("Login verification failure (step #2)")
                if validate_response["client_id"] == client_info.CLIENT_ID:
                    break
                logger.info("Cookie client ID mismatch")
                jar.clear()
                COOKIES_PATH.unlink(missing_ok=True)
            else:
                raise RuntimeError("Login verification failure (step #1)")
            self.user_id = int(validate_response["user_id"])
            cookie["persistent"] = str(self.user_id)
            logger.info(f"Login successful, user ID: {self.user_id}")
            login_form.update(_("gui", "login", "logged_in"), self.user_id)
            jar.update_cookies(cookie, client_info.CLIENT_URL)
            jar.save(COOKIES_PATH)
        self._logged_in.set()

    def invalidate(self):
        self._delattrs("access_token")


class Twitch:
    def __init__(self, settings: "Settings", *, headless: bool = True):
        self.settings: "Settings" = settings
        # This fork is headless-only; the desktop GUI has been removed. The
        # parameter is kept for call-site compatibility but no longer gates a GUI.
        self.headless: bool = True

        # State management
        self._state: State = State.IDLE
        self._state_change = asyncio.Event()
        self.wanted_games: list["Game"] = []
        self.inventory: list[DropsCampaign] = []
        self._drops: dict[str, "TimedDrop"] = {}
        self._mnt_triggers: deque[datetime] = deque()
        self._qgl_limiter = RateLimiter(capacity=5, window=1)

        # Client type, session and auth
        self._client_type: "ClientInfo" = ClientType.ANDROID_APP
        self._session: aiohttp.ClientSession | None = None
        self._auth_state: _AuthState = _AuthState(self)

        # Headless: always use the logging-only stand-in (no desktop toolkit).
        self.gui = NullGUI()

        # Storing and watching channels
        self.channels: OrderedDict[int, Channel] = OrderedDict()
        self.watching_channel: AwaitableValue[Channel] = AwaitableValue()
        self._watching_task: asyncio.Task[None] | None = None
        self._watching_restart = asyncio.Event()

        # Websocket
        self.websocket = WebsocketPool(self)

        # Maintenance task
        self._mnt_task: asyncio.Task[None] | None = None
        self._control_task: asyncio.Task[None] | None = None
        self._pending_control: dict[str, Any] = {}
        self._applying_id: str | None = None
        self._loaded_fingerprint: str | None = None
        self._miner_status: dict[str, Any] = {"boot_id": uuid4().hex}
        self.exit_status: int = 0

    async def get_session(self) -> aiohttp.ClientSession:
        if (session := self._session) is not None:
            if session.closed:
                raise RuntimeError("Session is closed")
            return session
        cookie_jar = aiohttp.CookieJar()
        try:
            if COOKIES_PATH.exists():
                cookie_jar.load(COOKIES_PATH)
        except Exception:
            cookie_jar.clear()
        connection_quality = self.settings.connection_quality
        if connection_quality < 1:
            connection_quality = self.settings.connection_quality = 1
        elif connection_quality > 6:
            connection_quality = self.settings.connection_quality = 6
        timeout = aiohttp.ClientTimeout(
            sock_connect=5*connection_quality,
            total=10*connection_quality,
        )
        connector = aiohttp.TCPConnector(limit=50)
        self._session = aiohttp.ClientSession(
            timeout=timeout,
            connector=connector,
            cookie_jar=cookie_jar,
            headers={"User-Agent": self._client_type.USER_AGENT},
        )
        return self._session

    async def shutdown(self) -> None:
        start_time = time()
        self.stop_watching()
        if self._watching_task is not None:
            self._watching_task.cancel()
            self._watching_task = None
        if self._mnt_task is not None:
            self._mnt_task.cancel()
            self._mnt_task = None
        if self._control_task is not None:
            self._control_task.cancel()
            self._control_task = None
        await self.websocket.stop(clear_topics=True)
        if self._session is not None:
            cookie_jar = cast(aiohttp.CookieJar, self._session.cookie_jar)
            for cookie_key, cookie in list(cookie_jar._cookies.items()):
                if not cookie:
                    del cookie_jar._cookies[cookie_key]
            cookie_jar.save(COOKIES_PATH)
            await self._session.close()
            self._session = None
        self._drops.clear()
        self.channels.clear()
        self.inventory.clear()
        self._auth_state.clear()
        self.wanted_games.clear()
        self._mnt_triggers.clear()
        await asyncio.sleep(start_time + 0.5 - time())

    def wait_until_login(self) -> abc.Coroutine[Any, Any, Literal[True]]:
        return self._auth_state._logged_in.wait()

    def change_state(self, state: State) -> None:
        if self._state is not State.EXIT:
            self._state = state
        self._state_change.set()

    def state_change(self, state: State) -> abc.Callable[[], None]:
        return partial(self.change_state, state)

    def close(self):
        self.gui.close()
        self.change_state(State.EXIT)

    def prevent_close(self):
        self.gui.prevent_close()

    def print(self, message: str):
        self.gui.print(message)

    def save(self, *, force: bool = False) -> None:
        self.gui.save(force=force)
        self.settings.save(force=force)

    def get_priority(self, channel: Channel) -> int:
        if (
            (game := channel.game) is None
            or game not in self.wanted_games
        ):
            return MAX_INT
        return self.wanted_games.index(game)

    @staticmethod
    def _viewers_key(channel: Channel) -> int:
        if (viewers := channel.viewers) is not None:
            return viewers
        return -1

    async def run(self):
        if self.settings.dump:
            with open(DUMP_PATH, 'w', encoding="utf8"):
                pass
        self._miner_status["applied_id"] = read_miner_record(MINER_STATUS_PATH).get("applied_id")
        self._report_status("starting")
        request = self._read_control_action()
        if request and request.get("boot_id") != self._miner_status["boot_id"]:
            self._applying_id = request["id"]
        while True:
            try:
                self.settings.reload()
                self._loaded_fingerprint = self.settings.fingerprint()
                await self._run()
                break
            except ReloadRequest:
                self._report_status("starting")
                await self.shutdown()
            except ExitRequest as exc:
                self.exit_status = exc.exit_code
                break
            except aiohttp.ContentTypeError as exc:
                raise RequestException(_("login", "unexpected_content")) from exc

    async def _run(self):
        """
        Main method that runs the whole client.
        """
        self.gui.start()
        auth_state = await self.get_auth()
        if self._miner_status["state"] == "waiting_login":
            self._report_status("starting")
        await self.gui.coro_unless_closed(self.websocket.start())
        if self._watching_task is not None:
            self._watching_task.cancel()
        self._watching_task = asyncio.create_task(self._watch_loop())
        if self._control_task is not None:
            self._control_task.cancel()
        self._control_task = asyncio.create_task(self._control_poll_loop())
        self.websocket.add_topics([
            WebsocketTopic("User", "Drops", auth_state.user_id, self.process_drops),
            WebsocketTopic(
                "User", "Notifications", auth_state.user_id, self.process_notifications
            ),
        ])
        full_cleanup: bool = False
        channels: Final[OrderedDict[int, Channel]] = self.channels
        self.change_state(State.INVENTORY_FETCH)
        while True:
            if self._state is State.IDLE:
                if self.settings.dump:
                    self.gui.close()
                    continue
                self.gui.tray.change_icon("idle")
                self.gui.status.update(_("gui", "status", "idle"))
                self.stop_watching()
                self._settings_applied()
                self._state_change.clear()
            elif self._state is State.INVENTORY_FETCH:
                self.gui.tray.change_icon("maint")
                await self.gui.coro_unless_closed(self.websocket.start())
                await self.fetch_inventory()
                self.gui.set_games(set(campaign.game for campaign in self.inventory))
                self.save()
                self.change_state(State.GAMES_UPDATE)
            elif self._state is State.GAMES_UPDATE:
                for campaign in self.inventory:
                    if not campaign.upcoming:
                        for drop in campaign.drops:
                            if drop.can_claim:
                                await drop.claim()
                self.wanted_games.clear()
                exclude = self.settings.exclude
                priority = self.settings.priority
                priority_mode = self.settings.priority_mode
                priority_only = priority_mode is PriorityMode.PRIORITY_ONLY
                next_hour = datetime.now(timezone.utc) + timedelta(hours=1)
                sorted_campaigns: list[DropsCampaign] = self.inventory
                if not priority_only:
                    if priority_mode is PriorityMode.ENDING_SOONEST:
                        sorted_campaigns.sort(key=lambda c: c.ends_at)
                    elif priority_mode is PriorityMode.LOW_AVBL_FIRST:
                        sorted_campaigns.sort(key=lambda c: c.availability)
                sorted_campaigns.sort(
                    key=lambda c: (
                        priority.index(c.game.name) if c.game.name in priority else MAX_INT
                    )
                )
                for campaign in sorted_campaigns:
                    game: "Game" = campaign.game
                    if (
                        game not in self.wanted_games
                        and game.name not in exclude
                        and (not priority_only or game.name in priority)
                        and campaign.can_earn_within(next_hour)
                    ):
                        self.wanted_games.append(game)
                full_cleanup = True
                self.restart_watching()
                self.change_state(State.CHANNELS_CLEANUP)
            elif self._state is State.CHANNELS_CLEANUP:
                self.gui.status.update(_("gui", "status", "cleanup"))
                if not self.wanted_games or full_cleanup:
                    to_remove_channels: list[Channel] = list(channels.values())
                else:
                    to_remove_channels = [
                        channel
                        for channel in channels.values()
                        if (
                            not channel.acl_based
                            and (
                                channel.offline
                                or (channel.game is None or channel.game not in self.wanted_games)
                            )
                        )
                    ]
                full_cleanup = False
                if to_remove_channels:
                    to_remove_topics: list[str] = []
                    for channel in to_remove_channels:
                        to_remove_topics.append(
                            WebsocketTopic.as_str("Channel", "StreamState", channel.id)
                        )
                        to_remove_topics.append(
                            WebsocketTopic.as_str("Channel", "StreamUpdate", channel.id)
                        )
                    self.websocket.remove_topics(to_remove_topics)
                    for channel in to_remove_channels:
                        del channels[channel.id]
                        channel.remove()
                    del to_remove_channels, to_remove_topics
                if self.wanted_games:
                    self.change_state(State.CHANNELS_FETCH)
                else:
                    self.print(_("status", "no_campaign"))
                    self.change_state(State.IDLE)
            elif self._state is State.CHANNELS_FETCH:
                self.gui.status.update(_("gui", "status", "gathering"))
                new_channels: set[Channel] = set(channels.values())
                channels.clear()
                self.gui.channels.clear()
                no_acl: set["Game"] = set()
                acl_channels: set[Channel] = set()
                next_hour = datetime.now(timezone.utc) + timedelta(hours=1)
                for campaign in self.inventory:
                    if (
                        campaign.game in self.wanted_games
                        and campaign.can_earn_within(next_hour)
                    ):
                        if campaign.allowed_channels:
                            acl_channels.update(campaign.allowed_channels)
                        else:
                            no_acl.add(campaign.game)
                acl_channels.difference_update(new_channels)
                await self.bulk_check_online(acl_channels)
                new_channels.update(acl_channels)
                for game in no_acl:
                    new_channels.update(await self.get_live_streams(game, drops_enabled=True))
                ordered_channels: list[Channel] = sorted(
                    new_channels, key=self._viewers_key, reverse=True
                )
                ordered_channels.sort(key=lambda ch: ch.acl_based, reverse=True)
                ordered_channels.sort(key=self.get_priority)
                to_remove_channels = ordered_channels[MAX_CHANNELS:]
                ordered_channels = ordered_channels[:MAX_CHANNELS]
                if to_remove_channels:
                    to_remove_topics = []
                    for channel in to_remove_channels:
                        to_remove_topics.append(
                            WebsocketTopic.as_str("Channel", "StreamState", channel.id)
                        )
                        to_remove_topics.append(
                            WebsocketTopic.as_str("Channel", "StreamUpdate", channel.id)
                        )
                    self.websocket.remove_topics(to_remove_topics)
                    del to_remove_channels, to_remove_topics
                for channel in ordered_channels:
                    channels[channel.id] = channel
                    channel.display(add=True)
                to_add_topics: list[WebsocketTopic] = []
                for channel_id in channels:
                    to_add_topics.append(
                        WebsocketTopic(
                            "Channel", "StreamState", channel_id, self.process_stream_state
                        )
                    )
                    to_add_topics.append(
                        WebsocketTopic(
                            "Channel", "StreamUpdate", channel_id, self.process_stream_update
                        )
                    )
                self.websocket.add_topics(to_add_topics)
                watching_channel = self.watching_channel.get_with_default(None)
                if watching_channel is not None:
                    new_watching: Channel | None = channels.get(watching_channel.id)
                    if new_watching is not None and self.can_watch(new_watching):
                        self.watch(new_watching, update_status=False)
                    else:
                        self.stop_watching()
                    del new_watching
                for channel in channels.values():
                    if self.can_watch(channel):
                        if (
                            (active_campaign := self.get_active_campaign(channel)) is not None
                            and (active_drop := active_campaign.first_drop) is not None
                        ):
                            active_drop.display(countdown=False, subone=True)
                        break
                self.change_state(State.CHANNEL_SWITCH)
                del (no_acl, acl_channels, new_channels, to_add_topics, ordered_channels, watching_channel)
            elif self._state is State.CHANNEL_SWITCH:
                if self.settings.dump:
                    self.gui.close()
                    continue
                self.gui.status.update(_("gui", "status", "switching"))
                new_watching = None
                selected_channel = self.gui.channels.get_selection()
                if selected_channel is not None and self.can_watch(selected_channel):
                    new_watching = selected_channel
                else:
                    for channel in sorted(channels.values(), key=self.get_priority):
                        if self.should_switch(channel):
                            new_watching = channel
                            break
                watching_channel = self.watching_channel.get_with_default(None)
                if new_watching is not None:
                    self.watch(new_watching)
                    self._state_change.clear()
                elif watching_channel is not None and self.can_watch(watching_channel):
                    self.gui.status.update(
                        _("status", "watching").format(channel=watching_channel.name)
                    )
                    self._state_change.clear()
                else:
                    self.print(_("status", "no_channel"))
                    self.change_state(State.IDLE)
                del new_watching, selected_channel, watching_channel
                self._settings_applied()
            elif self._state is State.EXIT:
                self.gui.tray.change_icon("pickaxe")
                self.gui.status.update(_("gui", "status", "exiting"))
                break
            await self._state_change.wait()
            self._raise_pending_control_action()

    def _report_status(self, state: str) -> None:
        self._miner_status["state"] = state
        try:
            json_save(MINER_STATUS_PATH, self._miner_status)
        except OSError:
            logger.exception("Failed to write miner status")

    def _settings_applied(self) -> None:
        if self._loaded_fingerprint is None:
            return
        self._miner_status["settings_fingerprint"] = self._loaded_fingerprint
        if self._applying_id is not None:
            self._miner_status["applied_id"] = self._applying_id
        self._applying_id = None
        self._loaded_fingerprint = None
        self._report_status("running")

    def _read_control_action(self) -> dict[str, Any]:
        request = read_miner_record(MINER_CONTROL_PATH)
        request_id = request.get("id")
        if (
            isinstance(request_id, str) and request_id
            and request_id not in (self._applying_id, self._miner_status.get("applied_id"))
            and request.get("action") in ("reload", "restart")
        ):
            return request
        return {}

    async def _control_poll_loop(self) -> None:
        while True:
            await asyncio.sleep(MINER_CONTROL_POLL_INTERVAL)
            request = self._read_control_action()
            if not request:
                continue
            logger.info("Miner control action requested: %s", request["action"])
            self._pending_control = request
            self._state_change.set()
            return

    def _raise_pending_control_action(self) -> None:
        if not self._pending_control or self.gui.close_requested:
            return
        request, self._pending_control = self._pending_control, {}
        target_boot = request.get("boot_id")
        # A prior boot may have been replaced while the request was being saved.
        if request["action"] == "reload" or (target_boot and target_boot != self._miner_status["boot_id"]):
            self._applying_id = request["id"]
            raise ReloadRequest()
        raise ExitRequest(0)

    async def _watch_sleep(self, delay: float) -> None:
        self._watching_restart.clear()
        with suppress(asyncio.TimeoutError):
            await asyncio.wait_for(self._watching_restart.wait(), timeout=delay)

    @task_wrapper(critical=True)
    async def _watch_loop(self) -> NoReturn:
        interval: float = WATCH_INTERVAL.total_seconds()
        while True:
            channel: Channel = await self.watching_channel.get()
            if not channel.online:
                self.stop_watching()
                continue
            last_sent: float = time()
            succeeded: bool = await channel.send_watch()
            if not succeeded:
                logger.log(CALL, f"Watch requested failed for channel: {channel.name}")
            # wait ~15 seconds for a progress update
            await asyncio.sleep(15 - min(time() - last_sent, 15))
            if self.gui.progress.minute_almost_done():
                handled: bool = False
                try:
                    context = await self.gql_request(
                        GQL_QUERIES["CurrentDrop"].with_variables(
                            {"channelID": str(channel.id)}
                        )
                    )
                    drop_data: "JsonType" | None = (
                        context["data"]["currentUser"]["dropCurrentSession"]
                    )
                except GQLException:
                    drop_data = None
                if drop_data is not None:
                    gql_drop: "TimedDrop" | None = self._drops.get(drop_data["dropID"])
                    if gql_drop is not None and gql_drop.can_earn(channel):
                        gql_drop.update_minutes(drop_data["currentMinutesWatched"])
                        drop_text: str = (
                            f"{gql_drop.name} ({gql_drop.campaign.game}, "
                            f"{gql_drop.current_minutes}/{gql_drop.required_minutes})"
                        )
                        logger.log(CALL, f"Drop progress from GQL: {drop_text}")
                        handled = True
                # If GQL fails, figure out which campaign we're most likely mining
                # right now, and then bump up the minutes on its drops
                if not handled:
                    if (active_campaign := self.get_active_campaign(channel)) is not None:
                        active_campaign.bump_minutes(channel)
                        # NOTE: This usually gets overwritten below
                        drop_text = f"Unknown drop ({active_campaign.game})"
                        if (active_drop := active_campaign.first_drop) is not None:
                            active_drop.display()
                            drop_text = (
                                f"{active_drop.name} ({active_drop.campaign.game}, "
                                f"{active_drop.current_minutes}/{active_drop.required_minutes})"
                            )
                        logger.log(CALL, f"Drop progress from active search: {drop_text}")
                        handled = True
                    else:
                        logger.log(CALL, "No active drop could be determined")
            await self._watch_sleep(interval - min(time() - last_sent, interval))

    @task_wrapper(critical=True)
    async def _maintenance_task(self) -> None:
        now = datetime.now(timezone.utc)
        next_period = now + timedelta(hours=1)
        while True:
            now = datetime.now(timezone.utc)
            if now >= next_period:
                break
            next_trigger = next_period
            while self._mnt_triggers and self._mnt_triggers[0] <= next_trigger:
                next_trigger = self._mnt_triggers.popleft()
            trigger_type: str = "Reload" if next_trigger == next_period else "Cleanup"
            logger.log(
                CALL,
                (
                    "Maintenance task waiting until: "
                    f"{next_trigger.astimezone().strftime('%X')} ({trigger_type})"
                )
            )
            await asyncio.sleep((next_trigger - now).total_seconds())
            now = datetime.now(timezone.utc)
            if now >= next_period:
                break
            if next_trigger != next_period:
                logger.log(CALL, "Maintenance task requests channels cleanup")
                self.change_state(State.CHANNELS_CLEANUP)
        logger.log(CALL, "Maintenance task requests a reload")
        self.change_state(State.INVENTORY_FETCH)

    def can_watch(self, channel: Channel) -> bool:
        """
        Determines if the given channel qualifies as a watching candidate.
        """
        if not channel.online:
            return False
        for campaign in self.inventory:
            if (
                campaign.can_earn(channel)
                and (
                    channel.game is not None
                    and channel.drops_enabled
                    and channel.game in self.wanted_games
                    or campaign.game.is_special()
                )
            ):
                return True
        return False

    def should_switch(self, channel: Channel) -> bool:
        if not self.can_watch(channel):
            return False
        watching_channel = self.watching_channel.get_with_default(None)
        if watching_channel is None or not self.can_watch(watching_channel):
            return True
        channel_order = self.get_priority(channel)
        watching_order = self.get_priority(watching_channel)
        return (
            channel_order < watching_order
            or channel_order == watching_order
            and channel.acl_based > watching_channel.acl_based
        )

    def watch(self, channel: Channel, *, update_status: bool = True):
        self.gui.tray.change_icon("active")
        self.gui.channels.set_watching(channel)
        self.watching_channel.set(channel)
        if update_status:
            status_text = _("status", "watching").format(channel=channel.name)
            self.print(status_text)
            self.gui.status.update(status_text)
        try:
            active_campaign = self.get_active_campaign(channel)
            update_current_drop(
                active_campaign.first_drop if active_campaign is not None else None, channel
            )
        except Exception:
            logger.exception("Failed to update current drop tracker")

    def stop_watching(self):
        self.gui.clear_drop()
        self.watching_channel.clear()
        self.gui.channels.clear_watching()
        try:
            update_current_drop(None)
        except Exception:
            logger.exception("Failed to clear current drop tracker")

    def restart_watching(self):
        self.gui.progress.stop_timer()
        self._watching_restart.set()

    @task_wrapper
    async def process_stream_state(self, channel_id: int, message: "JsonType"):
        msg_type = message["type"]
        channel = self.channels.get(channel_id)
        if channel is None:
            logger.error(f"Stream state change for a non-existing channel: {channel_id}")
            return
        if msg_type == "viewcount":
            if not channel.online:
                channel.check_online()
            else:
                viewers = message["viewers"]
                channel.viewers = viewers
                channel.display()
        elif msg_type == "stream-down":
            channel.set_offline()
        elif msg_type == "stream-up":
            channel.check_online()
        elif msg_type == "commercial":
            pass
        else:
            logger.warning(f"Unknown stream state: {msg_type}")

    @task_wrapper
    async def process_stream_update(self, channel_id: int, message: "JsonType"):
        channel = self.channels.get(channel_id)
        if channel is None:
            logger.error(f"Broadcast settings update for a non-existing channel: {channel_id}")
            return
        if message["old_game"] != message["game"]:
            game_change = f", game changed: {message['old_game']} -> {message['game']}"
        else:
            game_change = ''
        logger.log(CALL, f"Channel update from websocket: {channel.name}{game_change}")
        channel.check_online()

    @task_wrapper
    async def process_drops(self, user_id: int, message: "JsonType"):
        msg_type: str = message["type"]
        if msg_type not in ("drop-progress", "drop-claim"):
            return
        drop_id: str = message["data"]["drop_id"]
        drop: "TimedDrop" | None = self._drops.get(drop_id)
        watching_channel: Channel | None = self.watching_channel.get_with_default(None)
        if msg_type == "drop-claim":
            if drop is None:
                logger.error(
                    f"Received a drop claim ID for a non-existing drop: {drop_id}\n"
                    f"Drop claim ID: {message['data']['drop_instance_id']}"
                )
                return
            drop.update_claim(message["data"]["drop_instance_id"])
            campaign = drop.campaign
            await drop.claim()
            drop.display()
            await asyncio.sleep(4)
            if watching_channel is not None:
                for attempt in range(8):
                    context = await self.gql_request(
                        GQL_QUERIES["CurrentDrop"].with_variables(
                            {"channelID": str(watching_channel.id)}
                        )
                    )
                    drop_data: "JsonType" | None = (
                        context["data"]["currentUser"]["dropCurrentSession"]
                    )
                    if drop_data is None or drop_data["dropID"] != drop.id:
                        break
                    await asyncio.sleep(2)
            if campaign.can_earn(watching_channel):
                self.restart_watching()
            else:
                self.change_state(State.INVENTORY_FETCH)
            return
        assert msg_type == "drop-progress"
        if drop is not None:
            drop_text = (
                f"{drop.name} ({drop.campaign.game}, "
                f"{message['data']['current_progress_min']}/"
                f"{message['data']['required_progress_min']})"
            )
        else:
            drop_text = "<Unknown>"
        logger.log(CALL, f"Drop update from websocket: {drop_text}")
        if drop is not None and drop.can_earn(self.watching_channel.get_with_default(None)):
            drop.update_minutes(message["data"]["current_progress_min"])

    @task_wrapper
    async def process_notifications(self, user_id: int, message: "JsonType"):
        if message["type"] == "create-notification":
            data: "JsonType" = message["data"]["notification"]
            if data["type"] in (
                "user_drop_reward_reminder_notification",
                "quests_viewer_reward_campaign_earned_emote",
            ):
                self.change_state(State.INVENTORY_FETCH)
                await self.gql_request(
                    GQL_QUERIES["NotificationsDelete"].with_variables(
                        {"input": {"id": data["id"]}}
                    )
                )

    async def get_auth(self) -> _AuthState:
        await self._auth_state.validate()
        return self._auth_state

    @asynccontextmanager
    async def request(
        self, method: str, url: URL | str, *, invalidate_after: datetime | None = None, **kwargs
    ) -> abc.AsyncIterator[aiohttp.ClientResponse]:
        session = await self.get_session()
        method = method.upper()
        if self.settings.proxy and "proxy" not in kwargs:
            kwargs["proxy"] = self.settings.proxy
        if logger.isEnabledFor(logging.DEBUG):
            logger.debug("Request: %s %s", method, _log_url(url))
        session_timeout = timedelta(seconds=session.timeout.total or 0)
        backoff = ExponentialBackoff(maximum=3*60)
        for delay in backoff:
            if self.gui.close_requested:
                raise ExitRequest()
            elif (
                invalidate_after is not None
                and datetime.now(timezone.utc) >= (invalidate_after - session_timeout)
            ):
                raise RequestInvalid()
            try:
                response: aiohttp.ClientResponse | None = None
                response = await self.gui.coro_unless_closed(
                    session.request(method, url, **kwargs)
                )
                assert response is not None
                if logger.isEnabledFor(logging.DEBUG):
                    logger.debug("Response: %s %s", response.status, _log_url(response.url))
                if response.status < 500:
                    await self.gui.coro_unless_closed(response.read())
                    yield response
                    return
                self.print(_("error", "site_down").format(seconds=round(delay)))
            except aiohttp.ClientConnectorCertificateError:
                raise
            except (
                aiohttp.ClientConnectionError, asyncio.TimeoutError, aiohttp.ClientPayloadError
            ):
                if backoff.steps > 1:
                    # just so that quick retries that sometimes happen, aren't shown
                    self.print(
                        _("error", "no_connection").format(seconds=round(delay), url=_log_url(url))
                    )
            except aiohttp.ClientError as exc:
                error = type(exc).__name__
                if isinstance(exc, aiohttp.ClientResponseError):
                    error = f"{error}, HTTP {exc.status}"
                raise RequestException(f"{method} {_log_url(url)} failed ({error})") from None
            finally:
                if response is not None:
                    response.release()
            with suppress(asyncio.TimeoutError):
                await asyncio.wait_for(self.gui.wait_until_closed(), timeout=delay)

    @overload
    async def gql_request(self, ops: "GQLPersistedQuery" | "GQLQuery") -> "JsonType":
        ...

    @overload
    async def gql_request(self, ops: list["GQLPersistedQuery"]) -> list["JsonType"]:
        ...

    async def gql_request(
        self, ops: "GQLPersistedQuery" | "GQLQuery" | list["GQLPersistedQuery"]
    ) -> "JsonType" | list["JsonType"]:
        def operation_names() -> list[str]:
            operations = ops if isinstance(ops, list) else [ops]
            return [op.get("operationName", "unpersisted query") for op in operations]

        if gql_logger.isEnabledFor(logging.DEBUG):
            gql_logger.debug("GQL Request: %s", operation_names())
        backoff = ExponentialBackoff(maximum=60)
        single_retry: bool = True
        campaign_details = set(operation_names()) == {GQL_QUERIES["CampaignDetails"]["operationName"]}
        for delay in backoff:
            async with self._qgl_limiter:
                auth_state = await self.get_auth()
                async with self.request(
                    "POST",
                    "https://gql.twitch.tv/gql",
                    json=ops,
                    headers=auth_state.headers(user_agent=self._client_type.USER_AGENT, gql=True),
                ) as response:
                    response_json: "JsonType" | list["JsonType"] = await response.json()
            orig_response = response_json
            if isinstance(response_json, list):
                response_list = response_json
            else:
                response_list = [response_json]
            if gql_logger.isEnabledFor(logging.DEBUG):
                gql_logger.debug(
                    "GQL Response: %s (%s with errors)", operation_names(),
                    sum(
                        isinstance(result, dict) and ("errors" in result or "error" in result)
                        for result in response_list
                    ),
                )
            force_retry: bool = False
            for response_json in response_list:
                if campaign_details:
                    if not isinstance(response_json, dict):
                        continue
                    if "errors" in response_json and (
                        not isinstance(errors := response_json["errors"], list) or not errors
                        or any(
                            not isinstance(error, dict) or not isinstance(error.get("message"), str)
                            for error in errors
                        )
                    ):
                        continue
                if "errors" in response_json:
                    for error_dict in response_json["errors"]:
                        if "message" in error_dict:
                            if (
                                single_retry
                                and error_dict["message"] in (
                                    "service error",
                                    "PersistedQueryNotFound",
                                )
                            ):
                                logger.error(
                                    "Retrying a %s for %s", error_dict["message"], operation_names()
                                )
                                single_retry = False
                                if delay < 5:
                                    delay = 5
                                force_retry = True
                                break
                            elif error_dict["message"] == "server error":
                                if campaign_details:
                                    break
                                data_dict: "JsonType" = response_json["data"]
                                path: list[str] = error_dict.get("path", [])
                                for key in path[:-1]:
                                    data_dict = data_dict[key]
                                data_dict[path[-1]] = None
                                break
                            elif (
                                error_dict["message"] in (
                                    "service timeout",
                                    "request cancelled",
                                    "service unavailable",
                                    "context deadline exceeded",
                                )
                            ):
                                force_retry = True
                                break
                    else:
                        raise GQLException(f"Twitch returned GraphQL errors for {operation_names()}")
                elif "error" in response_json:
                    raise GQLException(f"Twitch returned a GraphQL error for {operation_names()}")
                if force_retry:
                    break
            else:
                return orig_response
            await self.gui.coro_unless_closed(asyncio.sleep(delay))
        raise RuntimeError("Retry loop was broken")

    def on_channel_update(
        self, channel, stream_before, stream_after
    ):
        """
        Called by a Channel when its status is updated (ONLINE/OFFLINE or title/tags change).
        """
        if stream_before is None:
            if stream_after is not None:
                # Channel going ONLINE
                if self.should_switch(channel):
                    # we can watch the channel, and we should
                    self.print(_("status", "goes_online").format(channel=channel.name))
                    self.watch(channel)
                else:
                    logger.info(f"{channel.name} goes ONLINE")
            else:
                # Channel was OFFLINE and stays that way
                logger.log(CALL, f"{channel.name} stays OFFLINE")
        else:
            watching_channel = self.watching_channel.get_with_default(None)
            # check if the watching channel was the one updated
            if watching_channel is not None and watching_channel == channel:
                # it was the watching channel
                if not self.can_watch(channel):
                    # we can't watch it anymore
                    if stream_after is None:
                        # Channel going OFFLINE
                        self.print(_("status", "goes_offline").format(channel=channel.name))
                    else:
                        # Channel stays ONLINE, but we can't watch it anymore
                        logger.info(
                            f"{channel.name} status has been updated, switching... "
                            f"(🎁: {stream_before.drops_enabled and '✔' or '❌'} -> "
                            f"{stream_after.drops_enabled and '✔' or '❌'})"
                        )
                    self.change_state(State.CHANNEL_SWITCH)
                else:
                    # Channel stays ONLINE, and we can still watch it - no change
                    pass
            # it wasn't the watching channel
            elif stream_after is None:
                logger.info(f"{channel.name} goes OFFLINE")
            else:
                # Channel stays ONLINE, but has been updated
                logger.info(
                    f"{channel.name} status has been updated "
                    f"(🎁: {stream_before.drops_enabled and '✔' or '❌'} -> "
                    f"{stream_after.drops_enabled and '✔' or '❌'})"
                )
                if self.should_switch(channel):
                    self.watch(channel)
    
        # Always refresh the channel’s line in the list (no-op in headless)
        channel.display()

    def _merge_data(self, primary_data: "JsonType", secondary_data: "JsonType") -> "JsonType":
        merged = {}
        for key in set(chain(primary_data.keys(), secondary_data.keys())):
            in_primary = key in primary_data
            if in_primary and key in secondary_data:
                vp = primary_data[key]
                vs = secondary_data[key]
                if not isinstance(vp, type(vs)) or not isinstance(vs, type(vp)):
                    raise MinerException("Inconsistent merge data")
                if isinstance(vp, dict):
                    merged[key] = self._merge_data(vp, vs)
                else:
                    merged[key] = vp
            elif in_primary:
                merged[key] = primary_data[key]
            else:
                merged[key] = secondary_data[key]
        return merged

    async def fetch_campaigns(
        self, campaigns_chunk: list[tuple[str, "JsonType"]]
    ) -> dict[str, "JsonType"]:
        campaign_ids: dict[str, "JsonType"] = dict(campaigns_chunk)
        auth_state = await self.get_auth()
        response_list: list["JsonType"] = await self.gql_request(
            [
                GQL_QUERIES["CampaignDetails"].with_variables(
                    {"channelLogin": str(auth_state.user_id), "dropID": cid}
                )
                for cid in campaign_ids
            ]
        )
        if not isinstance(response_list, list):
            response_list = [response_list]
        fetched_data: dict[str, "JsonType"] = {}
        for response_json in response_list:
            try:
                campaign = response_json["data"]["user"]["dropCampaign"]
            except (KeyError, TypeError):
                continue
            if (
                not isinstance(campaign, dict)
                or response_json.get("errors", []) != []
                or "error" in response_json
            ):
                continue
            cid = campaign.get("id")
            if not isinstance(cid, str) or cid not in campaign_ids:
                continue
            try:
                combined = self._merge_data(campaign_ids[cid], campaign)
            except MinerException:
                continue
            if isinstance(combined.get("game"), dict) and isinstance(combined.get("timeBasedDrops"), list):
                fetched_data[cid] = combined
        return fetched_data

    async def fetch_inventory(self) -> None:
        status_update = self.gui.status.update
        status_update(_("gui", "status", "fetching_inventory"))
        response = await self.gql_request(GQL_QUERIES["Inventory"])
        inventory: "JsonType" = response["data"]["currentUser"]["inventory"]
        ongoing_campaigns: list["JsonType"] = inventory["dropCampaignsInProgress"] or []
        claimed_benefits: dict[str, datetime] = {
            b["id"]: timestamp(b["lastAwardedAt"]) for b in inventory["gameEventDrops"]
        }
        inventory_data: dict[str, "JsonType"] = {c["id"]: c for c in ongoing_campaigns}
        response = await self.gql_request(GQL_QUERIES["Campaigns"])
        available_list: list["JsonType"] = response["data"]["currentUser"]["dropCampaigns"] or []
        applicable_statuses = ("ACTIVE", "UPCOMING")
        available_campaigns: dict[str, "JsonType"] = {
            c["id"]: c
            for c in available_list
            if c["status"] in applicable_statuses
        }
        status_update(_("gui", "status", "fetching_campaigns"))
        fetch_campaigns_tasks: list[asyncio.Task[Any]] = [
            asyncio.create_task(self.fetch_campaigns(campaigns_chunk))
            for campaigns_chunk in chunk(available_campaigns.items(), 20)
        ]
        try:
            for coro in asyncio.as_completed(fetch_campaigns_tasks):
                chunk_campaigns_data = await coro
                inventory_data = self._merge_data(inventory_data, chunk_campaigns_data)
        except Exception:
            for task in fetch_campaigns_tasks:
                task.cancel()
            raise
        # filter out invalid campaigns
        for campaign_id in list(inventory_data.keys()):
            if inventory_data[campaign_id]["game"] is None:
                del inventory_data[campaign_id]
                
        if self.settings.dump:
            with open(DUMP_PATH, 'a', encoding="utf8") as file:
                dump_data: "JsonType" = deepcopy(inventory_data)
                for campaign_data in dump_data.values():
                    if (
                        campaign_data["allow"]
                        and campaign_data["allow"].get("isEnabled", True)
                        and campaign_data["allow"]["channels"]
                    ):
                        campaign_data["allow"]["channels"] = (
                            f"{len(campaign_data['allow']['channels'])} channels"
                        )
                    for drop_data in campaign_data["timeBasedDrops"]:
                        if "self" in drop_data and drop_data["self"]["dropInstanceID"]:
                            drop_data["self"]["dropInstanceID"] = "..."
                json.dump(dump_data, file, indent=4, sort_keys=True)
                file.write("\n\n")
                json.dump(inventory["gameEventDrops"], file, indent=4, sort_keys=True, default=str)

        campaigns: list[DropsCampaign] = [
            DropsCampaign(self, campaign_data, claimed_benefits)
            for campaign_data in inventory_data.values()
        ]
        campaigns.sort(key=lambda c: c.active, reverse=True)
        campaigns.sort(key=lambda c: c.upcoming and c.starts_at or c.ends_at)
        campaigns.sort(key=lambda c: c.eligible, reverse=True)

        self._drops.clear()
        self.gui.inv.clear()
        self.inventory.clear()
        self._mnt_triggers.clear()
        switch_triggers: set[datetime] = set()
        next_hour = datetime.now(timezone.utc) + timedelta(hours=1)
        for campaign in campaigns:
            self._drops.update({drop.id: drop for drop in campaign.drops})
            if campaign.can_earn_within(next_hour):
                switch_triggers.update(campaign.time_triggers)
            self.inventory.append(campaign)
        status_update(
            _("gui", "status", "adding_campaigns").format(counter=f"(0/{len(campaigns)})")
        )
        add_campaign_tasks: list[asyncio.Task[None]] = [
            asyncio.create_task(self.gui.inv.add_campaign(campaign))
            for campaign in campaigns
        ]
        try:
            for i, coro in enumerate(asyncio.as_completed(add_campaign_tasks), start=1):
                await coro
                status_update(
                    _("gui", "status", "adding_campaigns").format(
                        counter=f"({i}/{len(campaigns)})"
                    )
                )
                if self.gui.close_requested:
                    raise ExitRequest()
        except Exception:
            for task in add_campaign_tasks:
                task.cancel()
            raise
        self._mnt_triggers.extend(sorted(switch_triggers))
        now = datetime.now(timezone.utc)
        while self._mnt_triggers and self._mnt_triggers[0] <= now:
            self._mnt_triggers.popleft()
        if self._mnt_task is not None and not self._mnt_task.done():
            self._mnt_task.cancel()
        self._mnt_task = asyncio.create_task(self._maintenance_task())

    def get_active_campaign(self, channel: Channel | None = None) -> "DropsCampaign" | None:
        if not self.wanted_games:
            return None
        watching_channel = self.watching_channel.get_with_default(channel)
        if watching_channel is None:
            # if we aren't watching anything, we can't earn any drops
            return None
        campaigns: list["DropsCampaign"] = []
        for campaign in self.inventory:
            if campaign.can_earn(watching_channel):
                campaigns.append(campaign)
        if campaigns:
            campaigns.sort(key=lambda c: c.remaining_minutes)
            return campaigns[0]
        return None

    async def get_live_streams(
        self, game: "Game", *, limit: int = 20, drops_enabled: bool = True
    ) -> list[Channel]:
        filters: list[str] = []
        if drops_enabled:
            filters.append("DROPS_ENABLED")
        try:
            response = await self.gql_request(
                GQL_QUERIES["GameDirectory"].with_variables({
                    "limit": limit,
                    "slug": game.slug,
                    "options": {
                        "includeRestricted": ["SUB_ONLY_LIVE"],
                        "systemFilters": filters,
                    },
                })
            )
        except GQLException as exc:
            raise MinerException(f"Game: {game.slug}") from exc
        if "game" in response["data"]:
            return [
                Channel.from_directory(
                    self, stream_channel_data["node"], drops_enabled=drops_enabled
                )
                for stream_channel_data in response["data"]["game"]["streams"]["edges"]
                if stream_channel_data["node"]["broadcaster"] is not None
            ]
        return []

    async def bulk_check_online(self, channels: abc.Iterable[Channel]):
        acl_streams_map: dict[int, "JsonType"] = {}
        stream_gql_ops: list["GQLPersistedQuery"] = [channel.stream_gql for channel in channels]
        if not stream_gql_ops:
            return
        stream_gql_tasks: list[asyncio.Task[list["JsonType"]]] = [
            asyncio.create_task(self.gql_request(stream_gql_chunk))
            for stream_gql_chunk in chunk(stream_gql_ops, 20)
        ]
        try:
            for coro in asyncio.as_completed(stream_gql_tasks):
                response_list: list["JsonType"] = await coro
                for response_json in response_list:
                    channel_data: "JsonType" = response_json["data"]["user"]
                    if channel_data is not None:
                        acl_streams_map[int(channel_data["id"])] = channel_data
        except Exception:
            for task in stream_gql_tasks:
                task.cancel()
            raise
#        acl_available_drops_map: dict[int, list["JsonType"]] = {}
#        available_gql_ops: list["GQLPersistedQuery"] = [
#            GQL_QUERIES["AvailableDrops"].with_variables({"channelID": str(channel_id)})
#            for channel_id, channel_data in acl_streams_map.items()
#            if channel_data["stream"] is not None
#        ]
#        available_gql_tasks: list[asyncio.Task[list["JsonType"]]] = [
#            asyncio.create_task(self.gql_request(available_gql_chunk))
#            for available_gql_chunk in chunk(available_gql_ops, 20)
#        ]
#        try:
#            for coro in asyncio.as_completed(available_gql_tasks):
#                response_list = await coro
#                for response_json in response_list:
#                    available_info: "JsonType" = response_json["data"]["channel"]
#                    acl_available_drops_map[int(available_info["id"])] = (
#                        available_info["viewerDropCampaigns"] or []
#                    )
#        except Exception:
#            for task in available_gql_tasks:
#                task.cancel()
#            raise
        for channel in channels:
            channel_id = channel.id
            if channel_id not in acl_streams_map:
                continue
            channel_data = acl_streams_map[channel_id]
            if channel_data["stream"] is None:
                continue
#            available_drops: list["JsonType"] = acl_available_drops_map[channel_id]
#            channel.external_update(channel_data, available_drops)
            channel.external_update(channel_data, [])
