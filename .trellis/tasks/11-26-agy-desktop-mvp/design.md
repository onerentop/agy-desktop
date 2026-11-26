# Technical Design: agy-desktop (Electron + Rust Host Core + Antigravity ACP)

## 1. Architecture & Process Topology

严格遵循 PI-Desktop 的进程与数据所有权边界（ADR 0010 / 0011 / 0014 / 0025 / 0043 / 0051），将桌面壳、Rust 宿主核心、Antigravity ACP 驱动和沙箱渲染层解耦：

```text
┌───────────────────────────────────────────────────────────────────────────┐
│ Electron Renderer (Sandboxed: contextIsolation=true, nodeIntegration=false)│
│ apps/desktop/src — React 19.3 + TS + Vite 8 + Tailwind CSS 4.3 + Zustand 5│
│ • 46px Frameless Titlebar + 275px Sidebar + Main Pane + Docked WorkPanel  │
│ • Markdown/Shiki/Mermaid/KaTeX, Minimap, TodoDock, Floating Composer      │
│ • Inline PermissionCard / AskToolCard / PlanApprovalBar                   │
└────────────────────────────────────▲──────────────────────────────────────┘
                                     │ Typed Preload IPC (window.agyDesktop)
┌────────────────────────────────────┴──────────────────────────────────────┐
│ Electron Main Process (apps/desktop/electron/main, Electron 45)           │
│ • BrowserWindow (titleBarStyle:'hidden' + titleBarOverlay for Win11 Snap) │
│ • IPC router, safeStorage secrets, & Event fan-out                        │
│ • Preview WebContentsView (addChildView/removeChildView visibility gate)  │
│ • Orchestrates Rust host-core child + Antigravity ACP Driver pool         │
└──────────────────┬───────────────────────────────────┬────────────────────┘
                   │ stdio NDJSON-RPC 2.0              │ In-process TS package
┌──────────────────▼───────────────────┐  ┌────────────▼────────────────────┐
│ Rust Host Core (crates/host-core)    │  │ Antigravity ACP Driver          │
│ Binary: agy-desktop-host-core        │  │ packages/antigravity-acp        │
│ • Dedicated OS threads for stdio     │  │ • @agentclientprotocol/sdk 2.12 │
│   reader/writer (ADR 0051)           │  │ • stdout auth-prefix filter     │
│ • Exclusive SQLite writer (rusqlite) │  │ • agy binary discovery & check  │
│ • Projects/Sessions/Transcripts DB   │  │ • Isolated GEMINI_HOME profile  │
│ • Permission policy & session grants │  │ • oauth-personal --login & Key  │
│ • Workspace File Tree (jailed root)  │  │ • Protocol normalizer (7 rules) │
│ • Temp-index Git Checkpoint + SQLite │  │ • Per-session process pool      │
│   review_snapshots & guarded rollback│  │ • Clean process-tree teardown   │
└──────────────────────────────────────┘  └────────────┬────────────────────┘
                                                       │ stdio NDJSON-RPC 2.0
                                          ┌────────────▼────────────────────┐
                                          │ Google Antigravity CLI          │
                                          │ agy acp --gemini-dir <profile>  │
                                          └─────────────────────────────────┘
```

### 所有权铁律（Ownership Invariants）
1. **SQLite 唯一写入者**：仅 Rust `agy-desktop-host-core` 打开并读写 `agy-desktop.sqlite`。Electron Main 与 Renderer 均不可直连 SQLite。
2. **Rust stdio 控制线程隔离（ADR 0051）**：`host-core` 绝不使用 `tokio::io::stdin()`/`stdout()`（避免 Tokio blocking pool 在并发压力下触发线程分配 panic）。由两条独立命名的 `std::thread::Builder` OS 线程分别负责 NDJSON 读与写（带 `EINTR`/`EAGAIN` 重试和局部写入追踪），通过 `tokio::sync::mpsc` 通道对接 Tokio 异步调度器。
3. **渲染层零特权**：Renderer 无 Node.js 权限，所有状态变更和外部操作通过 typed Preload IPC（配合 `zod` 校验）经由 Main 转发。
4. **会话级工作区隔离**：每个 Session 持久化绑定 `project_id` / `project_path`。运行中切换侧栏项目绝不影响正在执行 Turn 的 `cwd` 与文件/Git 作用域；`Temporary` 会话不挂载任何项目写路径。
5. **单会话单活跃 Turn（配合 Steer/Queue）**：同一 Session 同一时刻仅允许一个活跃 Turn；运行中收到用户新输入时，按用户模式走 ACP `session/prompt` steer（`agy >= 1.5.0`）或主进程队列缓冲待本轮结束后自动派发。

---

## 2. Monorepo Layout & Verified Dependency Baseline

### 已联网验证的兼容依赖矩阵（2026-11-26）
- **Node / Electron / Frontend**（Node `v22.19.0` ≥ `22.12.0`）：
  - `electron@^45.5.0`、`electron-vite@^6.0.0`、`electron-builder@^26.18.0`
  - `vite@^8.4.0`、`@vitejs/plugin-react@^6.3.0`、`@tailwindcss/vite@^4.3.5`、`tailwindcss@^4.3.5`
  - `react@^19.3.1`、`react-dom@^19.3.1`、`zustand@^5.1.0`、`i18next`、`react-i18next`
  - `react-markdown`、`remark-gfm`、`remark-math`、`rehype-katex`、`shiki@^4.6.0`、`mermaid@^12.3.0`
  - `@agentclientprotocol/sdk@^2.12.0`、`zod@^4.0.0`、`@biomejs/biome@^2.6.9`
- **Rust (`crates/host-core`)**（`rustc 1.96.0` + `stable-x86_64-pc-windows-msvc` + VS 2022 BuildTools）：
  - `rusqlite = { version = "0.43", features = ["bundled", "functions"] }`
  - `tokio = { version = "1.54", features = ["rt-multi-thread", "macros", "sync", "time", "process"] }`
  - `serde = { version = "1.0", features = ["derive"] }`、`serde_json = "1"`、`thiserror = "2"`、`anyhow = "1"`
  - `ignore = "0.4"`、`similar = "3.2"`、`sha2 = "0.11"`、`hex = "0.4"`、`uuid = { version = "1", features = ["v4", "serde"] }`、`chrono = "0.4"`
  - Windows：`windows-sys = "0.61"`（Job Object / 进程树清理）

### 目录结构
```text
agy-desktop/
├── Cargo.toml                        # Rust workspace root (members = ["crates/host-core"])
├── pnpm-workspace.yaml               # pnpm workspace (apps/*, packages/*)
├── package.json                      # Root scripts (dev, build, test, typecheck, lint)
├── tsconfig.base.json                # Shared strict TS config
├── biome.json                        # Lint & format rules
├── crates/
│   └── host-core/                    # Rust sidecar binary: agy-desktop-host-core
│       ├── Cargo.toml
│       └── src/
│           ├── main.rs               # Dedicated std::thread stdio reader/writer + Tokio dispatcher
│           ├── rpc/                  # JSON-RPC 2.0 framing, dispatch, error codes
│           ├── db/                   # rusqlite bundled, PRAGMA user_version migrations, repos
│           ├── permissions/          # Allow/Ask/Deny policy engine, session grants, approval queue
│           ├── workspace/            # Jailed file tree, path canonicalization, safe file read
│           ├── review/               # Temp GIT_INDEX_FILE checkpoint, diff, SQLite snapshots, guarded rollback, commit
│           └── process/              # Windows Job Object / Unix process group helpers
├── packages/
│   ├── shared/                       # Cross-layer TypeScript contracts & Zod schemas
│   │   └── src/
│   │       ├── rpc.ts                # Host-core RPC method/param/result contracts
│   │       ├── ipc.ts                # Electron Main <-> Renderer IPC contracts
│   │       ├── domain.ts             # Project, Session, Turn, TranscriptBlock, Permission, Review
│   │       └── acp-events.ts         # Normalized agent stream events
│   └── antigravity-acp/              # Standalone Antigravity ACP Driver (T3 Code + official ACP SDK)
│       └── src/
│           ├── binary.ts             # agy path resolution (override > PATH > Win default) & version parse
│           ├── profile.ts            # Isolated GEMINI_HOME, env scrubbing, temp dir lifecycle
│           ├── auth.ts               # oauth-personal (--login URL+code validation), gemini-api-key, logout
│           ├── stream-filter.ts      # Line TransformStream stripping non-JSON auth prefix (16MiB guard)
│           ├── protocol.ts           # 7 Antigravity normalizations (interaction_*, update_steps, etc.)
│           ├── attachments.ts        # Image/audio base64, text resource, PDF resource_link
│           ├── session.ts            # AcpSessionRuntime wrapping @agentclientprotocol/sdk ClientSideConnection
│           └── pool.ts               # Per-session process pool & clean process-tree teardown
└── apps/
    └── desktop/                      # Electron 45 + electron-vite 6 + Vite 8 + React 19
        ├── electron.vite.config.ts
        ├── package.json
        ├── electron/
        │   ├── main/
        │   │   ├── index.ts          # App lifecycle, single instance, cleanup on quit
        │   │   ├── window.ts         # 46px titleBarStyle:'hidden' + titleBarOverlay (Win/Linux), theme sync
        │   │   ├── secrets.ts        # Electron safeStorage wrapper for API Key
        │   │   ├── hostClient.ts     # Spawns & supervises agy-desktop-host-core
        │   │   ├── agentBridge.ts    # Bridges antigravity-acp <-> host-core <-> IPC
        │   │   ├── previewView.ts    # Guest WebContentsView manager (addChildView/removeChildView)
        │   │   └── ipc.ts            # Typed ipcMain.handle handlers
        │   └── preload/
        │       └── index.ts          # contextBridge.exposeInMainWorld('agyDesktop', ...)
        └── src/
            ├── styles/               # Tailwind CSS 4 + Codex-aligned neutral CSS tokens + selection
            ├── stores/               # Zustand stores (workspace, session, stream, workPanel, ui)
            ├── features/
            │   ├── titlebar/         # 46px frameless chrome, back/forward, Cmd+J toggle, right inset for overlay
            │   ├── sidebar/          # Retained multi-project tabs, session list, status badges
            │   ├── chat/             # Transcript, Markdown/Shiki/Mermaid/KaTeX, Minimap, TodoDock
            │   ├── composer/         # Floating capsule, Model×Thinking, Mode, Perm, / and @ menus
            │   ├── approvals/        # Inline PermissionCard (queued), AskToolCard, PlanApprovalBar
            │   ├── work-panel/       # Docked right panel: ReviewTab, FilesTab, PreviewTab
            │   ├── settings/         # Full-page Settings (Antigravity Auth, Binary, Theme, Defaults)
            │   └── command-palette/  # Cmd/Ctrl+K global search & quick actions
            └── App.tsx
```

---

## 3. Data Model & Contracts

### 3.1 Rust Host Core SQLite Schema (v1)

数据库路径：`<appUserData>/data/agy-desktop.sqlite`（WAL 模式 + `PRAGMA foreign_keys = ON` + `PRAGMA user_version = 1`）。

| 表名 | 核心字段 | 说明 |
|---|---|---|
| `app_config` | `key TEXT PRIMARY KEY`, `value_json TEXT`, `updated_at INTEGER` | 全局非敏感设置（主题、语言、默认权限模式、自定义 `agy` 路径、模型目录缓存、认证方式元数据；API Key 由 Electron `safeStorage` 加密存储，不写入明文 SQLite） |
| `projects` | `id TEXT PK`, `name TEXT`, `root_path TEXT UNIQUE`, `pinned INTEGER`, `archived INTEGER`, `sort_order INTEGER`, `created_at`, `updated_at` | 本地项目注册表 |
| `sessions` | `id TEXT PK`, `project_id TEXT NULL FK`, `title TEXT`, `acp_session_id TEXT NULL`, `mode TEXT` (`agent`/`plan`/`goal`), `permission_mode TEXT` (`ask`/`accept-edits`/`auto`/`full-access`), `model_id TEXT NULL`, `thought_level TEXT NULL`, `pinned INTEGER`, `archived INTEGER`, `created_at`, `updated_at` | 持久会话；`project_id = NULL` 为 Temporary 会话 |
| `turns` | `id TEXT PK`, `session_id TEXT FK`, `seq INTEGER`, `status TEXT` (`running`/`completed`/`cancelled`/`error`), `pre_tree_oid TEXT NULL`, `post_tree_oid TEXT NULL`, `input_tokens`, `output_tokens`, `thinking_tokens`, `started_at`, `ended_at` | 每轮执行生命周期、临时索引树快照 OID 与 Token 用量 |
| `transcript_blocks` | `id TEXT PK`, `session_id TEXT FK`, `turn_id TEXT FK`, `role TEXT` (`user`/`assistant`/`system`), `kind TEXT` (`text`/`thinking`/`tool_call`/`permission`/`ask`/`plan`/`attachment`), `payload_json TEXT`, `seq INTEGER`, `created_at` | 规范化消息块，无损还原聊天流与历史工具/审批卡 |
| `review_snapshots` | `id TEXT PK`, `session_id TEXT FK`, `turn_id TEXT FK`, `rel_path TEXT`, `op TEXT` (`added`/`modified`/`deleted`), `pre_hash TEXT NULL`, `post_hash TEXT NULL`, `pre_blob_oid TEXT NULL`, `diff_hunks_json TEXT`, `rolled_back INTEGER DEFAULT 0`, `created_at` | **轮次级持久化审查证据（ADR 0043）**：记录本轮每个变更文件的前后 SHA-256 与受控 hunks；Commit 后仍可查看，回滚前校验当前磁盘哈希等于 `post_hash` |
| `permission_grants` | `id TEXT PK`, `session_id TEXT FK`, `scope TEXT` (`session`/`project`), `tool_key TEXT`, `decision TEXT` (`allow`/`deny`), `created_at` | 会话级/项目级授权规则 |
| `plan_approvals` | `id TEXT PK`, `session_id TEXT FK`, `turn_id TEXT FK`, `title TEXT`, `plan_markdown TEXT`, `status TEXT` (`pending`/`approved`/`rejected`/`interrupted`), `approved_permission_mode TEXT NULL`, `created_at`, `resolved_at` | Plan 审批记录；进程重启时未完成 `pending` 统一置为 `interrupted` |
| `audit_events` | `id INTEGER PK AUTOINCREMENT`, `session_id TEXT NULL`, `category TEXT`, `payload_json TEXT`, `created_at` | 权限放行、Git 回滚/提交、进程异常等审计日志 |

### 3.2 Rust Host Core Stdio NDJSON-RPC 2.0 协议

每行一条 UTF-8 JSON-RPC 2.0 消息（Electron Main ↔ `agy-desktop-host-core`）：

- **系统**：`host.ping`, `host.shutdown`, `config.getAll`, `config.set`
- **项目**：`project.list`, `project.openOrCreate`, `project.update`, `project.archive`
- **会话与记录**：`session.list`, `session.create`, `session.get`, `session.update`, `session.delete`, `transcript.list`, `transcript.appendBlock`, `transcript.updateBlock`, `turn.start`, `turn.finish`
- **权限网关**：`permission.evaluate`（输入 `sessionId`, `toolKind`, `toolTitle`, `rawInput` → 输出 `allow` / `deny` / `ask`）, `permission.recordGrant`, `permission.listGrants`, `permission.clearSessionGrants`
- **Plan 审批**：`plan.createPending`, `plan.resolve`, `plan.interruptStaleOnStartup`
- **工作区文件（路径沙箱）**：`files.listTree`（基于 `ignore` crate 遵循 `.gitignore` 并跳过 `.git`/`node_modules`/`target`）, `files.readText`（校验 canonical path 必须在 `session.project_path` 内，单文件大小上限保护）, `files.searchNames`（供 `@` 补全）
- **Git Review & Guarded Rollback**：
  - `review.capturePreTurn`：使用独立临时文件 `GIT_INDEX_FILE` 执行 `git read-tree HEAD`（若为无 commit 的 unborn 仓库则跳过 `read-tree` 直接空索引）→ `git add -A` → `git write-tree`，产出 `pre_tree_oid`（包含修改与未追踪文件，绝不改动用户 `.git/index` 或 stash），随即删除临时索引文件。
  - `review.capturePostTurn`：同法产出 `post_tree_oid`，对比 `pre_tree_oid` 与 `post_tree_oid`（`git diff-tree -r --raw --no-renames` + `git diff`），将每个文件变更（含新增/删除/修改）、前后文件 SHA-256 与受控 diff hunks 写入 SQLite `review_snapshots`。
  - `review.listTurnSnapshots` / `review.workingTreeDiff` / `review.status`
  - `review.rollbackSnapshot` / `review.rollbackTurn`：**防冲突回滚**——逐文件计算磁盘当前 SHA-256，若与 `post_hash` 不一致则返回 `CONFLICT` 拒绝覆写；校验通过后用 `git cat-file -p <pre_blob_oid>` 还原旧字节或删除本轮新建文件，并标记 `rolled_back = 1` 与写入审计日志。
  - `review.commit`：对用户勾选文件执行 `git add -- <paths>` + `git commit -m <msg>`。
  - 非 Git 目录：`review.status` 返回 `{ isGitRepo: false }`，优雅降级不报错。

### 3.3 Antigravity ACP Driver（`packages/antigravity-acp`）核心契约

1. **二进制发现 (`binary.ts`)**：
   - 优先级：`overridePath` → `where agy` / `which agy` → Windows 默认路径 `%LOCALAPPDATA%\agy\bin\agy.EXE`。
   - 版本检测仅在配置校验或握手 `initialize.agentInfo.version` 时执行，定时状态刷新绝不 spawn `agy`。
2. **隔离 Profile 与环境构造 (`profile.ts`)**：
   - 默认 Profile 根目录：`<appUserData>/profiles/default/`，启动参数：`["acp", "--gemini-dir", profileDir, "--app-data-dir", "antigravity-acp"]`。
   - 独立短路径临时目录：`<os.tmpdir()>/agy-d-<shortId>`（Windows 防 260 字符限制），进程退出后异步带重试清理，应用启动时清扫历史孤立 `agy-d-*` 目录。
   - 环境变量白名单继承（`PATH`/`SystemRoot`/`COMSPEC`/`USERPROFILE`/`HOME`/代理变量等），显式剔除 `GEMINI_API_KEY`、`GOOGLE_API_KEY`、`GOOGLE_APPLICATION_CREDENTIALS`、`GOOGLE_CLOUD_PROJECT`、`GOOGLE_CLOUD_LOCATION`、`GOOGLE_GENAI_USE_VERTEXAI`、`GEMINI_HOME`、`BROWSER`、`ELECTRON_RUN_AS_NODE`、`CHROME_CRASHPAD_PIPE_NAME`；注入 `GEMINI_HOME`、`AGY_CLI_DISABLE_AUTO_UPDATE=1`；个人账号登录/运行时注入 `AGY_ACP_FORCE_FILE_STORAGE=1` + `SSH_CONNECTION=127.0.0.1 0 127.0.0.1 0`。
3. **认证流 (`auth.ts`)**：
   - `oauth-personal`：启动 `agy acp --gemini-dir <profileDir> --app-data-dir antigravity-acp --login`（去除 `DISPLAY`/`WAYLAND_DISPLAY`），捕获 stdout/stderr 中的 Google 授权 URL（含 `redirect_uri` 与 `state`）交由宿主打开系统浏览器；`submitAuthCode(response)` 严格校验粘贴的 code 或完整回调 URL（禁止换行与空白字符，URL 形式需匹配 `redirect_uri` 与 `state`）后写入 stdin 并等待退出码 0。
   - `gemini-api-key`：Electron `safeStorage` 加密持久化，启动 ACP 进程时作为受控环境变量注入。
   - 登出：优先调用 ACP 登出方法并清理隔离 Profile 下的 `antigravity-acp/antigravity-oauth-token` 与 `safeStorage` 密钥。
4. **官方 ACP SDK 封装与流过滤 (`stream-filter.ts` + `session.ts` + `protocol.ts`)**：
   - 使用 `@agentclientprotocol/sdk` (`ClientSideConnection` + `ndJsonStream`)，在 `child.stdout` 与 `ndJsonStream` 之间串接 `TransformStream` 行过滤器：
     - 拦截非 JSON 授权前缀行 `Open the following link to authenticate the ACP server: ...` 并触发 `onAuthorizationUrl`；
     - 强制单行最大字节上限 `16 MiB`，防止异常输出导致 OOM。
   - `initialize` 诚实声明：`clientInfo: { name: "agy-desktop", title: "AGY Desktop", version }`, `clientCapabilities: { fs: { readTextFile: true, writeTextFile: false }, terminal: false }`（暂不声明 `elicitation`，确保 Antigravity 统一回落到 `interaction_*` 提问流）。
   - `fs/read_text_file` 回调：转发至 Rust `host-core` 的 `files.readText` 做路径边界校验后返回内容。
   - `session/request_permission` 回调：
     - 若 `toolCall.toolCallId.startsWith("interaction_")` → 派发 `ask_question` 事件给前端渲染 `AskToolCard`，等待用户选择对应 `optionId` 后回传。
     - 否则调用 Rust `host-core` `permission.evaluate`：命中 `allow`/`deny` 直接回传；命中 `ask` 入队推送前端渲染 `PermissionCard`，无自动超时，等待用户点击 `Allow once` / `Allow for session`（先写入 `permission.recordGrant`）/ `Deny`。
   - `session/update` 归一化：
     - `agent_message_chunk` → `text_delta`
     - `agent_thought_chunk` → `thinking_delta`
     - `tool_call` / `tool_call_update`：`title === "Run update_steps"` → `todo_steps_updated`；其余 → 统一 `tool_call` 事件（8 KiB 输出截断保护 + 变更路径提取）。
     - `available_commands_update` → 同步 `/` 斜杠命令列表。
     - `config_option_update` → 同步账号当前开放的模型与 `thought_level` 选项。
     - 未知 update 字段安全忽略（前向兼容）。
   - **进程树清理 (`pool.ts`)**：
     - 维护 `Map<sessionId, AcpSessionHandle>`；关闭会话或应用退出时先发 `session/cancel` 再关闭 stdin，超时后在 Windows 执行 `taskkill /PID <pid> /T /F`（辅以 Rust Job Object），确保 PyInstaller 子进程树完全退出后再删临时目录。

---

## 4. UI & Interaction Architecture

### 4.1 布局尺寸与交互契约
- **Titlebar (`46px`)**：
  - Windows/Linux：Electron 原生 `titleBarStyle: 'hidden'` + `titleBarOverlay: { height: 46, color, symbolColor }`（随主题动态调用 `win.setTitleBarOverlay(...)` 更新配色，零 C++ 代码即可支持 Windows 11 原生 Snap Layouts，且不渲染 Menubar，对齐 PI-Desktop ADR 0025）；渲染层右侧为系统窗控预留安全边距（`env(titlebar-area-width)` / 约 `138px`）。
  - macOS：`titleBarStyle: 'hiddenInset'`，左侧为交通灯预留 `78px`。
  - 顶栏内容：`app-region: drag`，交互控件 `no-drag`；包含侧栏折叠、历史前进/后退、当前目的地标题、Work Panel 开关（`Cmd/Ctrl+J`）。
- **Sidebar (`275px` 默认，支持 `240px–520px` 拖拽，`<160px` 折叠为 `52px` 图标轨)**：
  - 顶部：`+ New Session`、`Search (Ctrl+K)`。
  - 中部：`Projects` 可折叠多项目分组（新建会话、打开目录、置顶、归档）+ `Temporary` 无项目会话分组；每个会话行展示标题、运行中脉冲点 / 等待审批琥珀色徽章 / 未读圆点。
  - 底部：Antigravity 连接状态指示灯 + `Settings` 入口。
- **Main Pane**：
  - `ConversationTopbar`：会话标题（可内联编辑）、所属项目路径芯片、当前 Git 分支、新建操作。
  - `ChatTranscript`：居中可读宽度（默认 `760px`，支持宽屏切换），右侧贴边浮动 `ConversationMinimap`（按用户消息节点渲染刻度，悬停预览、点击平滑滚动）。
  - 消息渲染：`react-markdown` + `remark-gfm` + `remark-math` + `rehype-katex` + `shiki` + `mermaid`；思考过程默认折叠；工具调用卡片折叠参数与截断输出。
  - 内联交互区：排队式 `PermissionCard`（显示队列计数如 `1/3`、工具名、参数摘要、`Allow once` / `Allow for session` / `Deny`）、`AskToolCard`（单选/多选选项按钮 + 提交）、`PlanApprovalBar`（审批计划并选择执行权限模式）。
  - 底部 `TodoDock`（由 `update_steps` 驱动的折叠进度条）+ 悬浮胶囊 `Composer`（多行自动增高、`/` 斜杠命令弹层、`@` 项目文件搜索弹层、附件芯片、底部控制栏：`Model × Thinking`、`Agent / Plan / Goal`、`Ask / Accept Edits / Auto / Full Access`、发送/停止/排队按钮）。
- **Docked Work Panel（右侧内部停靠，最小 `300px`，可拖宽，默认关闭）**：
  - Tab Bar：`Review`（带变更文件计数徽章） / `Files` / `Preview` + 关闭按钮。
  - **Review Tab**：切换“按轮次历史 Diff（SQLite `review_snapshots`，Commit 后不消失）”或“当前工作区未提交变更”；文件列表 + Unified Diff 视图；带哈希冲突保护的文件级/轮次级 Rollback + Commit 表单。
  - **Files Tab**：懒加载文件树 + 只读代码高亮预览 + 一键插入 `@path` 到 Composer。
  - **Preview Tab**：工具栏（后退/前进/刷新/URL 输入框/外部浏览器打开）+ Electron `WebContentsView` 容器。
    - **重要 Electron 约束**：`WebContentsView` 无 `.setVisible()` 方法且处于原生合成层；当 Preview 激活且无前端浮层时通过 `win.contentView.addChildView(view)` + `view.setBounds(rect)` 挂载并严格保证 `y >= 46`（绝不覆盖 `titleBarOverlay`）；当 Work Panel 关闭、切换到 Review/Files Tab、进入 Settings 或弹出 `Cmd/Ctrl+K` 等浮层时，调用 `win.contentView.removeChildView(view)` 卸载视图（保留 `WebContents` 实例与页面状态），彻底杜绝原生层遮挡与页面尺寸抖动。

### 4.2 视觉设计 Token（Codex-aligned Neutral）
- **Dark 主题**：背景 `#181818`、侧栏/次级面 `#141414`、卡片/输入胶囊 `#212121`、边框 `rgba(255,255,255,0.08)`、主文字 `#ECECEC`、次文字 `#9B9B9B`。
- **Light 主题**：背景 `#FFFFFF`、侧栏 `#F7F7F8`、卡片 `#FFFFFF`、边框 `rgba(0,0,0,0.08)`、主文字 `#171717`、次文字 `#666666`。
- **语义色**：仅用于状态（成功 `#22C55E`、警告/审批 `#F59E0B`、错误/拒绝 `#EF4444`），避免高饱和装饰色与渐变。
- **选区契约**：全局 `body { user-select: none }`，`.selectable-content`（消息正文、代码块、Diff 内容、输入框）启用 `user-select: text`。

---

## 5. Key Trade-offs, Risks & Rollback Considerations

| 决策 / 风险 | 权衡与缓解策略 |
|---|---|
| **Rust Host Core + TS ACP Driver 职责切分** | Rust 负责 SQLite 持久化、安全文件边界、权限网关与轮次 Review 快照/回滚（对齐 PI-Desktop ADR 0010/0011/0043/0051）；Antigravity ACP 驱动基于官方 `@agentclientprotocol/sdk` 独立为 `packages/antigravity-acp`，复用 T3 Code 成熟的协议归一化细节。 |
| **临时索引 Git Snapshot + SQLite 证据（替代 `git stash create`）** | 彻底解决 `git stash create` 漏掉新建未追踪文件与 Commit 后 Diff 丢失的问题；同时在回滚前校验 `post_hash`，避免覆盖用户后续手动编辑。 |
| **Windows `agy.exe` PyInstaller 冷启动（15~60s）** | 会话级进程池复用；握手超时给足 90s 并在 UI 展示启动进度；严禁后台探活频繁 spawn；退出时 `taskkill /T /F` 清理进程树并回收 `agy-d-*` 临时目录。 |
| **Electron `WebContentsView` 原生层与 `titleBarOverlay` 协同** | 统一用 `addChildView` / `removeChildView` 管理显示隐藏，严守 `y >= 46` 边界；前端 UI Store 统一维护 `hasOverlayOpen` 通知 Main 卸载视图。 |
| **Antigravity 账号模型策略边界** | 诚实上报 `clientInfo: { name: "agy-desktop" }`，完全以 `configOptions` 实时返回的模型与思考级别为准，不硬编码模型列表。 |
| **分阶段回滚点** | M1 骨架 → M2 Rust Host → M3 ACP 驱动 → M4 聊天主流程 → M5 权限/Plan → M6 Work Panel，每个里程碑均可独立编译与测试验证。 |
