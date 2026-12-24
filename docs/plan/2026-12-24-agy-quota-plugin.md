Related discussion: docs/discuss/2026-12-24-agy-quota-plugin.md

## Problem Statement

当前使用的 `Agy Powertools` 插件体量庞大、包含大量日常不需要的功能（多账号托管、代理拦截、费用账单、历史曲线、原生设置页改写等），且在 Antigravity 客户端版本更新或系统重启后经常无法正常加载，需要用户二次手动重启客户端。用户日常实际高频使用的仅为其中的两个轻量能力：**输入框底栏额度指示器（含点击限额弹窗）**与**输入框外框额度光环**。用户希望拥有一个极简、独立、可按标准 Antigravity 插件方式安装部署的替代插件 `agy-quota`，既不修改原生客户端文件，也能在官方客户端更新导致不兼容时安全降级并在设置面板中给出清晰提示，而不是崩溃或陷入无限重启。

## Solution

在 `/Users/jason/xyz/projects/agy-quota` 构建独立、轻量的 Antigravity 原生插件 `agy-quota`（完全替代并最终卸载 `agy-powertools`）：

- **无侵入标准插件部署**：采用标准 Antigravity 插件清单与 `sidecar` 架构，提供 `install.sh` / `uninstall.sh` 安全安装卸载，保留用户其他插件与账号数据，不修改 `/Applications/Antigravity.app` 任何文件。
- **聚焦两个核心视觉能力**：通过 CDP 远程调试端口向渲染进程注入独立命名空间（`agy-quota-*`）的轻量脚本，从客户端自带的 Redux store（`modelQuotaApi`）读取实时额度，在输入框底栏上下文圆环旁渲染额度指示器（点击展开精简限额弹窗，含周节奏摘要与手动刷新），并在输入框外框渲染 SVG 额度光环。
- **零二次重启与灵活启动策略**：提供可选轻量启动命令（直接以调试端口拉起原版 Antigravity，更新不失效且免二次重启）；同时在官方右侧辅助面板（Aux Pane）中提供 CDP 状态显示、一键手动带端口重启按钮，以及可选的“缺调试端口时自动重启一次”开关（内置熔断防循环）。
- **官方更新兼容性自检与安全降级**：注入脚本与 sidecar 具备完整的健康自检与异常隔离；当 Antigravity 更新导致 Redux 结构或输入框 DOM 变化时，插件自动停止注入、清理残余 DOM、不触发重启，并在右侧设置面板给出中/英双语兼容性告警与诊断信息。
- **双语极简设置面板**：全部配置项统一收口在右侧辅助面板中，不侵入原生设置页 DOM，支持 `English`（默认）与 `简体中文` 实时切换。

## User Stories

1. As an Antigravity user, I want to install `agy-quota` via a single `install.sh` script without closing Antigravity or affecting my other plugins and accounts, so that deployment is safe and effortless.
2. As an Antigravity user, I want to uninstall `agy-quota` cleanly via `uninstall.sh` and remove all injected DOM elements and plugin registrations, so that my environment stays clean.
3. As an Antigravity user, I want to see the active model's remaining quota directly next to the composer's context ring in the input bar, so that I always know my remaining capacity while typing.
4. As an Antigravity user, I want to toggle the composer quota indicator on or off from the plugin side panel, so that I can hide it whenever I want a cleaner input bar.
5. As an Antigravity user, I want to choose the tracked quota period for the indicator (`5h + Weekly`, `5h`, `Weekly`, or `Auto` showing the lower of 5h and weekly), so that the display matches how I monitor usage.
6. As an Antigravity user, I want to click the composer quota indicator to open a compact popover showing all model groups (e.g., `Gemini`, `Claude/GPT`) with the active group highlighted, so that I can check full account quota at a glance.
7. As an Antigravity user, I want each model group in the popover to display `5h` and `Weekly` progress bars, remaining percentages, reset countdowns, and a weekly time-progress marker with a weekly pace summary (current day of 7, surplus/deficit percentage, remaining daily average, and whether quota is projected to last until reset), so that I can pace my weekly usage accurately.
8. As an Antigravity user, I want a manual refresh button in the quota popover header, so that I can trigger an immediate quota update on demand.
9. As an Antigravity user, I want an outer SVG quota halo around the composer box reflecting the active model's remaining quota (`>=50%` teal/green, `20%-49%` amber, `<20%` red), so that low-quota states are immediately noticeable peripherally.
10. As an Antigravity user, I want to configure the halo's enable toggle, tracked period (`5h`, `Weekly`, `Auto`), and color scheme (`Semantic` vs `Monochrome`), so that the visual style fits my preference.
11. As an Antigravity user, I want all settings changes in the side panel to persist to disk and take effect immediately in the open Antigravity window without restarting, so that tuning options is instant.
12. As an Antigravity user, I want to switch the plugin UI language between `English` (default) and `简体中文` in the side panel, so that all labels, popovers, countdowns, and warnings match my preferred language.
13. As a macOS Antigravity user, I want an optional lightweight launch script/command that starts the official `/Applications/Antigravity.app` with `--remote-debugging-port` on the first launch, so that I never need a second restart and official app updates never break it.
14. As an Antigravity user who opened the original app icon directly without a debug port, I want the side panel to clearly show the missing-CDP status and provide a one-click manual relaunch button, so that I can enable the overlay on demand.
15. As an Antigravity user, I want an optional toggle in the side panel to allow automatic one-time relaunch with debug port when CDP is missing on cold start, so that I can choose convenience without losing control.
16. As an Antigravity user, I want a strict circuit breaker on automatic relaunch (at most once per cooldown window per app version), so that a misconfiguration or client update can never cause infinite restart loops.
17. As an Antigravity user, I want the plugin to detect when an Antigravity client update breaks the expected Redux quota structure or composer DOM anchors, safely degrade without crashing the host app, and show an explicit compatibility warning with detected client version and diagnostic copy button in the side panel, so that I immediately know why the overlay paused and can update or troubleshoot easily.
18. As an Antigravity user, I want `agy-quota` to use completely isolated DOM attributes, CSS class prefixes, and global variable namespaces (`agy-quota-*`), so that it never collides with Antigravity internals or an accidentally still-installed `agy-powertools`.

## Implementation Decisions

### 1. 插件清单与目录结构
- 采用标准 Antigravity 插件格式：`plugin.json`（插件 ID 为 `agy-quota`）+ `sidecars/quota/sidecar.json`（注册官方右侧辅助面板 `SIDECAR_UI_ENTRYPOINT_AUX_PANE`，标题 `Agy Quota`）+ Node.js（`>= 22.13`，零外部第三方 npm 运行时依赖，全部使用 Node 内置模块 `node:http`、`node:fs`、`node:crypto`、`node:child_process`、内置 `WebSocket`）。
- 提供统一安装/卸载入口（`install.sh` / `uninstall.sh`），安装目标为 `~/.gemini/config/plugins/agy-quota/`，并将插件注册状态原子合并写入 `~/.gemini/config/config.json`，严格保留现有其他插件与账户设置，不关闭运行中的客户端。
- 提供独立的 macOS 零二次重启启动脚本（如 `launch-antigravity.sh`），使用 `open -a Antigravity --args --remote-debugging-port=<port>` 启动官方原版应用。

### 2. 深模块划分与接口边界

- **`settings-store`**（配置持久化与校验）
  - 持久化路径：`~/.gemini/antigravity/plugin_data/agy-quota/settings.json`，使用“写临时文件 + rename”原子落盘。
  - 配置项与默认值：
    - `language`: `'en'`（枚举 `'en' | 'zh-CN'`）
    - `indicatorEnabled`: `true`
    - `indicatorPeriod`: `'both'`（枚举 `'both' | 'auto' | '5h' | 'weekly'`）
    - `haloEnabled`: `true`
    - `haloPeriod`: `'5h'`（枚举 `'5h' | 'auto' | 'weekly'`）
    - `haloTone`: `'semantic'`（枚举 `'semantic' | 'monochrome'`）
    - `autoRelaunchOnMissingCdp`: `false`
  - 损坏 JSON 或非法字段值自动回退到对应字段默认值，不抛未捕获异常。

- **`quota-model`**（纯计算与格式化引擎，零 DOM/IO 依赖）
  - 分组识别与模型映射：将当前模型标签（如 `Gemini ...`、`Claude ...`、`GPT ...`、`Orchestrator (...)`、`Argon ...`）稳定映射到对应 `groups` 分组。
  - 周期解析：`auto` 取 `5h` 与 `weekly` 中较低剩余比例；`both` 同时输出双环/双百分比；单周期按对应窗口输出。
  - 光环色阶映射：语义模式遵循 `>= 0.5` 青绿、`0.2 <= f < 0.5` 琥珀、`< 0.2` 红色；静谧单色模式输出中性低干扰单色阶。
  - 周节奏摘要计算（`weeklyPaceSummary`）：基于 `resetTimeMs` 和 7 天窗口计算当前第 `X / 7` 天、时间进度刻度位置、结余/超支百分比、剩余天数日均可用配额、以及“预计可撑至重置 / 预计提前耗尽”状态。
  - 双语倒计时与文案格式化：完整支持 `en` 与 `zh-CN`。

- **`i18n`**（轻量双语字典）
  - 仅维护 `en` 与 `zh-CN` 两套字典，覆盖侧边栏设置面板、底栏指示器 tooltip、限额弹窗、倒计时、以及兼容性/CDP 告警文案，由 sidecar 与注入脚本共享同一份词条定义。

- **`launcher-control`**（启动参数与防无限重启熔断器）
  - 检测 `/Applications/Antigravity.app/Contents/Info.plist` 中的当前客户端版本号（`CFBundleShortVersionString`）。
  - 维护本地重启状态文件（`relaunch-state.json`）：记录上次自动重启时间戳、目标版本与尝试次数。
  - **熔断规则**：
    - 仅当 `autoRelaunchOnMissingCdp === true` 且 `cdp_missing` 持续超过启动宽限期时才允许触发自动重启；
    - 同一客户端版本在 10 分钟冷却期内最多自动重启 **1 次**；若重启后依然缺失 CDP 端口，立即进入 `auto_relaunch_blocked` 状态并停止自动重启，改为在侧边栏展示明确提示与手动命令；
    - 当健康状态为不兼容（`incompatible_*`）或脚本异常（`runtime_error`）时，**绝对禁止**触发任何自动重启。
  - 手动点击侧边栏“带调试端口重启”按钮不受自动重启熔断限制，但带防重复点击节流。

- **`cdp-injector`**（CDP 发现、连接与热更新宿主）
  - 监听 Antigravity 用户数据目录下的 `DevToolsActivePort`（macOS 为 `~/Library/Application Support/Antigravity/DevToolsActivePort`，兼容 `ANTIGRAVITY_CDP_PORT_FILE` 环境变量覆盖）。
  - 通过本地 HTTP `/json/list` 发现主窗口页面目标，建立 CDP WebSocket 会话。
  - 注入自包含的 `renderer-ui` 前端脚本（统一使用 `__agyQuotaRuntime`、`data-agy-quota-root`、`.agy-quota-*` 独立命名空间），并支持：
    - 设置变更时实时下发最新配置，无需重刷页面；
    - 页面导航/热重载后自动重新注入；
    - 轮询或接收前端上报的健康状态快照（`HealthReport`）；
    - sidecar 退出或卸载时执行清理逻辑，移除所有注入 DOM 与样式节点。

- **`renderer-ui`**（原生输入框前端注入脚本）
  - **严格异常边界**：所有生命周期钩子、DOM 观察器（`MutationObserver`）、定时轮询均包裹在 `try/catch` 中，任何错误只记录到内部健康状态并触发安全降级，绝不向宿主页面抛出未捕获异常。
  - **数据读取**：通过 React Fiber 遍历定位 Antigravity Redux store，读取 `modelQuotaApi.queries.all.data.groups` 与当前激活模型标签；点击弹窗刷新按钮时调用 store/API 刷新或触发重新拉取。
  - **输入框底栏指示器**：定位输入框底栏上下文圆环容器，在其右侧插入带双环/单环 SVG 与百分比文本的按钮；点击切换限额弹窗（按截图样式渲染标题+刷新图标、模型分组列表、活跃蓝点、5h/周进度条、周时间进度刻度竖线、周节奏摘要；点击弹窗外区域或按 `Esc` 关闭）。
  - **输入框外框光环**：定位输入框外层容器，挂载 `pointer-events: none` 的绝对定位 SVG 描边与柔和发光层，按当前模型剩余额度动态绘制进度与色彩，遵守 `prefers-reduced-motion`。
  - **兼容性自检状态机**（启动后宽限 15 秒等待宿主界面完成渲染，超时仍失败则上报不兼容并自动清理注入节点停止重试）：

```text
HealthStatus =
  | { state: 'cdp_missing', appVersion, autoRelaunchBlocked: boolean }
  | { state: 'connecting', appVersion }
  | { state: 'ok', appVersion, activeModel, groupCount, lastSyncedAt }
  | { state: 'incompatible_store', appVersion, detail }
  | { state: 'incompatible_dom', appVersion, detail }
  | { state: 'runtime_error', appVersion, detail }
```

- **`sidecar-panel`**（官方右侧辅助面板 Aux Pane）
  - 启动仅监听 `127.0.0.1` 的本地 HTTP 服务（按 Antigravity sidecar 协议暴露 UI 路由与本地 API）。
  - 页面布局极简、自适应明暗主题：
    1. **顶部状态卡片**：
       - 正常连接：显示已连接状态、当前检测到的 Antigravity 版本号；
       - 缺少 CDP 端口：显示原因说明 + “一键带调试端口重启”按钮 + 零重启启动命令复制；
       - 兼容性告警（`incompatible_store` / `incompatible_dom` / `runtime_error`）：高亮提示“当前插件暂不兼容此版本 Antigravity，已安全停用注入，原生功能不受影响”，展示检测到的客户端版本与失效模块，提供“重新检测”与“复制诊断信息”按钮。
    2. **配置表单**（所有改动立即持久化并热推给前端）：
       - 语言选择：`English` / `简体中文`
       - 输入框额度指示器：开关 + 额度周期下拉
       - 输入框额度光环：开关 + 光环额度周期下拉 + 光环配色下拉
       - 启动行为：冷启动缺调试端口时自动重启一次开关

- **`plugin-lifecycle`**（安装与卸载模块）
  - 复制插件文件到 `~/.gemini/config/plugins/agy-quota/`，写入安装元数据，安全更新 `~/.gemini/config/config.json` 中 `plugins["agy-quota"]` 条目；卸载时反注册并移除插件目录（可选保留或清理 `plugin_data/agy-quota`）。

## Testing Decisions

- **测试原则**：仅测试各深模块的外部行为与边界契约，不绑定内部实现细节或脆弱的 DOM 私有结构。使用 Node.js 内置 `node:test` 与 `node:assert/strict`，零测试框架外部依赖。
- **需要编写单元测试的模块**：
  1. **`quota-model`**：
     - 不同模型名（Gemini、Claude、GPT、Orchestrator 包装名、未知模型）到额度分组的映射边界；
     - `auto` / `5h` / `weekly` / `both` 在单桶缺失、0%、100%、已过重置时间时的计算结果；
     - 光环阈值边界（`0.50` 青绿、`0.49` 琥珀、`0.20` 琥珀、`0.19` 红色、`0` 红色）与单色模式；
     - `weeklyPaceSummary` 在周期初期、中期结余、中期超支、最后一天、满额/无重置时间等边界条件；
     - 中英文倒计时与周节奏文案格式化。
  2. **`settings-store`**：
     - 首次启动默认配置生成（确认默认语言为 `en`、`autoRelaunchOnMissingCdp` 为 `false`）；
     - 合法更新原子落盘与重新读取一致性；
     - 未知字段、非法枚举值与损坏 JSON 文件时的安全清洗与回退。
  3. **`launcher-control`**：
     - 自动重启熔断状态机：首次允许、冷却期内二次拦截、跨版本重置允许、不兼容状态下绝对禁止重启；
     - macOS 启动命令参数拼接。
  4. **`plugin-lifecycle`**：
     - 在隔离临时目录中模拟安装与卸载，验证 `config.json` 保留其他已有插件配置（如 `agy-powertools` 或其他第三方插件）、正确写入/移除 `agy-quota` 注册项。
- **测试基准**：新仓库尚无历史测试，直接在仓库内建立 `tests/*.test.mjs` 并通过 `npm test`（`node --test`）统一运行。

## Out of Scope

- 不支持多账号管理、账号切换、OAuth 凭证托管或 WebDAV 同步。
- 不做网络代理拦截、费用/Token 速率统计、消费账单或历史消耗曲线。
- 不向 Antigravity 原生设置页注入任何自定义设置项。
- 不修改 `/Applications/Antigravity.app` 内部文件或签名。
- 首版以 macOS 为主要运行与验证平台（`paths` 预留跨平台路径解析结构，但启动器脚本聚焦 macOS）。
- 仅支持 `English` 和 `简体中文` 两种语言，不维护其他语种翻译。

## Further Notes

- 命名空间隔离：所有前端注入变量、DOM `data-testid` / `data-agy-quota-root`、CSS 类名均以 `agy-quota` 为前缀，确保即使用户在切换过渡期尚未卸载 `agy-powertools` 也不会产生冲突。
- 完成 `agy-quota` 开发与本机验证后，用户可按需运行 `agy-powertools` 自带的 `uninstall.sh` 卸载原版插件，仅保留 `agy-quota`。
