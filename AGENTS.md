<!-- TRELLIS:START -->
# Trellis Instructions

These instructions are for AI assistants working in this project.

This project is managed by Trellis. The working knowledge you need lives under `.trellis/`:

- `.trellis/workflow.md` — development phases, when to create tasks, skill routing
- `.trellis/spec/` — package- and layer-scoped coding guidelines (read before writing code in a given layer)
- `.trellis/workspace/` — per-developer journals and session traces
- `.trellis/tasks/` — active and archived tasks (PRDs, research, jsonl context)

If a Trellis command is available on your platform (e.g. `/trellis:finish-work`, `/trellis:continue`), prefer it over manual steps. Not every platform exposes every command.

If you're using Codex or another agent-capable tool, additional project-scoped helpers may live in:
- `.agents/skills/` — reusable Trellis skills
- `.codex/agents/` — optional custom subagents

Managed by Trellis. Edits outside this block are preserved; edits inside may be overwritten by a future `trellis update`.

<!-- TRELLIS:END -->

# AGY Desktop Engineering Guide

本文件为仓库根级 `AGENTS.md`，遵循 Progressive Disclosure 原则：全局红线与路由在此声明，子包细则按目录就近读取。

## 项目概览与包映射

| 路径 | 包名 / Crate | 技术栈与职责 |
| :--- | :--- | :--- |
| `apps/desktop` | `@agy-desktop/desktop` | Electron 45 纯桌面壳（窗口、托盘、BrowserView、Preload、打包），组装 `@agy-desktop/server` + `@agy-desktop/web` |
| `apps/server` | `@agy-desktop/server` | 独立 Node 控制面服务端（`agy-server` CLI、ACP 桥接、LAN WebUI HTTP/SSE、单端 `ControlPlaneRouter`），零依赖桌面壳与 Web |
| `apps/web` | `@agy-desktop/web` | React 19.3 + Vite 8 + Tailwind v4 + Zustand 5 独立 Web Thin Client（零依赖 Electron，同时服务桌面渲染层与浏览器） |
| `apps/mobile` | `@agy-desktop/mobile` | Capacitor 6 + React 19.3 + Vite 8 + Tailwind v4 + Zustand 5 移动端 Thin Client |
| `apps/relay` | `@agy-desktop/relay` | 零依赖反向隧道中继服务 |
| `packages/shared` | `@agy-desktop/shared` | Zod v4 共享领域模型、IPC / JSON-RPC / ACP / ControlPlane 唯一契约源 |
| `packages/client-runtime` | `@agy-desktop/client-runtime` | 跨端连接目标、HTTP+SSE Transport 与控制面 RPC 运行时（供 `apps/web` 与 `apps/mobile` 共享） |
| `packages/antigravity-acp` | `@agy-desktop/antigravity-acp` | ACP stdio 运行时桥接、环境清洗与事件归一化 |
| `crates/host-core` | `host-core` | Rust + SQLite v15 独占写者、Git Review 与原生能力 |

## 包管理与高频验证命令

- 强制使用 `pnpm`（要求 Node >= 22.12、`pnpm >= 10`）；禁止使用 `npm` 或 `yarn` 安装/运行依赖。
- 全仓与高频可执行验证命令：

```bash
# TypeScript 类型检查、单测与代码规范
pnpm typecheck
pnpm test
pnpm lint

# 双端设计系统静态门禁（严格模式）
node scripts/lint-design-system.mjs --strict

# 桌面端与移动端生产构建
pnpm --filter @agy-desktop/desktop build
pnpm --filter @agy-desktop/mobile build

# Rust Host Core 测试与零告警静态检查
cargo test --manifest-path Cargo.toml
cargo clippy --manifest-path Cargo.toml --all-targets -- -D warnings
```

## 全局工程红线

### 1. TypeScript 严格编译（`tsconfig.base.json`）
- `strict: true` + `noUncheckedIndexedAccess: true`：数组/字典下标访问结果可能为 `undefined`，使用前必须判空或优先改用 `for...of`。
- `verbatimModuleSyntax: true`：纯类型导入与导出必须显式使用 `import type` / `export type`。
- `allowImportingTsExtensions: true`：仓库内部相对导入必须显式携带 `.ts` / `.tsx` 扩展名。

### 2. 跨层契约同步
- 任何涉及 Rust JSON-RPC、Electron IPC、Mobile Remote API 或 ACP 事件结构的改动，必须先更新 `packages/shared` 中的 Zod v4 schema 与单测，再同步两端实现。
- 禁止在调用侧用类型断言（`as`）绕过跨进程数据校验。

### 3. 双端 UI 与设计系统
- 桌面端与移动端 100% 使用语义 CSS 变量（`--bg-*`、`--text-*`、`--border-*`、`--status-*` 等），零硬编码 hex/rgba 与 Tailwind 固定色盘（如 `bg-slate-800`、`text-red-500`）。
- Zustand v5 selector 严禁返回每次渲染新建的数组或对象（如 `?? []`、`.filter()`、`.map()`、`=> ({ ... })`），防止无限重渲染。

### 4. 安全与 Git 纪律
- 未获用户明确要求前，不执行 `git commit`、`git push`、强推或破坏性回滚（如 `git reset --hard`）。
- 不在仓库内遗留临时调试脚本、敏感凭据（API Key / Token / 私钥）或未清理的测试产物。

## 分层规范与技能路由

按改动所在目录优先读取对应子包 `AGENTS.md`，需要深度上下文时再查阅 `.trellis/spec/` 与 `.agents/skills/`：

### 子包规范
- `apps/desktop/AGENTS.md` — Electron 45 沙箱、React 19 / Zustand v5、桌面端设计系统与分包规范
- `apps/mobile/AGENTS.md` — Capacitor 6 移动端表单/触控铁律、SSR 测试与懒加载契约
- `crates/host-core/AGENTS.md` — SQLite v15 独占写者、Stdio 线程隔离、Git Temp-Index Review 与 Rust 安全约束
- `packages/AGENTS.md` — `packages/shared` Zod v4 唯一契约源与 `packages/antigravity-acp` 运行时规范

### 架构与专题索引（`.trellis/spec/`）
- `.trellis/spec/frontend/index.md` — 前端组件、状态、样式与无障碍细则
- `.trellis/spec/backend/index.md` — Rust Host Core、IPC/RPC、数据库与安全边界细则
- `.trellis/spec/guides/index.md` — 跨层思维指南、排错清单与变更检查

### 已安装前端技能（`.agents/skills/`）
涉及 UI 构建、交互动效或前端重构时按需读取对应 `SKILL.md`：
- `vercel-react-best-practices` — React 渲染与性能优化最佳实践
- `vercel-composition-patterns` — React 组件组合与可扩展 API 模式
- `tailwind-design-system` — Tailwind CSS v4 Token 与设计系统模式
- `web-design-guidelines` — Web 界面可用性与无障碍审查指南
- `better-ui` — 圆角、光学对齐、阴影与图标状态打磨
- `better-motion` — 动效时长、缓动曲线与交互动画配方
- `frontend-design` — 视觉方向、排版与高辨识度界面设计

## 交付前检查清单

按本次改动涉及范围执行对应验证，全部通过后再交付：

- **仅改 `apps/web`**：`pnpm --filter @agy-desktop/web typecheck && pnpm --filter @agy-desktop/web test && pnpm --filter @agy-desktop/web build && node scripts/lint-design-system.mjs --strict`
- **仅改 `apps/server`**：`pnpm --filter @agy-desktop/server typecheck && pnpm --filter @agy-desktop/server build && pnpm --filter @agy-desktop/server test && pnpm run lint:arch`
- **仅改 `apps/desktop`**：`pnpm --filter @agy-desktop/desktop typecheck && pnpm --filter @agy-desktop/desktop test && pnpm --filter @agy-desktop/desktop build && pnpm run lint:arch`
- **仅改 `apps/mobile`**：`pnpm --filter @agy-desktop/mobile typecheck && pnpm --filter @agy-desktop/mobile test && pnpm --filter @agy-desktop/mobile build && node scripts/lint-design-system.mjs --strict`
- **改 `packages/shared`、`packages/client-runtime` 或 `packages/antigravity-acp`**：`pnpm typecheck && pnpm test`
- **改 `crates/host-core`**：`cargo test --manifest-path Cargo.toml && cargo clippy --manifest-path Cargo.toml --all-targets -- -D warnings`
- **任意改动收尾**：执行 `pnpm lint` 与 `pnpm run lint:arch` 确保 Biome 与架构门禁零报错。
