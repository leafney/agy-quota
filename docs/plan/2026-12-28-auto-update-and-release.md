Related discussion: docs/discuss/2026-12-28-auto-update-and-release.md

## Problem Statement

当前 `agy-quota` 插件没有内置版本更新检测能力，用户无法及时得知新版本发布；即便在 GitHub 上手动发现了新版本，也需要经历浏览器下载压缩包、手动解压、打开终端执行安装脚本等繁琐步骤。同时，若直接轮询 GitHub REST API 会频繁触发每小时 60 次的匿名限流（在共享代理出口 IP 下尤为严重），且项目尚缺少基于 Git Tag 的标准化跨平台打包发布流水线与 Windows 原生安装入口，发版依赖手工同步多处版本号与手动整理更新日志，容易出错。

## Solution

构建一套零外部依赖、原生适配 **macOS / Linux / Windows** 的端到端版本更新与自动发布体系：

- **无 API 限流的静态清单检测**：通过 GitHub Release 固定静态资产 `latest.json` 检测最新版本，完全绕开 `api.github.com` 限流；默认每 24 小时后台静默检测一次，并提供独立 Switch 开关可关闭自动检测，同时支持手动点击立即检查。
- **克制且可定制的提醒体验**：
  - 辅助面板顶部始终展示紧凑的版本更新提示条（含一键更新、查看 Release、忽略此版本）；
  - 辅助面板「版本更新」区新增 **「输入框更新提醒」Switch 开关（默认关闭）**：开启后，有新版本时在底栏额度双环中心显示小红点，并在账号额度弹窗最顶部展示可点击的“有最新版本”横幅，点击即自动执行版本更新；关闭时仅在辅助面板查看更新提示，绝不干扰主界面。
- **跨平台一键更新与安全回滚**：使用纯 Node.js 完成跨平台代理感知下载、SHA256 完整性校验、内置 `.tar.gz` 安全解包（零外部 CLI 依赖）、备份旧版目录并原子替换，出错自动回滚，全程保留用户配置与其他插件；更新完成后绝不强退 Antigravity，仅提示用户按各自平台手动重载或重启生效（macOS 附带手动点击的带调试端口重启按钮）。
- **基于 Tag 的自动化发布流水线**：推送 `v*.*.*` 标签自动触发 GitHub Actions，校验三处版本号一致并跑通测试后，打包跨平台通用压缩包（含 Windows 入口脚本）、生成 `SHA256SUMS.txt`、`latest.json` 及按 `feat`/`fix` 等类型分组且不含 commit short ID 的 Release Notes，并自动发布正式 GitHub Release；同时配套本地一键版本同步命令。

## User Stories

1. As a user, I want the plugin to silently check for new releases once every 24 hours without hitting GitHub REST API rate limits, so that I stay informed reliably even behind shared proxy IPs.
2. As a user, I want a Switch toggle in the side panel to disable automatic update checks while keeping a manual "Check for Updates" button, so that I have full control over background network requests.
3. As a user who prefers a distraction-free workspace, I want update notifications to appear only in the side panel by default, so that the main composer UI stays clean unless I explicitly opt in.
4. As a user who rarely opens the side panel, I want an optional Switch toggle (off by default) that places a small red dot at the center of the composer's concentric quota rings and adds a clickable update banner at the very top of the Account Quota popover when a new version is available, so that I can notice and trigger updates in one click.
5. As a user, I want to click "Dismiss this version" in the side panel so that a release I choose to skip stops showing both the side panel banner and the composer dot/popover banner until a newer version is published or I check manually.
6. As a user on macOS, Linux, or Windows, I want one-click in-app updating that downloads the official GitHub Release tarball, verifies its SHA256 checksum, extracts safely without requiring external shell tools, and replaces the plugin files with automatic rollback on failure, so that updating is effortless and safe.
7. As a user, I want my saved plugin settings and all other installed Antigravity plugins to be completely preserved during an update, so that upgrading never breaks my setup.
8. As a user in a proxied network environment, I want update checks and downloads to automatically respect system/environment proxy settings while keeping local loopback CDP connections strictly direct and requiring zero extra proxy settings in the UI, so that updates work out of the box without configuration overhead.
9. As a user whose network temporarily blocks GitHub, I want failed automatic checks to stay silent and failed manual checks or one-click updates to display a clear error alongside a direct link to the GitHub Release page, so that I always have a manual fallback.
10. As a user currently running an AI conversation, I want one-click updates to never force-quit Antigravity, instead showing a clear post-update prompt to reload or restart when convenient (with an optional manual relaunch button on macOS), so that my active chat is never interrupted.
11. As a Windows user who downloads a release ZIP manually, I want native Windows install and uninstall command scripts bundled in the archive, so that I can install or remove the plugin without POSIX shell tooling.
12. As a maintainer, I want a single local command to bump and keep all manifest version fields synchronized, so that I never forget to update one of the version locations before tagging.
13. As a maintainer, I want pushing a `v*.*.*` Git tag to automatically validate version parity, run unit tests, package cross-platform `.tar.gz` and `.zip` archives with checksums and `latest.json`, and publish a GitHub Release with categorized commit-message release notes (without short commit SHAs), so that releasing is repeatable and zero-effort.

## Implementation Decisions

### 1. 深模块划分与职责边界

- **`tar-archive`（纯 Node.js 零依赖归档模块）**
  - 基于 Node.js 内置 `node:zlib` 实现 POSIX ustar `.tar.gz` 的打包与解包，在 macOS / Linux / Windows 三平台行为完全一致，不依赖外部 `tar` / `unzip` / PowerShell。
  - 解包内置严格安全边界：拒绝绝对路径、Windows 盘符路径、包含 `..` 的路径穿越条目、符号链接/硬链接逃逸以及超出上限的归档大小；支持长文件名扩展头，并保留可执行脚本权限位。

- **`update-manager`（跨平台更新检测、代理感知下载与原子更新控制器）**
  - **版本比较与清单校验**：纯函数实现语义化版本比较（兼容 `v` 前缀）与 `latest.json` Schema 校验；严格校验清单和下载链接仅指向受信任的 GitHub 官方域名（`github.com` 及其官方 Release 附件 CDN 域名），拒绝重定向到不可信第三方主机。
  - **跨平台代理感知外网请求**：仅针对更新模块的公网 HTTPS 请求解析代理配置（优先环境变量 `HTTPS_PROXY` / `HTTP_PROXY` / `ALL_PROXY`，其次按平台读取系统代理：macOS 系统代理配置、Windows 注册表代理配置；遵守 `NO_PROXY`），通过原生 HTTP `CONNECT` 隧道完成安全 TLS 握手与重定向跟踪（最多 5 跳），且完全不改动本地 `127.0.0.1` CDP 与辅助面板的直连行为。
  - **24 小时静默调度与状态持久化**：在插件数据目录持久化更新检测状态文件（上次检查时间戳、缓存的最新版本元数据、忽略的版本号、已安装待重启版本号）；当 `autoUpdateCheckEnabled === true` 且距上次检查满 24 小时时自动触发一次静默检测（后台定时器按小时巡检是否到期，避免长期不重启客户端时错过检测）。
  - **安全一键更新与回滚**：全局互斥防并发执行；下载至隔离临时目录 → 使用 `node:crypto` 比对 SHA256 → 使用 `tar-archive` 解包 → 校验解包目录内的插件清单 ID 与版本号匹配 → 将现有安装目录重命名为同级备份目录 → 复用插件安装逻辑写入新版本并同步安装元信息 → 清理临时文件与备份；任一步骤失败均自动恢复备份目录。

- **`release-notes`（提交日志分类生成模块）**
  - 解析自上一个语义化版本标签（若为首个标签则自仓库初始提交）以来的全部 commit subject，剔除任何短哈希 ID，按 Conventional Commits 前缀归纳为清晰的英文/双语可读分类分组（`Features`、`Bug Fixes`、`Improvements`、`Documentation`、`Other Changes`），并支持对同组条目做规范化渲染。

- **发布打包与版本同步工具链（CI + 本地脚本）**
  - 本地版本同步脚本：一键同步更新全部 3 处版本声明（包清单、插件清单、Sidecar 清单环境变量）并提供一致性校验模式。
  - 跨平台发布打包脚本：按插件运行时白名单（含跨平台安装/卸载脚本与双语说明文档，排除测试、规划文档与预览图）产出 `.tar.gz`、`.zip`、`SHA256SUMS.txt`、`latest.json` 及分类 Release Notes。
  - GitHub Actions 发布工作流：监听 `v*.*.*` 标签推送（并支持手动触发），依次执行版本一致性校验 → 单元测试 → 打包产物生成 → 自动创建正式 GitHub Release 并挂载附件。

- **现有模块增量扩展**
  - **配置存储（`settings-store`）**：新增 `autoUpdateCheckEnabled`（布尔值，默认 `true`）与 `composerUpdateBadgeEnabled`（布尔值，默认 `false`）。
  - **路径管理（`paths`）**：在插件数据目录下新增更新状态持久化文件路径。
  - **安装生命周期（`plugin-lifecycle`）**：将 Windows 原生安装/卸载批处理入口纳入运行时复制白名单，并支持安全覆盖安装与失败回滚。
  - **国际化（`i18n`）**：补齐中/英双语更新模块全部词条（设置项、辅助面板更新条、输入框弹窗顶部横幅、进度状态、错误提示与各平台重载引导）。
  - **辅助面板（`sidecar-panel`）**：
    - 顶部状态卡下方按需展示紧凑更新横幅（发现新版本、更新进度、更新完成待重启、失败兜底链接）；
    - 新增「版本更新」设置卡片：包含「自动检查更新」开关、「输入框更新提醒」开关、当前版本与上次检测时间显示以及「检查更新」手动按钮；
    - 暴露鉴权本地接口用于手动检查、执行一键更新与忽略当前检测版本。
  - **CDP 宿主与前端渲染层（`cdp-injector` / `renderer-ui`）**：
    - Sidecar 将精简的更新状态快照热推给渲染进程，并注册 CDP 绑定允许渲染层直接发起一键更新请求；
    - 当 `composerUpdateBadgeEnabled === true` 且存在未忽略的新版本（或处于更新中/已更新待重启状态）时：
      1. 在底栏额度圆环 SVG 中心点 `(9, 9)` 绘制醒目但不刺眼的小红点；
      2. 在账号额度弹窗最顶部（标题栏上方）渲染紧凑可点击横幅：可点击状态提示有最新版本并触发一键更新，更新中显示进度，更新完成后提示重启/重载生效（macOS 可选点击带调试端口重启或按提示手动操作），失败时展示简洁失败提示；
    - 当 `composerUpdateBadgeEnabled === false` 时，主界面与额度弹窗均不渲染任何更新提示元素。

### 2. 核心契约与状态机原型

#### `latest.json` 清单 Schema

```json
{
  "id": "agy-quota",
  "version": "1.2.0",
  "tag": "v1.2.0",
  "publishedAt": "2026-12-28T00:00:00Z",
  "releaseUrl": "https://github.com/leafney/agy-quota/releases/tag/v1.2.0",
  "assets": {
    "tarball": {
      "name": "agy-quota-v1.2.0.tar.gz",
      "url": "https://github.com/leafney/agy-quota/releases/download/v1.2.0/agy-quota-v1.2.0.tar.gz",
      "sha256": "<64-char-hex>"
    },
    "zip": {
      "name": "agy-quota-v1.2.0.zip",
      "url": "https://github.com/leafney/agy-quota/releases/download/v1.2.0/agy-quota-v1.2.0.zip",
      "sha256": "<64-char-hex>"
    }
  }
}
```

#### 更新控制器状态机

```text
UpdatePhase =
  | 'idle'                    // 尚未检测或缓存已过期等待检测
  | 'checking'                // 正在请求 latest.json
  | 'up_to_date'              // 当前已是最新正式版
  | 'available'               // 检测到更高正式版（受 dismissedVersion 过滤展示）
  | 'downloading'             // 正在下载发布包
  | 'verifying'               // 正在校验 SHA256 与解包清单
  | 'installing'              // 正在备份旧目录并原子替换插件文件
  | 'updated_pending_reload'  // 已替换完成，等待用户手动重载或重启生效
  | 'error'                   // 检查或更新失败（保留原版本并给出 Release 兜底链接）
```

#### 辅助面板新增本地 API 契约

- `GET /api/status`：响应体新增 `update` 状态对象（含 `phase`、`currentVersion`、`latestVersion`、`releaseUrl`、`lastCheckedAt`、`dismissedVersion`、`hasAvailableUpdate`、`canOneClickRelaunch`、`error`）。
- `POST /api/update/check`：忽略 24 小时缓存立即检查更新（带 10 秒防连点节流），返回最新状态快照。
- `POST /api/update/apply`：触发一键下载校验与替换安装（防并发重入），返回最新状态快照。
- `POST /api/update/dismiss`：记录当前检测到的 `latestVersion` 为 `dismissedVersion` 并持久化，返回最新状态快照。

## Testing Decisions

- **测试原则**：仅测试各深模块的外部契约、边界输入、安全防护与故障回滚行为，使用 Node.js 内置 `node:test` 与 `node:assert/strict`（零第三方测试框架依赖），通过本地环回 HTTP 测试桩与临时目录覆盖网络与文件系统场景，不访问真实外网。
- **需要测试的模块**：
  1. **`tar-archive`**：
     - 正常多级目录与可执行文件打包/解包往返一致性；
     - 安全边界拦截：含 `..` 路径穿越、绝对路径、Windows 盘符路径、符号链接条目必须拒绝并报错。
  2. **`update-manager`**：
     - Semver 比较边界（含 `v` 前缀、主/次/修订号进位、同版本与降级不触发更新）；
     - `latest.json` 合法性校验与非 GitHub 域名拦截；
     - 24 小时自动检测节流、关闭自动检测开关时不触发后台检测、忽略版本逻辑（同版本隐藏，更高版本重新提示，手动检测不受忽略屏蔽）；
     - 完整端到端一键更新流程（本地模拟 HTTP 服务提供 `latest.json` 与 `.tar.gz`）：正常更新替换与保留其他插件配置、SHA256 不匹配拒绝替换且保留旧版本、清单 ID/版本不匹配时自动回滚恢复旧目录。
  3. **`release-notes`**：
     - Conventional Commits 分类归纳（`feat`、`fix`、`style`/`refactor`、`docs`、`chore`/其他）；
     - 确认输出中完全不包含 commit short ID、支持空提交列表及单分类场景。
  4. **`settings-store` & `renderer-ui`**：
     - 校验新增两个设置项的默认值（`autoUpdateCheckEnabled: true`、`composerUpdateBadgeEnabled: false`）与非法值清洗；
     - 校验注入脚本语法编译与关键红点/弹窗横幅钩子存在。
- **现有测试基准**：沿用仓库现有 `tests/*.test.mjs` 与 `npm test` 统一执行入口。

## Out of Scope

- 不支持预发布版（alpha / beta / rc）渠道切换或版本降级回退选择器。
- 不提供第三方下载镜像/加速站自定义配置项（避免增加用户配置负担与供应链风险）。
- 不为 Windows / Linux 实现自动强杀并拉起 Antigravity 进程的强制重启逻辑。
- 不支持静默后台自动下载并覆盖安装（必须由用户显式点击一键更新）。
- 不接入任何外部遥测统计或第三方更新托管服务（如自建后端服务器）。

## Further Notes

- 跨平台打包的 `.tar.gz` 与 `.zip` 内容一致，均包含全平台通用 Node.js 代码及 macOS/Linux/Windows 三平台安装脚本，确保不同系统用户无论自动更新还是手动下载都能获得一致体验。
- 首次发布前本地尚未存在任何 GitHub Release 时，自动检测收到 `404` 应视为“尚无已发布版本”并静默记录检查时间，绝不向用户报异常弹窗。
- 推送第一个 Tag（如 `v1.2.0`）发布正式 Release 后，现有用户的 24 小时自动检测与手动检测即可自动发现 `latest.json` 并激活完整闭环。
