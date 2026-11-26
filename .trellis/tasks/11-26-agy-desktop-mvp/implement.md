# Implementation Plan: agy-desktop MVP

> 本执行计划严格对应更新后的 `.trellis/tasks/11-26-agy-desktop-mvp/prd.md` 与 `design.md`（已合并两轮联网审核修订）。
> **门禁说明**：当前处于 Phase 1（Plan），须待用户确认第二轮审核结果后，再执行 `python ./.trellis/scripts/task.py start 11-26-agy-desktop-mvp` 进入 Phase 2。

---

## Ordered Milestones & Checklist

### M1. Monorepo 与 Rust / Electron 基础骨架
- [ ] 初始化根 `package.json`、`pnpm-workspace.yaml`、`tsconfig.base.json`、`biome.json`（`@biomejs/biome@^2.6.9`）、`.gitignore` 与根 `Cargo.toml`。
- [ ] 创建 `packages/shared`（基于 `zod@^4` 的域模型、Rust RPC 契约、Electron IPC 契约、归一化流事件类型）。
- [ ] 创建 `crates/host-core` 最小可编译 Rust binary（`agy-desktop-host-core`，`rusqlite 0.43` + `tokio 1.54`），按 **ADR 0051** 采用两条独立命名 `std::thread::Builder` OS 线程实现 stdio NDJSON 读写循环并接通 `host.ping` / `host.shutdown`。
- [ ] 创建 `apps/desktop`（`electron@^45.5` + `electron-vite@^6.0` + `vite@^8.4` + `@vitejs/plugin-react@^6.3` + `react@^19.3` + `@tailwindcss/vite@^4.3` + `zustand@^5.1` + `i18next`），配置 46px `titleBarStyle: 'hidden'` + `titleBarOverlay`（Win/Linux）无边框窗口与 Preload IPC 连通 `host.ping`。
- **验证点**：`cargo test --manifest-path Cargo.toml`、`pnpm -r typecheck`、`pnpm --filter @agy-desktop/desktop build` 全部通过；Electron 启动后支持原生 Win11 Snap 且与 Rust `host-core` 完成 ping/pong。

### M2. Rust Host Core 核心子系统（SQLite + 权限引擎 + 文件树 + 轮次 Review 快照）
- [ ] 实现 `db/` 模块：`rusqlite`（bundled）建库、`PRAGMA user_version = 1` 迁移与 9 张核心表 CRUD（`app_config`、`projects`、`sessions`、`turns`、`transcript_blocks`、`review_snapshots`、`permission_grants`、`plan_approvals`、`audit_events`）。
- [ ] 实现 `permissions/` 模块：权限策略评估（`ask` / `accept-edits` / `auto` / `full-access`）、会话级授权持久化、启动时清理过期 `pending` Plan 审批。
- [ ] 实现 `workspace/` 模块：安全路径规范化与越权拦截、`files.listTree`（基于 `ignore` crate）、`files.readText`、`files.searchNames`。
- [ ] 实现 `review/` 模块：Git 仓库检测（兼容无 commit 的 unborn 仓库与非 Git 目录降级）、基于独立临时 `GIT_INDEX_FILE` + `git write-tree` 的 Pre/Post-Turn 树快照（完整捕获新建/修改/删除文件）、写入 SQLite `review_snapshots`（含前后 SHA-256 与 diff hunks）、哈希冲突受保护的单文件/轮次 Rollback 与 Git Commit。
- [ ] 补齐 `crates/host-core` 单元测试（覆盖迁移幂等、路径逃逸拒绝、权限矩阵、含新建文件的 checkpoint/diff、冲突拒绝回滚、独立 stdio 线程异常恢复）。
- **验证点**：`cargo test --manifest-path Cargo.toml` 全绿，`cargo clippy --all-targets` 无 error。

### M3. Antigravity ACP Driver（`packages/antigravity-acp`）
- [ ] 实现 `binary.ts`：`agy` 路径解析（自定义路径 > PATH > `%LOCALAPPDATA%\agy\bin\agy.EXE`）与版本解析（`>= 1.5.1` 兼容检查）。
- [ ] 实现 `profile.ts`：独立 `GEMINI_HOME` 目录初始化、环境变量白名单清洗（含 `CHROME_CRASHPAD_PIPE_NAME`、`AGY_CLI_DISABLE_AUTO_UPDATE=1`、`AGY_ACP_FORCE_FILE_STORAGE=1`、`SSH_CONNECTION`）、短路径每进程临时目录与启动清扫/退出清理。
- [ ] 实现 `auth.ts`：`oauth-personal`（`agy acp --login` 捕获 OAuth URL + 严格校验 `code`/`state` 后写入 stdin）、`gemini-api-key` 受控注入与登出清理。
- [ ] 实现 `stream-filter.ts` 与 `session.ts`：封装官方 `@agentclientprotocol/sdk@^2.12.0`（`ClientSideConnection` + `ndJsonStream`），前置行过滤 `TransformStream` 拦截 `Open the following link...` 授权前缀并施加 16 MiB 单行上限；诚实声明 `clientInfo: { name: "agy-desktop" }` 与 `clientCapabilities: { fs: { readTextFile: true, writeTextFile: false }, terminal: false }`（暂不声明 `elicitation`）。
- [ ] 实现 `protocol.ts` 与 `attachments.ts`：7 项 Antigravity 协议归一化（`interaction_*` 分流、`Run update_steps` → TodoDock、动态模型×思考级别提取、多模态附件块编码、Steer 与 post-settle continuation、未知通知前向忽略）。
- [ ] 实现 `pool.ts`：按 session 管理长驻进程、Windows 进程树强制回收（`taskkill /T /F`）与临时目录退避删除。
- [ ] 编写 Mock ACP 进程集成测试（覆盖授权前缀行过滤、握手、流式文本/思考/工具、`interaction_*` 与普通权限分流、`update_steps`、取消与清理）。
- **验证点**：`pnpm --filter @agy-desktop/antigravity-acp test` 与 `pnpm -r typecheck` 全绿。

### M4. Electron Main 桥接与 PI-Desktop 三栏工作台 UI（核心对话流）
- [ ] Electron Main 实现 `secrets.ts`（`safeStorage` 加密存储 API Key）、`hostClient.ts`（拉起并监管 `agy-desktop-host-core`）、`agentBridge.ts`（连接 `antigravity-acp` ↔ Rust `host-core` 持久化/权限/Pre-Post Review 快照 ↔ Renderer IPC 事件流）与 `ipc.ts`。
- [ ] 实现 Codex-aligned 中性色 Design Tokens（Dark `#181818` / Light / System，联动 `win.setTitleBarOverlay` 主题色切换）与桌面文本选区契约。
- [ ] 实现三栏壳组件：46px 无边框 `Titlebar`（为 `titleBarOverlay` 预留右侧边距）、275px 可拖宽/可折叠 `Sidebar`（保留式多项目标签 + Temporary 分组 + 会话操作 + 审批/运行徽章）、单目的地 `MainPane`。
- [ ] 实现 `ChatTranscript`（Markdown / GFM / Shiki / Mermaid / KaTeX、可折叠 Thinking 块、内联 ToolDetails）、`ConversationMinimap`、`TodoDock`。
- [ ] 实现悬浮胶囊 `Composer`（`Model × Thinking` 选择器、`Agent / Plan / Goal` 切换、权限策略选择、`/` 斜杠命令、`@` 工作区文件补全、图片/文件附件、运行中停止与排队/Steer 发送）。
- [ ] 实现整页 `Settings`（Antigravity 路径检测、Google OAuth 登录流/Code 提交、API Key 配置、主题与默认策略）及 `Cmd/Ctrl+K` 全局命令面板。
- **验证点**：端到端跑通 `agy` 登录/密钥配置 → 发现可用模型与思考级别 → 创建项目与会话 → 流式对话与工具渲染 → 重启应用恢复历史。

### M5. 精细权限网关 UI、交互问答与 Plan 审批闭环
- [ ] 实现内联排队式 `PermissionCard`（显示队列进度、工具参数摘要、`Allow once` / `Allow for session` / `Deny`，无自动倒计时），后台会话等待审批时在侧栏显示状态徽章不抢焦点。
- [ ] 实现内联 `AskToolCard`（承接 `interaction_*` 问答，支持单选/多选并将 `optionId` 回传 `agy acp`）。
- [ ] 实现 `PlanApprovalBar`（Plan 模式产出方案后显示审批条，用户选择执行权限模式并批准后原子切换至 Agent 执行；拒绝保持未执行；重启中断恢复）。
- **验证点**：在 `Ask` 模式下实测命令/写文件权限审批、会话级记忆放行、并行审批排队、交互问答回传与 Plan 审批切换。

### M6. 右侧内部停靠 Work Panel（Review / Files / Preview）与收尾验证
- [ ] 实现 `WorkPanel` 容器（默认关闭、`Cmd/Ctrl+J` 开关、内部停靠不拉伸原生窗口、支持拖拽宽度与多标签切换）。
- [ ] 实现 **Review Tab**：接入 Rust `review.*` RPC，展示各轮次持久化变更（含新建/修改/删除文件，Commit 后仍保留）与当前工作区未提交 Diff、带哈希冲突提示的单文件/轮次安全回滚与 Git Commit。
- [ ] 实现 **Files Tab**：接入 Rust `files.*` RPC，展示项目文件树与只读代码高亮视图，支持一键插入 `@path`。
- [ ] 实现 **Preview Tab**：Electron Main `previewView.ts` 通过 `addChildView` / `removeChildView` + `setBounds` 管理 `WebContentsView`（严守 `y >= 46` 避开 `titleBarOverlay`，并在命令面板/Settings/浮层弹出时卸载视图保留页面状态，防止原生层遮挡）。
- [ ] 全量验收测试、更新 `.trellis/spec/` 沉淀架构与编码规范、完成 Trellis Check。
- **验证点**：完整执行所有验证命令并逐项核对 `prd.md` AC-1 ~ AC-7。

---

## Validation Commands

```bash
# Rust Host Core 校验
cargo test --manifest-path Cargo.toml
cargo clippy --manifest-path Cargo.toml --all-targets

# TypeScript & 前端构建校验
pnpm -r typecheck
pnpm -r test
pnpm lint
pnpm --filter @agy-desktop/desktop build
```

---

## Risky Files & Rollback Points

| 风险区域 | 潜在问题 | 缓解 / 回滚策略 |
|---|---|---|
| `crates/host-core/src/main.rs` | stdio 读写阻塞或并发下线程耗尽崩溃 | 采用 ADR 0051 独立命名 `std::thread::Builder` 读写线程 + `mpsc` 通道，杜绝 `tokio::io::stdin/stdout` |
| `crates/host-core/src/review/` | 临时索引残留或回滚覆盖后续人工修改 | `Drop` RAII 自动清理临时 `GIT_INDEX_FILE`；回滚前强制校验当前文件 SHA-256 == `post_hash`，冲突则报错不动文件 |
| `packages/antigravity-acp/src/pool.ts` | Windows 下 `agy.exe` 进程树残留与 1 GiB 临时目录泄漏 | 进程句柄登记 + 应用 `before-quit` 强制 `taskkill /T /F` + 启动时清扫过期 `agy-d-*` 临时目录 |
| `apps/desktop/electron/main/previewView.ts` | `WebContentsView` 原生窗口层遮挡前端弹层或盖住 `titleBarOverlay` | 使用 `addChildView`/`removeChildView`（而非不存在的 `setVisible`），强制 `y >= 46` 并在 `hasOverlayOpen` 时卸载视图 |

---

## Pre-Start Checklist (Phase 1.4 Gate)

- [x] `research/antigravity-pi-desktop-research.md` 已沉淀完整调研结论
- [x] `prd.md` 已完成两轮联网审核修订与收敛检查
- [x] `design.md` 已完成两轮联网审核修订（临时索引+SQLite 审查快照、独立 OS stdio 线程、`@agentclientprotocol/sdk@2.12`、`titleBarOverlay`、`WebContentsView` `add/removeChildView`、Vite 8 依赖兼容矩阵）
- [x] `implement.md` 已同步更新有序 Milestone 与验证命令
- [ ] **等待用户确认启动，执行 `task.py start 11-26-agy-desktop-mvp` 进入 M1 实施**
