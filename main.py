from __future__ import annotations

from multiprocessing import freeze_support
from datetime import datetime

if __name__ == "__main__":
    print(f"{datetime.now().strftime('%Y-%m-%d %X')}: Starting: Twitch Drops Miner")
    freeze_support()

    import sys
    import signal
    import asyncio
    import logging
    import argparse
    import warnings
    import traceback

    if sys.version_info >= (3, 10):
        import truststore
        truststore.inject_into_ssl()

    from translate import _
    from twitch import Twitch
    from settings import Settings
    from version import __version__
    from exceptions import CaptchaRequired
    from utils import lock_file, json_save
    from constants import (
        CALL,
        SELF_PATH,
        FILE_FORMATTER,
        LOG_PATH,
        LOCK_PATH,
        MINER_CONTROL_PATH,
        MINER_APPLY_REQUIRED_PATH,
    )

    warnings.simplefilter("default", ResourceWarning)

    # --- ensure console can print unicode (fixes 🎁/✔ on some shells) ---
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

    # ---------------- argument parser (headless / CLI only) ----------------
    class ParsedArgs(argparse.Namespace):
        _verbose: int
        _debug_ws: bool
        _debug_gql: bool
        log: bool
        dump: bool            # <-- needed by twitch.py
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

    parser = argparse.ArgumentParser(
        SELF_PATH.name,
        description="A program that allows you to AFK mine timed drops on Twitch (headless/CLI).",
    )
    parser.add_argument("--version", action="version", version=f"v{__version__}")
    parser.add_argument("-v", dest="_verbose", action="count", default=0,
                        help="Increase verbosity (-v .. -vvvv).")
    parser.add_argument("--log", action="store_true", help="Enable log file output.")
    parser.add_argument("--dump", action="store_true", help="Enable extra dumps for debugging.")
    # --cli and --tray are accepted for backwards compatibility only; this fork is
    # always headless, so they are no-ops kept so existing launch commands keep working.
    parser.add_argument("--cli", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--tray", action="store_true", help=argparse.SUPPRESS)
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

    # Fix stdio encoding and attach a console handler for headless output.
    _force_utf8_stdio()
    root_logger = logging.getLogger()
    if not any(isinstance(h, logging.StreamHandler) for h in root_logger.handlers):
        ch = logging.StreamHandler(sys.stdout)
        ch.setLevel(logging.NOTSET)
        ch.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s"))
        root_logger.addHandler(ch)
    if root_logger.level > logging.NOTSET:
        root_logger.setLevel(logging.NOTSET)

    # ---------------- settings load ----------------
    def show_settings_error(msg: str) -> None:
        sys.stderr.write("Settings error:\n" + msg + "\n")
        sys.stderr.flush()

    try:
        settings = Settings(args)
    except Exception:
        show_settings_error(
            f"There was an error while loading the settings file:\n\n{traceback.format_exc()}"
        )
        sys.exit(4)

    # The --all CLI override is honored transiently via Settings.__getattr__ (args
    # take precedence over the file), so we deliberately do NOT assign it onto
    # settings here: doing so would mark miner_overrides.json dirty and persist the
    # transient flag, making --all "sticky" across future runs (and in the Web GUI).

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

        bootstrap.info("logging_level=%s | log_file=%s",
                       settings.logging_level, LOG_PATH if settings.log else "disabled")
        bootstrap.info("Mining ALL (ignoring 'Connected Only'): %s",
                       "ON" if getattr(settings, "mine_all", False) else "OFF")
        bootstrap.info("Badge/emote reward campaigns: %s",
                       "ON" if getattr(settings, "enable_badges_emotes", False) else "OFF")

        exit_status = 0
        client = Twitch(settings)

        # Graceful shutdown on Ctrl+C / `docker stop` (SIGTERM): ask the miner to
        # exit its state machine cleanly so cookies/settings are saved on the way out.
        loop = asyncio.get_running_loop()
        if sys.platform != "win32":
            try:
                loop.add_signal_handler(signal.SIGINT, client.close)
                loop.add_signal_handler(signal.SIGTERM, client.close)
            except (NotImplementedError, RuntimeError):
                pass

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
            client.prevent_close()
            bootstrap.warning("CaptchaRequired raised during run().")
            client.print(_("error", "captcha"))
        except Exception:
            exit_status = 1
            client.prevent_close()
            bootstrap.exception("Unhandled exception in client.run():")
            client.print("Fatal error encountered:\n")
            client.print(traceback.format_exc())
        finally:
            if sys.platform != "win32":
                try:
                    loop.remove_signal_handler(signal.SIGINT)
                    loop.remove_signal_handler(signal.SIGTERM)
                except (NotImplementedError, RuntimeError):
                    pass
            client.print(_("gui", "status", "exiting"))
            await client.shutdown()

        client.save(force=True)
        # ensure settings and fork overrides are saved if altered
        try:
            settings.save()
        except Exception:
            pass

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
