# Changelog

## [16.1.0] - Unreleased

### Added

- **Hide stale**: The Campaigns tab can hide games that are not in the latest Twitch campaign list. Nothing is removed, so the games stay in Priority and Blocked and a surprise campaign is mined right away. The page remembers your choice.
  - The toggle appears only while stale games exist. The Priority queue follows the same choice and shows each game's Priority rank.
  - Clear stale and the Remove button on a stale card ask first and explain what removing a stale game means for a later campaign.
- **Block from the Dashboard**: Current item has a red Block button for the game being mined. The miner keeps mining it until you reload, and the banner offers that reload.

### Changed & Improved

- **WebGUI look and speed**: The tabs have a new, flatter look with one accent color, the page loads faster, and search, filters and list changes react at once.
  - The page opens right away without waiting on the Twitch login check.
  - Thumbnails that fail to load show a placeholder instead of a broken image.
  - Reordering with Up and Down keeps keyboard focus on the same button.
  - The status tag in the header only reports saves and refreshes, and shows Ready when nothing is in progress. The banner alone carries the reminder to reload the miner.
- **Campaign search**: The search now also matches reward names.
- **Tracker**: The current drop panel updates live on its own, so the Refresh Tracker button is gone.
  - Game titles in Current progress and Claimed drops open their Twitch categories.
  - Expand Remaining drops to see what you still need to earn in the current campaign.
- **Multi-instance updates**: Menu entry 6 pulls the latest code before it rebuilds, so a rebuild no longer reuses the commit already on the server. If the pull fails, nothing is rebuilt.

### Fixed

- **Updates not showing**: After an update the WebGUI now shows the new version right away. Browsers kept the old page and script for days, even across a normal refresh.

- **Proxmox installation**: The installer matches templates to the host architecture and defaults to Debian 12 on hosts with older Proxmox container packages.
- **Container startup**: The installer shows detailed startup output and keeps failed containers by default so you can inspect them.
- **Twitch login**: The Dashboard and miner now share the saved login, so it persists when you refresh the page or restart the app.
- **Mine all**: The miner honors your saved choice and defaults to on when no choice is saved.
  - After updating, check **Mine all** in Settings. A previously saved off setting now takes effect.
- **Miner controls**: Reload miner and Full restart report success after the miner applies settings. A miner waiting for Twitch login can now stop cleanly.
  - The pending banner updates only when its message changes, avoiding repeated announcements.
  - The banner no longer asks for a miner reload right after startup, and it clears on its own once the miner applies your settings.
- **Campaign refresh**: A failed Twitch refresh keeps the previous campaign list and game order, and one unavailable campaign no longer stops the miner from processing the rest.
- **Settings across tabs**: Saving an unrelated setting no longer restores an older game list, and conflicting edits show a message.
- **Instance removal**: A failed Docker stop leaves the instance's saved data in place.
- **Console logs**: Logs omit sensitive Twitch session details and rotate to limit disk use. Set `TWITCH_MINER_LOG_MAX_MB` to change the default file size of 10 MiB.
