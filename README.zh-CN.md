<div align="center">

# AGY Desktop

**面向 [Antigravity CLI (`agy`)](https://antigravity.google) 的高性能开源桌面端与移动端工作台 —— 基于 Electron、React 19 与原生 Rust Host Core 构建。**

[English](./README.md) | 简体中文

[![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](./LICENSE)
[![CI](https://github.com/onerentop/agy-desktop/actions/workflows/ci.yml/badge.svg)](https://github.com/onerentop/agy-desktop/actions/workflows/ci.yml)
[![Build Desktop](https://github.com/onerentop/agy-desktop/actions/workflows/build-desktop.yml/badge.svg)](https://github.com/onerentop/agy-desktop/actions/workflows/build-desktop.yml)
[![Build Mobile](https://github.com/onerentop/agy-desktop/actions/workflows/build-mobile.yml/badge.svg)](https://github.com/onerentop/agy-desktop/actions/workflows/build-mobile.yml)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.12-339933.svg)](https://nodejs.org/)
[![Rust](https://img.shields.io/badge/Rust-stable-orange.svg)](https://www.rust-lang.org/)

</div>

---

## 核心特性

- **多会话 AI 编程工作台**：支持流式对话与思考过程自动翻译、内联**本轮改动摘要卡**（展开文件清单、行级 Diff 预览与单轮一键撤销）、**Diff 行级代码评论**（Unified / Split 视图行号列挂载评审意见并按结构化 Markdown 一键回传当前 Agent）、**侧栏状态全览**（`列表` / `全览` / `待处理` 三态分组快速分诊）、**多窗格实时对话看板**（2–6 列最多 12 个并发会话同屏交互，独立草稿、11–16px 紧凑字号与待处理焦点跳转）、**跨平台原生 Rust PTY 终端**（`portable-pty` Windows ConPTY / Unix openpty，支持 `ResizeObserver` 动态行列同步与可选 OS 级命令沙箱）、内联交互式 HTML/SVG 可视化卡片、Mermaid 图表与 KaTeX 公式、内置右侧实时 Preview 浏览器、双栏分屏对话、**GitHub Releases 桌面端自动更新**以及 Git Diff / PR 交付面板。
- **远程 Hindsight 长期记忆与多 Bot 常驻助理空间**：
  - **四级精细记忆开关与心智模型全生命周期**：L0 全局自建 Hindsight 服务配置（`SecretStore` 加密存储 Bearer Token）、L1 多 Bot 独立记忆库、L2 项目级独立开关（支持只读共享默认 Bot 偏好）以及 L3 单会话临时暂停/无痕模式；支持在桌面与移动端直接新建心智模型、一键初始化项目/Bot 推荐模板、配置 `delta`/`full` 自动刷新策略、删除模型及从 Reflect 结论一键固化为常驻心智模型。
  - **Prompt Cache 友好双层注入与动态 MCP 工具**：首轮按 `baseUrl::bankId` 缓存注入静态心智模型（Mental Models），每轮按相关度融合多 Bank 召回片段至用户输入前缀，并在桌面端与无头独立服务端（`agy-server`）双模式下按需暴露 `memory_recall`、`memory_retain` 与 `memory_reflect` 工具。
  - **双端一致的多 Bot 空间、安全边界与透明溯源**：内置 5 套结构化中英双语人设模板与 Hindsight Disposition 性格预设；新建自定义 Bot 支持本地零延迟自动填充与「AI 一键生成」；支持按 Bot 独立配置专属引擎/模型、MCP/Skills 白名单、硬性权限上限（`maxPermissionMode`）、工作区隔离策略（`read-only` / `worktree`）、内置 `agy-browser` 独立隔离开关与断网依然强制注入的离线 L1 置顶便签；支持项目 L2 记忆与 Reflect 结论「一键置顶到 L1」、远端 Bank 抽取失败/排队健康告警条、按 Bot 维度的 Token 与费用统计，以及聊天气泡「命中记忆溯源徽章」与原地一键作废。
  - **主动定时 Routines、Heartbeat 静默巡检、IM 推送、多 Bot 群聊与 `SOUL.md` 互通**：定时任务可直接绑定指定 Bot 并默认开启记忆门控防污染（`retainScheduledTurns: false`），支持 Heartbeat `NO_REPLY` 静默抑制（无异常不打扰，有实质结论自动发桌面/移动端通知并持久化推送至飞书 / Telegram 最近会话）；飞书与 Telegram 支持绑定默认 Bot 与 `/bot` 随时切换；支持多 Bot 群聊室 `@全体` / `@Bot名` 调度与 4 种可切换讨论模式（`relay` 顺序接力、`parallel` 并行盲答、`independent_review` 先盲答后揭晓互审、1–5 轮 `roundtable` 圆桌讨论，桌面与移动端同步支持）及气泡署名；支持双向导入/导出脱敏 Bot JSON 及兼容 OpenClaw 的 `SOUL.md`（含 `## Pinned Notes` 双向同步与静态高危指令风控扫描）。
  - **混合 RRF 本地知识库、Bot 间自主委派 (`ask_bot`)、双向 Google A2A、一键沉淀 Skill 与事件驱动触发器**：为每个 Bot 按需挂载本地资料目录/文档（`.md`/`.txt`/`.pdf`/`.json`/`.csv`/`.yaml`/`.html`），采用**词法 + 语义余弦 RRF 混合检索**、回合前自动注入与 `bot_knowledge_search` 主动检索；支持 1v1 对话通过 `list_available_bots` & `ask_bot` 自主咨询其他专家 Bot，对外暴露脱敏标准 Google A2A 发现端点（`/.well-known/agent-card.json` 与 `/.well-known/agent-cards.json`），并内置**远端 A2A 智能体发现与跨实例委派客户端**（`a2a_discover` / `a2a_delegate` MCP + 设置页挂载实测）；支持双端一键将任意对话提炼沉淀为 `~/.agents/skills/<slug>/SKILL.md`；支持通用 HTTP Webhook（`POST /api/webhooks/bot/:triggerId`）与本地文件变更监控（`fs.watch`）事件触发器。
- **多智能体蜂群编排、可视化工作流与 OS 资源守护（Fleet Mode）**：
  - 内置 6 大专家子智能体（`explorer`、`fixer`、`debugger`、`code-reviewer`、`ui-designer`、`test-runner`），提供实时森林拓扑图、持久化 DAG 共享任务板（`blockedBy` 自动解锁 + `notify_when_idle` 批次扇入唤醒）与真并发任务委派。
  - **并发运行时自愈与缓存复用**：支持三档全局调度策略（`saver` 省资源 / `balanced` 均衡 / `max` 动态资源准入）、优先级排队（标注 `slot`/`memory`/`cpu` 瓶颈原因）与 `borrowSlot` 父子借位防死锁；支持**自适应隔离**（只读与单写原地零开销运行，同仓库并发写自动升级独立 Git Worktree 并通过 CoW/Junction 秒带 `node_modules`/`.venv`/`target` 依赖）；内置 60 分钟同指纹空闲 Worker 复用池（保留 Prompt Cache 省 Token）、监听写工具事件自动按优先级裁决并向败方注入 `steer` 插话让路、**子智能体与主对话全链路按任务难度自动选档**与后台分身无阻塞委派。
  - **OS 内存压力守护、蜂群消息板 MCP、工作流画布 v2 与双端全局看板**：由 Rust `host-core` 每 5 秒采样系统内存/CPU，内存告警时无损回收空闲暖池进程，内存危险时自动无损冻结后台非前台进程树（Windows `NtSuspendProcess` / Unix `SIGSTOP`）并在恢复后逐步解冻；开放 `fleet_status` / `fleet_pause_agent` / `fleet_resume_agent` / `swarm_board_list` / `swarm_board_post` 内置 MCP 工具；内置项目级**蜂群共享消息板**、**可视化多会话工作流画布 v2**（50%–150% 缩放平移、条件边 `on_success` / `on_failure` / `always`、失败自动重试 `maxRetries` 与逐步执行回放时间线）及外部终端/IDE CLI 1.5 秒合并完成提醒；桌面端提供标题栏常驻负载胶囊与 4 状态全局 **蜂群看板**，移动端同步支持远程策略切换与一键冻结/解冻。
- **MCP 2026 协议扩展、企业级费用熔断与 OpenTelemetry GenAI 遥测**：
  - **MCP 2026 前沿能力**：支持远端 MCP **OAuth 2.1 (PKCE S256)** 自动发现与 `SecretStore` 令牌托管刷新、交互式 **MCP Elicitation**（JSON Schema 表单与仅限 HTTPS 的 URL 弹窗确认）以及默认 fail-closed、限流限额的受控 **MCP Sampling**。
  - **FinOps 与可观测性**：内置回合前 **LLM 费用与自动步数硬限额熔断器**（按日总预算 / 单会话 / 单 Bot 美元上限与连续步数限制，支持拦截或告警）及零重依赖 **OpenTelemetry GenAI（OTLP/HTTP JSON）** 链路追踪导出（跨子智能体 `traceId` 串联，默认不采集提示词原文）。
- **原生 Rust Host Core（`crates/host-core`）**：本地 SQLite 持久化、**跨平台原生 `portable-pty` 伪终端引擎**、高速工作区检索、全链路审计日志、跨平台系统资源采样与进程树控制及原生桌面自动化能力。
- **受控电脑操控引擎（Computer Use）与外部浏览器 CDP 直连**：
  - Windows 原生 **WGC → DXGI → GDI** 三级截屏瀑布流（热采集 ~20–30ms）、无指针 **Windows UI Automation (UIA)** 控件树识别与后台操控、Set-of-Marks (SoM) 标注、事件驱动 `wait_for_settle`、高清 `1×2` / `2×2` Contact Sheet 拼图，以及零图像负载 `uiSummaryAfter` 批处理。
  - 内置 **外部浏览器 CDP 直连**（设置 → Computer Use），支持启用开关、自定义端口、实时标签页探测与一键拉起独立回环调试版 Chrome / Edge。
  - 硬件级安全保险丝：默认关闭、显式限时限步租约、不可绕过 Rust 进程硬黑名单、自我目标防护，以及 `Ctrl+Shift+F12` 或屏幕左上角 `(0, 0)` 一键紧急停止。
- **隔离多 Profile 认证、配额面板与 `models.dev` 价目表同步**：支持多套完全隔离的个人/企业 Google OAuth、OS `safeStorage` 加密 Gemini API Key 与 Vertex AI 配置，内置 ACP 预热池、系统钥匙串快照导入、官方实时配额监控及 `models.dev` 公开模型定价自动/手动同步。
- **移动端遥控（`apps/mobile`）与自托管中继（`apps/relay`）**：支持 Android / iOS App 及局域网 WebUI 远程控制桌面会话——内置按需懒加载的**审查队列（Review Queue）**、**定时任务与事件触发器**、**子代理与 Worktree 监控**及 **MCP 服务器管理**抽屉——配合零依赖 Node 22 自托管加密反向隧道中继（Docker + Caddy 自动 HTTPS）、**无内容静默推送（隐私模式）**与自托管 `ntfy`/Bark/Webhook 通道及神经网络语音播报。

---

## 系统架构

```mermaid
flowchart LR
    UI["桌面端 / Web UI (apps/web + apps/desktop)"] <--> Server["控制面服务端 (apps/server)"]
    Mobile["移动端伴侣 (Capacitor Android/iOS)"] <-->|"局域网 WebUI / 加密反向隧道"| Relay["自托管中继 (apps/relay)"]
    Relay <--> Server
    Server <-->|"stdio JSON-RPC"| Host["Rust Host Core (crates/host-core)<br/>SQLite v17 · PTY · Git · WGC/DXGI/UIA"]
    Server <-->|"ACP stdio + 本地 HTTP MCP"| ACP["Antigravity ACP 运行时 (agy acp)<br/>多 Profile 隔离"]
    Server <-->|"REST（可选按需开启）"| Hindsight["自建 Hindsight 记忆引擎<br/>Bot 与项目记忆库"]
    Server <-->|"回环 127.0.0.1 CDP"| Chrome["外部 Chrome / Edge"]
```

---

## 目录结构

| 目录                                                     | 说明                                                                              |
| -------------------------------------------------------- | --------------------------------------------------------------------------------- |
| [`apps/desktop`](./apps/desktop)                         | Electron 45 桌面壳，组装 `@agy-desktop/server` 与 `@agy-desktop/web`              |
| [`apps/server`](./apps/server)                           | 独立 Node 22 控制面服务端（`agy-server` CLI、ACP 桥接、Hindsight 长期记忆与 MCP） |
| [`apps/web`](./apps/web)                                 | React 19 + Vite + Tailwind v4 Web 瘦客户端（桌面渲染层与浏览器共用）              |
| [`apps/mobile`](./apps/mobile)                           | Capacitor Android / iOS 移动伴侣端（[iOS 构建指南](./apps/mobile/IOS_BUILD.md)）  |
| [`apps/relay`](./apps/relay)                             | 零第三方依赖 Node 22 自托管云端中继服务（[部署指南](./apps/relay/README.md)）     |
| [`crates/host-core`](./crates/host-core)                 | 原生 Rust 宿主内核（SQLite v17、审计、文件检索、WGC/DXGI/UIA）                    |
| [`packages/antigravity-acp`](./packages/antigravity-acp) | ACP 协议桥接、预热池、Profile 隔离与 OAuth 同步管理                               |
| [`packages/client-runtime`](./packages/client-runtime)   | 跨端 HTTP+SSE 传输层与统一控制面 RPC 运行时                                       |
| [`packages/shared`](./packages/shared)                   | 共享 TypeScript 领域模型、Zod v4 Schema、IPC 与 JSON-RPC 协议定义                 |

---

## 快速开始

### 环境要求

- **Node.js** `>= 22.12.0`
- **pnpm** `>= 10.0.0`
- **Rust** stable 工具链（`cargo`、`rustc`）
- **Antigravity CLI（`agy`）** `>= 1.5.1`（推荐 `>= 1.5.12`），并确保在系统 `PATH` 中可执行

### 本地开发运行

```bash
git clone https://github.com/onerentop/agy-desktop.git
cd agy-desktop
pnpm install

# 标准开发模式（debug 版 host-core）
pnpm run dev

# Windows 推荐：使用 release 版 Rust host-core 以获得最快原生截屏性能
pnpm run dev:release
```

### 校验与打包

```bash
# 全仓 TypeScript 类型检查
pnpm run typecheck

# 运行单元测试（TypeScript + Rust）
pnpm run test
pnpm run test:host

# 代码规范与格式检查（Biome）
pnpm run lint

# 构建 Windows 安装包 / 绿色便携版
pnpm run dist:desktop
```

---

## 安全与隐私设计

- **Computer Use** 默认关闭，必须经用户显式授予步数与时长受限的临时租约，且内置不可绕过的系统凭据进程黑名单与紧急停止热键。
- **外部浏览器 CDP** 强制绑定 `127.0.0.1` 回环地址并执行 `http://` / `https://` 导航白名单，受同一租约和设置开关控制。
- **长期记忆（Hindsight）与多 Bot 安全边界**默认保守收敛：API Key 与 Webhook 触发器密钥均经系统级 `SecretStore` 加密存储，严格隔离跨源凭据外泄与 3xx SSRF 重定向，定时巡检默认不污染长期记忆；支持按 Bot 强制执行权限上限、只读/Worktree 隔离沙箱与内置 `agy-browser` 隔离，`ask_bot` 跨 Bot 委派强制权限单调夹紧与递归深度熔断；`POST /api/webhooks/bot/:triggerId` 采用 fail-closed 恒定时间密钥/HMAC-SHA256 验签与 64KB 负载上限，A2A 端点严格脱敏绝不泄露提示词与私有路径；导入社区 `SOUL.md`/JSON 自动剥离提权字段与本地路径并执行静态风控扫描，同时针对 OWASP ASI06 在记忆召回、知识库检索与 Skill 沉淀全链路实施注入清洗与凭据脱敏。
- **OS 级命令沙箱与 LLM 费用硬限额熔断**：可选开启 `auto` 或 fail-closed `strict` 命令沙箱，按平台通过 macOS Seatbelt（`sandbox-exec`）、Linux `bwrap`、最小权限 `docker` 或凭据清洗受限环境隔离 Shell 执行；回合前强制校验每日总预算、单会话与单 Bot 美元上限及自动运行步数上限，阻断异常 Agent 死循环失控消耗（对标 OWASP ASI05 / LLM06）。
- **外读污点护栏与出站密钥透明脱敏**：单轮读取网页、MCP、知识库或外部 Webhook 载荷后自动标记污点，将 `accept-edits`/`auto` 下的命令与高危工具动态降级为人工确认以阻断间接提示词注入；发往云端模型前自动将内置凭据及用户登记在 `SecretStore` 中的自定义密钥替换为占位符或同格式假 Key（支持仅告警/拦截与本地模型跳过），并在流式/落库回复时透明回填还原。
- **蜂群进程、Worktree 与桌面壳纵深防护**：外部 CLI 清理在 Windows 采用单句柄 `QueryFullProcessImageNameW` 核验与脚本运行时命令行二次校验消除 TOCTOU/PID 复用风险；`worktree::cleanup` 严格限定仅清理受管非主仓 worktree 且先拆除依赖 Junction/Symlink；`workspace::list_tree` 过滤越界符号链接；Git ref 拦截 `-` 选项注入；远程只读白名单隔离敏感配置与 SSRF 覆盖，Webhook 强制 ±5 分钟防重放窗口；Electron Preload `subscribe` 强制 11 通道白名单，托管 Preview HTML 隔离至独立 `<id>/index.html` 子目录。
- 生产构建启用 **Electron Fuses**（`runAsNode: false`、`enableCookieEncryption: true`、`onlyLoadAppFromAsar: true`）。

如发现安全漏洞，请勿在公开 Issue 中披露，请参阅 [SECURITY.md](./SECURITY.md) 通过私密渠道报告。

---

## 参与贡献

欢迎提交 Issue 与 Pull Request！动手前请阅读 [CONTRIBUTING.md](./CONTRIBUTING.md) 与 [行为准则](./CODE_OF_CONDUCT.md)。

版本演进记录请查看 [CHANGELOG.md](./CHANGELOG.md)。

---

## 开源协议与免责声明

本项目基于 [Apache License 2.0](./LICENSE) 开源，署名信息见 [NOTICE](./NOTICE)。

> AGY Desktop 为独立开源社区项目，与 Google LLC 无隶属、背书或赞助关系。
