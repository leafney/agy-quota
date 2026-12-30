Related discussion: docs/discuss/2026-12-30-daily-weekly-quota-estimate.md

## Problem Statement

当前账号额度弹窗在周额度进度条下方提供「第 X / 7 天」、「结余/超支」与「后续日均」指标，但「后续日均」按实时剩余额度除以精确剩余小数天数计算，既无法直接回答「今天这一天按剩余周天数算大概能消耗多少」，也无法在用户持续消耗时以固定日预算追踪「今天还剩多少可用额度或今天是否已超支」。用户在规划每日使用强度（尤其是 Gemini 周额度）时，仍需要自行心算「剩余周额度 ÷ 含今日剩余天数」及对比当天已用额度。

## Solution

在账号额度弹窗中新增可配置的「预估今日可用周额度」功能，目前仅针对 Gemini 分组且已进入有效 7 天周期的周额度生效：

- **可自由切换的三态设置**：在设置面板「输入框额度指示器」卡片底部增加分段选项 `预估今日可用周额度`，默认选中 `不显示`，按 `不显示` → `动态均分` → `今日预算` 排列，使用直观名称与说明区分口径。
- **与周重置周期完全对齐的 24 小时切日**：沿用现有周重置周期的 24 小时切片划分（`dayIndex ∈ [1..7]`），含今日在内的剩余整数天数 `remainingWholeDays = 8 - dayIndex`（第 1 天为 7 天，第 2 天为 6 天，以此类推至第 7 天为 1 天）。
- **双计算模式满足不同偏好**：
  - **`动态均分`（无状态）**：直接以 `当前周剩余 ÷ 含今日剩余整数天数` 实时均分，不依赖本地历史，多设备 100% 一致。
  - **`今日预算`（周期内按日锁定本地期初）**：第 1 天期初恒定锁定 `100%`；第 2–7 天仅在当天本地无快照（或切日/新周期）时按官方当前周进度线性反推一次期初并持久化锁定当天，当天后续刷新按 1:1 扣减今日剩余（遇官方无消耗自动恢复超过期初时自动抬高期初避免负消耗）。
- **清晰不打扰的弹窗夹层展示**：选择 `不显示` 时完全保持现有界面不变；开启后在 Gemini 周节奏区下方与下一分组标题之间增加一条细分隔线，在夹层内独立展示左右对齐的一行今日额度信息，数值小数位数跟随通用「百分比小数位数」设置。

## User Stories

1. As an Antigravity user who does not need daily allowance estimates, I want `Est. Daily Weekly Quota` to default to `Off`, so that my existing quota popover layout and behavior remain completely unchanged after upgrading.
2. As an Antigravity user, I want to switch between `Off`, `Live Split`, and `Daily Budget` directly in the side panel under the Composer Quota Indicator section, so that the choice is easy to discover and uses self-explanatory labels.
3. As an Antigravity user viewing the Gemini weekly quota in `Live Split` mode, I want the popover to show `current weekly remaining ÷ remaining whole days (including today)` alongside the day denominator (or `Final day` on Day 7), so that I always see an exact stateless split consistent across multiple devices.
4. As an Antigravity user on Day 1 in `Daily Budget` mode, I want today's starting baseline to lock precisely at `100%` (budget `100% ÷ 7`) regardless of when I opened Antigravity, so that Day 1 remaining allowance is accurate and identical across devices.
5. As an Antigravity user on Days 2–7 in `Daily Budget` mode, I want the plugin to compute and persist today's starting baseline once when entering a new cycle day (or via linear weekly-progress estimation when no local snapshot exists for today), so that each 1% of usage today deducts 1% from today's remaining allowance and today's budget stays stable all day.
6. As an Antigravity user on Days 2–7 in `Daily Budget` mode, I want any unspent allowance from earlier days to automatically roll into subsequent days' budgets (e.g., using 1% on Day 1 yields `99% ÷ 6 = 16.5%` on Day 2), so that saving quota earlier expands my daily allowance later in the week.
7. As an Antigravity user whose Gemini weekly quota increases slightly due to Antigravity's automatic idle recovery, I want `Daily Budget` mode to raise today's locked starting baseline to the recovered fraction rather than displaying negative usage or breaking the display, so that the feature stays compatible with official recovery behavior.
8. As an Antigravity user who exceeds today's budget in `Daily Budget` mode, I want the popover row to highlight the overage clearly in red (e.g. `今日超支 2.1%` / `Over today by 2.1%`) alongside today's budget, while avoiding misleading zero-overage labels like `Over by 0%` after rounding.
9. As an Antigravity user who restarts Antigravity during the same cycle day, I want today's locked baseline in `Daily Budget` mode to persist across restarts in plugin data storage (independent of ephemeral renderer ports), so that restarting the app does not reset today's budget.
10. As an Antigravity user, I want the daily estimate band to appear only for the Gemini group when it has an active weekly reset cycle (not for untouched 100% buckets or other model groups such as Claude/GPT), separated cleanly by a subtle divider above the next group header.
11. As an Antigravity user, I want the percentage decimal precision of the daily estimate band to follow my global Percentage Precision setting (0, 1, or 2 decimals) and update immediately when I change settings or language.

## Implementation Decisions

### 1. 深模块抽取：每日周额度估算纯算法（`daily-weekly-quota`）
抽取独立、零外部依赖、无模块外部闭包引用的纯逻辑模块，供 Node 侧测试直接验证，并通过函数序列化同源内嵌至渲染注入脚本，避免双份实现漂移。

```text
DailyWeeklyQuotaMode = 'off' | 'live' | 'budget'

PersistedDailyEntry = {
  cycleKey: string        // Math.round(resetTimeMs / 300_000) 防秒级抖动、零账号隐私
  dayIndex: number        // 1..7
  dayStartFraction: number // [0, 1]
  updatedAt: number       // epoch ms
}

resolveDailyWeeklyQuota({
  mode,
  groupKey,
  bucket,          // { window: 'weekly', fraction, resetTimeMs }
  now,
  persistedEntry   // PersistedDailyEntry | null
}) -> {
  estimate: null | (
    | {
        mode: 'live'
        dayIndex: number
        remainingWholeDays: number
        isFinalDay: boolean
        todayShareFraction: number
      }
    | {
        mode: 'budget'
        dayIndex: number
        remainingWholeDays: number
        isFinalDay: boolean
        dayStartFraction: number
        todayBudgetFraction: number
        todayUsedFraction: number
        todayRemainingFraction: number
        isOverBudget: boolean
        overBudgetFraction: number
      }
  )
  nextEntry: PersistedDailyEntry | null
  dirty: boolean
}
```

核心计算规则：
- **门槛校验**：仅在 `mode === 'live' || mode === 'budget'`、`groupKey === 'gemini'`、存在合法 `fraction ∈ [0, 1]` 且 `< 0.999`、`resetTimeMs > now` 时输出有效 `estimate`；否则返回 `estimate: null, nextEntry: persistedEntry, dirty: false`。
- **周期切片**：`cycleStartMs = resetTimeMs - 7 * 86_400_000`，`elapsedDays = clamp(0, 7, (now - cycleStartMs) / 86_400_000)`，`dayIndex = clamp(1, 7, floor(elapsedDays) + 1)`，`remainingWholeDays = 8 - dayIndex`。
- **`live` 模式**：不读写期初，`todayShareFraction = fraction / remainingWholeDays`，`dirty = false`。
- **`budget` 模式**：
  - `dayIndex === 1`：`dayStartFraction = 1.0`（精确恒定 `100%`）；若本地尚未存当前周期第 1 天条目则生成并标记 `dirty = true`。
  - `dayIndex >= 2`：
    - 若 `persistedEntry` 匹配当前 `cycleKey` 与 `dayIndex`：沿用其 `dayStartFraction`；若遇官方无消耗自动恢复导致 `fraction > dayStartFraction + 1e-6`，将 `dayStartFraction` 抬高至 `fraction` 并标记 `dirty = true`。
    - 若未命中本地条目（跨天、新周期、首次安装或切换设备首开）：仅此一次按官方周进度线性反推期初 `rawStart = 1 - (1 - fraction) * ((dayIndex - 1) / Math.max(elapsedDays, dayIndex - 1))`，钳位至 `[fraction, 1]` 后生成新条目并标记 `dirty = true` 锁盘。
  - `todayBudgetFraction = dayStartFraction / remainingWholeDays`；`todayUsedFraction = Math.max(0, dayStartFraction - fraction)`；`todayRemainingFraction = todayBudgetFraction - todayUsedFraction`。
  - 超支判定：当 `todayRemainingFraction < -1e-6` 且在当前显示精度下四舍五入后的超支百分比大于 `0` 时按超支展示，避免出现「今日超支 0%」；否则按剩余可用展示（负数微噪钳位为 `0`）。

### 2. 深模块抽取：期初快照本地持久化存储（`daily-quota-store`）
新增轻量 JSON 状态存储，落盘于插件数据目录下的独立状态文件（与设置文件、更新状态文件同目录并沿用原子写入），脱离渲染进程临时本地端口，确保重启 Antigravity 后当天期初不丢失。

```text
DailyQuotaStateFile = {
  version: 1,
  entries: {
    [groupKey: string]: PersistedDailyEntry
  }
}
```

- 启动时读取并校验合法性（损坏或缺失时静默回退空表，绝不阻塞插件启动）。
- 提供 `get()` 与 `upsertEntry(groupKey, entry)`：同 `groupKey` 新周期或新天数自动覆写旧记录，保持文件体积恒定；若写入内容与内存一致则跳过磁盘写入。

### 3. 设置模型、双语国际化与辅助面板
- **设置模型（`settings-store`）**：
  - 新增枚举字段 `popoverDailyWeeklyQuotaMode`，允许值 `['off', 'live', 'budget']`，默认值 `'off'`，老配置自动向后兼容。
- **双语国际化（`i18n`）**：
  - 标题：`预估今日可用周额度` / `Est. Daily Weekly Quota`。
  - 说明文案：清晰标注目前仅针对 Gemini 周额度生效，并一句话解释「动态均分」与「今日预算」的区别。
  - 分段选项及固定顺序：`不显示` (`Off`) → `动态均分` (`Live Split`) → `今日预算` (`Daily Budget`)。
  - 弹窗夹层文案：
    - 动态均分：左 `今日可均摊 {pct}` (`Today share {pct}`)，右 `含今日 {days} 天均分` (`÷ {days} days left`)；第 7 天右侧 `最后 1 天` (`Final day`)。
    - 今日预算（未超支）：左 `今日可用 {pct}` (`Today left {pct}`)，右 `今日预算 {budget}` (`Budget {budget}`)；第 7 天右侧 `最后 1 天` (`Final day`)。
    - 今日预算（已超支）：左红字 `今日超支 {over}` (`Over today by {over}`)，右 `今日预算 {budget}` (`Budget {budget}`)。
- **辅助面板（`sidecar-panel`）**：
  - 在「输入框额度指示器」卡片底部（`周期标签` 下方）新增 `pill-group` 三选项控件，切换后立即写入配置并同步推送到渲染进程。

### 4. Sidecar 与渲染进程桥接（`cdp-injector` & `renderer-ui`）
- **宿主机注入与持久化回传**：
  - 注入脚本初始化时传入当前持久化的 `initialDailyState`；
  - 注册新的 CDP 绑定通道（`__agyQuotaSaveDailyState`），渲染进程在期初首次锁定或因官方恢复抬高时异步回传 `{ groupKey, entry }`，由宿主机原子写入持久化文件；回传前做签名去重避免重复调用。
- **弹窗夹层渲染与签名刷新**：
  - 当 Gemini 分组存在有效 `estimate` 时，在该分组周节奏区域下方插入独立夹层容器，顶部带与分组分隔呼应的细分隔线，内部为单行左右对齐布局（严格适配 `276px` 弹窗宽度，不折行挤压）。
  - 百分比格式化复用弹窗现有的 `decimalPlaces` 精度格式化函数。
  - 将 `popoverDailyWeeklyQuotaMode` 及计算出的今日估算关键数值纳入弹窗 `bodySig`，确保设置切换、小数精度调整、跨天或额度刷新后立即重绘。

## Testing Decisions

- **测试原则**：围绕外部行为契约与数学边界编写确定性单测，不依赖真实浏览器或内部 DOM 私有细节，沿用项目内置 `node:test` 与 `node:assert/strict`。
- **测试覆盖模块**：
  1. **每日周额度估算模块（新增专项单测）**：
     - `off` 模式、非 Gemini 分组（如 `claude`）、满额未消耗（`fraction >= 0.999`）及无/过期 `resetTimeMs` 均返回 `null` 且不产生脏写。
     - `live` 模式：验证第 1 天 `100% / 7`、第 2 天 `99% / 6`、第 7 天 `fraction / 1` 与 `isFinalDay` 标记。
     - `budget` 模式：
       - 第 1 天恒定锁定 `100%`（即使首次打开时已用掉部分额度仍准确扣减）；
       - 第 2 天无本地记录时线性反推期初并标记 `dirty = true`，随后同日继续消耗时沿用已锁定期初按 1:1 扣减、不重算期初；
       - 超支状态判定及四舍五入后为 `0%` 的防误报边界；
       - 官方无消耗自动恢复（`fraction > dayStartFraction`）自动抬高期初并标记 `dirty = true`，不出现负消耗；
       - 跨入下一天或进入新周周期时自动重算并替换旧期初；
       - `resetTimeMs` 发生小幅秒级抖动（同一 5 分钟对齐桶内）仍稳定命中同周期快照；
       - 模块主函数 `.toString()` 独立编译运行校验（确保可零依赖注入浏览器）。
  2. **期初持久化存储模块（新增专项单测）**：
     - 验证新建写入、重读一致性、非法 JSON 容错回退、同值幂等不冗余写入与按 `groupKey` 覆盖清理旧周期。
  3. **设置存储与渲染/面板集成校验（扩展现有单测）**：
     - `settings-store`：验证 `popoverDailyWeeklyQuotaMode` 默认 `'off'`、合法三态持久化及非法值回退；
     - `quota-model` / `renderer-ui` / `sidecar-panel`：验证注入脚本与辅助面板内联脚本可正常编译，且包含新设置控件顺序、双语键与每日估算钩子。

## Out of Scope

- 不对 `Claude/GPT`、`Argon` 或其他非 Gemini 分组展示今日可用周额度（留待后续结合用户反馈决定是否放开）。
- 不为 `5h` 短期窗口提供今日预估拆分（仅针对周额度）。
- 不引入跨设备云同步服务或读取账号邮箱/用户 ID 等任何隐私字段。
- 不改变原有周节奏两行（`第 X / 7 天`、`结余/超支`、`后续日均`、`预计可撑至重置`）的公式与显示，也不修改默认关闭时的任何弹窗结构。

## Further Notes

- `cycleKey` 采用 `Math.round(resetTimeMs / 300_000)` 5 分钟粒度对齐，可抵御服务端偶发数秒时间戳漂移导致当天锁定期初意外重置的问题；若真实跨周重置（相差 7 天），`cycleKey` 必然变化。
- 期初存储位于既有插件数据目录中，卸载插件时启用清理数据选项会自动一并移除，无需额外维护卸载逻辑。
