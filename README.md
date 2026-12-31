# Agy Quota

**English** | [简体中文](README_ZH.md)

## Overview

**Agy Quota** is a minimal, zero-dependency Antigravity plugin focused on quota visibility and lightweight workspace status indicators. It integrates natively into the Antigravity composer, sidebar, and Aux Pane so you can monitor context usage, remaining 5-hour/weekly quotas, running sessions, and Git branches without leaving your workflow.

- **Zero External Dependencies**: Built with pure Node.js ESM (`>= 22.13`), no `npm install` or build step required.
- **Native UI Integration**: Subtle overlays around the composer and sidebar, paired with a native Antigravity Aux Pane control panel (`English` / `简体中文`).
- **Safe Degradation**: Automatically pauses injection when incompatible Antigravity DOM or store changes are detected, leaving native functionality unaffected.

![Agy Quota overview: composer context ring, quota indicator, quota halo, and side panel controls](docs/images/preview-overview.jpg)

![Agy Quota side panel settings: quota halo, sidebar running highlight, workspace/branch bar, and startup options](docs/images/preview-settings.jpg)

---

## Features

### 1. Context Window Ring & Popover
- Displays the current conversation's context usage right next to the model selector (`0%` on empty chats).
- Click to open a compact breakdown popover showing compaction count, used/free tokens, and cached context vs. new input split.

### 2. Composer Quota Indicator, Session Status Dot & Popover
- Shows remaining model quota beside the context ring with flexible window modes: `5h + Weekly`, `Auto (Lower)`, `5h Limit`, or `Weekly Limit` (with paused `5h` buckets dimmed cleanly when the weekly limit is reached).
- Includes 6 selectable color palettes (`Status`, `Ocean`, `Aurora`, `Coral`, `Sunset`, `Slate`), optional compact period labels (`5h / W`), and customizable decimal precision (`0`, `1`, or `2` decimal places).
- Optional **Session Status Dot** (off by default) renders an independent 4-state indicator dot to the right of the quota indicator: steady green when ready, pulsing blue while running, pulsing amber when waiting/retrying, and pulsing red on connection or execution error.
- Click to expand the full Account Quota popover with reset countdowns, weekly pace summary (surplus/deficit & daily budget projection), optional **Est. Daily Weekly Quota** for Gemini (`Live Split` or `Daily Budget`, with `Calendar Day (00:00)` or `Weekly Cycle (24h)` reset boundary), and manual refresh.

### 3. Composer Quota Halo
- Renders an outer SVG quota halo around the composer frame (`>=50%` teal, `20%-49%` amber, `<20%` red).
- Supports `5h`, `Auto (Lower)`, or `Weekly` tracking, with `Status Color` or low-distraction `Monochrome` styling.

### 4. Sidebar Running Highlight & Bottom-Left Quota Card
- Highlights active sidebar conversations with a subtle 3px left breathing bar and soft background tint (`Teal` or `Theme Blue`).
- Automatically switches to amber when a conversation is waiting for confirmation and fades out when idle.
- Optional **Sidebar Quota Card** (off by default) pins a compact, display-only 5h / Weekly quota card directly above the bottom-left **Settings** button so you can glance at limits even with the composer indicator hidden.

### 5. Composer Workspace & Git Branch Bar
- Displays the current host (`This Computer`), active workspace folder, and Git branch directly above the composer.
- Indicates uncommitted changes and lets you click the branch to search and switch local branches quickly.

### 6. Side Panel Controls, Auto-Update & Compatibility Guard
- Native Antigravity Aux Pane (`Quota`) with real-time `English` (default) / `简体中文` switching and a master enable toggle.
- Built-in CDP connection diagnostics, macOS one-click **Relaunch with Debug Port** & active-conversation-guarded circuit-breaker auto-relaunch, Windows **Shortcut Debug Port** (defaults to patching native Desktop/Start Menu/Taskbar shortcuts in place, with an option to create a separate `Antigravity (Quota)` Desktop icon; both cleanly restore on disable/uninstall), and compatibility guards for Antigravity updates.
- **Cross-Platform Auto-Update (macOS / Linux / Windows)**: Silently checks GitHub Releases' static `latest.json` once every 24 hours (no REST API rate limits; toggleable via Switch). Supports one-click in-app update with SHA256 verification and automatic rollback, plus an optional **Composer Update Indicator** toggle (off by default) that adds a red dot at the center of the quota rings and a clickable update bar at the top of the quota popover.

---

## Install with AI Agent

Copy and send the prompt below to any AI coding agent (Antigravity, Claude Code, Codex, etc.) to install or upgrade `agy-quota` automatically:

```text
Please install the Agy Quota plugin from: https://github.com/leafney/agy-quota
1. Read the repository's README.md first.
2. Check the local Node.js version (must be >= 22.13), preferring the existing Node.js runtime on this machine.
3. Shallow-clone the repository into a temporary directory (git clone --depth 1 https://github.com/leafney/agy-quota /tmp/agy-quota).
4. Run the bundled installer script `./install.sh --json`. Preserve all my existing plugins, account settings, and chat history, and do NOT force-quit the currently running Antigravity app.
5. After installation, verify the version in `~/.gemini/config/plugins/agy-quota/.agy-install.json` and `~/.gemini/config/plugins/agy-quota/plugin.json`, as well as the enabled state in `~/.gemini/config/config.json`, then report the results to me.
6. Finally, remind me to restart Antigravity (or toggle the plugin in Plugins Manager) to take effect.
```

<details>
<summary>Standard Agent Execution Steps</summary>

Agents installing this plugin should follow these exact steps:

1. **Verify runtime**:
   ```sh
   node -v   # must be >= v22.13.0
   ```
2. **Obtain source** (skip if already in a local clone):
   ```sh
   git clone --depth 1 https://github.com/leafney/agy-quota /tmp/agy-quota
   cd /tmp/agy-quota
   ```
3. **Run the unified installer** (never force-quit Antigravity):
   ```sh
   ./install.sh --json
   ```
4. **Verify installation & version**:
   - Confirm `~/.gemini/config/plugins/agy-quota/.agy-install.json` and `~/.gemini/config/plugins/agy-quota/plugin.json` report the expected `version`.
   - Confirm `~/.gemini/config/config.json` has `plugins["agy-quota"].enabled === true` and preserves all other existing plugins.
5. **Report to user**:
   - Report the installed version and installation path.
   - Remind the user to restart Antigravity (or toggle `agy-quota` off and on in Plugins Manager if already installed).
   - Tell the user to open the plugin settings panel from the **top-right auxiliary pane dropdown (`+`) → `Quota`** (NOT the left sidebar **Plugins** page, which only manages enable/disable status), then enable the local debug port: on macOS click **Relaunch with Debug Port** (and optionally turn on **Auto-relaunch when debug port is missing**); on Windows turn on **Windows Shortcut Debug Port** (defaults to patching native shortcuts in place, or switch to creating a separate `Antigravity (Quota)` Desktop icon), quit Antigravity completely including tray, and reopen from the icon.

</details>

---

## Manual Installation

If you prefer to download the source code and install manually, follow these steps:

### 1. Check Prerequisites
Ensure Node.js `>= 22.13.0` is installed:

```sh
node -v
```

### 2. Download the Source Code
Clone the repository (or download and extract the ZIP archive from GitHub):

```sh
git clone https://github.com/leafney/agy-quota.git
cd agy-quota
```

### 3. Run the Installer
Run the install script from the project root:

```sh
# macOS / Linux
./install.sh

# Windows (Command Prompt / PowerShell)
install.cmd
```

Or via npm scripts (cross-platform):

```sh
npm run install-plugin
```

The installer will:
- Copy plugin files into `~/.gemini/config/plugins/agy-quota/`.
- Write installation metadata to `~/.gemini/config/plugins/agy-quota/.agy-install.json`.
- Register and enable `agy-quota` in `~/.gemini/config/config.json` while preserving all other plugins, accounts, and chat history.

### 4. Restart Antigravity & First-Time Setup
Restart Antigravity once after installation for the plugin to load. If you are upgrading an existing installation, toggling `agy-quota` off and back on in **Plugins Manager** also reloads it.

#### Opening the Plugin Settings Panel (Important)
- Open the **`Quota`** settings panel from the **top-right auxiliary pane dropdown / `+` button** in Antigravity (as shown in the screenshots at the top of this page).
- **Do NOT look for settings in the left sidebar's `Plugins` menu** — the left sidebar only opens the Plugins Manager (enable/disable/uninstall), not the `Agy Quota` settings UI.

#### Recommended First-Time Configuration
1. **Enable the local debug port**:
   - **macOS**: If the top status card shows **Debug Port Not Active**, click **Relaunch with Debug Port** in the `Quota` panel, and optionally turn on **Startup & Launch → Auto-relaunch when debug port is missing** right below the status card (circuit-breaker protected).
   - **Windows (Recommended)**: Click **Patch Native Shortcuts** in the top status card (or turn on **Startup & Launch → Windows Shortcut Debug Port**, off by default). By default it patches your existing native Antigravity shortcuts (Desktop, Start Menu, Taskbar) in place with `--remote-debugging-port=0`, or you can switch **Shortcut Mode** to **Create Separate Icon** (`Antigravity (Quota)`). Turning the switch off or uninstalling cleanly restores native shortcuts and removes any extra icon. Quit Antigravity completely (including any system tray icon) and relaunch from the icon — no secondary restart needed afterwards.
   - **Linux**: Quit Antigravity completely and launch it with `antigravity --remote-debugging-port=0`.
2. **Customize appearance & preferences**: Switch UI language (`English` / `简体中文`) and toggle context ring, quota indicator palettes, quota halo, workspace/branch bar, or update notifications to match your workflow.

### Zero-Relaunch Startup (macOS, Optional)
`agy-quota` communicates with Antigravity via its local CDP debug port. If Antigravity is opened without a debug port, you can click **Relaunch with Debug Port** inside the `Quota` side panel.

To start Antigravity directly with an auto-assigned debug port on first launch (no second restart, avoids port `9222` conflicts, and survives official app updates):

```sh
./launch-antigravity.sh
```

Or run directly:

```sh
open -a "/Applications/Antigravity.app" --args --remote-debugging-port=0
```

---

## Uninstall

### Option 1: Uninstall with AI Agent

Copy and send the prompt below to an AI coding agent:

```text
Please uninstall the Agy Quota plugin from my machine:
1. If a local agy-quota repository is available, run `./uninstall.sh --json`; otherwise remove `~/.gemini/config/plugins/agy-quota` and delete the `"agy-quota"` entry from `plugins` in `~/.gemini/config/config.json` while preserving all other plugins and settings.
2. Keep my saved settings in `~/.gemini/antigravity/plugin_data/agy-quota/` unless I ask to remove data (pass `--remove-data` or remove that directory if a full cleanup is requested).
3. Do NOT force-quit Antigravity. Confirm the cleanup result and remind me to restart Antigravity to finish unloading the plugin.
```

### Option 2: Manual Uninstall

From the source directory:

```sh
# macOS / Linux: uninstall plugin only (keep saved settings)
./uninstall.sh

# macOS / Linux: uninstall plugin and remove saved settings
./uninstall.sh --remove-data

# Windows: uninstall plugin only / remove saved settings
uninstall.cmd
uninstall.cmd --remove-data
```

If you no longer have the source directory locally:
1. Delete `~/.gemini/config/plugins/agy-quota/`.
2. Remove the `"agy-quota"` key under `plugins` in `~/.gemini/config/config.json`.
3. *(Optional)* Delete `~/.gemini/antigravity/plugin_data/agy-quota/` to clear saved preferences.
4. Restart Antigravity to complete cleanup.

---

## Development & Customization

`agy-quota` has zero runtime dependencies and no bundler/transpiler step—everything runs directly on native Node.js ESM (`>= 22.13.0`).

### Project Structure

| Path | Responsibility |
| --- | --- |
| `plugin.json` | Antigravity plugin manifest (`name`, `version`, `logo`). |
| `sidecars/quota/sidecar.json` | Sidecar process and Aux Pane UI registration. |
| `sidecars/quota/main.mjs` | Sidecar entrypoint wiring settings store, CDP injector, relaunch controller, and Aux Pane HTTP server. |
| `lib/cdp-injector.mjs` | Local CDP discovery, WebSocket connection, script injection, and health/compatibility state machine. |
| `lib/renderer-ui.mjs` | Injected browser overlay UI (context ring, quota indicator & popover, session status dot, quota halo, sidebar running highlight & quota card, workspace & Git branch bar). |
| `lib/quota-model.mjs` | Quota parsing, single-source model group matching, 5h/weekly window aggregation, and pace/budget projection logic. |
| `lib/daily-weekly-quota.mjs` | Pure daily weekly-quota estimator (`live` / `budget`, `calendar` / `cycle` boundary), embedded verbatim into the renderer. |
| `lib/daily-quota-store.mjs` | Atomic local JSON persistence (`daily-quota-state.json`) for daily weekly-quota baselines. |
| `lib/session-status.mjs` | Pure 4-state session status state machine (`ready` / `running` / `waiting` / `error`), embedded verbatim into the renderer. |
| `lib/overlay-health.mjs` | Overlay mount health & compatibility self-healing state machine. |
| `lib/context-reader.mjs` | Conversation context token and compaction metrics reader. |
| `lib/git-context.mjs` | Workspace folder resolution, Git branch listing, dirty status check, and branch switching. |
| `lib/sidecar-panel.mjs` | Aux Pane web UI and local HTTP API for reading/updating settings and triggering relaunch/recheck. |
| `lib/settings-store.mjs` | Default settings schema, sanitization, and atomic JSON persistence (`settings.json`). |
| `lib/i18n.mjs` | Localization catalog (`en` and `zh-CN`) for both side panel and injected UI. |
| `lib/launcher-control.mjs` | Antigravity version detection and circuit-breaker-protected debug-port relaunch logic. |
| `lib/plugin-lifecycle.mjs` | Installer/uninstaller copy whitelist (`COPY_ITEMS`), atomic rollback install, and `config.json` management. |
| `lib/update-manager.mjs` | Cross-platform 24h static `latest.json` update checker, proxy-aware downloader, SHA256 verifier, and one-click updater. |
| `lib/tar-archive.mjs` | Zero-dependency pure Node.js `.tar.gz` / `.zip` builder and hardened `.tar.gz` extractor. |
| `lib/release-notes.mjs` | Conventional Commit categorizer for tag-based GitHub Release Notes (without commit short SHAs). |
| `lib/paths.mjs` | Cross-platform Antigravity data directory, `DevToolsActivePort`, and plugin installation paths. |
| `tests/*.test.mjs` | Unit tests built with Node's native `node:test` runner. |

### Local Development Workflow

1. **Edit source files** in `lib/` or `sidecars/quota/`.
2. **Run unit tests**:
   ```sh
   npm test
   ```
3. **Test install/uninstall in an isolated sandbox** (optional, does not touch your real `~/.gemini`):
   ```sh
   ./install.sh --home /tmp/agy-quota-sandbox --json
   ./uninstall.sh --home /tmp/agy-quota-sandbox --remove-data --json
   ```
4. **Deploy local changes to Antigravity**:
   ```sh
   ./install.sh
   ```
   Then toggle `agy-quota` off and on in Antigravity's **Plugins Manager** (or restart Antigravity) to reload the updated sidecar and overlays.

### Notes for Customizing, Packaging & Releasing
- **Adding new settings**: Define defaults and validation in `lib/settings-store.mjs`, add translations in `lib/i18n.mjs`, wire UI controls in `lib/sidecar-panel.mjs`, and consume the setting in `lib/renderer-ui.mjs` or `lib/cdp-injector.mjs`.
- **Adding new top-level files/directories**: Update `COPY_ITEMS` in `lib/plugin-lifecycle.mjs` if they must be bundled into `~/.gemini/config/plugins/agy-quota/` and Release archives.
- **Publishing a Release (GitHub Actions)**:
  ```sh
  git tag v1.2.1 && git push origin v1.2.1
  ```
  Source manifests do **not** need manual editing and GitHub Actions never pushes commits back to your branch. Pushing a `v*.*.*` tag runs `npm test`, stamps the tag version only into the generated Release artifacts (`agy-quota-vX.Y.Z.tar.gz`, `agy-quota-vX.Y.Z.zip`, `SHA256SUMS.txt`, `latest.json`, and categorized Release Notes without commit short IDs), and publishes the GitHub Release. When installing from a local Git clone, `./install.sh` automatically aligns the installed copy's version to the latest reachable tag without modifying source files.

---

## Acknowledgements

- Thanks to [WhiteBr1ck/agy-powertools](https://github.com/WhiteBr1ck/agy-powertools) for the inspiration and reference.
