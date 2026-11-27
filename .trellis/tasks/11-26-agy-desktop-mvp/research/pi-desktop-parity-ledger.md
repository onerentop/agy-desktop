# PI-Desktop 全量功能对齐总账（AGY Desktop Parity Ledger）

> **对齐标杆**：`vastsa/PI-Desktop`（`main` 分支，v0.24.x，参考 `README.md`、`docs/spec/01-product/`、`03-runtime/`、`04-ux/`、`07-plugins/`、`docs/adr/`、`crates/host-core/src/`、`apps/desktop/src/`）
> **架构铁律**：底层引擎严格保持 **Google Antigravity ACP (`agy acp`) + Rust Host Core (`crates/host-core`) + Electron 沙箱渲染层**；所有桌面工作台功能一个不差、真代码落地、无占位空壳。
> **维护职责**：仅由 **PI-Desktop 对齐审计线程（Auditor）** 更新验收状态（`TODO` / `IN_PROGRESS` / `VERIFIED`）；只有当全表 **100% `VERIFIED`** 且全量测试/lint/typecheck/clippy/build 全部通过后方可停止接力。

---

## 总览进度表

| 批次 | 主题范围 | 条目数 | 状态 | 备注 |
|---|---|---:|---|---|
| **Batch 1** | 核心工作台壳层、快捷键、命令面板、侧边栏、Composer、ChatTranscript、审批/Plan 守护、Work Panel、Settings 弹窗、设计令牌、Toast、全量 i18n | 12 | `VERIFIED` | 首轮审计 + 5 项复核缺陷全部关闭并已提交 |
| **Batch 2** | **Extensions 全页中心**（MCP Servers / Skills / Custom Subagents / Local Plugins）+ **项目管理增强**（多根目录 `--add-dir` / Project Instructions / Project Memory） | 7 | `VERIFIED` | 逐文件审计 + 5 项复核缺陷闭环 + 门禁全绿（12 Rust + 9 TS tests） |
| **Batch 3** | **Scheduled Automations 定时任务**（全页 + SQLite + 调度器 + 运行历史 + 禁无值守 Plan）+ **Git Worktree 隔离会话**（Rust 引擎 + 侧栏隔离行 + Work Panel 控件） | 6 | `VERIFIED` | 逐文件审计 + 5 项复核缺陷闭环 + 门禁全绿（14 Rust + 12 TS tests） |
| **Batch 4** | **Session Orchestrator & Subagent 观测**（主会话派生并行 Worker + 右侧轨迹/总览）+ **多 Profile / 4 种认证 / Token 配额 / Context Usage Inspector & `/compact` / `agy` 升级引导** | 7 | `VERIFIED` | 逐文件审计 + 5 项复核缺陷闭环 + 门禁全绿（15 Rust + 19 TS tests） |
| **Batch 5** | **会话进阶交互与互通**（Edit from here / Regenerate 分支 / FTS5 全文搜索 / 导出 MD·JSON / 导入 Claude·Codex·OpenCode·Pi·AGY）+ **桌面原生能力**（系统托盘 / 关闭行为 / 原生通知 & 通知中心 / `Alt+Space` 全局悬浮 Launcher / 快捷键录制 & 防休眠） | 10 | `VERIFIED` | 逐文件审计 + 4 项复核缺陷闭环 + 6 项门禁全绿（16 Rust + 23 TS tests + `pnpm build`） |
| **Batch 6** | **Phase 2 — Agent 执行引擎深度增强**（Mode Runs 结构化 Goal 引擎 / 版本化 Plan Artifacts & 历史 / 持久化 Session Todos & TaskDock / 后台任务 Jobs 进程树 / Artifacts & Gen-UI 沙箱可视化 / Chat 体验打磨 / Composer `@file:L10-L25`·目录·剪贴板历史·智能续写） | 7 | `VERIFIED` | 逐文件审计 + 5 项复核缺陷闭环 + 6 项门禁全绿（18 Rust + 30 TS tests + `pnpm build`） |
| **Batch 7** | **Phase 2 — 独立全页工作台 & 本地工具链**（`ProjectsPage` 独立全页 / Git URL 克隆项目 / 本机已安装应用探测与打开 / 多标签页热重载内置浏览器 / 首次启动 Onboarding 向导 / `.zip` 插件安装与内置模板市场） | 6 | `VERIFIED` | 逐文件审计 + 5 项复核缺陷闭环 + 6 项门禁全绿（18 Rust + 40 TS tests + `pnpm build`） |
| **Batch 8** | **Phase 2 — 安全治理、代理、加密备份/S3 同步与诊断**（HTTP/HTTPS/SOCKS5 网络代理 / Argon2id+AES-256-GCM 加密配置备份 & S3 同步 / 数据目录安全迁移 / 脱敏审计日志查看器 & 并发预算 / 分类日志与崩溃转储诊断导出 / Scheduled 日历与项目筛选视图） | 6 | `VERIFIED` | 逐文件审计 + 4 项复核缺陷闭环 + 6 项门禁全绿（25 Rust + 46 TS tests + `pnpm build`） |
| **Batch 9** | **Phase 2 — 远端互联、语音交互与桌面自动化收官**（LAN WebUI 局域网控制面+二维码配对 / Composer 语音听写 / Live Voice 实时语音通话 / SSH 远程主机注册表与远端工作区 / Windows 兼容 Computer Use 安全策略引擎 / 任务栏未读角标·会话悬浮卡·Release Notes） | 6 | `VERIFIED` | 逐文件审计 + 5 项复核缺陷闭环（含真 Rust RPC 往返回归）+ 6 项门禁全绿（27 Rust + 52 TS tests + `pnpm build`），**全表 67 / 67 (100% VERIFIED) 收官！** |

---

## Batch 1：核心工作台与基础 UX 对齐（`VERIFIED`）

| ID | 功能模块 | 对齐要点 | 状态 |
|---|---|---|---|
| `B1-P0-1` | 全局快捷键 & 命令面板 | `Ctrl/Cmd+K, Shift+P, B, N, O, ,, ., J, [, ], Esc`、IME & `defaultPrevented` 守卫、`CommandPalette` 纯键盘导航 | `VERIFIED` |
| `B1-P0-2` | 侧边栏会话 & 项目管理 | 全局 `PINNED`（去重）、排序 & Show Archived、Rename/Fork/Archive/二步确认删除、相对时间、前 10 条折叠、项目溢出菜单 & 胶囊徽章、空会话复用 | `VERIFIED` |
| `B1-P0-3` | Composer 核心交互 | IME 守卫 + `、` 转 `/`、1–7 行自动增高、`enterToSend`、补全键盘导航、会话草稿 & 历史回溯、粘贴图片 & 拖拽文件、自定义浮层菜单、队列 & `Alt+Enter` Steer、Pending Plan 门禁 | `VERIFIED` |
| `B1-P0-4` | ChatTranscript & Topbar | 智能跟随滚动 + 悬浮回底、消息复制 & 失败一键 Continue/Dismiss、Turn 耗时/Token 条、轻量内联 Thinking、工具路径跳转 Files、Topbar 面包屑 & 行内改名 | `VERIFIED` |
| `B1-P0-5` | 审批 / AskTool / Plan 闭环 | Rust `permissions.rs` Plan/Goal 无条件拒绝编辑、Dock 化卡片、风险/原因/工作区/队列计数、AskTool 自定义输入/Decline/保草稿、Plan 展开预览与权限继承 | `VERIFIED` |
| `B1-P0-6` | Work Panel 升级与修复 | 按会话隔离、Review 按 Turn 分组 & `Rollback Turn` & 选文件 Commit & `+N/-M`、Files 搜索/Shiki 高亮、Preview 会话隔离 & 模态挂起 & resize 清理、最大化 & 450px 预算 | `VERIFIED` |
| `B1-P0-7` | Settings 模态弹窗与分组 | 居中模态弹窗、左侧分组导航 + 搜索（Preferences / Agent / Workspace / System）、字号缩放、Projects 归档恢复、Host 诊断 | `VERIFIED` |
| `B1-P1-1` | 设计令牌体系 | PI-Desktop 语义色、暗/亮/跟随系统实时监听、`--font-scale`、`prefers-reduced-motion` | `VERIFIED` |
| `B1-P1-2` | Toast 堆叠通知 | Top-Center 最多 4 条、同文案去重续期、hover 暂停、可关闭 | `VERIFIED` |
| `B1-P1-3` | Chat Home & 全量 i18n | 极简 Hero + 虚线下划线项目切换器 + 缺失配置引导条、全量 `zh-CN`/`en-US` 无硬编码遗漏 | `VERIFIED` |
| `B1-P1-4` | Markdown 主题 & Minimap | Shiki/Mermaid 主题实时重绘、Minimap 溢出显示/滚动高亮/自定义悬浮预览 | `VERIFIED` |
| `B1-P1-5` | 窗口与交互打磨 | `minWidth: 800, minHeight: 560`、折叠侧栏 48px、双击分割线复位 | `VERIFIED` |

---

## Batch 2：Extensions 全页中心 & 项目管理增强（`VERIFIED`）

### M1. Extensions 全页中心

| ID | 功能条目 | PI-Desktop 参考与 AGY 落地要求 | 验收标准 | 状态 |
|---|---|---|---|---|
| `B2-EXT-1` | **MCP Servers 管理与真实 ACP 透传** | 参照 `06-settings-ia.md` §2 MCP & `mcp_servers.rs`：SQLite `mcp_servers` 表支持全局（`scope = "global"`）与项目级（`scope = "project", project_id`）CRUD；支持 `stdio`（command/args/env）与 `http`/`sse`（url/headers）两种传输类型、启停开关、真实 **Test Connection** 探活（stdio 检查可执行命令与启动握手 / HTTP 发起可达性探测并返回耗时与错误信息）；**核心联动**：`AcpSessionRuntime.start()` 调用 `session/new` 与 `session/resume` 时，将当前生效（全局已启用 + 该项目已启用 + 已启用插件声明）的 MCP 服务器列表真实格式化为 ACP `mcpServers` 参数透传给 `agy acp`！ | 1) 前后端 CRUD、启停、作用域筛选、Test Connection 完整可用；2) ACP 单元测试验证 `session/new` 实际收到启用的 `mcpServers` 且禁用项不透传；3) 变更后新会话或重启会话生效 | `VERIFIED` |
| `B2-EXT-2` | **Skills 浏览器、编辑器、启停与 Composer `/` 联动** | 参照 `06-settings-ia.md` §2 Skills & `04-builtin-commands.md` §8：Rust `host-core` 扫描项目级（`.gemini/skills`、`.agents/skills`、`.agent/skills`）与用户全局（`~/.gemini/config/skills`、`~/.agents/skills`）目录中的 `SKILL.md`（解析 YAML frontmatter `name`/`description` 与正文）；支持查看/在线编辑保存 `SKILL.md`、新建 Skill、导入本地 Skill 目录、以及在 SQLite 中持久化启停状态（不破坏原文件）；**Composer 联动**：已启用的 Skills 出现在 `/` 补全菜单独立 `Skills` 分组（`skill:<name>`），发送时自动引导 Agent 按对应 `SKILL.md` 路径执行 | 1) 真实扫描当前项目 `.agent/skills` 等目录并展示列表与 Markdown 内容；2) 支持新建/编辑/保存/导入/启停；3) Composer `/` 显示已启用 Skills，禁用后即刻从菜单消失 | `VERIFIED` |
| `B2-EXT-3` | **Custom Subagents 管理** | 参照 `06-settings-ia.md` §2 Subagents：SQLite `custom_subagents` 表（或同步 `~/.agents/subagents` JSON/MD 定义）管理自定义子代理：名称、唯一 slug、描述、系统指令（system prompt）、模型选择（继承会话默认或指定已发现模型）、权限模式与启停状态；支持新建/编辑/删除/复制；在 Composer 支持 `@agent:<slug>` 补全引用（发送时注入子代理角色说明），同时为 Batch 4 Session Orchestrator 提供模板数据源 | 1) 完整 CRUD + 启停 + 模型选择器；2) 数据持久化于 SQLite 且含 Rust 单测；3) Composer 支持快速引用已启用子代理 | `VERIFIED` |
| `B2-EXT-4` | **本地插件系统（Local Plugin System）** | 参照 `07-plugins/01-plugin-system.md` & `01-ui-ia.md` §3.4：定义清晰的本地插件清单 `manifest.json`（`id, name, version, description, permissions, contributes: { commands?, workPanelViews?, themes?, mcpServers?, floatingWidgets? }`）；扫描 `<userData>/plugins/` 与用户导入的本地插件目录；内置“创建示例插件模板”一键体验（至少提供含 Command + Work Panel View + Floating Widget + Theme 的可运行本地插件）；在 Extensions 中心全页支持查看已安装插件、启停切换、安装本地目录、卸载、查看贡献点；**真实生效**：① 启用插件的 `commands` 注入 CommandPalette 可执行；② `workPanelViews` 注入右侧 Work Panel 动态标签页并渲染沙箱 HTML/iframe 视图；③ `themes` 注入可选主题并在 Appearance 中切换生效；④ `mcpServers` 合并透传给 ACP；⑤ `floatingWidgets` 可在主窗口内开启/关闭可拖拽悬浮小组件（如计时器/状态徽章） | 1) 一键创建示例本地插件或导入本地目录后，5 类贡献点（Command / WorkPanelView / Theme / MCP / FloatingWidget）全部真实可见可用；2) 禁用/卸载插件后所有贡献点即时回收无残留；3) 独立 **Extensions 全页路由**（侧边栏入口，点击打开、再点返回 Chat） | `VERIFIED` |

### M2. 项目管理增强

| ID | 功能条目 | PI-Desktop 参考与 AGY 落地要求 | 验收标准 | 状态 |
|---|---|---|---|---|
| `B2-PROJ-1` | **多根目录项目组（Multi-root Project Groups + `--add-dir`）** | 参照 `08-component-spec.md` §3.5 Edit project & `ADR 0249/0263`：SQLite 新增 `project_roots(id, project_id, path, is_primary, sort_order, created_at)` 表（幂等迁移，自动为既有 `projects` 回填主目录）；提供统一的 **Create / Edit Project 弹窗**（支持编辑项目名、添加多个本地附加目录、移除附加目录、将某目录设为 Primary）；**ACP 真实透传**：`buildAgyArgs()` 为非主根目录自动附加 `--add-dir <dir>` 传给 `agy acp`；Work Panel **Files Tab** 顶部在多根项目时提供根目录切换下拉菜单（支持独立浏览任意根目录，不越狱） | 1) SQLite 迁移幂等且 Rust 单测验证多根 CRUD 与 Set Primary；2) `antigravity-acp` 单测验证 `--add-dir` 参数生成；3) UI 可新建/编辑多根项目并在 Files Tab 切换浏览各根目录 | `VERIFIED` |
| `B2-PROJ-2` | **Project Instructions（项目指令与全局指令编辑注入）** | 参照 `06-settings-ia.md` §2 Instructions：支持编辑与保存**全局指令**（`<userData>/instructions.md`）与**项目指令**（优先读写项目根 `AGENTS.md`，可切换 `.agy/instructions.md`，受 `resolve_jailed_path` 安全边界保护）；侧边栏项目溢出菜单与 Settings → Agent → Instructions 均可打开编辑器；当会话发起首轮或构建提示词时，将生效的全局/项目指令（可按项目开关控制）安全注入到发送给 `agy acp` 的提示上下文中 | 1) 全局与项目指令均可读写持久化且不越出工作区沙箱；2) 单元测试验证指令注入与关闭开关生效；3) UI 提供便捷编辑与预览 | `VERIFIED` |
| `B2-PROJ-3` | **Project Memory（项目长期记忆 CRUD 与自动注入）** | 参照 `06-settings-ia.md` §2 Project memory：SQLite 新增 `project_memories(id, project_id, title, content, enabled, created_at, updated_at)` 表；侧边栏项目菜单与 Settings → Projects 均提供 **Project Memory 管理弹窗**（新增/编辑/删除/启停记忆卡片、搜索、空态提示）；当前项目所有 `enabled = true` 的记忆条目在会话执行时自动组装为受控记忆块注入 `agy acp` 提示上下文（保留预算上限避免撑爆上下文） | 1) SQLite 迁移与 Rust CRUD 单测通过；2) 项目菜单与 Settings 均可管理记忆卡片；3) `agentBridge` 真实注入启用记忆并在单测中验证 | `VERIFIED` |

---

## Batch 3：Scheduled Automations & Git Worktree 隔离会话（`VERIFIED`）

### M3. Scheduled Automations（定时任务）

| ID | 功能条目 | PI-Desktop 参考与 AGY 落地要求 | 验收标准 | 状态 |
|---|---|---|---|---|
| `B3-SCHED-1` | **SQLite 持久化与调度引擎** | 参照 `01-ui-ia.md` §3.3 & `ADR scheduled-desktop-automations`：SQLite 新增 `scheduled_tasks` 与 `scheduled_runs` 表；支持调度类型 `manual` / `interval`（5m–24h）/ `hourly` / `daily`（预设时段或自定义 `HH:mm`）/ `weekly`（多选星期）/ `cron`（标准 5 段表达式）；Electron Main 内置 30s 轮询调度器（防重叠执行、启动仅重装未来触发、`Run Now` 立即后台调度、**强制拦截 Plan/Goal 无值守运行并返回 `PLAN_REQUIRES_INTERACTIVE_SESSION`**）；支持会话模式：每次新建会话 vs 持续复用固定会话 | 1) SQLite 迁移 + Cron/Interval 下次触发计算单元测试通过；2) 无值守 Plan/Goal 被后端明确拒绝；3) `Run Now` 真实触发后台 ACP 执行并记录 `scheduled_runs` | `VERIFIED` |
| `B3-SCHED-2` | **侧边栏独立入口 & Scheduled 全页工作台** | 侧边栏新增 **Scheduled** 入口（可在 Settings → Behavior 开关控制）；全页左右分栏布局：左栏任务列表（展示调度频率、下次运行时间、最新运行状态与耗时、暂停/恢复开关）；右栏任务详情 + 完整 Create/Edit 表单（复用自定义权限与模型选择器、绑定项目、会话策略、删除二次确认） | 1) 完整 CRUD、暂停/恢复、Run Now；2) 切换 Chat / Scheduled / Extensions 路由流畅无状态丢失 | `VERIFIED` |
| `B3-SCHED-3` | **运行历史与内联 Transcript / 跳转对话** | 任务详情页按时间倒序展示运行历史（状态、开始时间、耗时、错误码），支持直接在页内查看某次运行的完整 Transcript，并提供 **Open conversation** 按钮一键跳入主 Chat 视图（顶栏显示所属定时任务返回条）；定时任务专属运行会话默认不污染普通侧边栏列表 | 1) 运行历史准确更新且可内联查看记录；2) 点击跳转主会话并可返回原任务 | `VERIFIED` |

### M4. Git Worktree 隔离会话

| ID | 功能条目 | PI-Desktop 参考与 AGY 落地要求 | 验收标准 | 状态 |
|---|---|---|---|---|
| `B3-WT-1` | **Rust `host-core` Git Worktree 完整生命周期引擎** | 参照 `01-ui-ia.md` §3.2 Isolated sessions & `ADR 0329`：`crates/host-core/src/worktree.rs` 实现：`worktree.probe`（校验是否 Git 仓库、有无 commit、是否 detached HEAD、工作区是否脏）、`worktree.create`（创建隔离分支与独立工作树目录，写入 `sessions` 的 `worktree_path`/`worktree_branch`/`worktree_base_branch`）、`worktree.list`、`worktree.status`（实时检测目录存在性、冲突文件、领先/落后主分支 `↑N / ↓N`）、`worktree.sync`（将主分支新提交合并进隔离分支）、`worktree.merge`（预览提交与改动文件列表 + 合并回主项目分支，冲突时保留现场并上报冲突文件列表）、`worktree.cleanup`（安全移除工作树与临时分支） | 1) Rust 临时 Git 仓库集成测试覆盖 probe / create / status / sync / merge / conflict / cleanup 全路径；2) 隔离会话的所有 ACP 执行与文件/Review 操作严格运行在其 `worktree_path` 下 | `VERIFIED` |
| `B3-WT-2` | **侧边栏隔离会话创建、状态徽章与菜单** | 侧边栏项目溢出菜单增加 **New isolated session**（打开菜单自动 probe，不满足条件时禁用并展示原因；脏工作区创建时弹提示“未提交改动不包含在内”）；隔离会话行显示 `Isolated` / `Conflict` / `Folder missing` / `↓N` 徽章；行菜单增加 **Merge into project…**、**Sync from project**、**Open worktree folder**；删除隔离会话时二次确认明确警告未合并工作将丢失 | 1) 端到端在真实 Git 项目创建隔离会话并正常对话/改代码；2) 徽章与菜单状态准确联动 | `VERIFIED` |
| `B3-WT-3` | **Work Panel Worktree 管理视图/工具条** | 当活跃会话为 Worktree 隔离会话时，Work Panel Review Tab 顶部展示 Worktree 专属信息条（分支名、基准分支、`↑N / ↓N`、冲突提示）及快捷操作按钮（Sync from project、Merge preview & Merge、Cleanup Worktree） | 1) 可在 Work Panel 一键预览并完成同步、合并或清理；2) 合并冲突清晰列出冲突文件并引导解决 | `VERIFIED` |

---

## Batch 4：Session Orchestrator & 多 Profile / 4 认证 / 配额 / Context Inspector（`VERIFIED`）

### M5. Session Orchestrator & Subagent 观测

| ID | 功能条目 | PI-Desktop 参考与 AGY 落地要求 | 验收标准 | 状态 |
|---|---|---|---|---|
| `B4-ORCH-1` | **主会话派生与并行管理 Worker 会话** | 参照 `README.md` Session Orchestrator：SQLite `sessions` 增加 `parent_session_id`、`worker_role`、`worker_status` 字段；提供 Orchestrator 面板与快捷动作：支持从当前主会话按 Custom Subagent 模板或自定义任务同时派生多个独立并行 Worker 会话（各自拥有独立 ACP 进程与完整 Transcript，互不阻塞），支持停止单个 Worker、重跑、查看完整对话、以及一键将已完成 Worker 的最终结果汇总注入主会话 | 1) 支持同时派生 ≥2 个 Worker 并行执行与独立停止；2) 支持一键将 Worker 结果汇总回父会话；3) 含后端与 store 单元测试 | `VERIFIED` |
| `B4-ORCH-2` | **Work Panel Workers/Subagents 观测标签页与拓扑卡片** | 右侧 Work Panel 新增 **Workers** 标签页（与 Review/Files/Preview 并列）：顶部显示父会话下所有 Worker 总览卡片（角色、状态灯、耗时、Token、最新工具动作、停止按钮），点击任意 Worker 可在右侧直接展开查看其完整实时轨迹（思考/工具/回答）或跳转到独立完整会话；主对话流中内联展示派生拓扑卡片 | 1) 实时同步 Worker 运行状态与轨迹流；2) 切换会话自动隔离对应父会话的 Worker 列表 | `VERIFIED` |

### M6. 多 Profile 实例、4 种认证、配额、Context Usage Inspector 与 `/compact`

| ID | 功能条目 | PI-Desktop 参考与 AGY 落地要求 | 验收标准 | 状态 |
|---|---|---|---|---|
| `B4-AUTH-1` | **多 Antigravity Profile 实例管理** | 支持创建、重命名、切换、删除多个隔离的 Antigravity Profile（每个 Profile 独立 `GEMINI_HOME` 目录、独立 OAuth token 与认证方式，防止多账号串号）；Settings → Models & Auth 提供 Profile 列表与当前激活切换，切换时安全重启闲置会话进程 | 1) 可创建 ≥2 个 Profile 且磁盘目录与凭据严格隔离；2) 单测验证不同 Profile 的 `buildAgyEnv` / `buildAgyArgs` 路径隔离 | `VERIFIED` |
| `B4-AUTH-2` | **4 种完整认证配置** | 扩展 `AuthMethodSchema` 支持全部 4 种方式：`oauth-personal`、`oauth-business`（Gemini Enterprise / Workspace OAuth）、`gemini-api-key`、`agent-platform`（Vertex AI：`GOOGLE_CLOUD_PROJECT`、`GOOGLE_CLOUD_LOCATION`、可选服务账号凭据路径或 ADC）；严格经 `buildAgyEnv` 受控注入与 `safeStorage` 加密存储 | 1) 4 种认证配置均可在 Settings 完整配置、校验与持久化；2) `antigravity-acp` 单测覆盖 4 种认证的环境变量隔离与注入 | `VERIFIED` |
| `B4-AUTH-3` | **Token/费用历史统计 & 配额状态面板（Fail-safe）** | Rust `host-core` 新增 `stats.tokenUsage` RPC（按天/按模型/按项目汇总 `turns` 的 input/output/thinking tokens 与估算费用）；Settings 与状态弹窗展示可视化用量趋势与 **配额状态面板**（fail-safe 探测当前账号认证健康与可用额度状态，接口不可用时优雅降级提示绝不报错崩溃） | 1) SQLite 统计 RPC 有单元测试；2) UI 准确展示历史 Token 统计与 fail-safe 配额卡 | `VERIFIED` |
| `B4-AUTH-4` | **Context Usage Inspector & `/compact` 上下文压缩** | 参照 `09-interaction-patterns.md` §3A & `ContextUsageInspector.tsx`：Composer 工具栏新增圆形上下文占比环（支持剩余/已用显示切换），点击弹出 **Context Usage Inspector**（展示当前会话已用/剩余估算 Token、总耗时与等待/流式/工具分项、最新压缩检查点）；真实实现 `/compact` 命令（CommandPalette 与 Composer `/` 均可用）：在 SQLite 持久化 `context_checkpoints` 并在 Transcript 渲染不可选压缩分割线，后续轮次自动携带压缩摘要重置远端上下文窗口 | 1) `/compact` 真实生成摘要、写入分割线且不删除可见历史消息；2) Inspector 准确展示上下文用量、耗时分布与检查点信息 | `VERIFIED` |
| `B4-AUTH-5` | **`agy` 运行时版本检测与更新引导** | 升级 Settings → Models & Auth 中的 `agy` 运行时卡片：显示当前探测版本 vs 最低兼容版本 (`1.5.1`) 与推荐版本 (`1.5.12`) 状态，版本过低或未安装时提供清晰的安装/升级命令行（一键复制）与官方文档跳转，以及安全重新探测按钮 | 1) 缺失或低版本状态均有清晰引导与一键复制命令；2) 不在后台周期 spawn `agy` | `VERIFIED` |

---

## Batch 5：会话进阶交互与互通 & 桌面原生能力（`VERIFIED`）

### M7. 会话进阶交互与跨工具互通

| ID | 功能条目 | PI-Desktop 参考与 AGY 落地要求 | 验收标准 | 状态 |
|---|---|---|---|---|
| `B5-SESS-1` | **Edit from here（从此处编辑重发）** | 用户消息悬浮栏增加 **Edit** 按钮：点击后在原消息处进入行内编辑框（IME 守卫 + Esc 取消），提交时保留原会话历史分支（或自动创建分支快照保存原后续对话），将编辑后的消息作为新起点重新执行，绝不静默销毁用户已有成果 | 1) 可编辑任意历史用户消息并重新生成后续回复；2) 原历史分支完整保留可回溯 | `VERIFIED` |
| `B5-SESS-2` | **Regenerate（重新生成，保留分支）** | 助手完成轮次的底部操作栏增加 **Regenerate** 按钮：点击时先为当前会话保留分支快照（可回看旧版本回答），随后基于同一用户提示重新发起一轮生成 | 1) Regenerate 自动保留旧分支并在当前会话生成新回复；2) 运行中禁用防重入 | `VERIFIED` |
| `B5-SESS-3` | **跨会话 SQLite FTS5 全文搜索** | 参照 `ADR session-content-search`：Rust `host-core` 通过幂等迁移建立 `transcript_fts`（FTS5 虚拟表）与触发器/同步逻辑，实现 `search.transcripts(query, projectId?, limit?)` RPC（返回匹配片段高亮 snippet、`sessionId`、`blockId`、项目名）；CommandPalette / 全局搜索新增 **Messages** 分组，点击结果直接打开对应会话并平滑滚动高亮定位到目标消息块 | 1) Rust 单元测试验证 FTS5 索引、中文/英文关键词检索与 snippet 返回；2) 全局搜索可跨会话搜正文并精准定位 | `VERIFIED` |
| `B5-SESS-4` | **导出会话（Markdown / JSON）** | 会话溢出菜单与顶栏支持 **Export as Markdown** 与 **Export as JSON**（Electron `dialog.showSaveDialog` 落盘，包含元数据、完整思考/工具/正文内容） | 1) 两种格式导出结构完整、UTF-8 编码正确、可直接打开复查 | `VERIFIED` |
| `B5-SESS-5` | **本地会话导入（Claude Code / Codex / OpenCode / Pi / Antigravity CLI）** | 参照 `README.md` Session Import：提供 **Import Sessions** 工作台（Settings → Workspace 或侧边栏入口），支持自动扫描本机 5 类工具历史路径（`~/.claude/projects/`、`~/.codex/sessions/`、`~/.local/share/opencode/`、`~/.pi/`、`~/.gemini/`）及手动选择文件导入；解析各格式对话记录并无损转换为标准 `agy-desktop` 会话写入 SQLite（含项目路径自动关联与去重防重复导入） | 1) 针对 5 种来源格式均有真实解析器与单元测试（覆盖样例 fixture）；2) 导入后可在侧边栏正常打开阅读与续聊 | `VERIFIED` |

### M8. 桌面原生能力

| ID | 功能条目 | PI-Desktop 参考与 AGY 落地要求 | 验收标准 | 状态 |
|---|---|---|---|---|
| `B5-NAT-1` | **系统托盘驻留（System Tray）** | 参照 `09-interaction-patterns.md` §1.5.1–1.5.2：Electron Main 创建跨平台 `Tray` 图标（内置清晰 PNG/SVG dataURL 图标不依赖外部缺失文件）与动态本地化右键菜单：Open Window、Running/Pinned 最近会话快捷跳转（点击唤起窗口并直达该会话）、Quit App；单击/双击托盘图标恢复并聚焦主窗 | 1) 启动后托盘常驻、菜单跟随语言与运行状态动态更新；2) 点击托盘会话可聚焦窗口并跳转 | `VERIFIED` |
| `B5-NAT-2` | **关闭窗口行为（Ask / Tray / Quit）& 窗口几何记忆** | 参照 `06-settings-ia.md` System & `09-interaction-patterns.md` §1.5：Settings → System 新增 **Close Window Behavior**（Ask / Hide to tray / Quit）；设为 `ask` 时点击窗口关闭按钮弹出主题化确认框（隐藏到托盘 / 退出应用 / 取消 + 记住选择）；持久化窗口尺寸/位置/最大化状态并在下次启动恢复（防越界） | 1) 3 种关闭策略真实生效；2) 退出走有序 shutdown 清理子进程与 host-core；3) 窗口尺寸/最大化重启保持 | `VERIFIED` |
| `B5-NAT-3` | **原生 OS 桌面通知 & 通知中心面板** | 参照 `01-ui-ia.md` §7 & `08-component-spec.md` §20：SQLite 新增 `notifications` 表记录后台任务完成/失败与待审批事件；当窗口失焦或后台会话触发完成/失败/审批时，Electron Main 发送原生 `Notification`（点击聚焦窗口并跳转目标会话）；Topbar 增加带未读红点的 **通知中心** 弹出面板（All / Unread 筛选、标为全部已读、清空、点击跳转并标已读） | 1) 后台完成/失败/审批真实写入 `notifications` 并触发 OS 通知；2) 通知中心面板交互完整无遗漏 | `VERIFIED` |
| `B5-NAT-4` | **全局悬浮快速启动器（`Alt+Space` / `Option+Space` Launcher）** | 参照 `07-ui-design-system.md` §8.3 & `07-plugins/18-plugin-launcher.md`：Electron Main 注册可配置全局快捷键（默认 `Alt+Space` / macOS `Option+Space`，注册失败安全降级不崩溃）并管理独立无边框居中悬浮小窗（`620×440`，失焦或 `Escape` 自动隐藏）；支持快速检索命令、项目、会话与已启用插件面板，回车立即唤起主窗并执行对应动作 | 1) 全局热键可唤起居中无边框悬浮启动窗；2) 搜索/上下键/回车直达主窗执行、Esc/失焦隐藏 | `VERIFIED` |
| `B5-NAT-5` | **快捷键录制器 & 防休眠电源设置** | 参照 `06-settings-ia.md` Shortcuts & System Power：Settings → Shortcuts 升级为**可点击录制自定义按键组合**、支持 Unbound 解绑、冲突检测、单项/全部恢复默认，持久化在 `config.keybindings` 并实时驱动 `App.tsx` 与全球 Launcher 热键；Settings → System 增加 **Keep Computer Awake** (`prevent-app-suspension`) 与 **Prevent Screen Sleep** (`prevent-display-sleep`) 两个真实 `powerSaveBlocker` 开关 | 1) 自定义快捷键修改后无需重启立即生效且防冲突；2) 两个电源开关真实调用 Electron `powerSaveBlocker` 并在关闭/退出时释放 | `VERIFIED` |


---

# Phase 2: Deep Source-Code Parity (Batch 6–9，基于 `.ref/PI-Desktop` commit `e32fafa` 逐模块清点)

> 经逐目录对比 `D:\workspace\projects\agy-desktop\.ref\PI-Desktop`（`crates/host-core/src/`、`apps/desktop/electron/main/`、`apps/desktop/src/`），在 Phase 1 全部 **42/42 `VERIFIED`** 基础上，系统盘点出 **25 项真实源码级增量特性**，按高内聚拆分为 **Batch 6 ~ Batch 9** 自动循环补齐至 **67 / 67 `VERIFIED`**。

---

## Batch 6：Agent 执行引擎深度增强（`VERIFIED`）

| ID | 功能条目 | `.ref/PI-Desktop` 源码参考与 AGY 落地要求 | 验收标准 | 状态 |
|---|---|---|---|---|
| `B6-MODE-1` | **结构化 Mode Runs / Goal 引擎与自定义模式** | 参考 `crates/host-core/src/mode_runs/` & `src/features/modes/`：SQLite `v5→v6` 新增 `mode_runs` 与 `custom_modes` 表；追踪阶段、状态（`running|waiting|paused|budget_exhausted|finished|stopped`）、轮次/Token 预算上限、运行耗时与 `completion_report`；暴露 `modes.*` 与 `modeRun.*` RPC；ChatPane 顶部渲染 `ModeRunStatusBar`（进度、计时、暂停/继续/停止、编辑预算与 Completion Report 卡片），Settings 新增 **Modes** 管理页 | 1) SQLite `v5→v6` 迁移与 Rust `mode_runs` 预算/状态机单测通过；2) Goal/自定义模式可在 Chat 顶部实时调控与查看完成报告 | `VERIFIED` |
| `B6-PLAN-1` | **版本化 Plan Artifacts、历史计划列表与执行追踪** | 参考 `crates/host-core/src/plans/` & `PlanApprovalBar.tsx`：`plan_approvals` 扩展 `kind(plan|goal)`、`version`、`artifact_rel_path`、`artifact_sha256`、`execution_state(queued|running|completed|interrupted)`；提交 Plan 时不可变落盘 `<dataDir>/plans/<sessionId>/v<N>.md` 并计算 SHA-256；前端 `PlanApprovalBar` 展示版本号/工件路径/执行状态及可展开的 **Plan History** 列表 | 1) 多次生成 Plan 自动递增版本并持久化不可变工件与 SHA-256；2) 历史 Plan 列表可展开对照审阅 | `VERIFIED` |
| `B6-TODO-1` | **持久化 Session Todos 清单 & Composer 共享 TaskDock** | 参考 `crates/host-core/src/todos.rs` & `TodoDock.tsx` & `TaskDock.tsx`：SQLite 新增 `session_todos` 表（`content, status, priority, sort_order`）与修订号；同步 ACP `update_steps` 与手动增改勾选持久化，暴露 `todo.list/replace/toggle/clear` RPC；Composer 上方构建共享折叠式 **TaskDock**（与 Background Jobs 共享双标签头，折叠时展示 `N/M done` 与当前 `in_progress` 项） | 1) Todos 持久化跨重启保留且 Rust 单测覆盖规范化与单 `in_progress` 规则；2) TaskDock 折叠/展开/手动编辑完整可用 | `VERIFIED` |
| `B6-BG-1` | **后台任务 Jobs / 终端后台进程管理器（Windows 进程树）** | 参考 `crates/host-core/src/background_tasks/` & `TaskDock.tsx`：Rust `host-core` 新增 `background_tasks.rs`，支持在工作区安全启动长耗时后台命令、UTF-8 安全有界 ring-buffer 收集 stdout/stderr、状态追踪与跨平台进程树终止（Windows `taskkill /F /T /PID`），暴露 `bg.start/list/getOutput/stop/remove` RPC；**TaskDock → Background Tasks** 标签页支持启动、查看实时输出、停止与清理 | 1) Rust 集成测试验证真实子进程启动、输出截断与停止；2) TaskDock 双标签在 Todos 与 Background Tasks 间流畅切换 | `VERIFIED` |
| `B6-ART-1` | **会话 Artifacts 产物面板 & Gen-UI 沙箱可视化渲染** | 参考 `crates/host-core/src/{artifacts.rs,visualizations.rs}` & `src/features/chat/gen-ui/`：SQLite 新增 `artifacts` 表记录每轮 `Write`/`Edit` 产物并提供 `artifacts.list` RPC；ChatTranscript 支持内联沙箱渲染助手生成的 ` ```html:viz ` / ` ```svg ` 交互式 Gen-UI 可视化卡片（`iframe sandbox="allow-scripts"`、自动注入主题令牌与自适应高度、展开全屏/复制源码/浏览器打开）；Work Panel 增加 **Artifacts** 产物清单 | 1) 产物自动入库且会话删除级联清理；2) Gen-UI 卡片在暗/亮主题下沙箱安全渲染并可交互 | `VERIFIED` |
| `B6-CHAT-1` | **Chat 体验精细打磨（Auto-Title / Fast Mode / 宽度拖拽 / Radial Menu / Mermaid & 长文本增强）** | 参考 `ConversationWidthHandles.tsx`、`RadialMenu.tsx`、`MermaidSvgActions.tsx`、`LargeTextPreview.tsx`、`session_fast_mode_migration.rs`：新增 ① 会话 `fast_mode` 快捷开关；② 智能 Auto-Title（手动改名锁定 `title_source='user'` 不覆盖）；③ 对话区左右 `ConversationWidthHandles` 拖拽调宽（640–1080px 持久化）；④ 可开关四向 `RadialMenu` 空白处右键快捷环；⑤ Mermaid 放大/下载 SVG 与超长粘贴折叠卡片 | 1) 5 项体验细节全部真实可用并带双语 i18n；2) 宽度调节与 RadialMenu 开关持久化生效 | `VERIFIED` |
| `B6-COMP-1` | **Composer 增强（`@file:L10-L25` 行号引用 / 目录引用 / 剪贴板历史 / 智能续写建议）** | 参考 `electron/main/{file-line-reference.ts,composer-clipboard-directories.ts,clipboard-history.ts,services/composer-suggestion.ts}`：① Work Panel Files 支持选定行号范围插入 `@relPath:L10-L25`，发送时后端精准附带对应行代码上下文；② `@` 与拖拽支持目录引用摘要卡；③ Composer 剪贴板最近 15 条历史一键回填；④ Turn 完成后展示 1–3 条轻量 Smart Follow-up 续写建议胶囊（可开关） | 1) 行号范围解析与上下文注入有 Vitest 单测；2) 剪贴板历史、目录引用与续写建议均无占位真可用 | `VERIFIED` |

---

## Batch 7：独立全页工作台 & 本地工具链集成（`VERIFIED`）

| ID | 功能条目 | `.ref/PI-Desktop` 源码参考与 AGY 落地要求 | 验收标准 | 状态 |
|---|---|---|---|---|
| `B7-PROJ-1` | **独立项目管理全页工作台（`ProjectsPage`）** | 参考 `src/pages/ProjectsPage.tsx` & `src/features/projects/`：侧边栏新增 **Projects** 独立路由入口；左栏分组索引（Pinned / Active / Archived + 搜索 + 排序 + 键盘导航），右栏 `ProjectDetailPanel` 展示全部根目录、会话清单、Instructions/Memory/Edit/Open in App 与运行中会话保护删除 | 1) 独立全页流畅切换且与 Sidebar/Settings 数据实时同步；2) 支持键盘导航与安全删除保护 | `VERIFIED` |
| `B7-GIT-1` | **Git URL 克隆仓库创建项目（`git-clone.ts`）** | 参考 `electron/main/git-clone.ts`：解析校验 HTTPS/SSH Git URL、选目标父目录与仓库名、超时保护与半成品目录清理、克隆完成自动注册项目并新建会话；在 Sidebar/ProjectsPage 提供 **Clone from Git URL** 弹窗 | 1) URL 校验与本地 repo 克隆集成单测通过；2) UI 支持完整克隆流与错误提示 | `VERIFIED` |
| `B7-APP-1` | **本机已安装应用自动探测 & 工作区/Launcher 一键启动（`local-apps.ts`）** | 参考 `electron/main/{local-apps.ts,local-apps-platform.ts}`：纯文件系统扫描 Windows 开始菜单 `.lnk`/常见 IDE（VS Code/Cursor/Windsurf/Terminal/Explorer）及 macOS/Linux 应用，带 TTL 缓存与 `appId` 白名单安全启动；工作区提供 **Open in…** 菜单，且全局 Launcher (`Alt+Space`) 支持搜应用直启 | 1) 扫描解析器含 Vitest 单测且不暴露任意路径给渲染层；2) 工作区菜单与 Launcher 均可真实启动本机应用 | `VERIFIED` |
| `B7-BRW-1` | **Work Panel 多标签页内置浏览器 + 本地 HTML 热重载** | 参考 `electron/main/{browser-view.ts,browser-host.ts}`：升级 `PreviewTab` 为多标签页浏览器（新建/切换/关闭标签、独立历史前进后退/刷新/外部打开），并支持预览工作区本地 `.html` 文件 + 250ms 防抖 `fs.watch` 热重载（严格 `isWithinRoot` 防越狱） | 1) 多标签页切换保留各自状态与 URL；2) 本地 HTML 修改触发自动刷新且越界路径被拒 | `VERIFIED` |
| `B7-ONB-1` | **首次启动 Onboarding 引导向导（`StartupGuideDialog`）** | 参考 `src/features/startup/StartupGuideDialog.tsx`：首次启动弹出分步引导（① `agy` 与认证快速就绪检查；② 全局 Launcher 快捷键实时互动点亮体验；③ 打开/克隆首个项目），持久化 `onboardingCompleted` 并可在 Settings 重新打开 | 1) 首次启动自动引导、跳过/完成后不再打扰；2) Launcher 按键体验可实时响应点亮 | `VERIFIED` |
| `B7-PLUG-1` | **插件生态增强（`.zip`/`.piplug` 安装 + 内置模板市场 + 权限/详情抽屉）** | 参考 `crates/host-core/src/plugins/{install.rs,market_browse.rs,reviews.rs}`：支持 `.zip`/`.piplug` 包导入安装（Zip-Slip 路径穿越防护）、内置 **Plugin Catalog** 4 套可一键安装的真实官方模板插件、插件详情抽屉（权限清单、贡献点、本地笔记/评分） | 1) Zip 安装与路径穿越防护含单测；2) 模板市场 4 套插件均可一键安装启用并卸载清理 | `VERIFIED` |

---

## Batch 8：安全治理、网络代理、加密配置备份/S3 同步与系统诊断（`VERIFIED`）

| ID | 功能条目 | `.ref/PI-Desktop` 源码参考与 AGY 落地要求 | 验收标准 | 状态 |
|---|---|---|---|---|
| `B8-NET-1` | **网络代理与端点安全策略（HTTP/HTTPS/SOCKS5 + Bypass）** | 参考 `crates/host-core/src/{network_proxy.rs,network_policy.rs}` & `NetworkProxySection.tsx`：`AppConfig` 新增 `networkProxy(system|direct|custom, url, bypass)` 与 `allowInsecureEndpoints`；Rust 校验 URL，Electron Main 经 `session.defaultSession.setProxy()` 生效并受控透传给 `agy acp` 与 MCP 探测；Settings → System 提供配置与连通性测试 | 1) Rust 代理 URL 解析校验与 ACP 代理环境变量透传含单测；2) Settings 切换立即生效 | `VERIFIED` |
| `B8-SYNC-1` | **加密配置 Vault 备份/恢复 & S3 兼容云同步（Argon2id + AES-256-GCM）** | 参考 `crates/host-core/src/config_sync/` & `ConfigSyncPage.tsx`：Rust `config_sync.rs` 实现 Argon2id 密钥派生 + AES-256-GCM 认证加密导出/恢复 `.agyvault`（覆盖配置/MCP/Subagents/Instructions/Keybindings/Profile 非机密项），并支持 S3 兼容对象存储（SigV4 上传/拉取加密快照，`safeStorage` 存密钥）；Settings → System 新增 **Backup & Sync** 页面 | 1) Rust 单测覆盖加解密往返、错密码拒绝、密文篡改拒绝；2) 本地加密导出恢复与 S3 连接测试全流程可用 | `VERIFIED` |
| `B8-DATA-1` | **应用数据目录安全迁移工具（Data Relocation）** | 参考 `crates/host-core/src/data_relocation.rs` & `StorageSettingsSection.tsx`：Settings → System → **Storage** 展示数据目录、磁盘占用统计与打开目录；支持选择新目录执行安全复制迁移（拒绝嵌套/符号链接越界、重写结构化路径、写入 `data-dir-pointer.json` 指针文件、保留源备份并提示重启生效） | 1) 路径校验与离线数据拷贝重写含 Rust 单测；2) 重启后 Electron 自动读取指针目录启动 | `VERIFIED` |
| `B8-AUDIT-1` | **脱敏安全审计日志查看器 & 工具/并发预算控制** | 参考 `crates/host-core/src/{audit.rs,tool_budget.rs}`：SQLite 新增 `audit_log` 表与自动正则脱敏器（屏蔽 token/key/password/URL 凭据），记录权限/认证/Worktree/插件/导入导出/后台任务关键操作；新增并发预算控制（最大并发 Worker/后台任务）；Settings 提供 **Audit Log Viewer**（筛选/搜索/导出）与预算配置 | 1) Rust 单测验证敏感字段 100% 脱敏与审计查询；2) UI 可筛选查看与导出审计日志 | `VERIFIED` |
| `B8-DIAG-1` | **分类日志查看器、崩溃转储扫描与一键导出诊断包** | 参考 `electron/main/{crash-report.ts,logger.ts,host-boot-diagnostics.ts}`：启用本地 `crashReporter`（不上传），按 `main/host/acp/scheduler` 通道写入轮转脱敏日志并扫描 `crash-dumps/*.dmp`；Settings → System Info 升级为 **Diagnostics & Logs** 查看器并支持一键导出脱敏诊断包 | 1) 日志轮转脱敏与崩溃扫描含单测；2) UI 可切换通道实时查看日志并导出诊断报告 | `VERIFIED` |
| `B8-SCHED-1` | **Scheduled 增强（日历月视图 / 按项目筛选 / 运行统计）** | 参考 `crates/host-core/src/rpc/{scheduled_calendar_tests.rs,scheduled_project_tests.rs}`：Scheduled 全页新增 List / Calendar 视图切换（展示 30 天计划触发点与历史成败标记）、按项目筛选任务及任务成功率/平均耗时统计 | 1) 日历排期投影逻辑含单测；2) 日历/列表切换与项目筛选准确无误 | `VERIFIED` |

---

## Batch 9：远端互联、语音交互与 Windows 兼容 Computer Use（`VERIFIED`）

| ID | 功能条目 | `.ref/PI-Desktop` 源码参考与 AGY 落地要求 | 验收标准 | 状态 |
|---|---|---|---|---|
| `B9-LAN-1` | **局域网 LAN WebUI 控制面（HTTP + SSE + 配对码/QR + 远控会话）** | 参考 `electron/main/lan-webui/` & `features/lan-webui/`：枚举局域网私网 IPv4 接口，启动本地 HTTP+SSE 服务提供响应式移动/桌面控制页；6 位一次性配对码 + 本地生成 SVG 二维码 + 独立 Bearer Token 与设备吊销；远端可浏览会话、实时看流式输出、发送提示、中止运行与审批待决 Permission/Ask；Settings → System 新增 **LAN WebUI** 管理面板 | 1) Vitest 测试验证配对鉴权、未授权 401、设备吊销与会话 API；2) 本机浏览器通过配对码可真实远程监控与发送指令 | `VERIFIED` |
| `B9-VOICE-1` | **Composer 语音听写输入（Voice Dictation）** | 参考 `src/features/voice/` & `electron/main/voice-service.ts`：Composer 新增麦克风按钮与 `VoiceOverlay` 实时音量波形浮层；支持 Chromium `SpeechRecognition` 与自定义 Gemini/Whisper 兼容 STT 端点转写插入光标处；Settings 新增 **Voice** 设置页 | 1) 语音状态机与转写适配器含 Vitest 单测；2) 录音浮层、语言选择与取消/插入交互流畅 | `VERIFIED` |
| `B9-VOICE-2` | **Live Voice 实时语音通话悬浮组件** | 参考 `electron/main/live-voice/`：新增可开关的 Live Voice 实时语音对话模式（发话 → 转写 → 驱动当前活跃会话 `agy acp` → 回答经 `speechSynthesis` 朗读并支持随时打断，完整记录同步回 Transcript）；Settings → Voice 提供音色/语速/自动朗读配置 | 1) 语音通话状态机含单测且与活跃会话 Transcript 同步；2) 可随时打断/静音/挂断无残留资源 | `VERIFIED` |
| `B9-SSH-1` | **SSH 远程主机注册表、连接探测与远端工作区** | 参考 `electron/main/remote/` & `RemoteHostsPage.tsx`：持久化远程 SSH 主机（密钥或 `safeStorage` 加密密码），支持真实 `ssh` 连通性探测（检测 OS 与远端 `agy` 版本）、远端目录浏览与绑定远端工作区项目（侧栏/顶栏显示 `SSH · <host>` 徽章）；Settings → Workspace 新增 **Remote Hosts** 页 | 1) 主机注册表加密存储与 SSH 命令拼装含单测；2) UI 支持主机 CRUD、连接测试与远端目录浏览 | `VERIFIED` |
| `B9-COMP-1` | **Windows 兼容 Computer Use 安全引擎与权限策略** | 参考 `crates/host-core/src/computer/policy.rs` & `electron/main/computer-use/`：Rust `computer.rs` 实现不可绕过的黑名单（Windows `credentialuibroker.exe`/`consent.exe`/`lsass.exe`/`winlogon.exe`/密码管理器 + 自身窗口 `SelfTarget` 禁控）与租约式 Grant/步数预算/急停；Electron Main 基于 `desktopCapturer` 窗口截屏 + Windows 受控键鼠自动化；Settings 提供开关、黑名单与顶栏急停指示器 `ComputerUseIndicator` | 1) Rust 单测覆盖黑名单、自锁 `SelfTarget`、预算耗尽与急停撤销；2) 窗口截屏与急停条真实可用 | `VERIFIED` |
| `B9-UX-1` | **全局细节收尾（任务栏未读角标 / 会话悬浮预览卡 / Work Panel 标签菜单 / Release Notes）** | 参考 `electron/main/{taskbar-unread-badge.ts,work-panel-tab-menu.ts}` & `SessionHoverCard.tsx` & `ReleaseNotesDialog.tsx`：① Windows 任务栏未读数 `setOverlayIcon` / macOS `dock.setBadge`；② 侧边栏会话 `SessionHoverCard` 延迟悬浮摘要卡；③ Work Panel 标签右键菜单；④ Settings → About **What's New / Release Notes** 弹窗 | 1) 4 项细节打磨全量落地且双语 i18n 完整；2) 全量 6 项交付门禁 100% 通过 | `VERIFIED` |

---

## Non-Applicable / Architecture-Divergent Scope（架构差异明确排除项）

| PI-Desktop 源码模块 | 排除原因与 AGY 对应方案 |
|---|---|
| `packages/agent-core` / `crates/host-core/src/providers/` / `models-dev-catalog.ts`（PI-Mono `@earendil-works/pi-ai` 多供应商直连与自定义 LLM API 网关） | **架构铁律约束**：AGY Desktop 严格以 **Google Antigravity ACP (`agy acp`)** 作为唯一 Agent 运行时，不替换为 Pi harness；模型与账号能力已通过多 Profile 隔离 + 4 种 Antigravity 官方认证方式（Personal OAuth / Workspace OAuth / Gemini API Key / Vertex AI）完整落地。 |
| `crates/host-core/src/computer/macos/ffi.rs` / `MacosWindowTranslucencyRow.tsx` / `rpc/window_corner_rpc.rs` / `rpc/window_snap_rpc.rs`（macOS 私有 Objective-C / Accessibility / NSWindow FFI） | **平台专属私有 FFI**：Windows 环境不可编译运行；AGY Desktop 以跨平台 Electron 原生能力 + Windows 兼容 `desktopCapturer` / User32 落地 Computer Use（见 `B9-COMP-1`）。 |
| PI 官方私有云服务端耦合模块（`updater.ts` PI 官方发布源、`jev-probe.ts`、`plugins/marketplace.rs` PI 私有云端商店 API） | **无私有云服务端**：不在客户端硬编码或请求 PI 官方私有域名；插件市场以离线可用的内置模板目录 + `.zip`/`.piplug`/本地目录安装落地（`B7-PLUG-1`），更新提示以本地版本展示与 Release Notes 弹窗落地（`B9-UX-1`）。 |
