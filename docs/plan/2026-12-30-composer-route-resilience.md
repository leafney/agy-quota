Related discussion: docs/discuss/2026-12-30-composer-route-resilience.md

## Problem Statement

当用户在已运行超过 15 秒的 Antigravity 窗口中点击「新建对话」或进行页面路由切换时，客户端会先卸载旧对话的输入框组件、再异步挂载新对话的输入框。当前插件把脚本冷启动后的总运行时长作为唯一宽限期，导致在切换路由的过渡帧中一旦短暂找不到输入框选择器，就会立刻误判为「Antigravity 更新导致输入框界面结构变化（`incompatible_dom`）」，弹出红框兼容性告警并锁死前端 DOM 观察器与定时轮询。

结果是：新对话窗口刚打开时看不到额度指示器，右侧面板闪现严重的版本不兼容提示，只能被动等待 2–3 秒后由外部 CDP 轮询意外触发一次同步才恢复；如果停留在无会话 ID 的空白新对话首页或设置页等不含输入框的视图，插件甚至会一直停留在红框误报状态，直到用户手动点击「重新检测」。同时，路由切换卸载旧输入框后，已脱离文档的 DOM 引用、`ResizeObserver` 和已打开的弹窗也未及时清理。

## Solution

将渲染进程的健康度、不兼容判定与自愈逻辑抽离为独立的纯状态机模块，替换原有依赖固定冷启动时间的粗粒度判断，彻底消除路由切换误报与 2–3 秒挂载延迟：

- **已挂载兼容性锁存**：同一次客户端运行周期内，只要成功挂载过至少一次输入框，即确认当前客户端 DOM 结构兼容；后续切到新建对话过渡帧或设置页等暂无输入框的页面时，不再触发红框不兼容告警，保持「运行正常」与实时 DOM 监听，新输入框出现后在下一渲染帧（毫秒级）立即挂载。
- **连续缺失计时替代进程总时长**：冷启动尚未挂载过时，不依赖硬编码的官方 URL 路由表，而是分别对额度数据和输入框 DOM 按「连续缺失时长满 15 秒」判定不兼容（输入框缺失仅在额度数据就绪后开始计时，冷启动期路由切换会重置连续缺失计时）。
- **可控自愈与严格异常隔离**：若冷启动因停在非对话页或网络缓慢超过 15 秒触发 `incompatible_dom` 或 `incompatible_store`，在后续路由切换或低频探活（每 4 秒）发现目标恢复可用时自动解除降级并恢复正常；仅当发生真实 JavaScript 运行时异常（`runtime_error`）时彻底停摆所有自动入口（含外部上下文/Git 同步回调），必须由用户手动「重新检测」或重载插件恢复。
- **即时挂载与资源卫生**：路由切换时追加一帧异步复检以贴合 React 提交时机；每次同步自动清理已脱离文档的旧底部挂载、目录分支栏、光环与 `ResizeObserver`，并在锚点卸载时自动关闭残余弹窗。

## User Stories

1. As an Antigravity user with an active conversation, I want clicking "New Chat" to render the quota indicator and halo in the new composer immediately without waiting 2–3 seconds, so that quota visibility feels native and instantaneous.
2. As an Antigravity user, I want switching conversations or starting a new chat after Antigravity has been open for more than 15 seconds never to flash a red "Compatibility Warning" in the plugin side panel, so that I am not alarmed by false incompatibility errors.
3. As an Antigravity user, I want visiting non-chat pages such as Settings or Plugins after the plugin has already connected to keep the side panel status healthy and keep sidebar running-conversation highlights working, so that navigating the app does not degrade unrelated features.
4. As an Antigravity user who returns from Settings or another non-chat view to a conversation or new chat, I want the composer overlays to re-mount automatically on the first rendered frame, so that I never have to click "Re-check".
5. As an Antigravity user who launches Antigravity directly onto a non-chat page (or during slow initial network loading) for more than 15 seconds, I want the plugin to automatically self-heal and clear its compatibility warning as soon as I open a chat view or quota data arrives, so that transient cold-start conditions do not require manual intervention.
6. As an Antigravity user after a genuinely breaking Antigravity update where the composer selector never appears on chat pages for 15 continuous seconds, I want the plugin to safely degrade to `incompatible_dom` without crashing or restarting Antigravity, so that compatibility protection remains reliable.
7. As an Antigravity user who opens a quota, context, or Git branch popover and then clicks "New Chat", I want any popover anchored to the unmounted composer to close automatically, so that no orphaned floating popup remains on screen.
8. As an Antigravity user who switches across dozens of conversations in a long session, I want detached composer DOM references and `ResizeObserver` instances from unmounted views to be pruned automatically, so that memory and observer callbacks do not accumulate over time.
9. As an Antigravity user, if an unexpected JavaScript `runtime_error` occurs inside the injected overlay, I want every automatic trigger (DOM observer, polling timer, route hooks, and host context/Git sync callbacks) to stop completely until I manually re-check or reload, so that errors never loop or degrade host performance.

## Implementation Decisions

### 1. 深模块抽取：覆盖层健康度与恢复状态机（`overlay-health`）
抽取一个纯逻辑、零外部依赖、自包含的状态机模块，集中封装冷启动宽限、连续缺失计时、已挂载锁存、低频自愈和运行时异常停摆规则，并由渲染注入脚本直接复用同一实现，避免双份逻辑漂移。

```text
HealthState =
  | 'connecting'
  | 'ok'
  | 'disabled'
  | 'incompatible_store'
  | 'incompatible_dom'
  | 'runtime_error'

StateMachine Internal State:
  state: HealthState
  detail: string
  hasMountedDomOnce: boolean
  storeMissingSince: number | null
  domMissingSince: number | null
  lastSelfHealProbeAt: number

Transitions:
  1. Runtime error:
     any -> runtime_error (hard stop; blocks observer, poll, route, and host sync)
  2. Store missing (no quota groups yet):
     - If hasMountedDomOnce === false:
       accumulate storeMissingSince; when continuous missing >= 15s and
       (!hasAnyProvider || (!liveFetchInflight && lastAutoFetchAttemptAt > 0))
       -> incompatible_store (cleanup mounts)
     - While in incompatible_store:
       allow route change or low-frequency probe (every 4s) to re-check;
       once quota groups arrive -> exit incompatible_store cleanly
  3. DOM missing (triggers.length === 0 or matchedCardCount === 0, quota ready):
     - If hasMountedDomOnce === true:
       stay 'ok' (keep observer active, prune detached mounts, keep sidebar sync)
     - If hasMountedDomOnce === false:
       accumulate domMissingSince (reset on route change during cold start);
       when continuous missing >= 15s -> incompatible_dom (cleanup mounts)
     - While in incompatible_dom:
       allow route change or low-frequency probe (every 4s) to re-check;
       once triggers & composer card match -> hasMountedDomOnce = true, state = 'ok'
  4. Mounted successfully (matchedCardCount > 0):
     hasMountedDomOnce = true, storeMissingSince = null, domMissingSince = null, state = 'ok'
  5. Manual recheck:
     clears runtime_error / incompatible_* and resets missing timers so a fresh check runs immediately
```

### 2. 渲染进程运行时集成（`renderer-ui`）
- **接入健康度状态机**：用独立状态机替换原有的 `startedAt` / `elapsed > GRACE_MS` 固定宽限判断。
- **观察器与定时器门控**：
  - `MutationObserver`：在 `runtime_error` 或 `disabled` 时跳过；在 `ok` / `connecting` 时正常运行；在 `incompatible_dom` 时允许响应外部 DOM 变更（带正常 rAF 合并与自愈节流），在 `incompatible_store` 时跳过高频 DOM 回调、交由低频探活与路由切换处理。
  - `pollTimer`：在 `runtime_error` 时彻底停止执行；在 `incompatible_dom` / `incompatible_store` 时按低频自愈间隔（4 秒）尝试探测一次；在 `ok` / `connecting` 时按原周期（1.5 秒）同步。
  - `onRouteChange`：在 `runtime_error` 时直接跳过；否则通知状态机记录路由切换（冷启动期重置连续缺失计时，降级态触发一次自愈复检），同步执行一次 `syncAll()` 并追加一帧 `requestAnimationFrame` 复检以覆盖 React 异步提交。
  - 外部宿主回调（`applyContextUsage`、`applyGitContext`、`applySettings`、`applyUpdateState`）：仅在非 `runtime_error` 状态下触发 `syncAll()`；仅 `recheck()` 允许从 `runtime_error` 显式重置恢复。
- **无输入框视图与过渡帧保活**：
  - 每次 `syncAll()` 开始阶段执行 `pruneDetachedMounts()`，移除宿主节点已 `!isConnected` 的底部额度容器、目录分支栏、光环及对应 `ResizeObserver`；若当前已打开弹窗且 `popoverAnchor` 已脱离文档，自动调用 `closePopover()`。
  - 当 `hasMountedDomOnce === true` 且本帧未找到输入框时，仍继续执行 `syncSidebarRunning()`，保持左侧栏运行中会话高亮不受页面切换影响，并维持 `health.state = 'ok'`。

### 3. 侧栏与宿主机侧兼容性
- 侧栏健康状态枚举保持完全兼容（无需新增状态枚举或修改面板协议），不破坏现有中英文状态卡片与「重新检测 / 复制诊断信息」交互。
- 诊断信息保留 `detail` 语义，方便区分冷启动真实不兼容与运行时错误。

## Testing Decisions

- **测试原则**：聚焦状态机的外部行为契约与关键边界跃迁，不耦合内部私有字段或脆弱的 DOM 细节；沿用项目现有 `node:test` 与 `node:assert/strict`（零外部依赖）。
- **测试覆盖模块**：
  1. **覆盖层健康度状态机模块（新增专项单测）**：
     - 冷启动正常流程：短时找不到数据/DOM 保持 `connecting`，就绪后切为 `ok` 并锁存 `hasMountedDomOnce`。
     - 新建对话与切页防误报：挂载成功后超过 15 秒、甚至数小时后再遇到 0 个输入框（过渡帧或设置页），始终保持 `ok`、不触发 `incompatible_dom`，且不要求清理已存在侧栏能力。
     - 冷启动连续缺失计时：额度就绪后才开始累计 DOM 缺失时长；冷启动期路由切换重置缺失计时；连续缺失满 15 秒正确降级为 `incompatible_dom` 或 `incompatible_store`。
     - 自动自愈边界：`incompatible_dom` / `incompatible_store` 在路由切换或达到 4 秒低频探活间隔后允许探活，目标恢复时自动切回 `ok`；未达探活间隔时节流跳过。
     - 严格异常停摆：`runtime_error` 下观察器、轮询、路由切换与外部同步回调全部拦截，仅手动 `recheck` 可重置恢复。
  2. **渲染脚本编译与集成校验（更新现有配额模型单测）**：
     - 校验生成的渲染注入脚本可通过语法编译（`new Function`），且包含状态机接入、脱离节点修剪与路由 rAF 复检逻辑。
- **全量回归**：运行项目全套单元测试验证无回归。

## Out of Scope

- 不硬编码 Antigravity 的内部 URL 路由白名单或黑名单（如 `/settings`、`/customizations`），避免官方调整路由命名导致漏报或维护负担。
- 不新增侧栏 UI 开关或新增中间态状态卡片枚举，保持极简面板布局不变。
- 不改动 CDP 发现、端口连接与自动重启熔断策略（不兼容状态仍绝对禁止触发任何自动重启）。
- 不修改 Antigravity 原生客户端文件或绕过标准插件安装方式。

## Further Notes

- 状态机函数保持自包含、无模块外部闭包引用，使单测直接验证的纯函数与注入浏览器渲染进程的执行逻辑完全一致，杜绝双份副本不同步的问题。
