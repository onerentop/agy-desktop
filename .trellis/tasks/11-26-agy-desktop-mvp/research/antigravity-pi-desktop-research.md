# Antigravity 驱动的类 PI-Desktop 桌面工作台 — 调研汇总

> 整合来源：
> - **T3 Code（开源仓库 `pingdotgg/t3code` & 本地先期调研）**：Antigravity ACP Provider、认证流、二进制托管、协议归一化、子代理与额度探测。
> - **PI-Desktop（开源仓库 `vastsa/PI-Desktop`, v0.24.0-beta.5, 8.2k+ Stars）**：Electron + Rust Host Core 架构（ADR 0001 / 0010 / 0011 / 0014 / 0016 / 0019 / 0033 / 0052 / 0053）、UI 信息架构与视觉规范。
> - **官方 Antigravity CLI 文档与本机实测**：`antigravity.google/docs/cli/acp.md`、`headless.md` 及本机环境实测（`agy.EXE 1.5.17`、`rustc 1.96.0`、`cargo 1.96.0`、`Node v22.19.0`、`pnpm 10.28.0`、`Python 3.13.7`）。

---

## 一、T3 Code 连接 Antigravity 的核心机制

T3 Code 通过标准 **Agent Client Protocol (ACP)** 驱动 Google 官方 `agy acp` 子进程（stdio NDJSON-RPC 2.0），而非逆向私有 HTTP API。核心设计分为 5 层：

### 1. 二进制解析与运行时生命周期
- **三级解析优先级**：用户自定义路径 (`override`) → 托管下载版本目录 (`managed`) → 系统 `PATH` 中的 `agy`。
- **版本基线**：要求 `>= 1.5.1`（开放全量模型，取消编辑器 clientInfo 白名单），推荐 `>= 1.5.12`（支持 `1.5.0+` 运行中 prompt steering 与更稳定的权限/工具事件）。本机实测 `C:\Users\lenovo\AppData\Local\agy\bin\agy.EXE` 为 `v1.5.17`。
- **关键工程避坑**：
  - `agy` 为 PyInstaller 单文件打包，冷启动解压约 1 GiB 到临时目录（Windows 首次可达 15~60s）。**健康探活绝不能 spawn `agy`**，仅检查二进制与凭证状态。
  - 强制注入 `AGY_CLI_DISABLE_AUTO_UPDATE=1`，禁止运行中被后台自更新覆盖二进制。
  - 按 session 复用长驻 `agy acp` 进程，避免每轮重启冷启动惩罚；进程退出时在 Windows 需按进程树清理（Job Object / `windows-sys`）并回收独立短路径 `TEMP` 目录。

### 2. Profile 隔离与认证闭环
- **启动参数**：`agy acp --gemini-dir <profileDir> --app-data-dir antigravity-acp`
- **环境清洗（`extendEnv: false`）**：清理宿主机 `GEMINI_API_KEY`、`GOOGLE_API_KEY`、`GOOGLE_APPLICATION_CREDENTIALS`、`GOOGLE_CLOUD_PROJECT`、`GEMINI_HOME`、`BROWSER`、`ELECTRON_RUN_AS_NODE` 等干扰变量。
- **独立凭证落盘**：通过 `GEMINI_HOME=<profileDir>` + `AGY_ACP_FORCE_FILE_STORAGE=1` + `SSH_CONNECTION=127.0.0.1 0 127.0.0.1 0`（个人账号），防止 `agy 1.5` 多 profile 共享系统 Keyring 导致串号。
- **认证方式**：
  - `oauth-personal`：运行 `agy acp ... --login`，捕获 stdout/stderr 中的 Google OAuth 授权 URL 交由宿主打开浏览器，用户粘贴回调 code 或完整 URL 写回 stdin 完成落盘。
  - `gemini-api-key`：通过受控子进程环境变量注入 `GEMINI_API_KEY`，免浏览器直连。
  - （后续可扩展）`oauth-business`（Gemini Enterprise）与 `agent-platform`（Vertex AI）。

### 3. ACP 协议通信与 7 项 Antigravity 特有适配
标准握手：`initialize` → `authenticate` → `session/new`（或 `session/resume`）→ `session/set_config_option` → `session/prompt` / `session/cancel`。

必须处理的 7 个 Antigravity 特有行为：
1. **权限审批与交互问答共用 `session/request_permission`**：`toolCall.toolCallId.startsWith("interaction_")` 为交互选择题（渲染为 `AskToolCard`），其余为工具权限审批（渲染为 `PermissionCard`）。
2. **`clientCapabilities` 写能力陷阱**：必须声明 `fs: { readTextFile: true, writeTextFile: false }, terminal: false`。若声明 `writeTextFile: true`，Antigravity 会放弃增量 diff 编辑而退化为整文件覆盖 `client_edit_file`。
3. **动态目录探测（模型 × 思考级别）**：从 `configOptions` 读取 `id === "model"` 与 `category === "thought_level"`；不同模型支持的思考级别集合不同，可在探测期缓存映射。
4. **`Run update_steps` 归一化为 Plan/Todo**：Antigravity 的步骤清单通过 `title === "Run update_steps"` 的 `tool_call` 上报，需归一化为标准步骤事件驱动底部 `TodoDock`。
5. **宿主侧权限策略托管**：`agy` 拒绝直接设置 `yolo`/`auto_edit` 会话模式，因此保持在 `default`（或原生支持的 `auto`），由宿主权限网关按当前模式动态响应 `session/request_permission`，实现**切模式不重启会话**。
6. **运行中 Steer 与后台续传**：`agy >= 1.5.0` 在 turn 运行期间收到 `session/prompt` 会作为 steer 注入而不杀子代理；后台命令或定时任务结束后会主动推流（需支持 post-settle continuation）。
7. **多模态附件编码**：图片（≤10 MiB）与音频（≤20 MiB）走 base64 块，文本/代码文件（≤1 MiB）走 `resource` 嵌入块，PDF 走 `resource_link`（`file://` URI），总附件受控上限 50 MiB。

---

## 二、PI-Desktop（`vastsa/PI-Desktop`）架构与 UI 设计提炼

### 1. 进程与数据所有权架构（Electron + Rust Host Core）
源自 `ADR 0001 / 0010 / 0011 / 0014 / 0016 / 0019 / 0033 / 0052 / 0053`：
- **Electron Main**：窗口生命周期、46px 无边框原生感 Titlebar 与 Windows 原生 Snap、系统主题/通知、沙箱 Preload IPC、Guest `WebContentsView`（内置浏览器预览）、拉起并管理 Rust `host-core` 与 Agent 运行时。
- **Rust Host Core (`crates/host-core`)**：
  - 通过 **stdio NDJSON-RPC 2.0** 与 Electron Main 通信。
  - **SQLite 唯一写入者**（`rusqlite` bundled + `PRAGMA user_version` 事务迁移）：管理 projects、sessions、canonical transcript blocks、turns、permissions、review snapshots、audit events、config。
  - 拥有安全文件边界、权限策略网关、Git Review/Checkpoint 与 Windows Job Object 进程树清理（`windows-sys`）。
- **Renderer (`apps/desktop/src`)**：
  - `React 19 + TypeScript + electron-vite 4 + Tailwind CSS 4 + Zustand 5 + i18next + Shiki + Mermaid + KaTeX`。
  - 严格沙箱化，不直接触碰文件系统或 SQLite，仅通过 typed Preload API 交互。

### 2. 三栏工作台与 UX 契约
- **46px 无边框 Titlebar**：macOS 交通灯 / Windows-Linux 自定义窗控，单目的地顶栏整合导航与右侧 Work Panel 开关（`Cmd/Ctrl+J`）。
- **275px 可调宽 Sidebar（240~520px，<160px 自动折叠为图标轨）**：
  - 顶部入口：New task、全局搜索（`Cmd/Ctrl+K`）、Settings。
  - 保留式多项目标签分组（`ADR 0016`）：可同时保留多个项目折叠分组 + 独立 Temporary 无路径会话组；会话绑定其持久化 `project_id` / `project_path`，切换项目标签绝不中断或错乱正在运行的会话工具根目录。
- **单目的地 Main Pane**：
  - 会话流（Markdown / Shiki 代码高亮 / KaTeX / Mermaid / 可折叠 Thinking 块 / 内联 ToolDetails / 内联排队式 PermissionCard / 内联 AskToolCard / PlanApprovalBar）。
  - 右侧对话 Minimap、底部折叠 TodoDock、悬浮胶囊 Composer（Model × Thinking 选择器、Agent/Plan/Goal 模式切换、Permission 策略选择器、`/` 命令、`@` 文件引用、附件与运行中排队/Steer 发送）。
- **可停靠右侧 Work Panel（内部停靠，不拉伸原生窗口，`ADR 0019 / 0033`）**：
  - 默认关闭，不因 Agent 每次 Edit 强行弹出；按需通过 `Cmd/Ctrl+J` 或点击文件/Diff/预览打开。
  - 多标签页：**Review**（按轮次 Git Checkpoint Diff + 一键回滚 + Git Commit）、**Files**（安全只读项目文件树与代码预览）、**Preview**（Electron `WebContentsView` 内置浏览器预览）。
- **视觉语言**：Codex-aligned 极简中性色体系（暗色基底 `#181818`、亮色支持、禁止大渐变与蓝灰偏移）、桌面级文本选区契约（Chrome 控件 `user-select: none`，正文与代码块可选）。

---

## 三、本机工具链基线（2026-11-26 实测）

| 工具 | 实测版本 / 路径 | 状态 |
|---|---|---|
| Rust / Cargo | `rustc 1.96.0` / `cargo 1.96.0` | 就绪 |
| Node.js / pnpm | `v22.19.0` / `pnpm 10.28.0` | 就绪 |
| Antigravity CLI | `C:\Users\lenovo\AppData\Local\agy\bin\agy.EXE` (`1.5.17`) | 就绪（≥ 1.5.12） |
| Python | `3.13.7` | 就绪 |
