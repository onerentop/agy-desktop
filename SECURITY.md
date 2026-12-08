# Security Policy

## Supported Versions

AGY Desktop is currently in active pre-1.0 development. Security fixes are applied to the latest `master` branch and published in upcoming releases.

| Version                   | Supported |
| ------------------------- | --------- |
| `master` / latest `0.1.x` | Yes       |
| Older snapshots           | No        |

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues.**

Instead, please report them privately via [GitHub Security Advisories](https://github.com/onerentop/agy-desktop/security/advisories/new) on this repository.

Please include as much of the following as possible:

- Affected component (`apps/desktop`, `crates/host-core`, `apps/mobile`, `apps/relay`, or `packages/antigravity-acp`)
- Steps to reproduce or a minimal proof of concept
- Potential security impact (e.g., privilege escalation, sandbox/allowlist bypass, credential leak)
- Suggested mitigation or patch, if available

We aim to acknowledge reports within **72 hours** and coordinate remediation before public disclosure.

## Built-in Security Boundaries

AGY Desktop enforces several defense-in-depth invariants that security reports may specifically target:

1. **Computer Use Safety Engine**:
   - Disabled by default; requires an explicit step- and TTL-limited lease grant.
   - Enforces a non-bypassable Rust hard process blacklist (credential managers, UAC prompts, password vaults) and Self-Target Guard.
   - Hardware emergency stop via `Ctrl+Shift+F12` (or `Alt+Shift+Escape`) and top-left screen corner `(0, 0)` abort.
2. **External Browser CDP Bridge**:
   - Connects strictly to `127.0.0.1` loopback debugging ports (`--remote-debugging-address=127.0.0.1`).
   - Enforces an `http://` / `https://` navigation allowlist (blocks `file://`, `chrome://`, `javascript:`).
   - Governed by the same Computer Use lease budget and user-controlled Settings toggle.
3. **Credential Isolation**:
   - Multi-profile storage isolates `GEMINI_HOME`, OAuth tokens, and OS `safeStorage`-encrypted API keys per profile.
   - Electron Fuses harden production builds (`runAsNode: false`, `enableCookieEncryption: true`, `onlyLoadAppFromAsar: true`).
4. **Self-Hosted Relay (`apps/relay`)**:
   - Designed for deployment behind TLS (Caddy/Nginx) with registration disabled by default (`RELAY_ALLOW_REGISTRATION=false`).
