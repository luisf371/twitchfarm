from __future__ import annotations

from typing import TYPE_CHECKING, Any

from constants import DROP_TRACKER_PATH
from utils import isonow, json_load, json_save

if TYPE_CHECKING:
    from channel import Channel
    from inventory import BaseDrop, TimedDrop


MAX_CLAIMS = 500


def empty_drop_tracker() -> dict[str, Any]:
    return {
        "current": None,
        "claims": [],
    }


def load_drop_tracker() -> dict[str, Any]:
    if not DROP_TRACKER_PATH.exists():
        return empty_drop_tracker()
    try:
        tracker = json_load(DROP_TRACKER_PATH, empty_drop_tracker(), merge=False)
    except Exception:
        return empty_drop_tracker()
    return serialize_drop_tracker(tracker)


def save_drop_tracker(tracker: dict[str, Any]) -> dict[str, Any]:
    tracker = serialize_drop_tracker(tracker)
    json_save(DROP_TRACKER_PATH, tracker, sort=True)
    return tracker


def serialize_drop_tracker(tracker: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(tracker, dict):
        return empty_drop_tracker()
    claims = tracker.get("claims") or []
    if not isinstance(claims, list):
        claims = []
    current = tracker.get("current")
    if not isinstance(current, dict):
        current = None
    return {
        "current": current,
        "claims": claims[-MAX_CLAIMS:],
    }


def _channel_payload(channel: Channel | None) -> dict[str, Any] | None:
    if channel is None:
        return None
    return {
        "id": channel.id,
        "login": getattr(channel, "_login", None),
        "name": channel.name,
        "url": str(channel.url),
    }


def _drop_payload(drop: BaseDrop, channel: Channel | None, *, status: str) -> dict[str, Any]:
    required = getattr(drop, "required_minutes", 0)
    current = getattr(drop, "current_minutes", 0)
    progress = 1 if required <= 0 and drop.is_claimed else (
        min(max(current / required, 0), 1) if required > 0 else 0
    )
    return {
        "status": status,
        "updated_at": isonow(),
        "game": {
            "name": drop.campaign.game.name,
        },
        "campaign": {
            "id": drop.campaign.id,
            "name": drop.campaign.name,
        },
        "drop": {
            "id": drop.id,
            "name": drop.name,
            "claim_id": drop.claim_id,
        },
        "rewards": [
            {
                "id": benefit.id,
                "name": benefit.name,
                "type": benefit.type.value,
                "image_url": benefit.image_url,
            }
            for benefit in drop.benefits
        ],
        "channel": _channel_payload(channel),
        "progress": {
            "current_minutes": current,
            "required_minutes": required,
            "percent": progress,
        },
    }


def update_current_drop(drop: TimedDrop | None, channel: Channel | None = None) -> None:
    tracker = load_drop_tracker()
    tracker["current"] = (
        _drop_payload(drop, channel, status="active")
        if drop is not None
        else None
    )
    save_drop_tracker(tracker)


def record_claimed_drop(drop: BaseDrop, channel: Channel | None = None) -> None:
    tracker = load_drop_tracker()
    entry = _drop_payload(drop, channel, status="claimed")
    entry["claimed_at"] = entry["updated_at"]
    entry["event_id"] = (
        f"{entry['campaign']['id']}:{entry['drop']['id']}:{entry['drop']['claim_id'] or ''}"
    )

    claims = tracker["claims"]
    if not any(claim.get("event_id") == entry["event_id"] for claim in claims):
        claims.append(entry)
    tracker["current"] = entry
    save_drop_tracker(tracker)
