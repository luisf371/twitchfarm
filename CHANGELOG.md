# Changelog

## [16.0.1] - Unreleased

### Fixed

- **Proxmox installation**: The installer matches templates to the host architecture and defaults to Debian 12 on hosts with older Proxmox container packages.
- **Container startup**: The installer shows detailed startup output and keeps failed containers by default so you can inspect them.
- **Twitch login**: The Dashboard and miner now share the saved login, so it persists when you refresh the page or restart the app.
