# Shared & ACP Packages Guide (`packages/`)

本规范适用于 `packages/shared` 与 `packages/antigravity-acp`。全局规则见根目录 `AGENTS.md`。

## `packages/shared`（`@agy-desktop/shared`）

- **唯一契约源**：全仓库跨端（Desktop / Mobile / Relay）与跨进程（Renderer ↔ Electron Main ↔ Rust Host Core ↔ ACP）的唯一类型与 Zod v4 Schema 定义源。
- 核心契约文件：
  - `src/domain.ts` — 会话、消息、工具调用、审批与工作区等核心领域模型
  - `src/ipc.ts` — Electron IPC 通道与 `AgyDesktopApi` 载荷校验
  - `src/rpc.ts` — Rust `host-core` JSON-RPC 请求与响应 schema
  - `src/acp-events.ts` — ACP 流式事件与标准化载荷定义
  - `src/e2ee.ts` — 移动端远程控制端到端加密契约
- **变更顺序**：任何跨层字段增删改必须先修改本包中的 Zod v4 schema 与导出类型，补齐单测，再更新消费方实现；对外公共导出统一经由 `src/index.ts` 暴露。

## `packages/antigravity-acp`（`@agy-desktop/antigravity-acp`）

- **进程启动与环境清洗**：拉起 ACP 子进程前必须对继承环境变量进行清洗（移除 `GEMINI_API_KEY` 等会污染认证或凭据路由的环境变量），并维持独立 profile / shadow home 隔离。
- **Stdout 过滤与行上限**：所有子进程 stdout 协议流必须经由 `createAntigravityStdoutFilter`（`src/stream-filter.ts`）过滤非 JSON 杂音，并严格执行 `16 MiB` 单行上限保护，防止异常巨型输出导致 OOM。
- **能力声明诚信原则**：与 ACP 握手的能力协商中必须诚实声明 `writeTextFile: false`（不伪造未支持的宿主文件写入能力）。
- **事件分流与归一化**：
  - 所有 `interaction_*` 交互事件统一分流至 `ask_question` 交互通道处理。
  - 将 `Run update_steps` 类工具调用统一归一化，保证桌面端与移动端步骤进度视图一致。

## 编译与模块规范

- 严格遵守根 `tsconfig.base.json`：`strict`、`noUncheckedIndexedAccess`、`verbatimModuleSyntax`（类型导入用 `import type`）与 `allowImportingTsExtensions`（相对导入必须带 `.ts` 后缀）。
- 保持 `packages/shared` 零运行时重依赖（仅依赖 `zod`），确保同时兼容 Node、Electron Renderer 与 Capacitor WebView。

## 验证命令

```bash
pnpm --filter @agy-desktop/shared typecheck && pnpm --filter @agy-desktop/shared test
pnpm --filter @agy-desktop/antigravity-acp typecheck && pnpm --filter @agy-desktop/antigravity-acp test
pnpm lint
```
