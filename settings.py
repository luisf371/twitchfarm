from __future__ import annotations

from hashlib import sha256
import json
from pathlib import Path
from typing import Any, TypedDict, TYPE_CHECKING

from yarl import URL

from utils import json_load, json_save
from constants import MINER_OVERRIDES_PATH, SETTINGS_PATH, DEFAULT_LANG, PriorityMode

if TYPE_CHECKING:
    from main import ParsedArgs


class SettingsFile(TypedDict):
    proxy: URL
    language: str
    exclude: set[str]
    priority: list[str]
    autostart_tray: bool
    connection_quality: int
    tray_notifications: bool
    priority_mode: PriorityMode


class MinerOverridesFile(TypedDict):
    mine_all: bool
    enable_badges_emotes: bool


default_settings: SettingsFile = {
    "proxy": URL(),
    "priority": [],
    "exclude": set(),
    "autostart_tray": False,
    "connection_quality": 1,
    "language": DEFAULT_LANG,
    "tray_notifications": True,
    "priority_mode": PriorityMode.PRIORITY_ONLY,
}


default_miner_overrides: MinerOverridesFile = {
    "mine_all": True,
    "enable_badges_emotes": False,
}


def public_settings(settings: SettingsFile, overrides: MinerOverridesFile) -> dict[str, Any]:
    return {
        "priority": list(settings["priority"]),
        "exclude": sorted(settings["exclude"]),
        "priority_mode": settings["priority_mode"].name,
        **overrides,
    }


def settings_fingerprint(values: dict[str, Any]) -> str:
    return sha256(json.dumps(values, sort_keys=True).encode()).hexdigest()


def read_miner_record(path: Path) -> dict[str, Any]:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return value if isinstance(value, dict) else {}


class Settings:
    # from args
    log: bool
    tray: bool
    dump: bool
    # args properties
    debug_ws: int
    debug_gql: int
    logging_level: int
    # from settings file
    proxy: URL
    language: str
    exclude: set[str]
    priority: list[str]
    autostart_tray: bool
    connection_quality: int
    tray_notifications: bool
    priority_mode: PriorityMode
    mine_all: bool
    enable_badges_emotes: bool

    PASSTHROUGH = (
        "_settings",
        "_overrides",
        "_args",
        "_altered",
        "_settings_dirty",
        "_overrides_dirty",
    )

    def __init__(self, args: ParsedArgs):
        self._settings: SettingsFile = json_load(SETTINGS_PATH, default_settings)
        self._overrides: MinerOverridesFile = json_load(
            MINER_OVERRIDES_PATH, default_miner_overrides
        )
        self._args: ParsedArgs = args
        self._altered: bool = False
        self._settings_dirty: set[str] = set()
        self._overrides_dirty: set[str] = set()

    # default logic of reading settings is to check args first, then the settings file
    def __getattr__(self, name: str, /) -> Any:
        if name in self.PASSTHROUGH:
            return getattr(super(), name)
        elif hasattr(self._args, name):
            # If a CLI value is explicitly provided, use it; if it's None, fall back to file.
            value = getattr(self._args, name)
            if value is not None:
                return value
        if name in self._settings:
            return self._settings[name]  # type: ignore[literal-required]
        if name in self._overrides:
            return self._overrides[name]  # type: ignore[literal-required]
        return getattr(super(), name)

    def __setattr__(self, name: str, value: Any, /) -> None:
        if name in self.PASSTHROUGH:
            return super().__setattr__(name, value)
        elif name in self._overrides:
            self._overrides[name] = value  # type: ignore[literal-required]
            self._overrides_dirty.add(name)
            self._altered = True
            return
        elif name in self._settings:
            self._settings[name] = value  # type: ignore[literal-required]
            self._settings_dirty.add(name)
            self._altered = True
            return
        raise TypeError(f"{name} is missing a custom setter")

    def __delattr__(self, name: str, /) -> None:
        raise RuntimeError("settings can't be deleted")

    def alter(self) -> None:
        self._settings_dirty.update(("exclude", "priority", "priority_mode"))
        self._altered = True

    def fingerprint(self) -> str:
        return settings_fingerprint(public_settings(self._settings, self._overrides))

    def reload(self) -> None:
        self._settings = json_load(SETTINGS_PATH, default_settings)
        self._overrides = json_load(MINER_OVERRIDES_PATH, default_miner_overrides)
        self._settings_dirty.clear()
        self._overrides_dirty.clear()
        self._altered = False

    def save(self, *, force: bool = False) -> None:
        if not (self._altered or force):
            return

        settings_dirty = set(self._settings_dirty)
        overrides_dirty = set(self._overrides_dirty)
        if not settings_dirty and not overrides_dirty:
            self._altered = False
            return

        if settings_dirty:
            current_settings: SettingsFile = json_load(SETTINGS_PATH, default_settings)
            for name in settings_dirty:
                current_settings[name] = self._settings[name]  # type: ignore[literal-required]
            json_save(SETTINGS_PATH, current_settings, sort=True)
            self._settings_dirty.clear()

        if overrides_dirty:
            current_overrides: MinerOverridesFile = json_load(
                MINER_OVERRIDES_PATH, default_miner_overrides
            )
            for name in overrides_dirty:
                current_overrides[name] = self._overrides[name]  # type: ignore[literal-required]
            json_save(MINER_OVERRIDES_PATH, current_overrides, sort=True)
            self._overrides_dirty.clear()

        self._altered = False
