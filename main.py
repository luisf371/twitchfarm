from __future__ import annotations

from multiprocessing import freeze_support
from datetime import datetime

if __name__ == "__main__":
    print(f"{datetime.now().strftime('%Y-%m-%d %X')}: Starting: Twitch Drops Miner")
    freeze_support()

    import os
    import io
    import sys
    import signal
    import asyncio
    import logging
    import argparse
    import warnings
    import traceback
    from typing import IO, NoReturn, TYPE_CHECKING

    if sys.version_info >= (3, 10):
        import truststore
        truststore.inject_into_ssl()

    from translate import _
    from twitch import Twitch
    from settings import Settings
    from version import __version__
    from exceptions import CaptchaRequired
    from utils import lock_file, resource_path, set_root_icon, json_save
    from constants import (
        CALL,
        SELF_PATH,
        FILE_FORMATTER,
        LOG_PATH,
        LOCK_PATH,
        MINER_CONTROL_PATH,
        MINER_APPLY_REQUIRED_PATH,
    )

    if TYPE_CHECKING:
        from _typeshed import SupportsWrite  # type: ignore

    warnings.simplefilter("default", ResourceWarning)

    # --- ensure console can print unicode (fixes 🎁/✔ on Windows) ---
    def _force_utf8_stdio() -> None:
        try:
            for name in ("stdout", "stderr"):
                stream = getattr(sys, name, None)
                if stream and hasattr(stream, "reconfigure"):
                    try:
                        stream.reconfigure(encoding="utf-8", errors="replace")
                    except Exception:
                        stream.reconfigure(errors="replace")
        except Exception:
            pass

    # -------- pre-parse for CLI detection (flag or env) --------
    pre = argparse.ArgumentParser(add_help=False)
    pre.add_argument("--cli", action="store_true", help=argparse.SUPPRESS)
    _pre_args, _remaining = pre.parse_known_args()
    _env_headless = os.getenv("HEADLESS", "").strip().lower() in {"1", "true", "yes"}
    _wants_cli = _pre_args.cli or _env_headless

    # ---------------- argument parser (GUI vs CLI) ----------------
    class ParsedArgs(argparse.Namespace):
        _verbose: int
        _debug_ws: bool
        _debug_gql: bool
        log: bool
        tray: bool
        dump: bool          # <-- needed by twitch.py
        cli: bool
        no_run_check: bool
        mine_all: bool | None
        enable_badges_emotes: bool | None

        @property
        def logging_level(self) -> int:
            return {
                0: logging.ERROR,
                1: logging.WARNING,
                2: logging.INFO,
                3: CALL,
                4: logging.DEBUG,
            }[min(self._verbose, 4)]

        @property
        def debug_ws(self) -> int:
            if self._debug_ws:
                return logging.DEBUG
            elif self._verbose >= 4:
                return logging.INFO
            return logging.NOTSET

        @property
        def debug_gql(self) -> int:
            if self._debug_gql:
                return logging.DEBUG
            elif self._verbose >= 4:
                return logging.INFO
            return logging.NOTSET

    if not _wants_cli:
        try:
            import tkinter as tk
            from tkinter import messagebox

            class GuiParser(argparse.ArgumentParser):
                def __init__(self, *args, **kwargs) -> None:
                    super().__init__(*args, **kwargs)
                    self._message: io.StringIO = io.StringIO()

                def _print_message(self, message: str, file: IO[str] | None = None) -> None:
                    self._message.write(message)

                def exit(self, status: int = 0, message: str | None = None) -> NoReturn:
                    try:
                        super().exit(status, message)
                    finally:
                        try:
                            messagebox.showerror("Argument Parser Error", self._message.getvalue())
                        except Exception:
                            sys.stderr.write(self._message.getvalue() + "\n")

            _root = tk.Tk()
            _root.overrideredirect(True)
            _root.withdraw()
            try:
                set_root_icon(_root, resource_path("pickaxe.ico"))
            except Exception:
                pass
            _root.update()

            parser: argparse.ArgumentParser = GuiParser(
                SELF_PATH.name,
                description="A program that allows you to mine timed drops on Twitch.",
            )
            actually_cli = False
        except Exception:
            parser = argparse.ArgumentParser(
                SELF_PATH.name,
                description="A program that allows you to mine timed drops on Twitch (CLI mode).",
            )
            actually_cli = True
    else:
        parser = argparse.ArgumentParser(
            SELF_PATH.name,
            description="A program that allows you to mine timed drops on Twitch (CLI mode).",
        )
        actually_cli = True

    # common args
    parser.add_argument("--version", action="version", version=f"v{__version__}")
    parser.add_argument("-v", dest="_verbose", action="count", default=0,
                        help="Increase verbosity (-v .. -vvvv).")
    parser.add_argument("--tray", action="store_true",
                        help="Start minimized to tray (GUI mode only).")
    parser.add_argument("--log", action="store_true", help="Enable log file output.")
    parser.add_argument("--dump", action="store_true", help="Enable extra dumps for debugging.")
    parser.add_argument("--cli", action="store_true",
                        help="Run headless with no GUI (console/terminal only).")
    parser.add_argument("--no-run-check", action="store_true",
                        help="Skip single-instance lock (advanced; allows multiple instances).")
    parser.add_argument("--debug-ws", dest="_debug_ws", action="store_true",
                        help="Verbose websocket logs.")
    parser.add_argument("--debug-gql", dest="_debug_gql", action="store_true",
                        help="Verbose GQL logs.")
    # Fork-only overrides use miner_overrides.json through Settings.
    parser.add_argument("--all", dest="mine_all", action="store_true", default=None,
                        help="Mine ALL eligible campaigns (ignore account connection requirement).")
    parser.add_argument("--enable-badges-emotes", dest="enable_badges_emotes",
                        action="store_true", default=None,
                        help="Enable mining badge/emote reward campaigns.")

    args = parser.parse_args(namespace=ParsedArgs())
    args.cli = args.cli or actually_cli  # merge auto CLI detection

    # In CLI, fix stdio encoding and attach a console handler
    if args.cli:
        _force_utf8_stdio()
        root_logger = logging.getLogger()
        if not any(isinstance(h, logging.StreamHandler) for h in root_logger.handlers):
            ch = logging.StreamHandler(sys.stdout)
            ch.setLevel(logging.NOTSET)
            ch.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s"))
            root_logger.addHandler(ch)
        if root_logger.level > logging.NOTSET:
            root_logger.setLevel(logging.NOTSET)

    # ---------------- settings load with GUI/CLI error surfacing ----------------
    def show_settings_error(msg: str) -> None:
        if not args.cli:
            try:
                from tkinter import messagebox  # type: ignore
                messagebox.showerror("Settings error", msg)
            except Exception:
                sys.stderr.write("Settings error:\n" + msg + "\n")
        else:
            sys.stderr.write("Settings error:\n" + msg + "\n")
        sys.stderr.flush()

    try:
        settings = Settings(args)
    except Exception:
        show_settings_error(
            f"There was an error while loading the settings file:\n\n{traceback.format_exc()}"
        )
        sys.exit(4)

    # --- apply CLI override for --all (if present) and log it ---
    try:
        if getattr(args, "mine_all", False):
            settings.mine_all = True
    except Exception:
        # If settings.py wasn't updated with 'mine_all', this would raise.
        pass
    
    #bootstrap = logging.getLogger("bootstrap")
    #bootstrap.info(
    #    "Mine-all (ignore 'Connected'): %s",
    #    "ON" if getattr(settings, "mine_all", False) else "OFF",
    #)

    if not args.cli and "_root" in locals() and _root is not None:
        try:
            _root.destroy()
        except Exception:
            pass
        finally:
            del _root

    # ---------------- Null GUI (headless shim) ----------------
    class _NullTray:
        def __init__(self) -> None:
            self._log = logging.getLogger("TwitchDrops")
        def change_icon(self, *_args, **_kwargs) -> None:
            pass
        def notify(self, message: str, title: str | None = None) -> None:
            if title:
                self._log.info("NOTIFY: %s — %s", title, message)
            else:
                self._log.info("NOTIFY: %s", message)

    class _NullStatus:
        def update(self, *args, **kwargs) -> None:
            try:
                msg = args[0] if args else ""
                logging.getLogger("TwitchDrops").info("STATUS: %s", msg)
            except Exception:
                pass

    class _NullProgress:
        def minute_almost_done(self) -> bool: return False
        def stop_timer(self) -> None: pass

    class _NullChannels:
        def __init__(self) -> None:
            self._selection = None
        def display(self, channel, *, add: bool = False) -> None: pass
        def remove(self, channel) -> None: pass
        def clear(self) -> None: pass
        def set_watching(self, channel) -> None: self._selection = channel
        def clear_watching(self) -> None: self._selection = None
        def get_selection(self): return None

    class _NullInv:
        def clear(self) -> None: pass
        async def add_campaign(self, campaign) -> None: return
        def update_drop(self, drop) -> None:
            try:
                game = getattr(drop.campaign, "game", None)
                game_name = getattr(game, "name", str(game)) if game is not None else "?"
                logging.getLogger("TwitchDrops").info(
                    "Progress: %s - %s: %s/%s min",
                    game_name, drop.name, drop.current_minutes, drop.required_minutes
                )
            except Exception:
                pass

    class _NullLogin:
        async def ask_enter_code(self, verification_uri, user_code):
            logger = logging.getLogger("TwitchDrops")
            logger.info("Device login required: open %s and enter code: %s",
                        str(verification_uri), str(user_code))
            return
        async def ask_login(self):
            raise RuntimeError("Interactive username/password login not supported in CLI.")
        def clear(self, **_flags) -> None: pass
        def update(self, text, *_args):
            try:
                logging.getLogger("TwitchDrops").info("LOGIN: %s", text)
            except Exception:
                pass

    class _NullWS:
        def __getattr__(self, _name):
            def _noop(*_a, **_k): return None
            return _noop

    class NullGUI:
        close_requested: bool = False
        def __init__(self) -> None:
            self.tray = _NullTray()
            self.status = _NullStatus()
            self.progress = _NullProgress()
            self.channels = _NullChannels()
            self.inv = _NullInv()
            self.login = _NullLogin()
            self.websockets = _NullWS()

        def display_drop(self, drop, *, countdown: bool = False, subone: bool = False) -> None:
            try:
                game = getattr(drop.campaign, "game", None)
                game_name = getattr(game, "name", str(game)) if game is not None else "?"
                logging.getLogger("TwitchDrops").info(
                    "Active drop: %s - %s (%s/%s min)%s",
                    game_name,
                    drop.name,
                    getattr(drop, "current_minutes", "?"),
                    getattr(drop, "required_minutes", "?"),
                    " (-1m pre-display)" if subone else "",
                )
            except Exception:
                pass

        def start(self) -> None: pass
        def stop(self) -> None: pass
        def close_window(self) -> None: pass
        def close(self) -> None: self.close_requested = True
        def prevent_close(self) -> None: pass
        def grab_attention(self, *args, **kwargs) -> None: pass
        async def wait_until_closed(self) -> None: return
        def set_games(self, *_args, **_kwargs) -> None: pass
        def clear_drop(self) -> None: pass
        def save(self, *, force: bool = False) -> None: pass
        def print(self, message: str) -> None:
            logging.getLogger("TwitchDrops").info("%s", message)
        async def coro_unless_closed(self, coro):
            return await coro

    # ---------------- main ----------------
    def reset_miner_runtime_files() -> None:
        try:
            json_save(
                MINER_CONTROL_PATH,
                {"action": "none", "requested_at": None},
                sort=True,
            )
        except Exception:
            logging.getLogger("bootstrap").warning(
                "Failed to reset miner control file.", exc_info=True
            )
        try:
            MINER_APPLY_REQUIRED_PATH.unlink(missing_ok=True)
        except Exception:
            logging.getLogger("bootstrap").warning(
                "Failed to clear miner apply-required file.", exc_info=True
            )

    async def main() -> None:
        bootstrap = logging.getLogger("bootstrap")
        reset_miner_runtime_files()

        try:
            _.set_language(settings.language)
        except ValueError:
            pass

        # global logging policy
        if settings.logging_level > logging.DEBUG:
            logging.getLogger().addHandler(logging.NullHandler())
        logger = logging.getLogger("TwitchDrops")
        logger.setLevel(settings.logging_level)
        if settings.log:
            fh = logging.FileHandler(LOG_PATH, encoding="utf-8")
            fh.setFormatter(FILE_FORMATTER)
            logger.addHandler(fh)
        logging.getLogger("TwitchDrops.gql").setLevel(settings.debug_gql)
        logging.getLogger("TwitchDrops.websocket").setLevel(settings.debug_ws)

        bootstrap.info("CLI=%s | logging_level=%s | log_file=%s",
                       args.cli, settings.logging_level, LOG_PATH if settings.log else "disabled")

        # NEW: show effective --all setting
        bootstrap.info("Mining ALL (ignoring 'Connected Only'): %s",
                        "ON" if getattr(settings, "mine_all", False) else "OFF",)
        bootstrap.info("Badge/emote reward campaigns: %s",
                       "ON" if getattr(settings, "enable_badges_emotes", False) else "OFF",)

        exit_status = 0

        try:
            client = Twitch(settings, headless=args.cli)  # type: ignore[call-arg]
            bootstrap.info("Constructed Twitch(headless=%s) successfully.", args.cli)
        except TypeError:
            client = Twitch(settings)
            bootstrap.info("Constructed Twitch(settings) (no headless arg supported).")

        if args.cli:
            try:
                real_gui = getattr(client, "gui", None)
                if real_gui:
                    try:
                        if hasattr(real_gui, "close_window"):
                            real_gui.close_window()
                    except Exception:
                        pass
                    try:
                        root = getattr(real_gui, "root", None)
                        if root is not None:
                            try: root.withdraw()
                            except Exception: pass
                            try: root.destroy()
                            except Exception: pass
                    except Exception:
                        pass
                client.gui = NullGUI()
                setattr(client, "headless", True)
                bootstrap.info("Forced headless: attached NullGUI.")
            except Exception:
                bootstrap.warning("Failed to force-replace GUI in CLI mode.", exc_info=True)

        if args.cli and hasattr(client, "print"):
            try:
                _orig_print = client.print
                def _tee_print(*msgs, **kw):
                    try: _orig_print(*msgs, **kw)
                    except Exception: pass
                    try:
                        sys.stdout.write(" ".join(map(str, msgs)) + "\n")
                        sys.stdout.flush()
                    except Exception: pass
                client.print = _tee_print  # type: ignore[attr-defined]
                bootstrap.info("Enabled CLI tee for client.print.")
            except Exception:
                bootstrap.warning("Failed to wrap client.print for CLI tee.", exc_info=True)

        loop = asyncio.get_running_loop()
        if sys.platform == "linux" and not args.cli:
            loop.add_signal_handler(signal.SIGINT, lambda *_: client.gui.close())   # type: ignore[attr-defined]
            loop.add_signal_handler(signal.SIGTERM, lambda *_: client.gui.close())  # type: ignore[attr-defined]

        try:
            bootstrap.info("Entering client.run()")
            await client.run()
            exit_status = getattr(client, "exit_status", exit_status)
            bootstrap.info("client.run() returned normally.")
        except asyncio.CancelledError:
            bootstrap.info("client.run() cancelled; shutting down quietly.")
            exit_status = 0
        except CaptchaRequired:
            exit_status = 1
            if hasattr(client, "prevent_close"):
                client.prevent_close()
            bootstrap.warning("CaptchaRequired raised during run().")
            client.print(_("error", "captcha"))
        except Exception:
            exit_status = 1
            if hasattr(client, "prevent_close"):
                client.prevent_close()
            bootstrap.exception("Unhandled exception in client.run():")
            client.print("Fatal error encountered:\n")
            client.print(traceback.format_exc())
        finally:
            if sys.platform == "linux" and not args.cli:
                try:
                    loop.remove_signal_handler(signal.SIGINT)
                    loop.remove_signal_handler(signal.SIGTERM)
                except Exception:
                    pass
            client.print(_("gui", "status", "exiting"))
            await client.shutdown()

        if not args.cli:
            if not getattr(client.gui, "close_requested", False):  # type: ignore[attr-defined]
                client.print(_("status", "terminated"))
                client.gui.status.update(_("gui", "status", "terminated"))  # type: ignore[attr-defined]
                client.gui.grab_attention(sound=True)  # type: ignore[attr-defined]
            await client.gui.wait_until_closed()  # type: ignore[attr-defined]

        client.save(force=True)
        # ensure settings and fork overrides are saved if altered
        try:
            settings.save()
        except Exception:
            pass

        if not args.cli:
            client.gui.stop()          # type: ignore[attr-defined]
            client.gui.close_window()  # type: ignore[attr-defined]

        sys.exit(exit_status)

    # ---------------- single-instance & run ----------------
    file_handle = None
    try:
        if args.no_run_check:
            success, file_handle = True, None
        else:
            success, file_handle = lock_file(LOCK_PATH)

        if not success:
            sys.stderr.write(
                f"Another instance appears to be running (lock: {LOCK_PATH}). "
                f"Use --no-run-check to bypass if you're sure.\n"
            )
            sys.stderr.flush()
            sys.exit(3)

        try:
            asyncio.run(main())
        except KeyboardInterrupt:
            pass
    finally:
        try:
            if file_handle:
                file_handle.close()
        except Exception:
            pass
