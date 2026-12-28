# Discussion: 跨平台自动更新检测、一键更新与 Tag 自动发布流水线

- **日期**：2026-12-28
- **仓库**：`/Users/jason/xyz/projects/agy-quota`

## 原始需求

1. 为 `agy-quota` 插件增加自动更新检测功能，避免直接依赖有匿名请求频率限制的 GitHub REST API。
2. 默认每 24 小时后台静默检测一次更新，并支持通过辅助面板中的 Switch 开关关闭自动检测功能。
3. 优化检测到新版本后的更新体验，避免繁琐的手动下载与覆盖流程。
4. 插件及更新机制需要同时适配 **macOS、Linux、Windows** 多平台。
5. 为单体项目新增基于 Git Tag 的 **GitHub Release 自动打包发布流水线**。

---

## 访谈问答记录

### 基线确认（用户前置约束）
- **检测数据源**：采用 **方案 A** —— 基于 GitHub Release 固定静态清单 `https://github.com/leafney/agy-quota/releases/latest/download/latest.json`（不走 `api.github.com` REST API，无每小时 60 次匿名限流）。
- **检测频率与开关**：默认每 24 小时后台静默检测一次，支持在辅助面板通过 Switch 开关关闭自动检测（保留手动检测）。
- **多平台范围**：macOS、Linux、Windows 三平台均支持自动检测与版本更新。

### Q1：本次是否直接包含侧边栏「一键自动更新」，还是先只做「检测提示 + 跳转下载」？
- **推荐方案**：直接一步到位支持跨 macOS / Linux / Windows 的侧边栏「一键自动更新」（内置纯 Node.js `node:zlib` `.tar.gz` 解包器 + SHA256 校验 + 备份回滚替换，同时保留查看 Release 与失败跳转下载兜底）。
- **用户回答**：确认 **选项 1**，直接包含跨平台一键自动更新。

### Q2：检测到新版本时，希望在哪些位置提示，以及是否支持「跳过此版本」？
- **用户回答**：采用方案 1 与方案 2 结合的方式，在辅助面板设置中增加一个独立的 **「输入框更新提醒」Switch 开关（默认关闭）**：
  - **开关开启时**，检测到有新版本：
    1. 在底栏两个额度圆环的中心位置显示一个小红点；
    2. 点击额度指示器展开账号额度弹窗后，在弹窗最顶部（`账号额度` 标题栏上方）显示“有最新版本”的可点击横幅，点击后直接触发自动版本更新。
  - **开关关闭时**（默认）：仅在右侧辅助面板顶部查看最新的版本更新提示，不侵入主界面输入框与额度弹窗。
  - 辅助面板同时支持「忽略此版本」，忽略后同步隐藏提示与红点，直到有更高版本或手动点击「检查更新」。

### Q3：跨平台访问 GitHub 的网络与代理策略怎么设计？
- **推荐方案**：零额外镜像配置，外网更新请求在 macOS / Linux / Windows 三平台自动兼容环境变量与系统代理，同时严格保证本地 `127.0.0.1` CDP 通信始终直连；仅信任 GitHub 官方 Release 源，失败时清晰提示并提供跳转 GitHub Release 链接兜底。
- **用户回答**：确认 **选项 1**，尽量不让用户做过多网络设置操作。

### Q4：一键更新完成替换文件后，跨平台（macOS / Linux / Windows）如何让新版本生效？
- **推荐方案**：绝不自动强退 Antigravity，避免中断当前对话；更新完成后提示用户「已更新至 vX.Y.Z，重载或重启生效」（macOS 附带手动点击的「带调试端口重启」按钮，Windows / Linux 引导用户在插件管理器重载或手动重启）。
- **用户回答**：确认 **选项 1**，尽量不影响用户的正常对话，给出提示等用户手动操作。

### Q5：关于 Tag 触发的 GitHub Release 自动打包与版本号/Windows 脚本配套方案？
- **推荐方案**：
  1. 新增 `.github/workflows/release.yml` 监听 `v*.*.*` 标签：校验 Tag 与 `package.json`、`plugin.json`、`sidecars/quota/sidecar.json` 版本一致 → 运行 `npm test` → 打包 `agy-quota-vX.Y.Z.tar.gz`、`agy-quota-vX.Y.Z.zip`、`SHA256SUMS.txt`、`latest.json` 并创建 GitHub Release；
  2. 提供本地一键改版本号脚本（`npm run version:bump <x.y.z>`）；
  3. 补齐 Windows 入口脚本 `install.cmd` / `uninstall.cmd` 一并打包。
- **用户回答**：确认 **选项 1**，并明确 **Release Notes 格式要求**：
  - 只需要包含**从上一次 Tag 以来的所有提交的 commit message**（首次打 Tag 则包含全部提交）；
  - 按 `feat`、`fix` 等 Conventional Commits 标签适当分类展示；
  - **不需要显示 commit short ID**。

---

## 最终达成的共识

1. **无 API 限流版本检测（方案 A）**
   - 请求 GitHub Release 固定静态文件 `https://github.com/leafney/agy-quota/releases/latest/download/latest.json`（含版本号、Release URL、压缩包 URL、SHA256）。
   - 默认每 24 小时后台静默检测一次，本地持久化上次检测时间、缓存结果与忽略版本号；辅助面板提供「自动检查更新」开关（默认开启）与「检查更新」手动按钮。
   - 保持零第三方依赖与零额外代理配置；三平台外网更新请求自动兼容代理环境，且本地 `127.0.0.1` CDP 与侧栏服务始终直连不受代理干扰。

2. **克制且可配置的更新提醒交互**
   - 右侧 `Quota` 辅助面板顶部在有新版本时展示紧凑更新提示（含 `一键更新`、`查看更新说明`、`忽略此版本`）。
   - 辅助面板「版本更新」区新增 **「输入框更新提醒」开关（默认关闭）**：
     - 开启后：底栏额度圆环中心增加红点；账号额度弹窗最顶部展示“有最新版本”横幅，点击直接触发一键更新并反馈进度/结果。
     - 关闭时：仅在右侧辅助面板顶部展示更新提示。

3. **跨平台一键更新与安全回滚（macOS / Linux / Windows）**
   - 纯 Node.js 下载 `tar.gz` 发布包 → `node:crypto` 校验 SHA256 → 纯 Node.js（`node:zlib` + POSIX tar 解析，带路径穿越防护）解压到临时目录 → 校验 `plugin.json` 标识与版本号 → 备份旧版目录并复用安装逻辑原子替换 `~/.gemini/config/plugins/agy-quota/`（失败自动回滚旧版，全程保留 `plugin_data/agy-quota/` 用户设置与其他插件配置）。
   - 更新完成后绝不强退 Antigravity，提示用户手动重载插件或重启生效（macOS 附带手动点击的「带调试端口重启」按钮）。
   - 任意环节失败均明确给出错误反馈，并提供跳转 GitHub Release 页面兜底。

4. **基于 Tag 的 GitHub Release 自动打包与分类 Release Notes**
   - 新增 `.github/workflows/release.yml` 监听 `v*.*.*` 标签：校验三处版本号一致 → 执行 `npm test` → 生成 `agy-quota-vX.Y.Z.tar.gz`、`agy-quota-vX.Y.Z.zip`、`SHA256SUMS.txt`、`latest.json` 与分类 Release Notes → 自动创建 GitHub Release。
   - Release Notes 仅汇总自上一个 Tag 以来的 commit message，按 `feat` / `fix` 等类型分组展示，不显示 commit short ID。
   - 配套 `npm run version:bump <x.y.z>` 版本同步脚本与 Windows 手动安装卸载脚本 `install.cmd` / `uninstall.cmd`。
