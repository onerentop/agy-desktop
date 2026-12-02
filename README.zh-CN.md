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
    UI["桌面端 UI (Electron + React 19)"] <--> Main["Electron 主进程"]
    Mobile["移动端伴侣 (Capacitor Android/iOS)"] <-->|"局域网 WebUI / 加密反向隧道"| Relay["自托管中继 (apps/relay)"]
    Relay <--> Main
    Main <-->|"stdio JSON-RPC"| Host["Rust Host Core (crates/host-core)<br/>SQLite · Git · WGC/DXGI/UIA"]
    Main <-->|"ACP stdio + 本地 HTTP MCP"| ACP["Antigravity ACP 运行时 (agy acp)<br/>多 Profile 隔离"]
    Main <-->|"回环 127.0.0.1 CDP"| Chrome["外部 Chrome / Edge"]
```

---

## 目录结构

| 目录 | 说明 |
| --- | --- |
| [`apps/desktop`](./apps/desktop) | Electron 45 + React 19 + Vite 桌面端主应用 |
| [`apps/mobile`](./apps/mobile) | Capacitor Android / iOS 移动伴侣端（[iOS 构建指南](./apps/mobile/IOS_BUILD.md)） |
| [`apps/relay`](./apps/relay) | 零第三方依赖 Node 22 自托管云端中继服务（[部署指南](./apps/relay/README.md)） |
| [`crates/host-core`](./crates/host-core) | 原生 Rust 宿主内核（SQLite、审计、文件检索、WGC/DXGI/UIA） |
| [`packages/antigravity-acp`](./packages/antigravity-acp) | ACP 协议桥接、预热池、Profile 隔离与 OAuth 同步管理 |
| [`packages/shared`](./packages/shared) | 共享 TypeScript 领域模型、IPC 与 JSON-RPC 协议定义 |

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
