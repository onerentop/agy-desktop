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

- **Multi-Session AI Coding Workspace**: Streaming chat with live thinking translation, inline **Turn Edit Summary Cards** (expandable file list, inline per-file diff, and single-turn rollback), **Diff inline code comments** (per-line Unified/Split review notes with one-click structured Markdown dispatch back to the Agent), **Sidebar status overview** (`List` / `Overview` / `Pending` triage groups), **Multi-Pane Live Conversation Board** (2–6 columns, up to 12 concurrent sessions side-by-side with independent drafts, compact font scaling, and attention jump), **native cross-platform Rust PTY terminal** (`portable-pty` ConPTY/openpty with live `ResizeObserver` syncing and optional OS-level command sandboxing), inline interactive HTML/SVG visual cards, Mermaid & KaTeX rendering, built-in side-by-side Preview browser, split chat panes, **GitHub Releases Desktop Auto-Updater**, and Git diff/PR delivery tools.
- **Remote Hindsight Long-Term Memory & Multi-Bot Persistent Assistants**:
  - **4-Tier Memory Controls & Full Mental Models Lifecycle**: L0 global self-hosted Hindsight endpoint (`SecretStore`-encrypted Bearer token), L1 per-Bot isolated memory banks, L2 per-project opt-in switches with optional read-only default Bot preference sharing, and L3 per-session pause/incognito mode; create, initialize recommended presets, configure `delta`/`full` auto-refresh policies, delete, or promote Reflect answers into standing Mental Models directly from Desktop and Mobile.
  - **Prompt-Cache-Friendly Two-Tier Injection & Dynamic MCP Tools**: Caches static Mental Models on turn 1 (`baseUrl::bankId`), fuses per-turn multi-bank semantic recall into the user turn prefix, and dynamically exposes `memory_recall`, `memory_retain`, and `memory_reflect` MCP tools in both Electron Desktop and standalone headless `agy-server` modes.
  - **Multi-Bot Workspaces, Security Boundaries & Glass-Box Attribution**: Includes 5 structured bilingual persona templates (with auto-filled starter prompts), instant L1 auto-filled prompts + one-click **AI Generate** when creating custom Bots, per-Bot ACP backend/model, MCP/Skill allowlists, hard permission ceilings (`maxPermissionMode`), workspace sandbox policies (`read-only` / `worktree`), independent built-in `agy-browser` isolation, always-on offline L1 `pinnedNotes`, Hindsight Disposition presets/sliders, one-click **L2 → L1 memory pinning**, remote Bank extraction failure/backlog health banners, per-Bot token/cost attribution, and expandable chat bubble attribution badges across Desktop and Mobile.
  - **Proactive Bot Routines, Heartbeat `NO_REPLY`, IM Channels, Multi-Bot Group Rooms & `SOUL.md` Portability**: Bind scheduled Cron/daily routines directly to any Bot with default scheduled-memory gating (`retainScheduledTurns: false`), Heartbeat `NO_REPLY` silent suppression, proactive Desktop/Mobile notifications & persisted Feishu/Telegram push alerts, and a unified Activity Inbox; route Feishu & Telegram chats to a default Bot (with live `/bot` switching); spin up multi-Bot group chat rooms supporting `@all` / `@Bot` targeting and 4 switchable discussion modes (`relay`, `parallel` blind answers, `independent_review` blind-then-reveal cross-critique, and 1–5 round `roundtable`) across Desktop and Mobile; and import/export sanitized Bot JSON cards/bundles or OpenClaw-compatible `SOUL.md` files (with bidirectional `## Pinned Notes` and static security risk scanning) across Desktop and Mobile.
  - **Hybrid RRF Local Knowledge Bases, Bot-to-Bot Delegation (`ask_bot`), Bi-Directional Google A2A, Skill Distillation & Event Triggers**: Mount local document folders/files (`.md`/`.txt`/`.pdf`/`.json`/`.csv`/`.yaml`/`.html`) per Bot with **Hybrid RRF (lexical + semantic cosine) retrieval**, on-demand turn injection, and `bot_knowledge_search` MCP; let Bots consult peer specialists via `list_available_bots` & `ask_bot` (with depth caps and monotonic permission clamping), publish sanitized Google A2A discovery endpoints (`/.well-known/agent-card.json` & `/.well-known/agent-cards.json`), and **discover & delegate to remote A2A agents** (`a2a_discover` / `a2a_delegate` MCP + Settings registry); distill any session into `~/.agents/skills/<slug>/SKILL.md` from Desktop or Mobile; and trigger Bots from external HTTP webhooks (`POST /api/webhooks/bot/:triggerId`) or local file-change watchers.
- **Fleet Swarm Orchestration, Visual Workflows & OS Resource Governor**:
  - Built-in specialist subagents (`explorer`, `fixer`, `debugger`, `code-reviewer`, `ui-designer`, `test-runner`) with live worker topology graphs, DAG shared task board (`blockedBy` auto-unlock + `notify_when_idle` fan-in), and parallel task delegation.
  - **Runtime Governance & Zero-Friction Concurrency**: 3-tier global scheduler (`saver` / `balanced` / `max`) with priority queuing and deadlock-free `borrowSlot`, adaptive isolation (sole writers run in-place; concurrent writers auto-upgrade to isolated Git Worktrees with fast CoW/Junction dependency cloning), 60-minute Prompt-Cache warm worker reuse pool, passive write-conflict arbitration with automatic `steer` yielding, difficulty-based auto model routing across both subagents and main turns, and non-blocking `background` clones.
  - **OS Memory-Pressure Governor, Swarm Shared Board MCP, Workflow Canvas v2 & Cross-Device Fleet Board**: 5-second native Rust RAM/CPU monitoring with lossless idle eviction and process-tree freeze/thaw (`NtSuspendProcess` / `SIGSTOP`), AI self-regulation MCP tools (`fleet_status`, `fleet_pause_agent`, `fleet_resume_agent`, `swarm_board_list`, `swarm_board_post`), a project-scoped **Swarm Shared Message Board** (`brief`/`handoff`/`review`/`question`/`decision` with mutual-review round caps and 3-hop loop guards), a **Visual Multi-Session Workflow Canvas** (50%–150% zoom/pan, conditional `on_success`/`on_failure`/`always` edges, automatic node retries, and step-by-step execution timeline playback), 1.5s coalesced notifications for external terminal/IDE CLI completions, a permanent Titlebar load pill, a 4-column Desktop **Fleet** board, and synced remote Fleet controls on Mobile.
- **MCP 2026 Protocol Extensions, Enterprise Guardrails & OTel GenAI Observability**:
  - **MCP 2026 Ready**: Remote **OAuth 2.1 (PKCE S256)** discovery & token lifecycle in `SecretStore`, interactive **MCP Elicitation** (Form JSON Schema & HTTPS-only URL modal), and opt-in rate-limited **MCP Sampling**.
  - **FinOps & Observability**: Pre-turn **LLM Cost & Auto-Step Circuit Breakers** (daily/session/per-Bot USD budgets and auto-run step caps) plus zero-dependency **OpenTelemetry GenAI (OTLP/HTTP JSON)** trace export with cross-subagent trace propagation and privacy-first default prompt redaction.
- **Native Rust Host Core (`crates/host-core`)**: Local SQLite persistence, **native cross-platform `portable-pty` PTY engine**, fast workspace indexing, audit trail logging, OS resource/process-tree governor primitives, and OS-native automation primitives.
- **Guarded Computer Use Engine & External Chrome CDP**:
  - Windows native **WGC → DXGI → GDI** capture waterfall (~20–30ms hot captures), pointerless **Windows UI Automation (UIA)** control tree inspection/invocation, Set-of-Marks (SoM) overlays, event-driven `wait_for_settle`, high-resolution `1x2`/`2x2` Contact Sheets, and zero-image `uiSummaryAfter` batching.
  - Built-in **External Browser CDP Direct Bridge** (Settings → Computer Use) with toggle, port configuration, live tab discovery, and one-click loopback Chrome/Edge launcher.
  - Strict safety invariants: step & TTL lease grants, non-bypassable Rust hard process blacklist, Self-Target Guard, and instant emergency stop (`Ctrl+Shift+F12` or top-left screen corner `(0, 0)`).
- **Isolated Multi-Profile Auth, Quota Dashboard & `models.dev` Pricing Sync**: Manage multiple isolated Google OAuth (`oauth-personal` / `oauth-business`), Gemini API Key (OS `safeStorage`-encrypted), and Vertex AI profiles with standby ACP pre-warming, live quota tracking, and automatic/on-demand public model pricing sync from `models.dev`.
- **Mobile Companion (`apps/mobile`) & Self-Hosted Relay (`apps/relay`)**: Control desktop sessions from Android/iOS or LAN WebUI — including lazy-loaded remote **Review Queue**, **Routines & Event Triggers**, **Subagents & Worktrees**, and **MCP Server** drawers — with optional zero-dependency self-hosted reverse WebSocket relay (Docker + Caddy auto-HTTPS), **Privacy Silent Push Mode** (zero-context alerts via Bark, Webhook, or self-hosted `ntfy`), and neural TTS voice playback.

---

## Architecture

```mermaid
flowchart LR
    UI["Desktop / Web UI (apps/web + apps/desktop)"] <--> Server["Control-Plane Server (apps/server)"]
    Mobile["Mobile Companion (Capacitor Android/iOS)"] <-->|"LAN WebUI / Reverse Tunnel"| Relay["Self-Hosted Relay (apps/relay)"]
    Relay <--> Server
    Server <-->|"JSON-RPC over stdio"| Host["Rust Host Core (crates/host-core)<br/>SQLite v17 · PTY · Git · WGC/DXGI/UIA"]
    Server <-->|"ACP stdio + Local HTTP MCP"| ACP["Antigravity ACP Runtime (agy acp)<br/>Isolated Multi-Profile"]
    Server <-->|"REST (Optional, Opt-In)"| Hindsight["Self-Hosted Hindsight<br/>Bot & Project Memory Banks"]
    Server <-->|"Loopback 127.0.0.1 CDP"| Chrome["External Chrome / Edge"]
```

---

## Monorepo Structure

| Path                                                     | Description                                                                                    |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| [`apps/desktop`](./apps/desktop)                         | Electron 45 desktop shell assembling `@agy-desktop/server` and `@agy-desktop/web`              |
| [`apps/server`](./apps/server)                           | Standalone Node 22 control-plane server (`agy-server` CLI, ACP bridge, Hindsight memory & MCP) |
| [`apps/web`](./apps/web)                                 | React 19 + Vite + Tailwind v4 web thin client (shared by Desktop and LAN WebUI)                |
| [`apps/mobile`](./apps/mobile)                           | Capacitor Android & iOS companion remote app ([iOS Build Guide](./apps/mobile/IOS_BUILD.md))   |
| [`apps/relay`](./apps/relay)                             | Zero-dependency Node 22 self-hosted cloud relay ([Deployment Guide](./apps/relay/README.md))   |
| [`crates/host-core`](./crates/host-core)                 | Native Rust host core (SQLite v17, audit logs, workspace search, WGC/DXGI/UIA)                 |
| [`packages/antigravity-acp`](./packages/antigravity-acp) | ACP runtime driver, standby pre-warm pool, profile isolation & OAuth sync                      |
| [`packages/client-runtime`](./packages/client-runtime)   | Cross-platform HTTP+SSE transport and unified Control-Plane RPC runtime                        |
| [`packages/shared`](./packages/shared)                   | Shared TypeScript domain types, Zod v4 schemas, IPC & JSON-RPC contracts                       |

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
- **Long-Term Memory (Hindsight) & Bots** are opt-in by default, encrypt Bearer API keys and per-trigger webhook secrets via OS `SecretStore`, prevent cross-origin credential forwarding and 3xx SSRF redirects, gate scheduled runs from polluting memory by default, enforce per-Bot permission ceilings (`maxPermissionMode` / `read-only` & `worktree` sandboxes / optional built-in MCP isolation) and monotonic permission clamping on `ask_bot` delegation, verify `POST /api/webhooks/bot/:triggerId` fail-closed via constant-time secret/HMAC-SHA256 checks (64 KB cap), publish strictly sanitized A2A Agent Cards, run static prompt-injection risk scans on imported `SOUL.md`/JSON Bots, and sanitize injected/retained memory, knowledge excerpts, and distilled `SKILL.md` outputs against OWASP ASI06 prompt-injection and secret leakage.
- **OS-Level Command Sandbox & Financial Circuit Breakers**: Optional `auto` / fail-closed `strict` command sandboxing wraps shell execution via macOS Seatbelt (`sandbox-exec`), Linux `bwrap`, minimal-privilege `docker`, or credential-scrubbed `restricted-env`; pre-turn cost & step guardrails enforce daily, per-session, and per-Bot USD limits against unbounded agent loops (OWASP ASI05 / LLM06).
- **External-Content Taint Guard & Outbound Secret Redaction**: Turns reading untrusted web, MCP, knowledge, or webhook payloads automatically downgrade `accept-edits`/`auto` command execution to interactive confirmation; outbound prompts automatically redact built-in and user-registered `SecretStore` secrets (via placeholders or format-preserving fake keys, skipping local models by default) and transparently rehydrate replies locally.
- **Fleet Process, Worktree & Shell Hardening**: External CLI cleanup uses single-handle PID + image-name verification (and command-line verification for script runtimes) to eliminate TOCTOU/PID-reuse risks; `worktree::cleanup` restricts deletion strictly to managed non-main worktrees and detaches dependency junctions/symlinks first; `workspace::list_tree` blocks symlink escapes; Git refs reject `-` option injection; Electron preload `subscribe` enforces a strict 11-channel allowlist; and managed HTML preview artifacts are isolated per ID.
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
