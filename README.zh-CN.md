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

- **多会话 AI 编程工作台**：支持流式对话与思考过程自动翻译、内联交互式 HTML/SVG 可视化卡片、Mermaid 图表与 KaTeX 公式、内置右侧实时 Preview 浏览器、双栏分屏对话以及 Git Diff / PR 交付面板。
- **远程 Hindsight 长期记忆与多 Bot 常驻助理空间**：
  - **四级精细记忆开关**：L0 全局自建 Hindsight 服务配置（`SecretStore` 加密存储 Bearer Token）、L1 多 Bot 独立记忆库、L2 项目级独立开关（支持只读共享默认 Bot 偏好）以及 L3 单会话临时暂停/无痕模式。
  - **Prompt Cache 友好双层注入与动态 MCP 工具**：首轮按 `baseUrl::bankId` 缓存注入静态心智模型（Mental Models），每轮按相关度融合多 Bank 召回片段至用户输入前缀，并在桌面端与无头独立服务端（`agy-server`）双模式下按需暴露 `memory_recall`、`memory_retain` 与 `memory_reflect` 工具。
  - **双端一致的多 Bot 体验与 Glass-Box 透明溯源**：内置 5 套结构化中英双语人设模板（套用自动带出开场白）与 Hindsight Disposition 性格权重预设；新建自定义 Bot 时支持本地零延迟自动填充提示词与「AI 一键生成」（带手改防覆盖保护）；支持按 Bot 独立配置专属引擎/模型及 MCP/Skills 白名单；提供 Bot 专属名片空态、自定义开场白、精简纯 Bot 输入底栏、保留远端记忆的 3 级对话重置、完整 Bank 检索/反思/心智模型工作台，以及聊天气泡「命中记忆溯源徽章」与原地一键作废。
  - **主动定时 Routines、飞书/Telegram 渠道绑定、多 Bot 群聊与 `SOUL.md` 迁移互通**：支持将定时任务直接绑定到指定 Bot 并在双端「动态收件箱」集中查看/立即运行与审批；飞书与 Telegram 网关支持绑定默认 Bot 及聊天内 `/bot` 随时切换（共享同一 Hindsight Bank）；支持创建多 Bot 群聊室，通过 `@全体` / `@Bot名` 触发顺序接力互审并展示气泡发言人署名；支持双向导入/导出脱敏 Bot JSON（单体/批量）及兼容 OpenClaw / Rakazo 的 `SOUL.md` 文件。
- **多智能体并行编排**：内置专家子智能体（`explorer`、`fixer`、`debugger`、`code-reviewer`、`ui-designer`、`test-runner`），提供实时拓扑图与真并发任务委派。
- **原生 Rust Host Core（`crates/host-core`）**：本地 SQLite 持久化、高速工作区检索、全链路审计日志及系统级原生控制能力。
- **受控电脑操控引擎（Computer Use）与外部浏览器 CDP 直连**：
  - Windows 原生 **WGC → DXGI → GDI** 三级截屏瀑布流（热采集 ~20–30ms）、无指针 **Windows UI Automation (UIA)** 控件树识别与后台操控、Set-of-Marks (SoM) 标注、事件驱动 `wait_for_settle`、高清 `1×2` / `2×2` Contact Sheet 拼图，以及零图像负载 `uiSummaryAfter` 批处理。
  - 内置 **外部浏览器 CDP 直连**（设置 → Computer Use），支持启用开关、自定义端口、实时标签页探测与一键拉起独立回环调试版 Chrome / Edge。
  - 硬件级安全保险丝：默认关闭、显式限时限步租约、不可绕过 Rust 进程硬黑名单、自我目标防护，以及 `Ctrl+Shift+F12` 或屏幕左上角 `(0, 0)` 一键紧急停止。
- **隔离多 Profile 认证与配额面板**：支持多套完全隔离的个人/企业 Google OAuth、OS `safeStorage` 加密 Gemini API Key 与 Vertex AI 配置，内置 ACP 预热池、系统钥匙串快照导入与官方实时配额监控。
- **移动端遥控（`apps/mobile`）与自托管中继（`apps/relay`）**：支持 Android / iOS App 及局域网 WebUI 远程控制桌面会话，配合零依赖 Node 22 自托管加密反向隧道中继（Docker + Caddy 自动 HTTPS）与神经网络语音播报。

---

## 系统架构

```mermaid
flowchart LR
    UI["桌面端 / Web UI (apps/web + apps/desktop)"] <--> Server["控制面服务端 (apps/server)"]
    Mobile["移动端伴侣 (Capacitor Android/iOS)"] <-->|"局域网 WebUI / 加密反向隧道"| Relay["自托管中继 (apps/relay)"]
    Relay <--> Server
    Server <-->|"stdio JSON-RPC"| Host["Rust Host Core (crates/host-core)<br/>SQLite v16 · Git · WGC/DXGI/UIA"]
    Server <-->|"ACP stdio + 本地 HTTP MCP"| ACP["Antigravity ACP 运行时 (agy acp)<br/>多 Profile 隔离"]
    Server <-->|"REST（可选按需开启）"| Hindsight["自建 Hindsight 记忆引擎<br/>Bot 与项目记忆库"]
    Server <-->|"回环 127.0.0.1 CDP"| Chrome["外部 Chrome / Edge"]
```

---

## 目录结构

| 目录 | 说明 |
| --- | --- |
| [`apps/desktop`](./apps/desktop) | Electron 45 桌面壳，组装 `@agy-desktop/server` 与 `@agy-desktop/web` |
| [`apps/server`](./apps/server) | 独立 Node 22 控制面服务端（`agy-server` CLI、ACP 桥接、Hindsight 长期记忆与 MCP） |
| [`apps/web`](./apps/web) | React 19 + Vite + Tailwind v4 Web 瘦客户端（桌面渲染层与浏览器共用） |
| [`apps/mobile`](./apps/mobile) | Capacitor Android / iOS 移动伴侣端（[iOS 构建指南](./apps/mobile/IOS_BUILD.md)） |
| [`apps/relay`](./apps/relay) | 零第三方依赖 Node 22 自托管云端中继服务（[部署指南](./apps/relay/README.md)） |
| [`crates/host-core`](./crates/host-core) | 原生 Rust 宿主内核（SQLite v16、审计、文件检索、WGC/DXGI/UIA） |
| [`packages/antigravity-acp`](./packages/antigravity-acp) | ACP 协议桥接、预热池、Profile 隔离与 OAuth 同步管理 |
| [`packages/client-runtime`](./packages/client-runtime) | 跨端 HTTP+SSE 传输层与统一控制面 RPC 运行时 |
| [`packages/shared`](./packages/shared) | 共享 TypeScript 领域模型、Zod v4 Schema、IPC 与 JSON-RPC 协议定义 |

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
- **长期记忆（Hindsight）** 默认关闭，API Key 经系统级 `SecretStore` 加密存储，严格隔离跨源凭据外泄、禁用 3xx SSRF 重定向并拦截远程只读自定义覆盖，同时针对 OWASP ASI06 实施边界标签、隐形控制字符与敏感凭据全链路清洗。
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
