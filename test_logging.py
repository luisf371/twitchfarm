import logging
import os
from contextlib import asynccontextmanager, nullcontext
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import traceback
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, Mock, patch
from uuid import uuid4

import aiohttp
from yarl import URL

from channel import Stream
from constants import GQL_QUERIES, GQLQuery
from exceptions import GQLException, MinerException, RequestException
from twitch import Twitch
from web import server
from websocket import Websocket


SIGNED_URL = "https://user-secret:password-secret@example.test/watch?sig=url-secret#fragment-secret"
ROOT = Path(__file__).resolve().parent


class LoggingTests(unittest.IsolatedAsyncioTestCase):
    async def test_http_debug_logs_include_endpoint_and_status(self):
        async def await_request(request):
            return await request

        response = SimpleNamespace(
            url=URL(SIGNED_URL), status=200, read=AsyncMock(), release=Mock(),
            headers={"Set-Cookie": "cookie-secret"},
        )
        session = SimpleNamespace(timeout=SimpleNamespace(total=5), request=AsyncMock(return_value=response))
        miner = SimpleNamespace(
            get_session=AsyncMock(return_value=session), settings=SimpleNamespace(proxy=None),
            gui=SimpleNamespace(close_requested=False, coro_unless_closed=await_request),
        )
        headers = {"Authorization": "OAuth header-secret"}
        with self.assertLogs("TwitchDrops", logging.DEBUG) as captured:
            async with Twitch.request(miner, "get", SIGNED_URL, headers=headers) as actual:
                self.assertIs(actual, response)

        session.request.assert_awaited_once_with("GET", SIGNED_URL, headers=headers)
        output = "\n".join(captured.output)
        self.assertIn("GET https://example.test/watch", output)
        self.assertIn("200", output)
        self.assertNotIn("-secret", output)

    async def test_http_retry_and_error_omit_secret_url_and_headers(self):
        async def await_request(request):
            return await request

        url = URL(SIGNED_URL)
        error = aiohttp.ClientResponseError(
            aiohttp.RequestInfo(url, "GET", {}, url), (),
            status=403, message="server-secret", headers={"Set-Cookie": "cookie-secret"},
        )
        session = SimpleNamespace(
            timeout=SimpleNamespace(total=5),
            request=AsyncMock(side_effect=[aiohttp.ClientConnectionError()] * 2 + [error]),
        )
        miner = SimpleNamespace(
            get_session=AsyncMock(return_value=session), settings=SimpleNamespace(proxy=None),
            gui=SimpleNamespace(
                close_requested=False, coro_unless_closed=await_request, wait_until_closed=AsyncMock(),
            ),
            print=Mock(),
        )
        with self.assertRaises(RequestException) as captured:
            async with Twitch.request(miner, "get", SIGNED_URL):
                self.fail("The failed request should not yield a response")

        error_text = "".join(traceback.format_exception(captured.exception))
        self.assertIn("HTTP 403", error_text)
        self.assertNotIn("-secret", error_text)
        miner.print.assert_called_once()
        retry_message = miner.print.call_args.args[0]
        self.assertIn("https://example.test/watch", retry_message)
        self.assertNotIn("-secret", retry_message)

    async def test_gql_debug_and_failure_logs_omit_secrets(self):
        @asynccontextmanager
        async def request(*args, **kwargs):
            yield SimpleNamespace(json=AsyncMock(return_value={
                "errors": [{"message": "upstream-secret"}],
                "data": {"streamPlaybackAccessToken": {"value": "gql-token-secret"}},
            }))

        auth = SimpleNamespace(headers=Mock(return_value={}))
        miner = SimpleNamespace(
            _qgl_limiter=nullcontext(), _client_type=SimpleNamespace(USER_AGENT="test"),
            get_auth=AsyncMock(return_value=auth), request=request,
        )
        persisted = GQL_QUERIES["PlaybackAccessToken"].with_variables({"login": "variable-secret"})
        for operation, name in (
            (persisted, persisted["operationName"]),
            (GQLQuery("query-secret", "variables-secret"), "unpersisted query"),
        ):
            with self.subTest(operation=name):
                with self.assertLogs("TwitchDrops.gql", logging.DEBUG) as captured:
                    with self.assertRaises(GQLException) as error:
                        await Twitch.gql_request(miner, operation)

                output = "\n".join(captured.output)
                self.assertIn(name, output)
                self.assertNotIn("-secret", output)
                self.assertNotIn("upstream-secret", str(error.exception))

    async def test_websocket_logs_omit_auth_and_unknown_payload(self):
        ws = SimpleNamespace(
            send_json=AsyncMock(),
            receive=AsyncMock(side_effect=[
                aiohttp.WSMessage(aiohttp.WSMsgType.TEXT, '{"type":"unexpected-secret"}', None),
                TimeoutError(),
            ]),
        )
        miner = SimpleNamespace(gui=SimpleNamespace(websockets=Mock()))
        socket = Websocket(SimpleNamespace(_twitch=miner), 0)
        socket._ws.set(ws)
        message = {"type": "LISTEN", "data": {"auth_token": "ws-secret", "topics": ["test"]}}
        with self.assertLogs("TwitchDrops.websocket", logging.DEBUG) as captured:
            await socket.send(message)
            await socket._handle_recv()

        self.assertEqual(ws.send_json.await_args.args[0]["data"]["auth_token"], "ws-secret")
        output = "\n".join(captured.output)
        self.assertIn("LISTEN", output)
        self.assertIn("unknown payload", output)
        self.assertNotIn("-secret", output)

    async def test_invalid_stream_playlist_omits_raw_body(self):
        @asynccontextmanager
        async def request(*args):
            yield SimpleNamespace(text=AsyncMock(return_value="#EXTM3U\nhttps://[playlist-secret"))

        miner = SimpleNamespace(
            gql_request=AsyncMock(return_value={"data": {"streamPlaybackAccessToken": {
                "value": "token", "signature": "signature",
            }}}),
            request=request, print=Mock(),
        )
        stream = Stream(SimpleNamespace(_login="testchannel", _twitch=miner), id=1, game=None, viewers=1, title="")
        with self.assertRaisesRegex(MinerException, "Invalid stream quality playlist.*testchannel"):
            await stream.get_stream_url()
        miner.print.assert_not_called()


class LogFileTests(unittest.TestCase):
    def setUp(self):
        self.state = Path(tempfile.gettempdir()).resolve() / f"twitchfarm-logging-{uuid4().hex}"
        self.state.mkdir()
        self.addCleanup(shutil.rmtree, self.state)

    def run_miner(self, count, **env):
        launcher = """
import logging
import runpy
import sys
from types import SimpleNamespace
from twitch import Twitch

sys.modules['truststore'] = SimpleNamespace(inject_into_ssl=lambda: None)
count = int(sys.argv[1])

async def run(self):
    logger = logging.getLogger('TwitchDrops')
    for index in range(count):
        logger.error('rotation-test-%s %s', index, 'a' * (600 * 1024))

Twitch.run = run
sys.argv = ['main.py', '--log']
runpy.run_path('main.py', run_name='__main__')
"""
        child_env = dict(os.environ)
        child_env.pop("TWITCH_MINER_LOG_MAX_MB", None)
        child_env |= {
            "TWITCH_MINER_STATE_DIR": str(self.state), "TWITCH_MINER_CACHE_DIR": str(self.state / "cache"),
        } | env
        return subprocess.run(
            [sys.executable, "-B", "-c", launcher, str(count)], cwd=ROOT,
            env=child_env, capture_output=True, text=True, encoding="utf-8",
        )

    def test_cli_rotates_existing_log_and_keeps_two_backups(self):
        log = self.state / "log.txt"
        old_log = "old miner log\n" + "x" * (10 * 1024**2)
        log.write_text(old_log, encoding="utf-8")
        result = self.run_miner(1)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.state / "log.txt.1").read_text(encoding="utf-8"), old_log)
        self.assertIn("rotation-test-0", log.read_text(encoding="utf-8"))

        result = self.run_miner(4, TWITCH_MINER_LOG_MAX_MB="1")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(
            sorted(path.name for path in self.state.glob("log.txt*")), ["log.txt", "log.txt.1", "log.txt.2"],
        )
        self.assertIn("rotation-test-3", log.read_text(encoding="utf-8"))
        self.assertIn("rotation-test-1", (self.state / "log.txt.2").read_text(encoding="utf-8"))

    def test_cli_rejects_invalid_log_size(self):
        for invalid in ("0", "1025", "1.5"):
            with self.subTest(invalid=invalid):
                result = self.run_miner(0, TWITCH_MINER_LOG_MAX_MB=invalid)
                self.assertEqual(result.returncode, 2, result.stderr)
                self.assertIn("TWITCH_MINER_LOG_MAX_MB must be an integer from 1 to 1024", result.stderr)
        self.assertFalse((self.state / "log.txt").exists())

    def test_console_prefers_active_log_then_legacy_path(self):
        active = self.state / "log.txt"
        legacy = self.state / "miner.log"
        active.touch()
        legacy.touch()
        with patch.object(server, "LOG_PATH", active), patch.object(server, "ALT_LOG_PATH", legacy):
            self.assertEqual(server.log_path(), active)
            active.unlink()
            self.assertEqual(server.log_path(), legacy)


if __name__ == "__main__":
    unittest.main()
