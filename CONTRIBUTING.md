# Contributing to AGY Desktop

Thank you for your interest in contributing to **AGY Desktop**! Both English and Simplified Chinese issues/PRs are welcome.

---

## Prerequisites

- **Node.js** `>= 22.12.0`
- **pnpm** `>= 10.0.0` (`corepack enable` recommended)
- **Rust** stable toolchain (`rustup`, `cargo`, `clippy`) for `crates/host-core`
- **Antigravity CLI (`agy`)** `>= 1.5.1` (recommended `>= 1.5.12`) installed in `PATH` for live agent runtime testing

## Local Setup

```bash
git clone https://github.com/onerentop/agy-desktop.git
cd agy-desktop
pnpm install
pnpm run dev
```

For fast local Rust native screen capture (Windows WGC/DXGI/UIA), prefer release builds for `host-core`:

```bash
pnpm run dev:release
```

## Workspace Structure

```text
apps/
  desktop/          Electron + React 19 + Vite desktop client
  mobile/           Capacitor Android & iOS companion remote client
  relay/            Zero-dependency Node 22 self-hosted cloud relay server
crates/
  host-core/        Rust local host core (SQLite, JSON-RPC, WGC/DXGI/UIA)
packages/
  antigravity-acp/  ACP runtime bridge, profile isolation & auth manager
  shared/           Shared TypeScript domain models, IPC & RPC schemas
```

## Development Workflow

1. Create a topic branch from `master`:

   ```bash
   git checkout -b feat/your-feature-name
   ```
2. Keep changes focused, minimal, and consistent with existing architecture and naming.
3. Follow [Conventional Commits](https://www.conventionalcommits.org/) for commit messages, e.g.:
   - `feat(desktop): add CDP port toggle in Computer Use settings`
   - `fix(acp): sync isolated OAuth token after login`
   - `perf(desktop): replace 60fps box-shadow pulse with composited opacity`
   - `docs(readme): add architecture diagram`

## Verification Checklist (Before Opening a PR)

Run the relevant checks locally before submitting:

```bash
# 1. Lint & format check (Biome)
pnpm run lint

# 2. TypeScript typecheck across all packages
pnpm run typecheck

# 3. JavaScript/TypeScript unit tests
pnpm run test

# 4. Rust host-core tests & lints (if crates/host-core changed)
pnpm run test:host
pnpm run clippy:host

# 5. Desktop production bundle check
pnpm --filter @agy-desktop/desktop build
```

## Security & Privacy Rules

- Never commit real API keys, OAuth tokens, `.env` files, SQLite databases, or private hostnames.
- Computer Use and CDP changes must preserve existing lease budgets, process blacklists, loopback-only bindings, and fail-closed checks.
- Report security vulnerabilities privately via [SECURITY.md](./SECURITY.md) rather than public issues.

## License

By contributing to AGY Desktop, you agree that your contributions will be licensed under the [Apache License 2.0](./LICENSE).
