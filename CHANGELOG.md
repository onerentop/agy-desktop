# Changelog

All notable changes to **AGY Desktop** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- **Remote Hindsight Long-Term Memory Engine (4-Tier Controls)**:
  - Added L0 global remote Hindsight configuration (`baseUrl`, encrypted Bearer API key in `SecretStore`, bank prefix, timeout & token budgets), L1 per-Bot isolated memory banks, L2 per-project opt-in memory switches with read-only default Bot preference sharing, and L3 per-session pause/incognito toggles.
  - Added prompt-cache-friendly two-tier injection (Tier 1 static Mental Models cached per `baseUrl::bankId` with knowledge-page hydration; Tier 2 per-turn multi-bank score-fused semantic recall).
  - Exposed dynamic session-scoped MCP memory tools (`memory_recall`, `memory_retain`, `memory_reflect`) across both Electron Desktop and standalone headless `agy-server` modes.
  - Migrated Rust `host-core` SQLite schema to v16–v17 to persist project/Bot long-term memory metadata (`long_term_memory_enabled`, `long_term_memory_bank_id`, `share_bot_memory`, `bot_id`, `memory_paused`), Bot-bound scheduled routines (`scheduled_tasks.bot_id`), and multi-Bot group chat memberships (`sessions.participant_bot_ids`).
- **Multi-Bot Persistent Assistant Spaces (Desktop & Mobile)**:
  - Added dedicated Bots workspaces with 5 upgraded structured bilingual persona templates (role protocol, natural long-term memory collaboration, anti-sycophancy/safety guardrails, aligned Hindsight `mission`, and auto-filled starter prompts), Hindsight Disposition presets/sliders (skepticism / literalism / empathy), and one-click Bank Mission & disposition sync.
  - Added zero-latency L1 automatic Bot prompt drafting (synthesizing tailored `systemPrompt`, Hindsight `mission`, 3 starter prompts, and recommended disposition as you type a Bot name/description, with dirty-state overwrite protection and save-time fallback) plus L2 one-click **AI Generate** (`longTermMemory:generateBotDraft`, reusing the ephemeral tool-free ACP runner with automatic L1 fallback) across Desktop and Mobile.
  - Added **Per-Bot Runtime, Security Boundaries & Offline L1 Pinned Notes**: each Bot can bind its own default ACP backend & model (`backendId`/`modelId`), user MCP server & Skill allowlists (`enabledMcpServers`/`enabledSkills`), hard permission ceiling (`maxPermissionMode`), workspace sandbox policy (`inherit` / `read-only` / `worktree`, with `read-only` strictly clamping permissions to `ask` even across subagents), independent built-in `agy-browser` MCP toggle (`allowBuiltinMcp`), and always-on offline L1 `pinnedNotes` across Desktop and Mobile editors.
  - Added **Bot Scheduled Routines, Heartbeat `NO_REPLY` Suppression & Proactive IM Push**: scheduled tasks can bind directly to a target Bot (`botId`) to inherit its persona, model, and Hindsight memory bank (`[Routine · <Bot>]`); routines follow the Heartbeat `NO_REPLY` / `HEARTBEAT_OK` silent protocol (suppressing no-op runs while dispatching actionable summaries to Desktop/Mobile notifications and active/default Feishu & Telegram chats); scheduled runs are gated from `auto-retain` by default (`retainScheduledTurns: false`) and tagged with structured provenance (`origin:owner_chat` / `group_relay` / `im_channel` / `scheduled_routine`); Desktop (`BotActivityInboxModal`) and Mobile (`BotInboxSheet`) aggregate Bot routines, one-click run/jump actions, quick mobile routine creation, and pending approval alerts.
  - Added **IM Channel Bot Routing (Feishu & Telegram)**: each channel supports configuring a default bound Bot (`defaultBotId`) plus in-chat `/bot list`, `/bot <name|id>`, and `/bot none` switching while sharing the Bot's Hindsight memory bank.
  - Added **Multi-Bot Group Chats & `@mention` Relay**: create multi-Bot rooms (2–5 Bots) on Desktop and Mobile, address `@all`/`@全体` or specific `@<Bot>` members via quick mention chips for sequential same-round relay replies (each speaker sees prior replies, reads/writes its own Hindsight bank, and renders a persisted speaker attribution badge on assistant bubbles).
  - Added **Portable Bot JSON & `SOUL.md` Import/Export with Static Risk Scanning**: export single Bots (`.agy-bot.json` / OpenClaw-compatible `SOUL.md`) or full Bot bundles with automatic stripping of local IDs, private Bank IDs, models, privilege overrides, and credentials; import JSON cards, bundles, or community `SOUL.md` files (with or without YAML frontmatter, auto-filling missing mission/starters via L1 drafting, enforcing a 256 KB limit, and running static security scans for prompt overrides, credential exfiltration, approval bypasses, webhook exfil commands, and boundary tag escapes) across Desktop and Mobile.
  - Added **Per-Bot Usage & Cost Attribution**: extended Rust `host-core` `stats.tokenUsage` with `byBot` aggregation (turns, tokens, estimated USD cost) and added a **Usage by Bot** breakdown card in Desktop Settings → Usage & Quota.
  - Added Bot identity empty-state cards on Desktop and Mobile with memory bank status, disposition badges, 1–6 customizable starter prompts (with role-tailored automatic fallback), and direct Memory Bank / Edit Persona actions.
  - Simplified pure-Bot composer bars on Desktop and Mobile by hiding irrelevant workspace-only controls by default while keeping on-demand mode & permission toggles accessible.
  - Added 3-tier conversation reset ("Reset / Clear Current Chat") that safely cancels active runs and archives old threads without deleting remote Hindsight memories.
- **Glass-Box Memory Attribution, One-Click L2 → L1 Pinning & Bank Health Monitoring**:
  - Persisted compact, sanitized `MemoryAttribution` metadata on assistant replies and rendered expandable attribution badges with one-click in-place memory invalidation on Desktop and Mobile.
  - Added one-click **Pin to L1** on project Hindsight L2 memory items and Reflect syntheses across Desktop and Mobile (with automatic title extraction, whitespace-normalized deduplication, and live L1 tab count badge).
  - Added remote Hindsight Bank health probing (`longTermMemory:getBankHealth`) backed by `/operations` backlog inspection and local retain-error tracking, surfacing extraction failure and pending-queue banners directly inside Desktop and Mobile Bank workbenches.
  - Added Hindsight Bank workbench on Desktop and Mobile for browsing, semantic recall, manual retain, single-item invalidation, agentic `reflect` with evidence citations, and mental model refresh, plus remote endpoint editing and overview status badges on Mobile.
- Complete open-source repository scaffolding (`README.md`, `README.zh-CN.md`, `LICENSE`, `NOTICE`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `CHANGELOG.md`).
- GitHub Actions CI workflow (`.github/workflows/ci.yml`), bilingual Issue/PR templates, and Dependabot configuration.
- External Chrome/Edge CDP direct bridge controls in Settings → Computer Use (enable toggle, port setting, live tab status, and one-click loopback browser launcher).
- Zero-image `uiSummaryAfter` option in `computer_batch` and high-resolution `1x2` / `2x2` Contact Sheet tiling.

### Security
- Hardened `longTermMemory:testConnection` and `HindsightClient`: enforced same-origin credential isolation (never forwarding `SecretStore` API keys to cross-origin overrides), restricted base URLs to `http://` / `https://`, disabled automatic HTTP redirects (`redirect: "error"`), blocked custom overrides from read-only remote HTTP clients, and suppressed raw non-2xx upstream response echoes.
- Mitigated OWASP ASI06 indirect prompt injection across Auto-Recall, Mental Models, MCP `memory_recall`, and MCP `memory_reflect` by stripping stray boundary tags, invisible/BiDi/ASCII control characters, and leaked secrets, wrapping outputs in `trust="data_only"` containers, and sanitizing/capping `retain` payloads (`content`, `context`, `tags`) and Bot persona headers.
- Enforced least-privilege per-Bot execution boundaries (`maxPermissionMode` runtime clamping, `read-only` sandbox mode, opt-out of built-in `agy-browser` MCP), stripped privilege fields on Bot JSON/`SOUL.md` import, and added static security risk scanning for imported community Bot definitions.

### Fixed
- Treated Hindsight lazy-create `404 Bank '...' not found` responses on read queries (`listMemories`, `recall`, `listMentalModels`, `getBankOperationsSummary`) as empty results instead of throwing RPC errors, while keeping generic 404 endpoint misconfigurations visible.
- Prevented silent cross-bank collisions for non-ASCII custom Bank IDs via deterministic FNV-1a hashing (`u-<8-hex>`) and eliminated duplicated `agy-bot-bot-xxxx` default Bank IDs for non-ASCII Bot names via shared `generateMemoryBotId` / `previewBotBankId` helpers (preserving backward compatibility for existing Bots), aligned `mentalModelCache` keys across `list`/`load`/`refresh`, isolated mental-model detail 5xx failures from the global circuit breaker, skipped `auto-retain` on archived sessions, and degraded deleted-Bot orphan sessions cleanly instead of writing to the default bank.
- Hardened Desktop & Mobile Bot modals and workbenches: prevented duplicate Bot creation after sync-before-save on Mobile, stopped disposition slider edits from clobbering unsaved drafts, switched Desktop recall search to explicit trigger with request-sequence race guards, prevented standby prewarm pool claims from dropping MCP memory tools, and re-hydrated static Bot/Mental Model context on ACP rebuild or persona edits.
- Deflaked the Windows PowerShell PTY terminal cursor test in `apps/server/test/mobile-remote-control.test.ts`.
- Eliminated 60fps Prism animation repaint storms (Composer `box-shadow`/`backdrop-filter` interlock, `PrismMascot` per-frame React state updates, and `PrismContextVial` SVG filter repaints) and static Computer Use edge overlay.
- Automatically synced isolated OAuth profile tokens after `agy acp --login` on Windows and pinned the Step 2/2 OAuth authorization code paste card with one-click clipboard submit.
- Removed duplicate left-edge conversation minimap rail in `ChatPane`, keeping the right-edge `SessionOutlineRail`.

## [0.1.0] - 2026-12-01

### Added
- **Desktop Client (`apps/desktop`)**: Electron 45 + React 19 + Tailwind CSS workspace with multi-session chat, streaming thinking process & auto-translation, inline HTML/SVG visual cards, built-in Preview browser, split chat view, Git diff/PR delivery panel, and multi-agent worker topology.
- **Rust Native Host Core (`crates/host-core`)**: Local SQLite persistence, workspace file search, audit logging, and native Windows Computer Use engine (WGC → DXGI → GDI capture waterfall, Windows UI Automation pointerless control tree, Set-of-Marks overlay, and event-driven `wait_for_settle`).
- **Antigravity ACP Bridge (`packages/antigravity-acp`)**: Isolated multi-profile runtime, standby ACP pre-warm pool, official quota inspection, and system keychain snapshot import.
- **Mobile Companion (`apps/mobile`) & Cloud Relay (`apps/relay`)**: Capacitor Android/iOS remote control app, LAN WebUI, neural TTS playback, and zero-dependency self-hosted reverse-tunnel relay server.
