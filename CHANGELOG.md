# Changelog

## [16.0.1] - Unreleased

### Fixed

- **Proxmox installation**: The installer matches templates to the host architecture and defaults to Debian 12 on hosts with older Proxmox container packages.
- **Container startup**: The installer shows detailed startup output and keeps failed containers by default so you can inspect them.
- **Twitch login**: The Dashboard and miner now share the saved login, so it persists when you refresh the page or restart the app.
- **Mine all**: The miner honors your saved choice and defaults to on when no choice is saved.
  - After updating, check **Mine all** in Settings. A previously saved off setting now takes effect.
- **Miner controls**: Reload and Full Restart report success after the miner applies settings. A miner waiting for Twitch login can now stop cleanly.
- **Campaign refresh**: A failed Twitch refresh keeps the previous campaign list and game order, and one unavailable campaign no longer stops the miner from processing the rest.
- **Settings across tabs**: Saving an unrelated setting no longer restores an older game list, and conflicting edits show a message.
- **Instance removal**: A failed Docker stop leaves the instance's saved data in place.
- **Console logs**: Logs omit sensitive Twitch session details and rotate to limit disk use. Set `TWITCH_MINER_LOG_MAX_MB` to change the default file size of 10 MiB.
