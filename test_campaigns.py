from contextlib import asynccontextmanager
import json
from pathlib import Path
from tempfile import gettempdir
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch
from uuid import uuid4

from aiohttp import web
from twitch import Twitch
from web import server


def campaign(campaign_id, game):
    return {
        "id": campaign_id,
        "game": {"id": "123", "displayName": game, "boxArtURL": "https://twitch.tv/art.jpg"},
        "name": game,
        "status": "ACTIVE",
        "startAt": "2020-01-01T00:00:00Z",
        "endAt": "2099-01-01T00:00:00Z",
        "self": {"isAccountConnected": True},
        "accountLinkURL": "",
        "allow": {"channels": []},
        "timeBasedDrops": [],
    }


def catalog(*campaign_ids):
    summaries = [{"id": campaign_id, "status": "ACTIVE"} for campaign_id in campaign_ids]
    return {"data": {"currentUser": {"dropCampaigns": summaries}}}


def detail(data):
    return {"data": {"user": {"dropCampaign": data}}}


def gql_error(message, path=None):
    error = {"message": message}
    if path is not None:
        error["path"] = path
    return {**detail(None), "errors": [error]}


class CampaignRefreshTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.cache_path = Path(gettempdir(), f"twitchfarm-campaign-test-{uuid4().hex}.json")
        self.addCleanup(self.cache_path.unlink, missing_ok=True)
        self.enterContext(patch.multiple(
            server,
            WEB_CACHE_PATH=self.cache_path,
            COOKIES_PATH=self.cache_path.with_suffix(".jar"),
            get_auth_context=AsyncMock(return_value=server.AuthContext("token", "42", "viewer", "", None, "")),
        ))
        self.cache_path.write_text(json.dumps({
            "refreshed_at": "2026-01-01T00:00:00Z",
            "campaigns": [{"id": "old"}],
            "games": [{"name": "Alpha"}, {"name": "Hidden"}, {"name": "Zulu"}],
            "normal_order": ["Alpha", "Hidden", "Zulu"],
        }), encoding="utf8")

    async def run_refresh(self, listing, numeric, fallback):
        sent = []

        async def gql(_session, ops, _headers):
            if not isinstance(ops, list):
                return listing
            login = ops[0]["variables"]["channelLogin"]
            ids = [op["variables"]["dropID"] for op in ops]
            sent.append((login, ids))
            rows = numeric if login == "42" else fallback
            if isinstance(rows, Exception):
                raise rows
            if isinstance(rows, dict):
                return [rows[campaign_id] for campaign_id in ids]
            return rows

        job = server.RefreshJob("token", "running", "", "2026-01-01T00:00:00Z")
        with patch.object(server, "gql_request", gql):
            await server.run_drops_refresh(web.Application(), job)
        return job, sent

    async def test_refresh_retries_only_missing_details(self):
        alpha = detail(campaign("a", "Alpha"))
        for numeric in (
            {"a": alpha, "b": detail(None)},
            {"a": alpha, "b": detail(campaign("wrong", "Wrong game"))},
            {"a": alpha, "b": detail({"id": "b", "game": "invalid"})},
            [alpha],
        ):
            with self.subTest(numeric=numeric):
                job, sent = await self.run_refresh(
                    catalog("a", "b"), numeric, {"b": detail(campaign("b", "Hidden"))},
                )
                self.assertEqual(sent, [("42", ["a", "b"]), ("viewer", ["b"])])
                self.assertEqual(job.status, "complete")
                self.assertEqual([item["id"] for item in job.cache["campaigns"]], ["a", "b"])
                self.assertEqual(job.cache["unavailable_campaigns"], 0)

    async def test_failed_detail_refresh_keeps_previous_cache(self):
        before = self.cache_path.read_bytes()
        for fallback in (
            {"b": gql_error("service timeout")},
            {"b": gql_error("service error", ["user", "dropCampaign"])},
            {"b": gql_error("unauthorized")},
            {"b": gql_error("server error", ["user"])},
            {"b": detail(campaign("wrong", "Wrong game"))},
            {"b": {"data": {"user": {}}}},
            {"b": {**detail(None), "errors": "invalid"}},
            [],
            TimeoutError("timeout"),
        ):
            with self.subTest(fallback=fallback):
                job, _sent = await self.run_refresh(
                    catalog("a", "b"),
                    {"a": detail(campaign("a", "Alpha")), "b": detail(None)},
                    fallback,
                )
                self.assertEqual(job.status, "failed")
                self.assertEqual(self.cache_path.read_bytes(), before)

    async def test_partial_refresh_keeps_unseen_game_order_through_edit(self):
        original = self.cache_path.read_bytes()
        visible = {"a": detail(campaign("a", "Alpha")), "z": detail(campaign("z", "Zulu"))}
        listing = catalog("a", "b", "z")
        for unavailable in (detail(None), gql_error("server error", ["user", "dropCampaign"])):
            with self.subTest(unavailable=unavailable):
                self.cache_path.write_bytes(original)
                job, sent = await self.run_refresh(listing, {**visible, "b": detail(None)}, {"b": unavailable})
                self.assertEqual(sent, [("42", ["a", "b", "z"]), ("viewer", ["b"])])
                self.assertEqual(job.status, "complete")
                self.assertIn("unavailable", job.message)
                self.assertEqual([item["id"] for item in job.cache["campaigns"]], ["a", "z"])
                self.assertEqual(server.load_drops_cache()["unavailable_campaigns"], 1)
                self.assertEqual(job.cache["normal_order"], ["Alpha", "Hidden", "Zulu"])

                await server.save_normal_order(["Zulu", "Alpha"], job.cache["normal_order"])
                self.assertEqual(server.load_drops_cache()["normal_order"], ["Zulu", "Hidden", "Alpha"])

                job, _sent = await self.run_refresh(
                    listing, {**visible, "b": detail(campaign("b", "Hidden"))}, {},
                )
                self.assertEqual(job.cache["normal_order"], ["Zulu", "Hidden", "Alpha"])
                self.assertEqual(job.cache["unavailable_campaigns"], 0)

    async def test_invalid_campaign_catalog_keeps_previous_cache(self):
        before = self.cache_path.read_bytes()
        for listing in (
            {"data": {"currentUser": {}}},
            {"data": {"currentUser": {"dropCampaigns": None}}},
            {**catalog(), "errors": [{"message": "service error"}]},
            {**catalog(), "error": None},
        ):
            with self.subTest(listing=listing):
                job, _sent = await self.run_refresh(listing, {}, {})
                self.assertEqual(job.status, "failed")
                self.assertEqual(self.cache_path.read_bytes(), before)

    async def test_empty_campaign_catalog_replaces_previous_cache(self):
        job, sent = await self.run_refresh(catalog(), {}, {})
        self.assertEqual(sent, [])
        self.assertEqual(job.status, "complete")
        cache = server.load_drops_cache()
        self.assertEqual(cache["campaigns"], [])
        self.assertEqual(cache["games"], [])
        self.assertEqual(cache["unavailable_campaigns"], 0)
        self.assertEqual(cache["normal_order"], ["Alpha", "Hidden", "Zulu"])

        job, _sent = await self.run_refresh(
            catalog("a", "z"),
            {"a": detail(campaign("a", "Alpha")), "z": detail(campaign("z", "Zulu"))}, {},
        )
        self.assertEqual(job.cache["normal_order"], ["Alpha", "Hidden", "Zulu"])
        await server.save_normal_order(["Zulu", "Alpha"])
        self.assertEqual(server.load_drops_cache()["normal_order"], ["Zulu", "Hidden", "Alpha"])

    async def test_normal_order_rejects_stale_save(self):
        base = ["Alpha", "Hidden", "Zulu"]
        await server.save_normal_order(["Zulu", "Hidden", "Alpha"], base)

        with self.assertRaises(web.HTTPConflict):
            await server.save_normal_order(["Hidden", "Alpha", "Zulu"], base)

        self.assertEqual(server.load_drops_cache()["normal_order"], ["Zulu", "Hidden", "Alpha"])


class MinerCampaignTests(unittest.IsolatedAsyncioTestCase):
    async def test_miner_skips_missing_and_malformed_details_without_losing_progress(self):
        miner = Twitch(SimpleNamespace(dump=False, mine_all=False, enable_badges_emotes=False))
        auth = SimpleNamespace(user_id=42, headers=lambda **_kw: {})

        @asynccontextmanager
        async def request(_method, _url, *, json, headers):
            ops = json
            if isinstance(ops, list):
                self.assertEqual([op["variables"]["dropID"] for op in ops], [
                    "bad-row", "bad-errors", "a", "b", "invalid", "other",
                ])
                response = [
                    None,
                    {**detail(None), "errors": [{"path": ["user"]}]},
                    detail(campaign("a", "Alpha")),
                    detail(None),
                    detail({"id": "invalid", "timeBasedDrops": "invalid"}),
                    detail(campaign("unexpected", "Unexpected")),
                ]
            elif ops["operationName"] == "Inventory":
                progress = {"dropCampaignsInProgress": [campaign("b", "Beta")], "gameEventDrops": []}
                response = {"data": {"currentUser": {"inventory": progress}}}
            else:
                response = catalog("bad-row", "bad-errors", "a", "b", "invalid", "other")
            yield SimpleNamespace(json=AsyncMock(return_value=response))

        with patch.multiple(miner, get_auth=AsyncMock(return_value=auth), request=request):
            await miner.fetch_inventory()
        self.assertEqual({item.game.name for item in miner.inventory}, {"Alpha", "Beta"})
