# Agy Quota

Minimal, zero-dependency Antigravity plugin focused on quota visibility and lightweight status indicators:

1. **Composer Context Ring & Popover**: Displays current conversation context usage (`0%` on empty chats) with a compact breakdown popover (compaction badge, used/free tokens, cached context vs new input split).
2. **Composer Quota Indicator & Popover**: Remaining quota next to the context ring (`Auto`, `5h`, `Weekly`, or `5h + Weekly`), 6 selectable color palettes (`Status`, `Ocean`, `Aurora`, `Coral`, `Sunset`, `Slate`), optional compact period labels (`5h / W`), customizable decimal precision (`0 / 1 / 2`), and a full account quota popover with weekly pace summary and manual refresh.
3. **Composer Quota Halo**: Outer SVG quota halo around the composer frame (`>=50%` teal, `20%-49%` amber, `<20%` red; `Status Color` or `Monochrome`).
4. **Sidebar Running Highlight**: Subtle 3px left breathing bar and soft tint on active sidebar conversations (amber when waiting for confirmation).
5. **Side Panel Controls & Compatibility Guard**: Native Antigravity Aux Pane with `English` (default) / `简体中文` switching, master enable toggle, CDP status, one-click auto-port relaunch, optional circuit-breaker-protected auto-relaunch, and safe degradation on incompatible Antigravity updates.

## Install with AI Agent

Copy and send the prompt below to any AI coding agent (Antigravity, Claude Code, Codex, etc.) to install or upgrade `agy-quota` automatically. Replace `<repo-url-or-local-path>` with the Git repository URL or local project path:

```text
请帮我安装 Agy Quota 插件：<repo-url-or-local-path>
1. 先阅读项目根目录的 README.md；
2. 检查本地 Node.js 版本（需要 >= 22.13），优先使用已有 Node.js 运行环境；
3. 如果提供的是 Git 仓库地址，先浅克隆到临时目录（git clone --depth 1）；如果是本地目录则直接使用；
4. 运行项目自带的安装脚本 ./install.sh --json，保留我现有的其他插件、账户设置和聊天记录，不要强制退出当前正在运行的 Antigravity 客户端；
5. 安装完成后核对 ~/.gemini/config/plugins/agy-quota/.agy-install.json、plugin.json 中的版本号以及 ~/.gemini/config/config.json 中的启用状态并向我汇报；
6. 最后提醒我重启 Antigravity（或热重载插件）以生效。
```

### Standard Agent Execution Steps

Agents installing this plugin should follow these exact steps:

1. **Verify runtime**:
   ```sh
   node -v   # must be >= v22.13.0
   ```
2. **Obtain source** (skip if already in a local clone):
   ```sh
   git clone --depth 1 <repo-url> /tmp/agy-quota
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
   - Remind the user to restart Antigravity (or toggle `agy-quota` off and on in Plugins Manager if already installed). On cold start without a debug port, click **Relaunch with Debug Port** in the `Agy Quota` side panel or use `./launch-antigravity.sh`.

## Manual Install

Requires Node.js >= 22.13:

```sh
./install.sh
```

Restart Antigravity once after installation. Other plugins, accounts, and chat history are preserved.

## Zero-Relaunch Startup (macOS)

To launch Antigravity with an auto-assigned local debug port on the first launch (no second restart, avoids port 9222 conflicts, survives official app updates):

```sh
./launch-antigravity.sh
```

Or run directly:

```sh
open -a "/Applications/Antigravity.app" --args --remote-debugging-port=0
```

## Uninstall

```sh
./uninstall.sh
```

Pass `--remove-data` to also remove saved settings in `~/.gemini/antigravity/plugin_data/agy-quota/`.

## Test

```sh
npm test
```
