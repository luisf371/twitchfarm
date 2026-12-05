import argparse
import asyncio
import json
from pathlib import Path
import shutil
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, Mock, patch
from uuid import uuid4

import aiohttp

import constants
import settings
from utils import json_save
from web import server

with patch.object(constants, "IS_PACKAGED", True):
    import twitch


class ControlTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        directory = Path(tempfile.gettempdir(), f"twitchfarm-test-{uuid4().hex}")
        directory.mkdir()
        self.addCleanup(shutil.rmtree, directory)
        self.paths = {key: directory / key for key in (
            "SETTINGS_PATH", "MINER_OVERRIDES_PATH", "MINER_CONTROL_PATH",
            "MINER_STATUS_PATH", "LOGIN_TOKEN_PATH",
        )}
        for module in (settings, server, twitch):
            for key, path in self.paths.items():
                if hasattr(module, key):
                    self.enterContext(patch.object(module, key, path))
        server.FILE_LOCKS.clear()

    async def post(self, handler, body=None):
        request = SimpleNamespace(can_read_body=body is not None, json=AsyncMock(return_value=body))
        try:
            response = await handler(request)
        except server.web.HTTPException as response:
            return response.status, response.text
        return response.status, json.loads(response.text)

    def miner(self):
        return twitch.Twitch(settings.Settings(argparse.Namespace(dump=False)))

    async def status(self):
        response = await server.handle_miner_status(None)
        return json.loads(response.text)

    async def test_default_on_respects_saved_off(self):
        response = await server.handle_settings_get(None)
        self.assertIs(json.loads(response.text)["mine_all"], True)
        self.assertIs(self.miner().settings.mine_all, True)
        json_save(self.paths["MINER_OVERRIDES_PATH"], {"mine_all": False})
        self.assertIs(self.miner().settings.mine_all, False)

    async def test_starting_miner_does_not_require_reload(self):
        json_save(self.paths["MINER_OVERRIDES_PATH"], {"mine_all": False})
        self.assertFalse((await self.status())["reload_required"])
        self.miner()._report_status("starting")
        self.assertFalse((await self.status())["reload_required"])

    async def test_disjoint_saves_and_same_field_conflict(self):
        code, _ = await self.post(server.handle_settings_post, {
            "priority": ["Game"], "base": {"priority": [], "exclude": []},
        })
        self.assertEqual(code, 200)
        _, body = await self.post(server.handle_settings_post, {
            "enable_badges_emotes": True, "base": {"enable_badges_emotes": False},
        })
        self.assertEqual(body["priority"], ["Game"])
        code, body = await self.post(server.handle_settings_post, {
            "exclude": ["Game"], "base": {"priority": [], "exclude": []},
        })
        self.assertEqual(code, 409)
        self.assertEqual(body["exclude"], [])

    async def test_miner_save_preserves_web_edits_until_reload(self):
        miner = self.miner()
        original = miner.settings.fingerprint()
        miner.settings.connection_quality = 2
        code, _ = await self.post(server.handle_settings_post, {"priority": ["Game"]})
        self.assertEqual(code, 200)
        miner.settings.save()
        self.assertEqual(server.load_settings()["priority"], ["Game"])
        self.assertEqual(miner.settings.fingerprint(), original)
        miner.settings.reload()
        self.assertEqual(miner.settings.priority, ["Game"])

    async def test_restart_acknowledged_only_after_new_boot_applies_snapshot(self):
        miner = self.miner()
        miner._report_status("running")
        _, body = await self.post(server.handle_miner_restart)
        request_id = body["id"]
        self.assertEqual((await self.status())["pending_id"], request_id)
        with patch.object(twitch, "MINER_CONTROL_POLL_INTERVAL", 0):
            await miner._control_poll_loop()
        miner._report_status("stopped")
        self.assertEqual((await self.status())["pending_id"], request_id)
        replacement = self.miner()
        code, _ = await self.post(server.handle_settings_post, {
            "mine_all": False, "base": {"mine_all": True},
        })
        self.assertEqual(code, 200)

        async def reach_channel_selection():
            self.assertIs(replacement.settings.mine_all, False)
            self.assertEqual((await self.status())["pending_id"], request_id)
            await self.post(server.handle_settings_post, {
                "mine_all": True, "base": {"mine_all": False},
            })
            replacement._settings_applied()

        with patch.object(replacement, "_run", side_effect=reach_channel_selection):
            await replacement.run()
        result = await self.status()
        self.assertIsNone(result["pending_id"])
        self.assertEqual(result["applied_id"], request_id)
        self.assertTrue(result["reload_required"])
        code, _ = await self.post(server.handle_miner_restart, {"retry_id": request_id})
        self.assertEqual(code, 409)

    async def test_retry_must_match_outstanding_action(self):
        _, body = await self.post(server.handle_miner_reload)
        request_id = body["id"]
        code, _ = await self.post(server.handle_miner_restart, {"retry_id": "other"})
        self.assertEqual(code, 409)
        self.assertEqual((await self.status())["pending_id"], request_id)
        code, body = await self.post(server.handle_miner_restart, {"retry_id": request_id})
        self.assertEqual(code, 202)
        self.assertNotEqual(body["id"], request_id)

    async def test_restart_queued_for_previous_boot_only_reloads_new_process(self):
        previous = self.miner()
        previous._report_status("running")
        _, request = await self.post(server.handle_miner_restart)
        replacement = self.miner()
        replacement._report_status("starting")
        with patch.object(twitch, "MINER_CONTROL_POLL_INTERVAL", 0):
            await replacement._control_poll_loop()
        with self.assertRaises(twitch.ReloadRequest):
            replacement._raise_pending_control_action()
        self.assertEqual(replacement._applying_id, request["id"])

    async def test_reload_applies_settings_through_main_loop(self):
        miner = self.miner()
        selected = asyncio.Event()
        applied_values = []
        report = miner._report_status

        def record(state):
            report(state)
            if state == "running":
                applied_values.append(miner.settings.mine_all)
                selected.set()

        async def check():
            with (
                patch.object(twitch, "MINER_CONTROL_POLL_INTERVAL", 0.01),
                patch.object(twitch, "update_current_drop"),
                patch.object(miner, "get_auth", new=AsyncMock(return_value=SimpleNamespace(user_id=1))),
                patch.object(miner, "fetch_inventory", new=AsyncMock()),
                patch.object(miner, "_report_status", side_effect=record),
            ):
                task = asyncio.create_task(miner.run())
                try:
                    await asyncio.wait_for(selected.wait(), 2)
                    selected.clear()
                    code, _ = await self.post(server.handle_settings_post, {
                        "mine_all": False, "base": {"mine_all": True},
                    })
                    self.assertEqual(code, 200)
                    self.assertTrue((await self.status())["reload_required"])
                    _, body = await self.post(server.handle_miner_reload)
                    await asyncio.wait_for(selected.wait(), 2)
                    status = await self.status()
                    self.assertEqual(status["applied_id"], body["id"])
                    self.assertFalse(status["reload_required"])
                    self.assertEqual(applied_values, [True, False])
                finally:
                    miner.close()
                    await asyncio.wait_for(task, 2)
                    await miner.shutdown()

        miner.websocket = SimpleNamespace(start=AsyncMock(), stop=AsyncMock(), add_topics=lambda _: None)
        await check()

    async def test_close_interrupts_browser_login(self):
        miner = self.miner()
        task = asyncio.create_task(miner._auth_state._browser_login())
        await asyncio.sleep(0)
        miner.close()
        with self.assertRaises(twitch.ExitRequest):
            await asyncio.wait_for(task, timeout=1)

    async def test_close_interrupts_request_backoff(self):
        miner = self.miner()
        failed = asyncio.Event()

        async def unavailable(*args, **kwargs):
            failed.set()
            raise aiohttp.ClientConnectionError()

        async def check():
            async with miner.request("GET", "https://twitch.invalid/"):
                self.fail("The failed request unexpectedly returned a response.")

        session = SimpleNamespace(timeout=SimpleNamespace(total=10), request=unavailable)
        with patch.object(miner, "get_session", new=AsyncMock(return_value=session)):
            task = asyncio.create_task(check())
            await asyncio.wait_for(failed.wait(), 1)
            miner.close()
            with self.assertRaises(twitch.ExitRequest):
                await asyncio.wait_for(task, 1)

    async def test_close_releases_response_with_stalled_body(self):
        miner = self.miner()
        reading = asyncio.Event()

        async def read():
            reading.set()
            await asyncio.Future()

        response = SimpleNamespace(status=200, read=read, release=Mock())
        session = SimpleNamespace(timeout=SimpleNamespace(total=60), request=AsyncMock(return_value=response))

        async def check():
            async with miner.request("GET", "https://twitch.invalid/"):
                self.fail("The stalled body unexpectedly completed.")

        with patch.object(miner, "get_session", new=AsyncMock(return_value=session)):
            task = asyncio.create_task(check())
            await asyncio.wait_for(reading.wait(), 1)
            miner.close()
            with self.assertRaises(twitch.ExitRequest):
                await asyncio.wait_for(task, 1)
        response.release.assert_called_once()
