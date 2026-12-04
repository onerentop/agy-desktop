export const REMOTE_SPA_STYLES_BASE = `  :root,
  [data-theme="light"] {
    color-scheme: light;
    --bg: #f6f7f9;
    --surface: #ffffff;
    --subtle: #f1f3f6;
    --elevated: #ffffff;
    --active: #e8ecf2;
    --code-bg: #f8fafc;
    --glass: rgba(246, 247, 249, 0.88);
    --glass-nav: rgba(255, 255, 255, 0.94);
    --scrim: rgba(15, 23, 42, 0.34);
    --border: rgba(15, 23, 42, 0.08);
    --border-strong: rgba(15, 23, 42, 0.16);
    --border-accent: rgba(37, 99, 235, 0.34);
    --fg: #111827;
    --fg-sec: #4b5563;
    --muted: #6b7280;
    --accent: #2563eb;
    --accent-fg: #ffffff;
    --accent-soft: #eff6ff;
    --accent-text: #1e40af;
    --user-bg: #111827;
    --user-fg: #ffffff;
    --thought-bg: #eff6ff;
    --thought-fg: #1e3a8a;
    --thought-body-bg: rgba(255, 255, 255, 0.72);
    --ok: #16a34a;
    --ok-fg: #15803d;
    --ok-soft: rgba(22, 163, 74, 0.1);
    --ok-border: rgba(22, 163, 74, 0.24);
    --warn: #d97706;
    --warn-fg: #b45309;
    --warn-soft: rgba(217, 119, 6, 0.11);
    --warn-border: rgba(217, 119, 6, 0.28);
    --danger: #dc2626;
    --danger-fg: #b91c1c;
    --danger-soft: rgba(220, 38, 38, 0.08);
    --danger-border: rgba(220, 38, 38, 0.24);
    --diff-add-bg: rgba(22, 163, 74, 0.1);
    --diff-add-fg: #15803d;
    --diff-del-bg: rgba(220, 38, 38, 0.08);
    --diff-del-fg: #b91c1c;
    --diff-hunk-bg: #eff6ff;
    --diff-hunk-fg: #1d4ed8;
    --shadow-card: 0 2px 10px rgba(15, 23, 42, 0.045), 0 1px 2px rgba(15, 23, 42, 0.03);
    --shadow-float: 0 6px 22px rgba(15, 23, 42, 0.08), 0 1px 3px rgba(15, 23, 42, 0.04);
    --shadow-cta: 0 6px 18px rgba(37, 99, 235, 0.24);
    --shadow-user: 0 4px 12px rgba(17, 24, 39, 0.13);
  }
  [data-theme="dark"] {
    color-scheme: dark;
    --bg: #0f141c;
    --surface: #171e29;
    --subtle: #141a24;
    --elevated: #1d2634;
    --active: #263244;
    --code-bg: #0c1017;
    --glass: rgba(15, 20, 28, 0.88);
    --glass-nav: rgba(18, 24, 34, 0.94);
    --scrim: rgba(4, 7, 13, 0.68);
    --border: rgba(255, 255, 255, 0.08);
    --border-strong: rgba(255, 255, 255, 0.16);
    --border-accent: rgba(96, 165, 250, 0.42);
    --fg: #f1f5f9;
    --fg-sec: #94a3b8;
    --muted: #64748b;
    --accent: #2563eb;
    --accent-fg: #ffffff;
    --accent-soft: rgba(59, 130, 246, 0.16);
    --accent-text: #93c5fd;
    --user-bg: #2563eb;
    --user-fg: #ffffff;
    --thought-bg: rgba(59, 130, 246, 0.12);
    --thought-fg: #dbeafe;
    --thought-body-bg: rgba(12, 16, 23, 0.52);
    --ok: #34d399;
    --ok-fg: #6ee7b7;
    --ok-soft: rgba(52, 211, 153, 0.14);
    --ok-border: rgba(52, 211, 153, 0.3);
    --warn: #fbbf24;
    --warn-fg: #fcd34d;
    --warn-soft: rgba(251, 191, 36, 0.14);
    --warn-border: rgba(251, 191, 36, 0.3);
    --danger: #f87171;
    --danger-fg: #fca5a5;
    --danger-soft: rgba(248, 113, 113, 0.13);
    --danger-border: rgba(248, 113, 113, 0.34);
    --diff-add-bg: rgba(52, 211, 153, 0.13);
    --diff-add-fg: #6ee7b7;
    --diff-del-bg: rgba(248, 113, 113, 0.13);
    --diff-del-fg: #fca5a5;
    --diff-hunk-bg: rgba(59, 130, 246, 0.14);
    --diff-hunk-fg: #93c5fd;
    --shadow-card: 0 2px 10px rgba(0, 0, 0, 0.24);
    --shadow-float: 0 8px 26px rgba(0, 0, 0, 0.42);
    --shadow-cta: 0 6px 18px rgba(37, 99, 235, 0.32);
    --shadow-user: 0 4px 14px rgba(37, 99, 235, 0.28);
  }
  :root[data-palette="porcelain-air"] {
    --bg: #fbfbfd;
    --surface: #ffffff;
    --subtle: #f3f4f6;
    --elevated: #ffffff;
    --active: #e9eaee;
    --code-bg: #f6f7f9;
    --glass: rgba(251, 251, 253, 0.86);
    --glass-nav: rgba(255, 255, 255, 0.92);
    --border: rgba(24, 24, 27, 0.065);
    --border-strong: rgba(24, 24, 27, 0.14);
    --border-accent: rgba(37, 99, 235, 0.3);
    --fg: #18181b;
    --fg-sec: #52525b;
    --muted: #63636b;
    --accent: #2563eb;
    --accent-fg: #ffffff;
    --accent-soft: rgba(37, 99, 235, 0.08);
    --accent-text: #1e40af;
    --user-bg: #eff0f3;
    --user-fg: #18181b;
    --thought-bg: #f6f8fc;
    --thought-fg: #1e3a8a;
    --thought-body-bg: rgba(255, 255, 255, 0.78);
  }
  :root[data-theme="dark"][data-palette="porcelain-air"] {
    --bg: #131316;
    --surface: #1b1b1f;
    --subtle: #18181c;
    --elevated: #232329;
    --active: #27272e;
    --code-bg: #0f0f12;
    --glass: rgba(19, 19, 22, 0.86);
    --glass-nav: rgba(24, 24, 28, 0.92);
    --border: rgba(255, 255, 255, 0.075);
    --border-strong: rgba(255, 255, 255, 0.14);
    --border-accent: rgba(96, 165, 250, 0.36);
    --fg: #f4f4f6;
    --fg-sec: #a6a6b0;
    --muted: #93939e;
    --accent: #3b82f6;
    --accent-fg: #ffffff;
    --accent-soft: rgba(59, 130, 246, 0.14);
    --accent-text: #93c5fd;
    --user-bg: #25252b;
    --user-fg: #f4f4f6;
    --thought-bg: rgba(59, 130, 246, 0.1);
    --thought-fg: #dbeafe;
    --thought-body-bg: rgba(15, 15, 18, 0.56);
  }
  :root[data-palette="linen-ecru"] {
    --bg: #f8f6f2;
    --surface: #fffefc;
    --subtle: #f0ede6;
    --elevated: #fffefc;
    --active: #e6e1d7;
    --code-bg: #f5f2eb;
    --glass: rgba(248, 246, 242, 0.88);
    --glass-nav: rgba(255, 254, 252, 0.93);
    --border: rgba(34, 31, 27, 0.075);
    --border-strong: rgba(34, 31, 27, 0.15);
    --border-accent: rgba(184, 93, 59, 0.34);
    --fg: #221f1b;
    --fg-sec: #575149;
    --muted: #665f56;
    --accent: #b85d3b;
    --accent-fg: #ffffff;
    --accent-soft: rgba(184, 93, 59, 0.1);
    --accent-text: #8c4126;
    --user-bg: #ece8df;
    --user-fg: #221f1b;
    --thought-bg: #f6efe9;
    --thought-fg: #6b311c;
    --thought-body-bg: rgba(255, 254, 252, 0.78);
  }
  :root[data-theme="dark"][data-palette="linen-ecru"] {
    --bg: #151412;
    --surface: #1e1c19;
    --subtle: #1b1916;
    --elevated: #262320;
    --active: #2c2824;
    --code-bg: #11100e;
    --glass: rgba(21, 20, 18, 0.88);
    --glass-nav: rgba(30, 28, 25, 0.93);
    --border: rgba(239, 236, 230, 0.08);
    --border-strong: rgba(239, 236, 230, 0.15);
    --border-accent: rgba(217, 119, 87, 0.4);
    --fg: #efece6;
    --fg-sec: #b0a89d;
    --muted: #9c9489;
    --accent: #c96442;
    --accent-fg: #ffffff;
    --accent-soft: rgba(217, 119, 87, 0.15);
    --accent-text: #f3b099;
    --user-bg: #292622;
    --user-fg: #efece6;
    --thought-bg: rgba(217, 119, 87, 0.11);
    --thought-fg: #f6d5c9;
    --thought-body-bg: rgba(17, 16, 14, 0.56);
  }
  :root[data-palette="celadon-sage"] {
    --bg: #f6f8f7;
    --surface: #ffffff;
    --subtle: #edf1ef;
    --elevated: #ffffff;
    --active: #e2e9e5;
    --code-bg: #f2f5f3;
    --glass: rgba(246, 248, 247, 0.88);
    --glass-nav: rgba(255, 255, 255, 0.93);
    --border: rgba(22, 32, 28, 0.075);
    --border-strong: rgba(22, 32, 28, 0.145);
    --border-accent: rgba(47, 122, 98, 0.34);
    --fg: #16201c;
    --fg-sec: #465650;
    --muted: #55665f;
    --accent: #2f7a62;
    --accent-fg: #ffffff;
    --accent-soft: rgba(47, 122, 98, 0.1);
    --accent-text: #1b4d3d;
    --user-bg: #e7ece9;
    --user-fg: #16201c;
    --thought-bg: #eef5f2;
    --thought-fg: #184234;
    --thought-body-bg: rgba(255, 255, 255, 0.78);
  }
  :root[data-theme="dark"][data-palette="celadon-sage"] {
    --bg: #111614;
    --surface: #18201d;
    --subtle: #151c19;
    --elevated: #202a26;
    --active: #24302b;
    --code-bg: #0d1210;
    --glass: rgba(17, 22, 20, 0.88);
    --glass-nav: rgba(24, 32, 29, 0.93);
    --border: rgba(236, 242, 239, 0.08);
    --border-strong: rgba(236, 242, 239, 0.15);
    --border-accent: rgba(82, 183, 149, 0.38);
    --fg: #ecf2ef;
    --fg-sec: #a2b6ae;
    --muted: #8ea39b;
    --accent: #2f7a62;
    --accent-fg: #ffffff;
    --accent-soft: rgba(82, 183, 149, 0.14);
    --accent-text: #86dec0;
    --user-bg: #222d29;
    --user-fg: #ecf2ef;
    --thought-bg: rgba(82, 183, 149, 0.11);
    --thought-fg: #cdeee2;
    --thought-body-bg: rgba(13, 18, 16, 0.56);
  }
  :root[data-palette="titanium-slate"] {
    --bg: #f7f8fa;
    --surface: #ffffff;
    --subtle: #eef0f4;
    --elevated: #ffffff;
    --active: #e3e6ed;
    --code-bg: #f3f5f8;
    --glass: rgba(247, 248, 250, 0.88);
    --glass-nav: rgba(255, 255, 255, 0.93);
    --border: rgba(17, 19, 24, 0.075);
    --border-strong: rgba(17, 19, 24, 0.145);
    --border-accent: rgba(79, 91, 213, 0.34);
    --fg: #111318;
    --fg-sec: #474e5e;
    --muted: #586073;
    --accent: #4f5bd5;
    --accent-fg: #ffffff;
    --accent-soft: rgba(79, 91, 213, 0.09);
    --accent-text: #3730a3;
    --user-bg: #e9ecf2;
    --user-fg: #111318;
    --thought-bg: #f1f3fb;
    --thought-fg: #2b337d;
    --thought-body-bg: rgba(255, 255, 255, 0.78);
  }
  :root[data-theme="dark"][data-palette="titanium-slate"] {
    --bg: #111318;
    --surface: #181b22;
    --subtle: #15181f;
    --elevated: #20242e;
    --active: #252a35;
    --code-bg: #0e1015;
    --glass: rgba(17, 19, 24, 0.88);
    --glass-nav: rgba(24, 27, 34, 0.93);
    --border: rgba(238, 240, 246, 0.08);
    --border-strong: rgba(238, 240, 246, 0.15);
    --border-accent: rgba(129, 140, 248, 0.4);
    --fg: #eef0f6;
    --fg-sec: #a5adbf;
    --muted: #9098ad;
    --accent: #4f5bd5;
    --accent-fg: #ffffff;
    --accent-soft: rgba(129, 140, 248, 0.15);
    --accent-text: #c7d2fe;
    --user-bg: #232833;
    --user-fg: #eef0f6;
    --thought-bg: rgba(129, 140, 248, 0.11);
    --thought-fg: #dde2ff;
    --thought-body-bg: rgba(14, 16, 21, 0.56);
  }
  * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  html, body {
    margin: 0;
    padding: 0;
    height: 100%;
    height: 100dvh;
    background: var(--bg);
    color: var(--fg);
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
    -webkit-font-smoothing: antialiased;
    overflow: hidden;
  }
  #root {
    height: 100%;
    height: 100dvh;
    display: flex;
    flex-direction: column;
  }
  button {
    font: inherit;
    color: var(--fg);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 11px;
    min-height: 40px;
    padding: 8px 14px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    box-shadow: var(--shadow-card);
    transition: background 0.15s ease, opacity 0.15s ease, transform 0.12s ease;
  }
  button:active { opacity: 0.84; transform: scale(0.985); }
  button:disabled { opacity: 0.55; cursor: not-allowed; box-shadow: none; transform: none; }
  button.primary {
    background: var(--accent);
    color: var(--accent-fg);
    border-color: var(--accent);
    font-weight: 600;
    box-shadow: var(--shadow-cta);
  }
  button.danger {
    background: var(--danger-soft);
    color: var(--danger-fg);
    border-color: var(--danger-border);
    font-weight: 600;
    box-shadow: none;
  }
  button.warn {
    background: var(--warn-soft);
    color: var(--warn-fg);
    border-color: var(--warn-border);
    font-weight: 600;
    box-shadow: none;
  }
  button.ghost {
    background: transparent;
    border-color: transparent;
    box-shadow: none;
    padding: 6px 10px;
  }
  button.icon-pill {
    width: 36px;
    min-width: 36px;
    height: 36px;
    min-height: 36px;
    padding: 0;
    border-radius: 11px;
    background: var(--surface);
    border: 1px solid var(--border);
    color: var(--fg-sec);
    box-shadow: var(--shadow-card);
  }
  button.compact {
    min-height: 34px;
    padding: 5px 11px;
    font-size: 12px;
    font-weight: 600;
    border-radius: 10px;
  }
  input, textarea, select {
    width: 100%;
    background: var(--subtle);
    color: var(--fg);
    border: 1px solid var(--border-strong);
    border-radius: 12px;
    padding: 10px 12px;
    font-size: 14.5px;
    font-family: inherit;
    outline: none;
    transition: border-color 0.15s ease, background 0.15s ease;
  }
  input:focus, textarea:focus, select:focus {
    border-color: var(--accent);
    background: var(--surface);
  }
  input::placeholder, textarea::placeholder { color: var(--muted); }
  .hidden { display: none !important; }
  .dot {
    width: 7.5px;
    height: 7.5px;
    border-radius: 999px;
    display: inline-block;
    flex-shrink: 0;
  }
  .dot.ok { background: var(--ok); box-shadow: 0 0 0 3px var(--ok-soft); }
  .dot.warn { background: var(--warn); }
  .dot.err { background: var(--danger); }
  .dot.pulse { animation: agyPulse 1.4s ease-in-out infinite; }
  @keyframes agyPulse {
    0%, 100% { opacity: 1; transform: scale(1); }
    50% { opacity: 0.42; transform: scale(0.84); }
  }
  .badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 18px;
    height: 18px;
    padding: 0 5px;
    border-radius: 999px;
    font-size: 10.5px;
    font-weight: 700;
    background: var(--accent);
    color: #ffffff;
  }
  .badge.muted {
    background: var(--accent-soft);
    color: var(--accent-text);
    border: 1px solid var(--border-accent);
    font-weight: 600;
  }

  /* Pair Screen */
  .pair-screen {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px;
    padding-top: max(20px, env(safe-area-inset-top));
    padding-bottom: max(20px, env(safe-area-inset-bottom));
    background: var(--bg);
  }
  .pair-wrap {
    width: 100%;
    max-width: 396px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 18px;
  }
  .pair-brand {
    text-align: center;
    display: flex;
    flex-direction: column;
    align-items: center;
  }
  .pair-logo {
    width: 56px;
    height: 56px;
    border-radius: 18px;
    background: var(--accent);
    color: #ffffff;
    font-size: 22px;
    font-weight: 750;
    display: grid;
    place-items: center;
    box-shadow: var(--shadow-cta);
    margin-bottom: 12px;
  }
  .pair-brand h1 { margin: 0; font-size: 20px; font-weight: 700; letter-spacing: -0.02em; }
  .pair-brand p { margin: 6px 0 0; font-size: 13px; color: var(--muted); line-height: 1.5; }
  .pair-card {
    width: 100%;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 20px;
    padding: 20px;
    box-shadow: var(--shadow-card);
  }
  .pair-code-input {
    text-align: center;
    letter-spacing: 0.35em;
    font-size: 22px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-weight: 700;
  }
  .err { color: var(--danger-fg); font-size: 12.5px; margin-top: 10px; min-height: 18px; text-align: center; }

  /* App Shell */
  .app-shell {
    flex: 1;
    display: flex;
    min-height: 0;
    position: relative;
    background: var(--bg);
  }
  .drawer-backdrop {
    position: fixed;
    inset: 0;
    background: var(--scrim);
    backdrop-filter: blur(3px);
    -webkit-backdrop-filter: blur(3px);
    z-index: 30;
  }
  .drawer {
    position: fixed;
    top: 0;
    bottom: 0;
    left: 0;
    width: min(84vw, 310px);
    background: var(--surface);
    border-right: 1px solid var(--border);
    box-shadow: var(--shadow-float);
    z-index: 40;
    display: flex;
    flex-direction: column;
    padding-top: env(safe-area-inset-top);
    padding-bottom: env(safe-area-inset-bottom);
    transform: translateX(-102%);
    transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .drawer.open { transform: translateX(0); }
  @media (min-width: 900px) {
    .drawer-backdrop { display: none !important; }
    .drawer {
      position: static;
      width: 280px;
      transform: none !important;
      box-shadow: none;
      flex-shrink: 0;
    }
    .mobile-only-menu { display: none !important; }
  }
  .drawer-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 13px 14px;
    border-bottom: 1px solid var(--border);
    gap: 8px;
  }
  .drawer-brand {
    display: inline-flex;
    align-items: center;
    gap: 9px;
    min-width: 0;
  }
  .drawer-logo {
    width: 28px;
    height: 28px;
    border-radius: 9px;
    background: var(--accent);
    color: #fff;
    font-size: 13px;
    font-weight: 750;
    display: grid;
    place-items: center;
    flex-shrink: 0;
  }
  .drawer-body {
    flex: 1;
    overflow-y: auto;
    padding: 10px 10px 24px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .drawer-foot {
    flex-shrink: 0;
    border-top: 1px solid var(--border);
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    background: var(--surface);
  }
  .proj-group-title {
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.03em;
    color: var(--muted);
    padding: 2px 8px 6px;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .session-btn {
    width: 100%;
    text-align: left;
    justify-content: space-between;
    background: transparent;
    border: 1px solid transparent;
    border-radius: 12px;
    padding: 9px 11px;
    min-height: 48px;
    flex-direction: column;
    align-items: stretch;
    gap: 4px;
    box-shadow: none;
    position: relative;
  }
  .session-btn:hover { background: var(--subtle); }
  .session-btn.active {
    background: var(--accent-soft);
    border-color: var(--border-accent);
  }
  .session-btn.active::before {
    content: "";
    position: absolute;
    left: 0;
    top: 8px;
    bottom: 8px;
    width: 3px;
    border-radius: 0 4px 4px 0;
    background: var(--accent);
  }
  .session-row-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
  }
  .session-title {
    font-size: 13.5px;
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--fg);
  }
  .session-btn.active .session-title { color: var(--accent-text); }
  .session-meta {
    font-size: 11px;
    color: var(--muted);
    display: flex;
    align-items: center;
    gap: 6px;
  }

  /* Main Column */
  .main-col {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    min-height: 0;
    position: relative;
    background: var(--bg);
  }
  .topbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 9px 12px;
    padding-top: max(9px, env(safe-area-inset-top));
    background: var(--glass);
    backdrop-filter: blur(20px) saturate(160%);
    -webkit-backdrop-filter: blur(20px) saturate(160%);
    border-bottom: 1px solid var(--border);
    flex-shrink: 0;
  }
  .topbar-left {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    flex: 1;
  }
  .title-trigger {
    background: transparent;
    border: 1px solid transparent;
    box-shadow: none;
    min-height: 38px;
    padding: 3px 6px;
    min-width: 0;
    flex: 1;
    flex-direction: column;
    align-items: flex-start;
    justify-content: center;
    gap: 2px;
    text-align: left;
  }
  .title-trigger:hover { background: var(--subtle); }
  .title-text {
    font-size: 15px;
    font-weight: 700;
    letter-spacing: -0.015em;
    color: var(--fg);
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .title-sub {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 11px;
    color: var(--muted);
    max-width: 100%;
  }
  .topbar-right {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  /* Controls Strip */
  .controls-strip {
    background: var(--surface);
    border-bottom: 1px solid var(--border);
    box-shadow: var(--shadow-card);
    padding: 11px 14px;
    display: flex;
    flex-direction: column;
    gap: 9px;
    flex-shrink: 0;
  }
  .mode-pills {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 4px;
    background: var(--subtle);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 3px;
  }
  .mode-pill {
    min-height: 32px;
    font-size: 12px;
    font-weight: 600;
    background: transparent;
    border-color: transparent;
    box-shadow: none;
    color: var(--muted);
    border-radius: 9px;
  }
  .mode-pill.active {
    background: var(--surface);
    color: var(--accent);
    box-shadow: var(--shadow-card);
  }
  .control-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
    gap: 8px;
  }
  .control-grid label {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 11px;
    font-weight: 600;
    color: var(--muted);
  }
  .control-grid select {
    padding: 7px 9px;
    font-size: 12.5px;
    min-height: 36px;
  }

  /* Global Approval Banner */
  .global-banner {
    background: var(--warn-soft);
    border-bottom: 1px solid var(--warn-border);
    color: var(--warn-fg);
    padding: 8px 14px;
    font-size: 12.5px;
    font-weight: 500;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-shrink: 0;
    cursor: pointer;
  }

  /* Transcript / Chat */
  .messages-wrap {
    flex: 1;
    min-height: 0;
    position: relative;
    display: flex;
    flex-direction: column;
  }
  .messages {
    flex: 1;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .messages > #blocksSlot,
  .messages > #liveStreamSlot {
    width: 100%;
    max-width: 760px;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .scroll-bottom-btn {
    position: absolute;
    right: 16px;
    bottom: 14px;
    z-index: 10;
    min-height: 36px;
    padding: 6px 13px;
    border-radius: 999px;
    background: var(--surface);
    border: 1px solid var(--border);
    color: var(--accent);
    font-size: 12px;
    font-weight: 600;
    box-shadow: var(--shadow-float);
  }
  .msg {
    font-size: 14.5px;
    line-height: 1.65;
    word-break: break-word;
    max-width: 100%;
  }
  .msg.assistant {
    padding: 2px 2px;
    background: transparent;
    border: none;
    color: var(--fg);
  }
  .msg.user {
    align-self: flex-end;
    background: var(--user-bg);
    color: var(--user-fg);
    border: none;
    border-radius: 20px 20px 6px 20px;
    padding: 10px 15px;
    max-width: 84%;
    white-space: pre-wrap;
    box-shadow: var(--shadow-user);
  }
  .msg.system {
    color: var(--muted);
    font-size: 12.5px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 14px;
    padding: 12px 14px;
    text-align: center;
    box-shadow: var(--shadow-card);
  }
  .msg.live {
    padding: 2px 2px;
    border: none;
    background: transparent;
    box-shadow: none;
  }
  .steered-badge {
    display: inline-flex;
    align-items: center;
    padding: 1px 7px;
    margin-right: 6px;
    border-radius: 999px;
    background: rgba(245, 158, 11, 0.22);
    color: #fde68a;
    font-size: 10.5px;
    font-weight: 600;
    vertical-align: middle;
  }
  .process-disclosure {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    max-width: 100%;
  }
  .process-pill {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    max-width: 100%;
    min-height: 30px;
    padding: 4px 12px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--fg);
    font-size: 12px;
    box-shadow: var(--shadow-card);
    cursor: pointer;
    text-align: left;
  }
  .process-pill.running {
    border-color: var(--border-accent);
  }
  .process-pill-title {
    font-weight: 600;
    flex-shrink: 0;
  }
  .process-pill-summary {
    color: var(--muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }
  .process-pill-time {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 10.5px;
    color: var(--muted);
    padding-left: 7px;
    border-left: 1px solid var(--border);
    flex-shrink: 0;
  }
  .process-pill-chev {
    color: var(--muted);
    flex-shrink: 0;
    transition: transform 0.15s ease;
  }
  .process-disclosure.open .process-pill-chev {
    transform: rotate(90deg);
  }
  .process-rail {
    width: 100%;
    margin: 7px 0 0 11px;
    padding-left: 14px;
    border-left: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 4px;
    box-sizing: border-box;
  }
  .process-step {
    position: relative;
    padding: 3px 0;
    font-size: 12.5px;
  }
  .process-dot {
    position: absolute;
    left: -19px;
    top: 9px;
    width: 8px;
    height: 8px;
    border-radius: 999px;
    border: 1.75px solid var(--muted);
    background: var(--bg);
    box-sizing: border-box;
  }
  .process-dot.thinking { border-color: var(--accent); }
  .process-dot.read { border-color: var(--fg-sec); }
  .process-dot.edit { border-color: var(--warn); }
  .process-dot.command { border-color: var(--ok); }
  .process-dot.search { border-color: var(--accent); }
  .process-dot.failed { border-color: var(--danger); background: var(--danger); }
  .process-dot.running {
    border-color: var(--accent);
    background: var(--accent);
    box-shadow: 0 0 0 4px var(--accent-soft);
  }
  .process-step-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 24px;
  }
  .tool-img-gallery {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 8px;
    margin: 8px 0 0 6px;
    max-width: 100%;
  }
  .tool-img-gallery.multi {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
    margin: 8px 0 0 0;
  }
  @media (min-width: 640px) {
    .tool-img-gallery.multi {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }
  .tool-img-thumb {
    position: relative;
    padding: 0;
    border-radius: 12px;
    border: 1px solid var(--border);
    background: var(--surface);
    overflow: hidden;
    cursor: zoom-in;
    box-shadow: var(--shadow-card);
    transition: border-color 0.15s ease, box-shadow 0.15s ease;
  }
  .tool-img-thumb:hover {
    border-color: var(--border-accent);
  }
  .tool-img-thumb.multi {
    display: flex;
    flex-direction: column;
    width: 100%;
    text-align: left;
  }
  .tool-img-thumb img {
    display: block;
    max-height: 200px;
    max-width: min(280px, 100%);
    width: auto;
    object-fit: contain;
  }
  .tool-img-thumb.multi .tool-img-stage {
    width: 100%;
    height: 132px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--subtle);
    padding: 4px;
    box-sizing: border-box;
  }
  .tool-img-thumb.multi .tool-img-stage img {
    max-width: 100%;
    max-height: 100%;
    width: auto;
    height: auto;
    object-fit: contain;
  }
  .tool-img-caption {
    width: 100%;
    padding: 4px 8px;
    border-top: 1px solid var(--border);
    font-size: 10.5px;
    color: var(--muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    box-sizing: border-box;
  }
  .tool-img-pending {
    width: 116px;
    height: 156px;
    border-radius: 12px;
    border: 1px solid var(--border);
    background: var(--surface);
    animation: agyPulse 1.4s ease-in-out infinite;
  }
  .tool-img-pending.multi {
    width: 100%;
    height: 158px;
  }
  .user-msg-group {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 6px;
  }
  .user-msg-group .tool-img-gallery {
    margin: 0;
    justify-content: flex-end;
    max-width: 86%;
  }
  .user-msg-group .tool-img-gallery.multi {
    width: min(86%, 440px);
    margin: 0;
  }
  .user-att-row {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 6px;
    max-width: 86%;
  }
  .user-att-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 10px;
    border-radius: 12px;
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--fg);
    font-size: 11.5px;
    max-width: 220px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  @keyframes agyPulse {
    0%, 100% { opacity: 0.45; }
    50% { opacity: 0.9; }
  }
  .tool-img-lightbox {
    position: fixed;
    inset: 0;
    z-index: 120;
    background: rgba(2, 6, 23, 0.9);
    backdrop-filter: blur(8px);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: space-between;
    padding: calc(env(safe-area-inset-top, 0px) + 12px) 16px calc(env(safe-area-inset-bottom, 0px) + 18px);
    box-sizing: border-box;
    user-select: none;
  }
  .tool-img-lightbox-top {
    position: relative;
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    color: #e2e8f0;
    font-size: 12.5px;
    z-index: 2;
    flex-shrink: 0;
  }
  .tool-img-lightbox-name {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }
  .tool-img-lightbox-stage {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    max-width: 94vw;
    flex: 1;
    min-height: 0;
  }
  .tool-img-lightbox-stage img {
    display: block;
    max-width: 90vw;
    max-height: calc(100dvh - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px) - 152px);
    object-fit: contain;
    border-radius: 10px;
    box-shadow: 0 18px 48px rgba(0, 0, 0, 0.55);
    cursor: zoom-out;
  }
  .tool-img-lightbox-bottom {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 12px;
    width: 100%;
    flex-shrink: 0;
    z-index: 2;
  }
  .tool-img-lightbox-close-pill {
    height: 42px;
    padding: 0 22px;
    border-radius: 999px;
    border: none;
    background: #ffffff;
    color: #09090b;
    font-size: 13.5px;
    font-weight: 600;
    cursor: pointer;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
  }
  .tool-img-lightbox-nav {
    position: absolute;
    top: 50%;
    transform: translateY(-50%);
    width: 36px;
    height: 36px;
    border-radius: 999px;
    border: 1px solid rgba(255, 255, 255, 0.22);
    background: rgba(15, 23, 42, 0.72);
    color: #f8fafc;
    font-size: 18px;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .tool-img-lightbox-nav.prev { left: 10px; }
  .tool-img-lightbox-nav.next { right: 10px; }
  .process-think-preview {
    color: var(--muted);
    font-style: italic;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: pointer;
    flex: 1;
    min-width: 0;
  }
  .process-think-body {
    margin-top: 6px;
    max-height: 220px;
    overflow-y: auto;
    border-radius: 10px;
    border: 1px solid var(--border-accent);
    background: var(--thought-bg);
    padding: 8px 10px;
    font-size: 12px;
    line-height: 1.6;
    white-space: pre-wrap;
    color: var(--fg);
  }
  .process-tool-label {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 12px;
    font-weight: 500;
    color: var(--fg);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .process-tool-details {
    margin: 6px 0 0;
    max-height: 200px;
    overflow: auto;
    border-radius: 10px;
    border: 1px solid var(--border);
    background: var(--surface);
    padding: 8px 10px;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 11px;
    line-height: 1.55;
    white-space: pre-wrap;
    color: var(--muted);
  }
  .msg-body p { margin: 0 0 9px; }
  .msg-body p:last-child { margin-bottom: 0; }
  .msg-body h1, .msg-body h2, .msg-body h3 { margin: 10px 0 6px; font-size: 15.5px; font-weight: 700; color: var(--fg); }
  .msg-body ul, .msg-body ol { margin: 4px 0 9px; padding-left: 20px; }
  .msg-body a { color: var(--accent); font-weight: 500; text-decoration: underline; }
  .msg-body code {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    background: var(--subtle);
    border: 1px solid var(--border);
    color: var(--fg);
    padding: 1px 6px;
    border-radius: 6px;
    font-size: 12.5px;
  }
  .code-block {
    margin: 9px 0;
    border: 1px solid var(--border);
    border-radius: 14px;
    overflow: hidden;
    background: var(--surface);
    box-shadow: var(--shadow-card);
  }
  .code-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 5px 12px;
    background: var(--subtle);
    border-bottom: 1px solid var(--border);
    font-size: 11px;
    font-weight: 600;
    color: var(--muted);
    text-transform: uppercase;
  }
  .code-head button {
    min-height: 26px;
    padding: 2px 9px;
    font-size: 11px;
    border-radius: 7px;
    background: transparent;
    border-color: transparent;
    color: var(--accent);
    box-shadow: none;
  }
  .code-block pre {
    margin: 0;
    padding: 11px 12px;
    overflow-x: auto;
    font-size: 12.5px;
    line-height: 1.55;
    color: var(--fg);
  }
  .code-block pre code {
    background: transparent;
    border: none;
    padding: 0;
  }

  /* Porcelain Step Summary & Thought Cards */
  details.fold-card {
    border: 1px solid var(--border);
    border-radius: 14px;
    background: var(--surface);
    box-shadow: var(--shadow-card);
    font-size: 13px;
    overflow: hidden;
  }
  details.fold-card.thought-card {
    background: var(--thought-bg);
    border-color: var(--border-accent);
    border-left: 3px solid var(--accent);
    box-shadow: none;
  }
  details.fold-card > summary {
    padding: 10px 13px;
    cursor: pointer;
    list-style: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    user-select: none;
    font-weight: 600;
    color: var(--fg);
  }
  details.fold-card.thought-card > summary { color: var(--accent); }
  details.fold-card > summary::-webkit-details-marker { display: none; }
  .fold-body {
    border-top: 1px solid var(--border);
    padding: 10px 13px;
    font-size: 12.5px;
    color: var(--fg-sec);
    background: var(--subtle);
    white-space: pre-wrap;
    overflow-x: auto;
    max-height: 300px;
    overflow-y: auto;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  details.fold-card.thought-card > .fold-body {
    background: var(--thought-body-bg);
    color: var(--thought-fg);
    font-family: inherit;
    line-height: 1.6;
  }
  .step-list {
    border-top: 1px solid var(--border);
    background: var(--subtle);
    padding: 4px 10px;
    display: flex;
    flex-direction: column;
  }
  .step-item {
    border-bottom: 1px solid var(--border);
    padding: 5px 0;
  }
  .step-item:last-child { border-bottom: none; }
  .step-item > summary {
    list-style: none;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    color: var(--fg);
    padding: 3px 4px;
  }
  .step-item > summary::-webkit-details-marker { display: none; }
  .step-item-body {
    margin-top: 6px;
    padding: 8px 10px;
    border-radius: 10px;
    background: var(--surface);
    border: 1px solid var(--border);
    font-size: 11.5px;
    color: var(--fg-sec);
    white-space: pre-wrap;
    overflow-x: auto;
    max-height: 220px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  .tool-status {
    font-size: 10.5px;
    font-weight: 600;
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--subtle);
    color: var(--muted);
    flex-shrink: 0;
  }
  .tool-status.completed { background: var(--ok-soft); color: var(--ok-fg); }
  .tool-status.failed { background: var(--danger-soft); color: var(--danger-fg); }
  .tool-status.in_progress, .tool-status.pending { background: var(--accent-soft); color: var(--accent-text); }

  /* Approval Dock (Sticky above Composer) */
  .approval-dock {
    max-height: 44dvh;
    overflow-y: auto;
    padding: 10px 14px;
    background: var(--glass);
    backdrop-filter: blur(18px);
    -webkit-backdrop-filter: blur(18px);
    border-top: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 10px;
    flex-shrink: 0;
  }
  .approval-card {
    border: 1px solid var(--border-strong);
    background: var(--surface);
    border-radius: 16px;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    box-shadow: var(--shadow-card);
    max-width: 760px;
    width: 100%;
    margin: 0 auto;
  }
  .approval-card-header {
    padding: 12px 14px 10px;
    border-bottom: 1px solid var(--border);
    background: var(--subtle);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .approval-card-header-top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  .approval-eyebrow {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    border-radius: 999px;
    padding: 2px 9px;
    font-size: 11px;
    font-weight: 600;
    color: var(--accent);
    background: var(--accent-soft);
  }
  .approval-eyebrow.warn { color: var(--warn-fg); background: var(--warn-soft); }
  .approval-eyebrow.ok { color: var(--ok-fg); background: var(--ok-soft); }
  .approval-chip {
    display: inline-flex;
    align-items: center;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--fg-sec);
    padding: 2px 8px;
    font-size: 10.5px;
    font-weight: 600;
  }`;
