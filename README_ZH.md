# Agy Quota

[English](README.md) | **简体中文**

## 项目简介

**Agy Quota** 是一款极简、零外部依赖的 Antigravity 插件，专注提供直观的额度可见性与轻量级工作区状态提示。它原生融入 Antigravity 的输入框、侧边栏与 Aux Pane 辅助面板，让你无需离开当前对话，即可随时掌握上下文占用、5 小时/周剩余额度、运行中会话状态以及 Git 分支信息。

- **零第三方依赖**：基于纯 Node.js ESM（`>= 22.13`）实现，无需 `npm install` 或构建步骤。
- **原生界面融合**：轻量化覆盖输入框与侧边栏细节，并提供原生 Aux Pane 控制面板（支持 `English` / `简体中文` 实时切换）。
- **安全降级保护**：当 Antigravity 版本更新导致内部 DOM 或数据结构变更时自动暂停注入，不干扰原生客户端正常运行。

![Agy Quota 界面总览：输入框上下文圆环、额度指示器、额度光环与侧栏面板设置](docs/images/preview-overview.jpg)

![Agy Quota 侧栏面板设置：输入框额度光环、侧栏运行中会话突出、目录分支栏与启动设置](docs/images/preview-settings.jpg)

---

## 功能说明

### 1. 上下文额度圆环与详情弹窗
- 在输入框底栏模型选择器旁实时显示当前会话的上下文占用比例（空会话显示 `0%`）。
- 点击展开精简详情弹窗，查看上下文压缩次数、已用/剩余 Token 以及缓存复用与新增输入的拆分占比。

### 2. 输入框额度指示器与完整弹窗
- 在上下文圆环旁展示当前模型剩余额度，支持 `5 小时 + 周限额`、`自动（较低项）`、`5 小时限额`、`周限额` 四种周期模式。
- 提供 6 套配色方案（状态色、晴空、极光、珊瑚、暖曦、静谧）、可选极简周期标签（`5h / 周`），以及自定义小数位数（`0` / `1` / `2` 位小数）。
- 点击展开完整账号额度弹窗，展示各周期重置倒计时、周消耗节奏预测（结余/超支与后续日均预算）并支持手动刷新。

### 3. 输入框额度光环
- 沿输入框外框渲染 SVG 剩余额度光环（`>=50%` 青绿、`20%-49%` 琥珀、`<20%` 红色）。
- 支持追踪 `5 小时限额`、`自动（较低项）` 或 `周限额`，并可在 `状态彩色` 与低干扰 `静谧单色` 之间切换。

### 4. 侧栏运行中会话突出
- 在左侧栏进行中的会话旁显示 3px 呼吸色条与极浅底色，支持 `青绿` 与 `主题蓝` 配色。
- 会话进入等待确认状态时自动切换为琥珀色，空闲后平滑淡出。

### 5. 输入框目录与分支栏
- 在输入框上方展示本机标识、当前会话关联的工作区目录与 Git 分支状态。
- 支持未提交改动提示，点击分支即可搜索并快速切换本地 Git 分支。

### 6. 侧栏控制面板、自动更新与兼容保护
- 原生 Antigravity Aux Pane（`Quota`）提供总开关、`English` / `简体中文` 语言切换与各模块精细配置。
- 内置 CDP 调试端口检测、macOS **一键带调试端口重启**与防循环熔断自动重启、Windows **桌面带调试端口启动图标**（`Antigravity (Quota)`），以及客户端不兼容变更时的安全降级保护。
- **跨平台自动更新（macOS / Linux / Windows）**：基于 GitHub Release 静态清单 `latest.json` 每 24 小时后台静默检测更新（不触发 REST API 限流，支持开关关闭），支持带 SHA256 校验与失败自动回滚的面板一键更新；同时提供默认关闭的 **输入框更新提醒** 开关，开启后可在额度圆环中心显示红点，并在账号额度弹窗顶部一键更新。

---

## 通过 AI Agent 一键安装

复制以下提示词发送给任意 AI 编程助手（Antigravity、Claude Code、Codex 等），即可自动完成安装或升级：

```text
请帮我安装 Agy Quota 插件：https://github.com/leafney/agy-quota
1. 先阅读项目根目录的 README.md；
2. 检查本地 Node.js 版本（需要 >= 22.13），优先使用已有 Node.js 运行环境；
3. 浅克隆仓库到临时目录（git clone --depth 1 https://github.com/leafney/agy-quota /tmp/agy-quota）；
4. 运行项目自带的安装脚本 ./install.sh --json，保留我现有的其他插件、账户设置和聊天记录，不要强制退出当前正在运行的 Antigravity 客户端；
5. 安装完成后核对 ~/.gemini/config/plugins/agy-quota/.agy-install.json、plugin.json 中的版本号以及 ~/.gemini/config/config.json 中的启用状态并向我汇报；
6. 最后提醒我重启 Antigravity（或在插件管理器中重新开关插件）以生效。
```

<details>
<summary>AI Agent 标准执行步骤</summary>

1. **检查运行环境**：
   ```sh
   node -v   # 必须 >= v22.13.0
   ```
2. **获取源码**（若已在本地仓库中则跳过）：
   ```sh
   git clone --depth 1 https://github.com/leafney/agy-quota /tmp/agy-quota
   cd /tmp/agy-quota
   ```
3. **执行统一安装脚本**（切勿强制退出 Antigravity）：
   ```sh
   ./install.sh --json
   ```
4. **校验安装与版本**：
   - 确认 `~/.gemini/config/plugins/agy-quota/.agy-install.json` 与 `~/.gemini/config/plugins/agy-quota/plugin.json` 中的 `version` 一致。
   - 确认 `~/.gemini/config/config.json` 中 `plugins["agy-quota"].enabled === true`，且原有其他插件配置完好保留。
5. **汇报结果**：
   - 向用户汇报已安装版本号与安装目录。
   - 提醒用户重启 Antigravity（或若已安装旧版，可在插件管理器中关闭再开启 `agy-quota`）。
   - 明确指引用户从 Antigravity **窗口右上角辅助面板的下拉列表 / `+` 按钮** 中选择 **`Quota`** 打开插件设置面板（注意：不是左侧边栏的「插件」入口），然后配置调试端口：macOS 点击顶部 **一键带调试端口重启**（并可开启 **缺调试端口时自动重启一次**）；Windows 推荐直接点击 **创建桌面启动图标**（或开启 **桌面带调试端口启动图标** 开关），彻底退出 Antigravity（含系统托盘）后双击桌面 **`Antigravity (Quota)`** 图标启动即可。

</details>

---

## 手动安装

如果你希望下载源码后自行安装，请按以下步骤操作：

### 1. 检查前置环境
确认本机已安装 Node.js `>= 22.13.0`：

```sh
node -v
```

### 2. 下载源码
使用 Git 克隆仓库（或在 GitHub 页面下载 ZIP 压缩包解压并进入目录）：

```sh
git clone https://github.com/leafney/agy-quota.git
cd agy-quota
```

### 3. 执行安装脚本
在项目根目录运行：

```sh
# macOS / Linux
./install.sh

# Windows（CMD / PowerShell）
install.cmd
```

或使用跨平台 npm 脚本执行：

```sh
npm run install-plugin
```

安装脚本会自动完成以下操作：
- 将插件文件复制到 `~/.gemini/config/plugins/agy-quota/`。
- 写入安装元信息 `~/.gemini/config/plugins/agy-quota/.agy-install.json`。
- 在 `~/.gemini/config/config.json` 中注册并启用 `agy-quota`，同时完整保留你现有的其他插件、账号配置与聊天记录。

### 4. 重启 Antigravity 与首次设置指南
安装完成后重启一次 Antigravity 即可加载插件；如果是覆盖升级，也可以直接在 **插件管理器（Plugins Manager）** 中关闭再重新开启 `agy-quota`。

#### 如何打开插件设置面板（首次使用必看）
- 请点击 Antigravity **窗口右上角辅助面板栏的下拉列表 / `+` 按钮**，在菜单中选择 **`Quota`**，即可在右侧打开本插件的设置面板（可对照文档顶部的预览截图位置）。
- **注意不要从左侧边栏的「插件（Plugins）」入口打开**：左侧入口仅用于管理插件的启用/停用状态，不会打开 `Agy Quota` 的功能设置界面。

#### 首次打开后的推荐配置步骤
1. **启用本地调试端口**：
   - **macOS**：如果右侧 `Quota` 面板顶部状态卡提示「未检测到本地调试端口」，直接点击 **一键带调试端口重启**；建议顺手开启紧贴状态卡下方的 **启动与端口 → 缺调试端口时自动重启一次** 开关（内置防循环熔断保护）。
   - **Windows（推荐）**：直接点击顶部状态卡的 **创建桌面启动图标** 按钮（或开启 **启动与端口 → 桌面带调试端口启动图标** 开关，默认关闭），自动在桌面创建 **`Antigravity (Quota)`** 原生快捷方式（自带 `--remote-debugging-port=0`，支持固定到任务栏；关闭开关自动移除）。创建后请先**彻底退出 Antigravity（包含任务栏/系统托盘残留）**，再双击桌面该图标启动，之后每次直接点它即可免二次重启使用。
   - **Linux**：彻底退出 Antigravity 后运行 `antigravity --remote-debugging-port=0` 启动。
2. **按需自定义界面**：切换面板语言（`English` / `简体中文`），并按需配置上下文圆环、额度指示器配色与小数位、额度光环、目录分支栏以及版本更新提醒。

### 零二次重启启动（macOS，可选）
`agy-quota` 通过本地 CDP 调试端口与 Antigravity 通信。如果冷启动时未携带调试端口，可在右侧 `Quota` 面板点击 **一键带调试端口重启**。

若希望首次打开 Antigravity 就自动分配本地调试端口（避免二次重启、不占用固定 `9222` 端口，且在官方客户端更新后依然有效），可使用项目自带的启动脚本：

```sh
./launch-antigravity.sh
```

或直接执行：

```sh
open -a "/Applications/Antigravity.app" --args --remote-debugging-port=0
```

---

## 卸载

### 方式一：通过 AI Agent 一键卸载

复制以下提示词发送给 AI 编程助手即可完成卸载：

```text
请帮我卸载本机的 Agy Quota 插件：
1. 如果本地存在 agy-quota 源码目录，请运行 `./uninstall.sh --json`；否则直接删除 `~/.gemini/config/plugins/agy-quota` 目录，并从 `~/.gemini/config/config.json` 的 `plugins` 中移除 `"agy-quota"` 项（保留其他插件与配置）。
2. 默认保留 `~/.gemini/antigravity/plugin_data/agy-quota/` 中的个人配置；如果我要求彻底清理数据，则追加 `--remove-data` 参数或同步删除该目录。
3. 不要强制退出 Antigravity。完成后向我汇报卸载结果，并提醒我重启 Antigravity 以完成清理。
```

### 方式二：手动卸载

如果本地保留了源码目录，在项目根目录执行：

```sh
# macOS / Linux：仅卸载插件（保留个人设置）
./uninstall.sh

# macOS / Linux：卸载插件并一并清除个人设置
./uninstall.sh --remove-data

# Windows：仅卸载 / 彻底清除个人设置
uninstall.cmd
uninstall.cmd --remove-data
```

如果本地已删除源码目录，也可以手动清理：
1. 删除 `~/.gemini/config/plugins/agy-quota/` 目录。
2. 编辑 `~/.gemini/config/config.json`，移除 `plugins` 对象下的 `"agy-quota"` 字段。
3. *（可选）* 删除 `~/.gemini/antigravity/plugin_data/agy-quota/` 以清除保存的配置数据。
4. 重启 Antigravity 完成卸载。

---

## 二次开发指南

`agy-quota` 采用纯 Node.js ESM（`>= 22.13.0`）编写，零第三方依赖、无构建打包流程，克隆仓库后即可直接修改与运行测试。

### 核心目录与模块说明

| 路径 | 职责说明 |
| --- | --- |
| `plugin.json` | Antigravity 插件元信息清单（名称、版本号、图标）。 |
| `sidecars/quota/sidecar.json` | Sidecar 进程与 Aux Pane 辅助面板注册配置。 |
| `sidecars/quota/main.mjs` | Sidecar 入口，串联配置存储、CDP 注入器、重启控制器与辅助面板服务。 |
| `lib/cdp-injector.mjs` | 本地 CDP 端口发现、WebSocket 通信、脚本注入以及健康/兼容性状态机。 |
| `lib/renderer-ui.mjs` | 注入到渲染进程的前端 UI（上下文圆环、额度指示器与弹窗、额度光环、侧栏运行突出、目录分支栏）。 |
| `lib/quota-model.mjs` | 额度数据解析、5 小时/周窗口汇总及消耗节奏预测计算。 |
| `lib/context-reader.mjs` | 当前会话上下文 Token 用量与压缩次数解析。 |
| `lib/git-context.mjs` | 工作区目录识别、Git 本地分支读取、脏状态检测与分支切换。 |
| `lib/sidecar-panel.mjs` | Aux Pane 面板页面及本地 HTTP 接口（读写设置、触发重启与重新检测）。 |
| `lib/settings-store.mjs` | 默认配置定义、字段校验与原子化 JSON 持久化（`settings.json`）。 |
| `lib/i18n.mjs` | 控制面板与前端覆盖层的多语言文案（`en` / `zh-CN`）。 |
| `lib/launcher-control.mjs` | Antigravity 客户端版本探测及带熔断保护的调试端口重启控制。 |
| `lib/plugin-lifecycle.mjs` | 安装/卸载复制白名单（`COPY_ITEMS`）、原子备份回滚安装与 `config.json` 读写逻辑。 |
| `lib/update-manager.mjs` | 跨平台 24 小时 `latest.json` 静默更新检测、代理感知下载、SHA256 校验与一键更新控制。 |
| `lib/tar-archive.mjs` | 纯 Node.js 零依赖 `.tar.gz` / `.zip` 打包与安全防穿越 `.tar.gz` 解包引擎。 |
| `lib/release-notes.mjs` | 基于 Conventional Commits 自动分类生成不含 commit short ID 的发布日志。 |
| `lib/paths.mjs` | 跨平台 Antigravity 数据目录、`DevToolsActivePort` 与插件安装路径解析。 |
| `tests/*.test.mjs` | 基于 Node.js 原生 `node:test` 编写的单元测试。 |

### 本地开发与调试流程

1. **修改代码**：根据需求编辑 `lib/` 或 `sidecars/quota/` 中的模块。
2. **运行单元测试**：
   ```sh
   npm test
   ```
3. **沙盒验证安装/卸载逻辑**（可选，不会影响本机真实的 `~/.gemini` 配置）：
   ```sh
   ./install.sh --home /tmp/agy-quota-sandbox --json
   ./uninstall.sh --home /tmp/agy-quota-sandbox --remove-data --json
   ```
4. **同步到本地 Antigravity 实测**：
   ```sh
   ./install.sh
   ```
   然后在 Antigravity 的 **插件管理器** 中关闭再重新开启 `agy-quota`（或重启客户端）即可加载最新改动。

### 扩展与自动发版说明
- **新增设置项**：依次在 `lib/settings-store.mjs` 添加默认值与校验规则 → 在 `lib/i18n.mjs` 补充中英文文案 → 在 `lib/sidecar-panel.mjs` 接入设置控件 → 在 `lib/renderer-ui.mjs` 或 `lib/cdp-injector.mjs` 消费该配置。
- **新增顶层文件/目录**：若需随插件一并安装到 `~/.gemini/config/plugins/agy-quota/` 并打入发布包，请记得在 `lib/plugin-lifecycle.mjs` 的 `COPY_ITEMS` 数组中登记。
- **基于 Tag 自动打包发布（GitHub Actions）**：
  ```sh
  git tag v1.2.1 && git push origin v1.2.1
  ```
  无需修改源码中的版本号，GitHub Actions 也**不会**往你的分支推送任何提交。推送 `v*.*.*` 标签后，工作流会自动运行 `npm test`，仅在临时打包产物中将版本号注入 `agy-quota-vX.Y.Z.tar.gz`、`agy-quota-vX.Y.Z.zip`、`SHA256SUMS.txt`、`latest.json` 及按类型分类（不含 commit short ID）的 Release Notes 并发布 GitHub Release；通过 Git 源码安装时，`install.sh` / `install.cmd` 也会自动把安装目录的版本对齐到最新可达 Tag（不改动源码文件）。

---

## 致谢

- 感谢 [WhiteBr1ck/agy-powertools](https://github.com/WhiteBr1ck/agy-powertools) 带来的灵感与参考。
