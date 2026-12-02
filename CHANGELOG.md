# Changelog

All notable changes to **AGY Desktop** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- Complete open-source repository scaffolding (`README.md`, `README.zh-CN.md`, `LICENSE`, `NOTICE`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `CHANGELOG.md`).
- GitHub Actions CI workflow (`.github/workflows/ci.yml`), bilingual Issue/PR templates, and Dependabot configuration.
- External Chrome/Edge CDP direct bridge controls in Settings → Computer Use (enable toggle, port setting, live tab status, and one-click loopback browser launcher).
- Zero-image `uiSummaryAfter` option in `computer_batch` and high-resolution `1x2` / `2x2` Contact Sheet tiling.

### Fixed
- Eliminated 60fps Prism animation repaint storms (Composer `box-shadow`/`backdrop-filter` interlock, `PrismMascot` per-frame React state updates, and `PrismContextVial` SVG filter repaints) and static Computer Use edge overlay.
- Automatically synced isolated OAuth profile tokens after `agy acp --login` on Windows and pinned the Step 2/2 OAuth authorization code paste card with one-click clipboard submit.
- Removed duplicate left-edge conversation minimap rail in `ChatPane`, keeping the right-edge `SessionOutlineRail`.

## [0.1.0] - 2026-12-01

### Added
- **Desktop Client (`apps/desktop`)**: Electron 45 + React 19 + Tailwind CSS workspace with multi-session chat, streaming thinking process & auto-translation, inline HTML/SVG visual cards, built-in Preview browser, split chat view, Git diff/PR delivery panel, and multi-agent worker topology.
- **Rust Native Host Core (`crates/host-core`)**: Local SQLite persistence, workspace file search, audit logging, and native Windows Computer Use engine (WGC → DXGI → GDI capture waterfall, Windows UI Automation pointerless control tree, Set-of-Marks overlay, and event-driven `wait_for_settle`).
- **Antigravity ACP Bridge (`packages/antigravity-acp`)**: Isolated multi-profile runtime, standby ACP pre-warm pool, official quota inspection, and system keychain snapshot import.
- **Mobile Companion (`apps/mobile`) & Cloud Relay (`apps/relay`)**: Capacitor Android/iOS remote control app, LAN WebUI, neural TTS playback, and zero-dependency self-hosted reverse-tunnel relay server.
