<div align="center">

# AGY Desktop

**A high-performance open-source Desktop & Mobile workspace for [Antigravity CLI (`agy`)](https://antigravity.google) — built with Electron, React 19, and a native Rust Host Core.**

English | [简体中文](./README.zh-CN.md)

[![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](./LICENSE)
[![CI](https://github.com/onerentop/agy-desktop/actions/workflows/ci.yml/badge.svg)](https://github.com/onerentop/agy-desktop/actions/workflows/ci.yml)
[![Build Desktop](https://github.com/onerentop/agy-desktop/actions/workflows/build-desktop.yml/badge.svg)](https://github.com/onerentop/agy-desktop/actions/workflows/build-desktop.yml)
[![Build Mobile](https://github.com/onerentop/agy-desktop/actions/workflows/build-mobile.yml/badge.svg)](https://github.com/onerentop/agy-desktop/actions/workflows/build-mobile.yml)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.12-339933.svg)](https://nodejs.org/)
[![Rust](https://img.shields.io/badge/Rust-stable-orange.svg)](https://www.rust-lang.org/)

</div>

---

## Highlights

- **Multi-Session AI Coding Workspace**: Streaming chat with live thinking translation, inline interactive HTML/SVG visual cards, Mermaid & KaTeX rendering, built-in side-by-side Preview browser, split chat panes, and Git diff/PR delivery tools.
- **Multi-Agent Orchestration**: Built-in specialist subagents (`explorer`, `fixer`, `debugger`, `code-reviewer`, `ui-designer`, `test-runner`) with live worker topology graphs and parallel task delegation.
- **Native Rust Host Core (`crates/host-core`)**: Local SQLite persistence, fast workspace indexing, audit trail logging, and OS-native automation primitives.
- **Guarded Computer Use Engine & External Chrome CDP**:
  - Windows native **WGC → DXGI → GDI** capture waterfall (~20–30ms hot captures), pointerless **Windows UI Automation (UIA)** control tree inspection/invocation, Set-of-Marks (SoM) overlays, event-driven `wait_for_settle`, high-resolution `1x2`/`2x2` Contact Sheets, and zero-image `uiSummaryAfter` batching.
  - Built-in **External Browser CDP Direct Bridge** (Settings → Computer Use) with toggle, port configuration, live tab discovery, and one-click loopback Chrome/Edge launcher.
  - Strict safety invariants: step & TTL lease grants, non-bypassable Rust hard process blacklist, Self-Target Guard, and instant emergency stop (`Ctrl+Shift+F12` or top-left screen corner `(0, 0)`).
- **Isolated Multi-Profile Auth & Quota Dashboard**: Manage multiple isolated Google OAuth (`oauth-personal` / `oauth-business`), Gemini API Key (OS `safeStorage`-encrypted), and Vertex AI profiles with standby ACP pre-warming and live quota tracking.
- **Mobile Companion (`apps/mobile`) & Self-Hosted Relay (`apps/relay`)**: Control desktop sessions from Android/iOS or LAN WebUI, with optional zero-dependency self-hosted reverse WebSocket relay (Docker + Caddy auto-HTTPS) and neural TTS voice playback.

---

## Architecture

```mermaid
flowchart LR
    UI["Desktop UI (Electron + React 19)"] <--> Main["Electron Main Process"]
    Mobile["Mobile Companion (Capacitor Android/iOS)"] <-->|"LAN WebUI / Reverse Tunnel"| Relay["Self-Hosted Relay (apps/relay)"]
    Relay <--> Main
    Main <-->|"JSON-RPC over stdio"| Host["Rust Host Core (crates/host-core)<br/>SQLite · Git · WGC/DXGI/UIA"]
    Main <-->|"ACP stdio + Local HTTP MCP"| ACP["Antigravity ACP Runtime (agy acp)<br/>Isolated Multi-Profile"]
    Main <-->|"Loopback 127.0.0.1 CDP"| Chrome["External Chrome / Edge"]
```

---

## Monorepo Structure

| Path | Description |
| --- | --- |
| [`apps/desktop`](./apps/desktop) | Electron 45 + React 19 + Vite desktop client |
| [`apps/mobile`](./apps/mobile) | Capacitor Android & iOS companion remote app ([iOS Build Guide](./apps/mobile/IOS_BUILD.md)) |
| [`apps/relay`](./apps/relay) | Zero-dependency Node 22 self-hosted cloud relay ([Deployment Guide](./apps/relay/README.md)) |
| [`crates/host-core`](./crates/host-core) | Native Rust host core (SQLite, audit logs, workspace search, WGC/DXGI/UIA) |
| [`packages/antigravity-acp`](./packages/antigravity-acp) | ACP runtime driver, standby pre-warm pool, profile isolation & OAuth sync |
| [`packages/shared`](./packages/shared) | Shared TypeScript domain types, IPC & JSON-RPC contracts |

---

## Quick Start

### Prerequisites

- **Node.js** `>= 22.12.0`
- **pnpm** `>= 10.0.0`
- **Rust** stable toolchain (`cargo` & `rustc`)
- **Antigravity CLI (`agy`)** `>= 1.5.1` (recommended `>= 1.5.12`) available in `PATH`

### Run in Development

```bash
git clone https://github.com/onerentop/agy-desktop.git
cd agy-desktop
pnpm install

# Standard development mode (debug host-core)
pnpm run dev

# Recommended on Windows for fastest native WGC/DXGI capture (release host-core)
pnpm run dev:release
```

### Build & Package

```bash
# Typecheck all TypeScript packages
pnpm run typecheck

# Run unit tests (TypeScript + Rust)
pnpm run test
pnpm run test:host

# Lint & format check (Biome)
pnpm run lint

# Build Windows desktop installer / portable executable
pnpm run dist:desktop
```

---

## Security & Safety

AGY Desktop is designed with local-first, fail-closed security boundaries:
- **Computer Use** is disabled by default and requires explicit step/time-bounded user leases.
- **External CDP** binds strictly to `127.0.0.1` loopback and enforces `http://` / `https://` allowlists.
- Production Electron builds enable **Electron Fuses** (`runAsNode: false`, `enableCookieEncryption: true`, `onlyLoadAppFromAsar: true`).

For vulnerability reporting, see [SECURITY.md](./SECURITY.md).

---

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](./CONTRIBUTING.md) and our [Code of Conduct](./CODE_OF_CONDUCT.md) before opening a pull request.

See [CHANGELOG.md](./CHANGELOG.md) for release history.

---

## License & Disclaimer

Licensed under the [Apache License 2.0](./LICENSE). See [NOTICE](./NOTICE) for attribution details.

> AGY Desktop is an independent open-source project and is not affiliated with, endorsed by, or sponsored by Google LLC.
