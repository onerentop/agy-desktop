# PRD: Antigravity-driven PI-Desktop Workbench (MVP)

## Goal & User Value

在全新独立仓库 `agy-desktop` 中打造一款**本地优先、由 Google Antigravity（`agy acp`）驱动、界面与交互对齐 PI-Desktop（`vastsa/PI-Desktop`）**的桌面 AI 编程工作台。

核心价值：
- 让用户摆脱终端 TUI 或特定 IDE 绑定，在统一的持久桌面工作台中管理多项目、多会话与长程编码任务。
- 复用 T3 Code 经过生产验证的 Antigravity ACP 连接方式（官方 `@agentclientprotocol/sdk` + 隔离 Profile + 协议归一化），稳定享用当前 Antigravity 账号向 ACP 开放的模型、思考级别、工具执行与流式交互能力。
- 采用与 PI-Desktop 一致的 **Electron + Rust Host Core** 分层架构，确保 SQLite 存储、权限网关、文件边界与轮次级 Review 快照/回滚具备清晰的进程与安全边界。

---

## Confirmed Facts

- **仓库基线**：`D:\workspace\projects\agy-desktop` 为全新初始化的 Git + Trellis（Antigravity）仓库，无历史包袱。
- **本机工具链实测就绪**：`rustc 1.96.0` / `cargo 1.96.0`（`stable-x86_64-pc-windows-msvc` + Visual Studio 2022 BuildTools C++ 工具链就绪）、`Node v22.19.0`、`pnpm 10.28.0`、`agy.EXE v1.5.17`（位于 `C:\Users\lenovo\AppData\Local\agy\bin\agy.EXE`，高于 `1.5.12` 推荐版本）。
- **已拍板的技术与范围决策**：
  - 宿主与桌面架构：**Electron + Rust Host Core**（对齐 `vastsa/PI-Desktop`）。
  - MVP 范围：**核心闭环**（Antigravity ACP 登录与动态模型会话 + PI-Desktop 风格三栏桌面壳 + 内联权限审批与交互问答 + 右侧停靠 Review / Files / Preview 工作面板）。
- **外部策略约束（已联网核实）**：Google 官方 ACP 文档注明 Gemini 模型向所有 ACP 客户端开放，第三方模型（Claude/GPT）受账号与客户端策略约束。本应用严格诚实声明 `clientInfo: { name: "agy-desktop" }`，绝不伪造其他编辑器标识，动态呈现当前账号向 ACP 实际返回的可用模型。
- **调研依据**：完整技术调研见 `.trellis/tasks/11-26-agy-desktop-mvp/research/antigravity-pi-desktop-research.md`。

---

## Requirements

### R1. Antigravity 运行时、隔离 Profile 与认证闭环
- **R1.1 二进制解析与版本校验**：支持按 `用户自定义路径 > PATH 自动检测 > Windows 默认安装路径` 解析 `agy` 可执行文件；连接握手时校验 `agy` 版本（提示低于 `1.5.1` 的不兼容风险），且日常状态探测不得 spawn `agy` 进程。
- **R1.2 隔离 Profile 与进程环境清洗**：为应用维护独立的 `GEMINI_HOME` 与 `--app-data-dir antigravity-acp` 目录；启动子进程时清洗宿主机环境变量干扰（含 `CHROME_CRASHPAD_PIPE_NAME` 等），设置 `AGY_CLI_DISABLE_AUTO_UPDATE=1` 与个人账号独立凭证落盘策略，并为每个子进程分配独立短路径临时目录并在退出时回收整个进程树。
- **R1.3 登录与登出**：MVP 支持两种认证方式：
  1. **个人 Google 账号（`oauth-personal`）**：通过 `agy acp --login` 捕获授权链接交由浏览器打开，用户在设置页粘贴回调 code 或完整 URL（经严格格式与 `state` 校验后）写回 stdin 完成登录。
  2. **Gemini API Key（`gemini-api-key`）**：通过系统安全存储加密保存并在启动子进程时注入，免浏览器直连。
  同时支持检测登录状态与一键登出（调用 ACP 登出并清理隔离 Profile 凭证）。

### R2. Antigravity ACP 会话引擎与协议适配
- **R2.1 长驻会话与复用**：基于官方 `@agentclientprotocol/sdk` 按会话生命周期维护 `agy acp` 子进程池，完成 `initialize` → `authenticate` → `session/new` / `session/resume` 流程，避免每轮冷启动解压延迟；应用退出或会话关闭时干净回收进程树。
- **R2.2 模型与思考级别动态发现**：从 ACP `configOptions` 动态读取当前账号向 ACP 开放的全部可用模型与思考级别（`thought_level`）并本地缓存，支持会话内即时切换模型与思考级别。
- **R2.3 流式响应与协议归一化**：
  - 实时渲染正文增量、可折叠思考过程、工具调用详情（命令/输出/文件变更）与本轮 Token 用量。
  - 将 `title === "Run update_steps"` 归一化为结构化步骤清单驱动底部 `TodoDock`。
  - 声明只读文件能力（`fs: { readTextFile: true, writeTextFile: false }, terminal: false`），保留 Antigravity 原生增量 diff 编辑能力；MVP 阶段暂不声明 `elicitation` 能力，确保提问统一走 `interaction_*` 分流渲染。
- **R2.4 运行中控制与多模态输入**：支持取消当前执行（`session/cancel`）、运行中 Steer 或队列排队发送、以及文本/代码文件/图片附件输入（按 ACP 块格式编码）。
- **R2.5 工作模式支持**：支持 **Agent**（默认直接执行）与 **Plan**（先产出方案、通过 `PlanApprovalBar` 显式批准后切换执行）模式，并预留 **Goal**（`/goal`）模式入口。

### R3. Rust Host Core（持久化、权限网关与工作区服务）
- **R3.1 唯一 SQLite 持久化与独立控制线程**：Rust `host-core` 通过独立 OS 线程承载的 stdio NDJSON-RPC 2.0 对 Electron Main 提供服务（避免 Tokio blocking pool 压力 panic），独占 SQLite 数据库写入权，持久化项目、会话、规范化消息块（Transcript Blocks）、轮次（Turns）、权限授权记录、轮次 Review 快照与应用配置，支持 `PRAGMA user_version` 事务迁移。
- **R3.2 精细权限网关与交互分流**：
  - 将 ACP `session/request_permission` 按 `toolCallId` 前缀精确分流：`interaction_*` 路由为交互选择题（`AskToolCard`），其余路由为权限审批（`PermissionCard`）。
  - 支持全局/会话权限模式（`Ask` / `Auto-accept edits` / `Auto` / `Full access`）与单次决策（`Allow once` / `Allow for session` / `Deny`），切换模式无需重启 ACP 会话。
  - 多个并发审批请求在会话内排队逐条展示且无自动超时；后台会话等待审批时仅在侧栏显示状态徽章，不强抢窗口焦点。
- **R3.3 轮次 Review 快照、防冲突回滚与安全文件服务**：
  - 对 Git 仓库在每轮执行前/后使用独立临时索引（`GIT_INDEX_FILE` + `git write-tree`）捕获含新建/修改/删除文件的完整轮次树快照，不污染用户 `.git/index` 与 stash，并将轮次变更证据（路径、前后文件哈希、受控 Diff hunks）持久化至 SQLite（Commit 后仍可查看历史轮次变更）。
  - 回滚前强制校验磁盘当前文件哈希与记录的 `post_hash` 一致（冲突则拒绝覆盖并提示），支持单文件/轮次安全回滚与直接提交（Commit）；非 Git 目录优雅降级不报错。
  - 提供受工作区路径边界校验的目录树浏览与只读文件内容读取 API（禁止路径逃逸），供右侧 Files Tab 与 `@` 文件补全使用。

### R4. PI-Desktop 风格三栏桌面工作台 UI
- **R4.1 窗口与主题规范**：
  - 46px 无边框原生感 Titlebar：Windows/Linux 使用 `titleBarStyle: 'hidden'` + `titleBarOverlay`（零原生扩展即获得原生 Windows 11 Snap Layouts 与系统窗控，且不渲染 Menubar）；macOS 保留隐藏标题栏交通灯布局。
  - Codex-aligned 克制中性色视觉体系（Dark `#181818` 基底 + Light 主题 + System 跟随），严格遵守桌面文本选区契约（导航/按钮不可误选，消息正文与代码块可选）。
- **R4.2 左侧 Sidebar（275px，240~520px 可拖宽，<160px 折叠为图标轨）**：
  - 支持保留式多项目折叠分组（`Projects`）与无路径临时会话分组（`Temporary`）。
  - 会话支持新建、重命名、置顶、归档、删除与搜索；每个会话绑定独立 `project_path`，切换侧栏项目不中断运行中的会话。
- **R4.3 中栏单目的地 Main Pane**：
  - Chat 会话视图：顶栏、消息流（Markdown / GFM / Shiki 代码高亮 / Mermaid / KaTeX）、折叠思考块、内联 ToolDetails、内联 PermissionCard / AskToolCard / PlanApprovalBar、右侧对话 Minimap、底部 TodoDock。
  - 悬浮胶囊 Composer：Model × Thinking 下拉、Agent/Plan/Goal 模式切换、Permission 策略选择器、`/` 斜杠命令菜单、`@` 工作区文件补全、图片/文件附件选择、运行中停止与排队发送。
  - 整页目的地视图：Settings（Antigravity 认证与路径配置、默认模型/权限、主题/语言）与 `Cmd/Ctrl+K` 全局命令面板。
- **R4.4 右侧内部停靠 Work Panel（`Cmd/Ctrl+J` 开关，默认关闭）**：
  - 内部停靠且不拉伸原生窗口；不因 Agent 编辑文件强行弹出，仅由用户主动打开。
  - 多标签页支持：
    1. **Review Tab**：查看各轮次持久化 Diff（含新建/修改/删除文件，Commit 后仍保留）与当前工作区未提交变更，支持冲突受保护的一键回滚与 Git Commit。
    2. **Files Tab**：当前会话项目的文件树浏览与语法高亮只读代码预览。
    3. **Preview Tab**：基于 Electron `WebContentsView` 的内置网页预览（支持地址栏输入/刷新/前进后退，通过挂载/卸载子视图避免遮挡 46px 顶栏及命令面板/弹层）。

---

## Acceptance Criteria

1. **AC-1（构建与启动）**：在 Windows 环境下通过 `cargo build` + `pnpm build` 零错误构建 Rust `host-core` 与 Electron 应用；启动应用后成功拉起 `host-core` 并初始化 SQLite 数据库，显示 46px 无边框三栏工作台且支持 Windows 11 原生 Snap。
2. **AC-2（Antigravity 认证与模型发现）**：在 Settings 中检测到本机 `agy`（v1.5.17）或允许配置自定义路径；通过 Google 个人账号（`--login`）或 Gemini API Key 完成登录后，Composer 下拉框准确展示当前账号向 ACP 开放的模型与对应思考级别。
3. **AC-3（多项目持久化会话与流式对话）**：用户可添加多个本地项目目录并创建会话，发送消息后实时流式渲染 Markdown/代码高亮/思考块/工具调用与 `TodoDock` 步骤；重启应用后历史项目、会话与消息完整从 Rust SQLite 恢复。
4. **AC-4（权限审批与问答分流）**：在 `Ask` 模式下，Agent 发起写文件/执行命令时在消息流内联弹出 `PermissionCard`（支持 Allow once / Allow for session / Deny，多请求排队展示）；当 Antigravity 发起 `interaction_*` 提问时渲染为 `AskToolCard` 并将用户选择准确回传给 `agy acp`。
5. **AC-5（Plan 模式审批）**：切换到 Plan 模式后，Agent 产出计划并触发 `PlanApprovalBar`，用户点击批准并选择执行权限后自动进入执行阶段；点击拒绝则保持未执行状态；应用重启后未完成的待审批状态标记为中断不自动执行。
6. **AC-6（右侧 Work Panel 三大能力）**：通过 `Cmd/Ctrl+J` 打开右侧停靠面板：
   - **Review Tab** 能查看 Agent 本轮新建/修改/删除文件的 Diff（Commit 后历史轮次仍保留），回滚在文件已被外部修改时能检出哈希冲突并拒绝覆盖，支持正常回滚与 Git Commit；
   - **Files Tab** 能浏览当前会话项目文件树并查看代码内容，且拒绝越权访问项目外路径；
   - **Preview Tab** 能加载本地 URL（如 `http://localhost:*`），正确避开 46px 顶栏并在打开 `Cmd/Ctrl+K` 等浮层时自动隐藏不遮挡。
7. **AC-7（进程与资源清理）**：取消运行中会话、关闭会话或退出桌面应用时，Rust `host-core` 与所有 `agy acp` 子进程树及临时解压目录均被干净回收，无僵尸进程残留。

---

## Out of Scope (MVP 阶段明确不做)

以下特性留待 Phase 2 / Phase 3 迭代，不纳入 MVP：
- 可安装插件市场、`.piplug` 包格式、插件沙箱与悬浮 Widget 系统。
- Scheduled Tasks（定时任务 / Cron 调度器）。
- 多 Google 账号并行实例管理与 5h/周配额监控面板（`retrieveUserQuotaSummary`）。
- Gemini Enterprise（`oauth-business`）与 Vertex AI（`agent-platform`）企业认证流。
- 托管自动下载与升级 `agy` 二进制（MVP 先复用本机 `PATH` 或用户指定路径）。
- 从 Claude Code / Codex / OpenCode / Pi 导入历史会话。
- 子代理底层 SQLite/transcript.jsonl 深度轨迹解析面板与远程 SSH Host 模式。
- 语音输入 / 语音 Agent 模块与 ACP `elicitation` 高级表单协议。
