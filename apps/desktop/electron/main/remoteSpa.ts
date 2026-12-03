export const REMOTE_APP_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <rect width="128" height="128" rx="30" fill="#2563eb"/>
  <rect x="8" y="8" width="112" height="112" rx="24" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="2"/>
  <path d="M40 88L64 34L88 88" fill="none" stroke="#ffffff" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M49 70H79" fill="none" stroke="#bfdbfe" stroke-width="8" stroke-linecap="round"/>
  <circle cx="96" cy="34" r="7" fill="#34d399"/>
</svg>`;

export const REMOTE_PWA_MANIFEST = JSON.stringify(
  {
    name: "AGY Desktop Remote",
    short_name: "AGY Remote",
    description: "Mobile-first remote control plane for AGY Desktop coding agents",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait-primary",
    background_color: "#f6f7f9",
    theme_color: "#f6f7f9",
    icons: [
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
        purpose: "any maskable",
      },
    ],
  },
  null,
  2,
);

export const REMOTE_SPA_HTML = `<!doctype html>
<html lang="zh-CN" data-theme="light">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover" />
<meta name="theme-color" content="#f6f7f9" />
<meta name="color-scheme" content="light dark" />
<meta name="apple-mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-status-bar-style" content="default" />
<meta name="apple-mobile-web-app-title" content="AGY Remote" />
<link rel="manifest" href="/manifest.webmanifest" />
<link rel="icon" type="image/svg+xml" href="/icon.svg" />
<title>AGY Desktop · Remote Control</title>
<style>
  :root,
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
  }
  .approval-chip.mono {
    border-radius: 6px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-weight: 500;
  }
  .approval-chip.ok { border-color: var(--ok-border); background: var(--ok-soft); color: var(--ok-fg); }
  .approval-chip.danger { border-color: var(--danger-border); background: var(--danger-soft); color: var(--danger-fg); }
  .approval-chip.warn { border-color: var(--warn-border); background: var(--warn-soft); color: var(--warn-fg); }
  .approval-card-body {
    padding: 10px 14px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .approval-card-footer {
    padding: 9px 14px;
    border-top: 1px solid var(--border);
    background: var(--subtle);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .approval-title {
    font-size: 14px;
    font-weight: 700;
    line-height: 1.35;
    color: var(--fg);
  }
  .approval-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
  }
  .approval-actions > button { flex: 1 1 auto; }
  .ask-option-list {
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .ask-option-btn {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-height: 40px;
    text-align: left;
    border-radius: 12px;
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--fg);
    padding: 9px 12px;
    cursor: pointer;
    transition: border-color .15s, background .15s;
  }
  .ask-option-btn:hover { background: var(--subtle); border-color: var(--border-strong); }
  .ask-option-btn.recommended { border-color: var(--border-accent); }
  .ask-option-btn.selected { border-color: var(--accent); background: var(--accent-soft); }
  .ask-keycap {
    width: 20px;
    height: 20px;
    flex-shrink: 0;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--subtle);
    color: var(--muted);
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .ask-option-btn.recommended .ask-keycap {
    border-color: var(--border-accent);
    background: var(--accent-soft);
    color: var(--accent);
  }
  .ask-check {
    width: 16px;
    height: 16px;
    flex-shrink: 0;
    border-radius: 5px;
    border: 1.5px solid var(--border-strong);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 10px;
    font-weight: 700;
  }
  .ask-option-btn.selected .ask-check {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--accent-fg);
  }
  .ask-rec-badge {
    border-radius: 999px;
    border: 1px solid var(--ok-border);
    background: var(--ok-soft);
    color: var(--ok-fg);
    padding: 1px 6px;
    font-size: 10px;
    font-weight: 600;
    line-height: 1.2;
    flex-shrink: 0;
  }
  .ask-custom-box {
    border-radius: 12px;
    border: 1px dashed var(--border-strong);
    padding: 8px 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .ask-custom-box.open {
    border-style: solid;
    border-color: var(--accent);
    background: var(--subtle);
  }
  .ask-custom-trigger {
    border: none;
    background: transparent;
    padding: 0;
    width: 100%;
    text-align: left;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--fg-sec);
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .ask-custom-box.open .ask-custom-trigger { color: var(--fg); }

  /* Diff View */
  .diff-view {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--bg);
  }
  .diff-header {
    padding: 12px 14px 8px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    max-width: 790px;
    width: 100%;
    margin: 0 auto;
  }
  .diff-header-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .diff-bento {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 10px;
  }
  .diff-stat-card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 15px;
    padding: 10px 14px;
    box-shadow: var(--shadow-card);
  }
  .diff-stat-label { font-size: 11px; color: var(--muted); font-weight: 600; }
  .diff-stat-val { margin-top: 4px; font-size: 19px; font-weight: 750; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .diff-list {
    flex: 1;
    overflow-y: auto;
    padding: 6px 14px 20px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .diff-list > * {
    max-width: 760px;
    width: 100%;
    margin: 0 auto;
  }
  .diff-file-card {
    border: 1px solid var(--border);
    border-radius: 14px;
    overflow: hidden;
    background: var(--surface);
    box-shadow: var(--shadow-card);
  }
  .diff-file-head {
    padding: 11px 13px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    cursor: pointer;
    font-size: 13px;
    font-weight: 600;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  .diff-tag {
    font-size: 10.5px;
    padding: 2px 8px;
    border-radius: 999px;
    text-transform: uppercase;
    font-weight: 700;
    flex-shrink: 0;
  }
  .diff-tag.added, .diff-tag.untracked { background: var(--diff-add-bg); color: var(--diff-add-fg); }
  .diff-tag.deleted { background: var(--diff-del-bg); color: var(--diff-del-fg); }
  .diff-tag.modified { background: var(--warn-soft); color: var(--warn-fg); }
  .diff-code {
    border-top: 1px solid var(--border);
    overflow-x: auto;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 12px;
    line-height: 1.55;
    background: var(--code-bg);
    padding: 4px 0;
  }
  .diff-line {
    padding: 0 12px;
    white-space: pre;
    min-width: max-content;
    color: var(--fg-sec);
  }
  .diff-line.add { background: var(--diff-add-bg); color: var(--diff-add-fg); }
  .diff-line.del { background: var(--diff-del-bg); color: var(--diff-del-fg); }
  .diff-line.hunk { background: var(--diff-hunk-bg); color: var(--diff-hunk-fg); }

  /* Porcelain Floating Capsule Composer */
  .composer-outer {
    background: var(--bg);
    padding: 8px 12px;
    padding-bottom: max(12px, env(safe-area-inset-bottom));
    flex-shrink: 0;
  }
  .composer {
    max-width: 760px;
    margin: 0 auto;
    background: var(--surface);
    border: 1px solid var(--border-strong);
    border-radius: 24px;
    padding: 6px 6px 6px 14px;
    box-shadow: var(--shadow-float);
    display: flex;
    align-items: flex-end;
    gap: 8px;
  }
  .composer:focus-within { border-color: var(--accent); }
  .composer textarea {
    min-height: 36px;
    max-height: 130px;
    resize: none;
    line-height: 1.45;
    padding: 6px 2px;
    border: none;
    background: transparent;
    border-radius: 0;
  }
  .composer textarea:focus { background: transparent; border: none; }
  .composer-send {
    flex-shrink: 0;
    min-height: 36px;
    min-width: 64px;
    border-radius: 999px;
    padding: 6px 14px;
    font-size: 13px;
  }

  /* Modal */
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: var(--scrim);
    backdrop-filter: blur(3px);
    -webkit-backdrop-filter: blur(3px);
    z-index: 60;
    display: flex;
    align-items: flex-end;
    justify-content: center;
    padding: 12px;
    padding-bottom: max(12px, env(safe-area-inset-bottom));
  }
  @media (min-width: 640px) {
    .modal-backdrop { align-items: center; }
  }
  .modal-card {
    width: 100%;
    max-width: 440px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 22px;
    padding: 20px;
    display: flex;
    flex-direction: column;
    gap: 13px;
    box-shadow: var(--shadow-float);
  }
  .modal-card h2 { margin: 0; font-size: 16.5px; font-weight: 700; }
  .field-label {
    display: flex;
    flex-direction: column;
    gap: 5px;
    font-size: 12px;
    font-weight: 600;
    color: var(--fg-sec);
  }
  .toast {
    position: fixed;
    top: max(16px, env(safe-area-inset-top));
    left: 50%;
    transform: translateX(-50%);
    z-index: 80;
    background: var(--surface);
    border: 1px solid var(--border);
    color: var(--fg);
    padding: 8px 16px;
    border-radius: 999px;
    font-size: 12.5px;
    font-weight: 600;
    box-shadow: var(--shadow-float);
  }

  /* Quota Pill & Modal */
  .quota-pill {
    min-height: 36px;
    height: 36px;
    padding: 0 10px;
    border-radius: 11px;
    font-size: 11.5px;
    font-weight: 650;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    gap: 5px;
  }
  .quota-pill.tone-ok { color: var(--ok-fg); }
  .quota-pill.tone-warn { color: var(--warn-fg); }
  .quota-pill.tone-danger { color: var(--danger-fg); }
  .quota-summary-card {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 11px 13px;
    border-radius: 14px;
    border: 1px solid var(--border);
    background: var(--subtle);
  }
  .quota-group-card {
    padding: 11px 12px;
    border-radius: 14px;
    border: 1px solid var(--border);
    background: var(--surface);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .quota-model-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .quota-model-chip {
    padding: 2px 6px;
    border-radius: 6px;
    background: var(--subtle);
    color: var(--fg-secondary, var(--muted));
    font-size: 10.5px;
    line-height: 1.3;
  }
  .quota-bar-track {
    width: 100%;
    height: 6px;
    border-radius: 999px;
    background: var(--subtle);
    overflow: hidden;
  }
  .quota-bar-fill {
    height: 100%;
    border-radius: 999px;
    transition: width 0.25s ease;
  }
  .quota-win-grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
  }
  .quota-win-cell {
    padding: 8px 6px;
    border-radius: 12px;
    border: 1px solid var(--border);
    background: var(--subtle);
    text-align: center;
  }

  /* Topology Strip, Inline Delegation Flow & Session Forest */
  @keyframes agyTopoFlow {
    from { stroke-dashoffset: 24; }
    to { stroke-dashoffset: 0; }
  }
  .topo-banner {
    background: var(--surface);
    border-bottom: 1px solid var(--border);
    padding: 7px 12px;
    font-size: 12px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-shrink: 0;
  }
  .topo-banner-main {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
    flex: 1;
  }
  .topo-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 10.5px;
    font-weight: 600;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .topo-chip.running { background: var(--accent-soft); color: var(--accent-text); }
  .topo-chip.warn { background: var(--warn-soft); color: var(--warn-fg); }
  .topo-chip.neutral { background: var(--subtle); color: var(--fg-sec); }
  .subagent-card {
    width: 100%;
    margin: 4px 0;
    border-radius: 15px;
    border: 1px solid var(--border);
    background: var(--surface);
    box-shadow: var(--shadow-card);
    overflow: hidden;
  }
  .subagent-card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 11px;
    background: var(--subtle);
    font-size: 12px;
  }
  .subagent-card-title {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    flex: 1;
    font-weight: 600;
    color: var(--fg);
    cursor: pointer;
  }
  .subagent-seg-switch {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 2px;
    border-radius: 9px;
    border: 1px solid var(--border);
    background: var(--surface);
    flex-shrink: 0;
  }
  .subagent-seg-btn {
    min-height: 24px;
    padding: 2px 8px;
    font-size: 10.5px;
    font-weight: 600;
    border-radius: 6px;
    border: none;
    background: transparent;
    color: var(--muted);
    box-shadow: none;
  }
  .subagent-seg-btn.active {
    background: var(--accent-soft);
    color: var(--accent-text);
  }
  .topo-canvas {
    position: relative;
    width: 100%;
    overflow: auto;
    -webkit-overflow-scrolling: touch;
    background-color: var(--bg);
    background-image: radial-gradient(var(--border-strong) 1px, transparent 1px);
    background-size: 15px 15px;
    border-top: 1px solid var(--border);
  }
  .topo-stage {
    position: relative;
    margin: 0 auto;
  }
  .topo-svg {
    position: absolute;
    inset: 0;
    pointer-events: none;
    overflow: visible;
  }
  .topo-node {
    position: absolute;
    display: flex;
    flex-direction: column;
    justify-content: center;
    border-radius: 12px;
    border: 1px solid var(--border-strong);
    background: var(--surface);
    padding: 7px 10px;
    box-shadow: var(--shadow-card);
    text-align: left;
    min-height: 0;
    overflow: hidden;
  }
  .topo-node.clickable { cursor: pointer; }
  .topo-node.clickable:hover { border-color: var(--accent); }
  .topo-node.status-running { border-color: var(--border-accent); }
  .topo-node.status-completed { border-color: var(--ok-border); }
  .topo-node.status-failed { border-color: var(--danger-border); }
  .topo-node.active-node {
    border-color: var(--accent);
    background: var(--accent-soft);
    box-shadow: 0 0 0 2px var(--accent-soft), var(--shadow-card);
  }
  .topo-node.barrier-ready {
    border-color: var(--ok-border);
    background: var(--ok-soft);
  }
  .topo-node.barrier-failed {
    border-color: var(--danger-border);
    background: var(--danger-soft);
  }
  .topo-node-row {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .topo-node-title {
    font-size: 11.5px;
    font-weight: 650;
    color: var(--fg);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    flex: 1;
    min-width: 0;
  }
  .topo-node-meta {
    margin-top: 4px;
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: 10px;
    color: var(--muted);
    overflow: hidden;
  }
  .topo-role-tag {
    max-width: 90px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    padding: 1px 5px;
    border-radius: 5px;
    background: var(--subtle);
    color: var(--fg-sec);
    font-weight: 550;
  }
  .subagent-list-row {
    padding: 8px 11px;
    border-top: 1px solid var(--border);
    font-size: 12px;
  }
  .topo-modal-card {
    width: 100%;
    max-width: 820px;
    height: min(76vh, 620px);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 22px;
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    box-shadow: var(--shadow-float);
  }
  .topo-forest-wrap {
    position: relative;
    flex: 1;
    min-height: 0;
    border-radius: 14px;
    border: 1px solid var(--border);
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }
  .topo-zoom-bar {
    position: absolute;
    right: 10px;
    bottom: 10px;
    z-index: 15;
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 3px;
    border-radius: 10px;
    border: 1px solid var(--border);
    background: var(--surface);
    box-shadow: var(--shadow-card);
  }
  .topo-zoom-bar button {
    min-height: 26px;
    height: 26px;
    min-width: 26px;
    padding: 0 7px;
    border: none;
    box-shadow: none;
    background: transparent;
    font-size: 12px;
    font-weight: 700;
  }

  /* Todo Strip & Chat Search Bar */
  .todo-strip {
    background: var(--surface);
    border-bottom: 1px solid var(--border);
    padding: 7px 12px;
    font-size: 12px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-shrink: 0;
    cursor: pointer;
  }
  .todo-strip:hover { background: var(--subtle); }
  .todo-strip-main {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    flex: 1;
  }
  .todo-mini-bar {
    width: 48px;
    height: 5px;
    border-radius: 999px;
    background: var(--subtle);
    overflow: hidden;
    flex-shrink: 0;
  }
  .todo-mini-fill {
    height: 100%;
    border-radius: 999px;
    background: var(--accent);
    transition: width 0.2s ease;
  }
  .chat-search-bar {
    background: var(--surface);
    border-bottom: 1px solid var(--border);
    padding: 7px 12px;
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }
  .chat-search-bar input {
    flex: 1;
    min-width: 0;
    padding: 6px 10px;
    font-size: 13px;
    min-height: 32px;
    border-radius: 9px;
  }
  .chat-search-count {
    font-size: 11.5px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    color: var(--muted);
    white-space: nowrap;
    flex-shrink: 0;
    min-width: 46px;
    text-align: center;
  }
  .msg.search-match {
    outline: 1.5px solid var(--border-accent);
    outline-offset: 4px;
    border-radius: 12px;
  }
  .msg.search-match-active {
    outline: 2px solid var(--accent);
    outline-offset: 4px;
    border-radius: 12px;
    background: var(--accent-soft);
  }
  .msg.user.search-match-active {
    background: var(--user-bg);
    box-shadow: 0 0 0 3px var(--accent-soft), var(--shadow-user);
  }

  /* Message Actions (Copy & Quote) */
  .msg-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    margin-top: 6px;
    opacity: 0.85;
  }
  .msg-action-btn {
    min-height: 24px;
    padding: 2px 8px;
    font-size: 11px;
    font-weight: 600;
    border-radius: 8px;
    background: transparent;
    border: 1px solid var(--border);
    color: var(--muted);
    box-shadow: none;
  }
  .msg-action-btn:hover {
    background: var(--subtle);
    color: var(--fg);
  }

  /* Prompt Queue Bar & Composer Assist Overlay */
  .queue-bar {
    max-width: 760px;
    margin: 0 auto 7px;
    background: var(--surface);
    border: 1px solid var(--border-accent);
    border-radius: 15px;
    padding: 7px 10px;
    box-shadow: var(--shadow-card);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .queue-bar-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11px;
    font-weight: 700;
    color: var(--accent-text);
  }
  .queue-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 5px 8px;
    border-radius: 10px;
    background: var(--subtle);
    font-size: 12px;
  }
  .queue-item-text {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    flex: 1;
    color: var(--fg);
  }
  .queue-item-idx {
    font-size: 10px;
    font-weight: 700;
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--accent-text);
    flex-shrink: 0;
  }
  .queue-item-summary {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
    flex: 1;
  }
  .queue-item-btns {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }
  .queue-item-btns button {
    min-height: 26px;
    padding: 2px 8px;
    font-size: 11px;
    border-radius: 8px;
  }
  .composer-assist {
    max-width: 760px;
    margin: 0 auto 7px;
    background: var(--surface);
    border: 1px solid var(--border-strong);
    border-radius: 16px;
    box-shadow: var(--shadow-float);
    overflow: hidden;
    display: flex;
    flex-direction: column;
    max-height: 240px;
  }
  .assist-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 6px 11px;
    font-size: 11px;
    font-weight: 700;
    color: var(--muted);
    background: var(--subtle);
    border-bottom: 1px solid var(--border);
  }
  .assist-list {
    overflow-y: auto;
    padding: 4px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .assist-item {
    width: 100%;
    text-align: left;
    justify-content: space-between;
    background: transparent;
    border: 1px solid transparent;
    box-shadow: none;
    min-height: 36px;
    padding: 6px 10px;
    border-radius: 10px;
    font-size: 12.5px;
  }
  .assist-item:hover { background: var(--accent-soft); border-color: var(--border-accent); }
  .assist-item-main {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
    flex: 1;
  }
  .assist-item-title {
    font-weight: 600;
    color: var(--fg);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .assist-item-desc {
    font-size: 11px;
    color: var(--muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .composer-tools {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    flex-shrink: 0;
    padding-bottom: 2px;
  }
  .composer-tool-btn {
    width: 30px;
    min-width: 30px;
    height: 32px;
    min-height: 32px;
    padding: 0;
    border-radius: 9px;
    font-size: 13px;
    font-weight: 700;
    background: transparent;
    border: 1px solid transparent;
    color: var(--fg-sec);
    box-shadow: none;
  }
  .composer-tool-btn:hover {
    background: var(--subtle);
    color: var(--accent);
  }
  .composer-actions {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex-shrink: 0;
  }
  .composer-stop-mini {
    width: 36px;
    min-width: 36px;
    height: 36px;
    min-height: 36px;
    padding: 0;
    border-radius: 999px;
    font-size: 13px;
  }

  /* Todo, Snippets & Notification Prefs Modals */
  .todo-modal-row {
    display: flex;
    align-items: flex-start;
    gap: 9px;
    padding: 9px 11px;
    border-radius: 12px;
    border: 1px solid var(--border);
    background: var(--subtle);
    font-size: 13px;
  }
  .todo-modal-row.completed { opacity: 0.72; }
  .todo-prio {
    font-size: 10px;
    font-weight: 700;
    padding: 1px 6px;
    border-radius: 999px;
    text-transform: uppercase;
    flex-shrink: 0;
  }
  .todo-prio.high { background: var(--danger-soft); color: var(--danger-fg); }
  .todo-prio.medium { background: var(--warn-soft); color: var(--warn-fg); }
  .todo-prio.low { background: var(--surface); color: var(--muted); border: 1px solid var(--border); }
  .snippet-card {
    padding: 10px 11px;
    border-radius: 13px;
    border: 1px solid var(--border);
    background: var(--subtle);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .snippet-card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  .notify-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px 12px;
    border-radius: 13px;
    border: 1px solid var(--border);
    background: var(--subtle);
  }
  .toggle-pill {
    min-width: 48px;
    min-height: 28px;
    padding: 2px 10px;
    border-radius: 999px;
    font-size: 11.5px;
    font-weight: 700;
  }
  .toggle-pill.on {
    background: var(--accent);
    color: #fff;
    border-color: var(--accent);
    box-shadow: none;
  }

  /* Workspace 3-in-1 Tools Modal */
  .ws-modal-card {
    width: 100%;
    max-width: 860px;
    height: min(86vh, 720px);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 22px;
    padding: 15px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    box-shadow: var(--shadow-float);
  }
  .ws-tabs {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 4px;
    background: var(--subtle);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 3px;
    flex-shrink: 0;
  }
  .ws-tab-btn {
    min-height: 32px;
    font-size: 12.5px;
    font-weight: 650;
    background: transparent;
    border: none;
    box-shadow: none;
    color: var(--muted);
    border-radius: 9px;
  }
  .ws-tab-btn.active {
    background: var(--surface);
    color: var(--accent);
    box-shadow: var(--shadow-card);
  }
  .ws-body {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 9px;
    overflow: hidden;
  }
  .ws-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .ws-tree-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 6px 8px;
    border-radius: 9px;
    font-size: 12.5px;
    cursor: pointer;
    user-select: none;
  }
  .ws-tree-row:hover { background: var(--subtle); }
  .ws-tree-name {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    flex: 1;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ws-code-wrap {
    flex: 1;
    min-height: 0;
    overflow: auto;
    border-radius: 12px;
    border: 1px solid var(--border);
    background: var(--code-bg);
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 12px;
    line-height: 1.55;
  }
  .ws-code-line {
    display: flex;
    align-items: flex-start;
    min-width: max-content;
  }
  .ws-code-ln {
    width: 44px;
    padding: 0 8px;
    text-align: right;
    color: var(--muted);
    border-right: 1px solid var(--border);
    user-select: none;
    flex-shrink: 0;
  }
  .ws-code-txt {
    padding: 0 10px;
    white-space: pre;
    color: var(--fg);
  }
  .ws-bg-card {
    padding: 9px 11px;
    border-radius: 12px;
    border: 1px solid var(--border);
    background: var(--subtle);
    display: flex;
    flex-direction: column;
    gap: 5px;
    cursor: pointer;
  }
  .ws-bg-card.selected {
    border-color: var(--accent);
    background: var(--accent-soft);
  }
  .ws-terminal {
    flex: 1;
    min-height: 140px;
    max-height: 46%;
    overflow: auto;
    border-radius: 12px;
    border: 1px solid var(--border);
    background: #0b1018;
    color: #e2e8f0;
    padding: 10px 12px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11.5px;
    line-height: 1.5;
    white-space: pre-wrap;
    word-break: break-all;
  }
  .ws-preview-stage {
    flex: 1;
    min-height: 0;
    border-radius: 14px;
    border: 1px solid var(--border);
    background: var(--subtle);
    display: flex;
    justify-content: center;
    align-items: stretch;
    overflow: auto;
    padding: 6px;
  }
  .ws-preview-frame {
    width: 100%;
    height: 100%;
    min-height: 260px;
    border: 1px solid var(--border-strong);
    border-radius: 10px;
    background: #ffffff;
  }
  .ws-preview-frame.mobile-vp {
    width: 390px;
    max-width: 100%;
    border-radius: 18px;
    box-shadow: var(--shadow-float);
  }

  /* Diff Line Number & Annotation + Snapshots / Git Commit */
  .diff-line-row {
    display: flex;
    align-items: stretch;
    min-width: max-content;
  }
  .diff-line-row.clickable { cursor: pointer; }
  .diff-line-row.clickable:hover { filter: brightness(0.95); }
  .diff-ln {
    width: 42px;
    padding: 0 6px;
    text-align: right;
    color: var(--muted);
    font-size: 11px;
    border-right: 1px solid var(--border);
    user-select: none;
    flex-shrink: 0;
    opacity: 0.78;
  }
  .diff-line-txt {
    padding: 0 10px;
    white-space: pre;
    flex: 1;
  }
  .chip-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .prefix-chip {
    min-height: 26px;
    padding: 2px 9px;
    font-size: 11.5px;
    font-weight: 650;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--accent-text);
    border: 1px solid var(--border-accent);
    box-shadow: none;
  }
  .snapshot-card {
    padding: 10px 12px;
    border-radius: 13px;
    border: 1px solid var(--border);
    background: var(--subtle);
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .visual-card {
    margin: 6px 0;
    border: 1px solid var(--border);
    border-radius: 14px;
    background: var(--surface);
    overflow: hidden;
    box-shadow: var(--shadow-sm);
  }
  .visual-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 36px;
    padding: 6px 10px;
    border-bottom: 1px solid var(--border);
    background: var(--subtle);
  }
  .visual-title {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    font-size: 12px;
    font-weight: 650;
    color: var(--text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .visual-badge {
    flex-shrink: 0;
    padding: 1px 6px;
    border-radius: 999px;
    font-size: 10px;
    font-weight: 650;
    background: var(--accent-soft);
    color: var(--accent-text);
  }
  .visual-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }
  .visual-btn {
    min-height: 24px;
    padding: 2px 8px;
    font-size: 11px;
    font-weight: 600;
    border-radius: 7px;
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--muted);
    box-shadow: none;
  }
  .visual-btn.active {
    background: var(--accent-soft);
    color: var(--accent-text);
    border-color: var(--border-accent);
  }
  .visual-body {
    position: relative;
    background: var(--surface);
  }
  .visual-frame {
    width: 100%;
    border: 0;
    display: block;
    background: transparent;
    transition: height 120ms ease;
  }
  .visual-code {
    margin: 0;
    padding: 12px;
    max-height: 420px;
    overflow: auto;
    font-size: 11.5px;
    line-height: 1.55;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    background: var(--bg);
    color: var(--text);
    white-space: pre;
  }
  .visual-state {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 28px 14px;
    font-size: 12px;
    color: var(--muted);
  }
  .visual-state.err {
    flex-direction: column;
    color: var(--danger-fg);
  }
  .visual-fs-backdrop {
    position: fixed;
    inset: 0;
    z-index: 90;
    background: rgba(15, 23, 42, 0.58);
    backdrop-filter: blur(4px);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: max(12px, env(safe-area-inset-top)) max(12px, env(safe-area-inset-right)) max(12px, env(safe-area-inset-bottom)) max(12px, env(safe-area-inset-left));
  }
  .visual-fs-dialog {
    width: min(1040px, 100%);
    height: min(88vh, 820px);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 16px;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    box-shadow: var(--shadow-lg);
  }
  .visual-fs-frame {
    flex: 1;
    width: 100%;
    border: 0;
    display: block;
    background: transparent;
  }

  /* Computer Use Control Bar */
  .computer-use-bar {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 12px;
    padding: 8px 14px;
    font-size: 12.5px;
    line-height: 1.4;
    border-bottom: 1px solid var(--border);
    background: var(--surface);
    color: var(--fg);
  }
  .computer-use-bar.state-active {
    background: var(--danger-soft);
    border-bottom-color: var(--danger-border);
    color: var(--danger-fg);
  }
  .computer-use-bar.state-prompt {
    background: var(--warn-soft);
    border-bottom-color: var(--warn-border);
    color: var(--warn-fg);
  }
  .cu-main {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 10px;
    min-width: 0;
    flex: 1 1 220px;
  }
  .cu-title-row {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-weight: 700;
    flex-shrink: 0;
  }
  .cu-dot {
    width: 8px;
    height: 8px;
    border-radius: 999px;
    background: var(--danger);
    box-shadow: 0 0 0 3px var(--danger-soft);
    display: inline-block;
    flex-shrink: 0;
    animation: agyPulse 1.2s ease-in-out infinite;
  }
  .cu-metrics {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    font-size: 12px;
  }
  .cu-chip {
    display: inline-flex;
    align-items: center;
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--surface);
    border: 1px solid var(--border);
    color: var(--fg);
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 11.5px;
    font-weight: 600;
  }
  .computer-use-bar.state-active .cu-chip {
    border-color: var(--danger-border);
    color: var(--danger-fg);
  }
  .cu-detail {
    font-size: 12px;
    color: var(--fg-sec);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 100%;
  }
  .computer-use-bar.state-prompt .cu-detail {
    white-space: normal;
    word-break: break-word;
    color: var(--fg);
  }
  .cu-actions {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    flex-shrink: 0;
    margin-left: auto;
  }
  button.cu-stop-btn {
    background: var(--danger);
    color: #ffffff;
    border-color: var(--danger);
    font-weight: 700;
    box-shadow: none;
  }
  button.cu-close-btn {
    min-height: 32px;
    min-width: 32px;
    padding: 4px 8px;
    font-size: 13px;
    color: var(--fg-sec);
  }
  .controls-cu-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--border);
  }
  .controls-cu-hint {
    font-size: 12px;
    color: var(--muted);
  }
  @media (max-width: 520px) {
    .computer-use-bar {
      padding: 8px 12px;
    }
    .cu-actions {
      width: 100%;
      justify-content: flex-end;
      margin-left: 0;
    }
    .cu-detail {
      white-space: normal;
    }
  }
</style>
</head>
<body>
<div id="root"></div>
<script>
(() => {
  const root = document.getElementById("root");
  const THEME_KEY = "agy.lan.theme.v1";
  const PALETTE_KEY = "agy.lan.palette.v1";
  const PALETTE_CANVAS = {
    "porcelain-air": { light: "#fbfbfd", dark: "#131316", label: "晨雾白瓷", dot: "linear-gradient(135deg,#fbfbfd 50%,#18181b 50%)" },
    "linen-ecru": { light: "#f8f6f2", dark: "#151412", label: "亚麻羊皮", dot: "linear-gradient(135deg,#f8f6f2 50%,#b85d3b 50%)" },
    "celadon-sage": { light: "#f6f8f7", dark: "#111614", label: "汝窑青瓷", dot: "linear-gradient(135deg,#f6f8f7 50%,#2f7a62 50%)" },
    "titanium-slate": { light: "#f7f8fa", dark: "#111318", label: "雾银钛灰", dot: "linear-gradient(135deg,#eef0f4 50%,#4f5bd5 50%)" }
  };
  let currentTheme = "light";
  let currentPalette = "porcelain-air";
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "dark" || saved === "light") currentTheme = saved;
    const savedPalette = localStorage.getItem(PALETTE_KEY);
    if (savedPalette && PALETTE_CANVAS[savedPalette]) currentPalette = savedPalette;
  } catch {}

  function applyPalette(next) {
    currentPalette = PALETTE_CANVAS[next] ? next : "porcelain-air";
    document.documentElement.setAttribute("data-palette", currentPalette);
    try { localStorage.setItem(PALETTE_KEY, currentPalette); } catch {}
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", PALETTE_CANVAS[currentPalette][currentTheme]);
  }

  function applyTheme(next) {
    currentTheme = next === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", currentTheme);
    document.documentElement.setAttribute("data-palette", currentPalette);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", PALETTE_CANVAS[currentPalette][currentTheme]);
    try { localStorage.setItem(THEME_KEY, currentTheme); } catch {}
    const btn = document.getElementById("themeToggleBtn");
    if (btn) {
      btn.textContent = currentTheme === "dark" ? "☀" : "☾";
      btn.title = currentTheme === "dark" ? "切换浅色模式" : "切换深夜模式";
    }
    if (typeof broadcastVisualTheme === "function") {
      broadcastVisualTheme(currentTheme === "dark");
    }
  }
  applyPalette(currentPalette);
  applyTheme(currentTheme);

  function createEmptyLiveStream() {
    return {
      active: false,
      settling: false,
      turnId: null,
      startedAt: null,
      text: "",
      thinking: "",
      toolCalls: new Map(),
      timeline: [],
    };
  }

  function appendLiveThinking(delta) {
    const d = String(delta || "");
    if (!d) return;
    state.liveStream.thinking += d;
    const tl = state.liveStream.timeline;
    const last = tl[tl.length - 1];
    if (last && last.kind === "thinking") {
      last.text += d;
    } else {
      tl.push({ kind: "thinking", id: "live-think-" + tl.length, text: d });
    }
  }

  function upsertLiveTool(toolObj) {
    state.liveStream.toolCalls.set(toolObj.toolCallId, toolObj);
    const tl = state.liveStream.timeline;
    const idx = tl.findIndex((e) => e.kind === "tool" && e.tool.toolCallId === toolObj.toolCallId);
    if (idx === -1) {
      tl.push({ kind: "tool", id: "live-tool-" + toolObj.toolCallId, tool: toolObj });
    } else {
      const prev = tl[idx].tool;
      tl[idx] = {
        kind: "tool",
        id: tl[idx].id,
        tool: {
          ...prev,
          ...toolObj,
          rawInput: toolObj.rawInput || prev.rawInput,
          output: toolObj.output !== undefined ? toolObj.output : prev.output,
          changedPaths: toolObj.changedPaths || prev.changedPaths,
        },
      };
    }
  }

  const processOpenOverrides = new Map();
  const thinkExpandedIds = new Set();
  const subagentViewModes = new Map();
  const subagentOpenOverrides = new Map();
  const subagentRowExpanded = new Set();
  const renderedAssistantTexts = new Map();

  const DRAFTS_STORAGE_KEY = "agy.lan_webui.drafts.v1";
  const SNIPPETS_STORAGE_KEY = "agy.lan_webui.snippets.v1";
  const NOTIFY_PREFS_STORAGE_KEY = "agy.lan_webui.notify_prefs.v1";
  const MAX_PERSISTED_DRAFTS = 40;
  const MAX_DRAFT_CHARS = 8000;
  const MAX_NOTIFIED_KEYS = 200;

  const DEFAULT_CAPABILITIES = {
    projects: false,
    models: false,
    createSession: false,
    updateSession: false,
    diff: false,
    plans: false,
    approvals: false,
    quota: false,
    translateThought: false,
    promptQueue: false,
    contextPicker: false,
    compact: false,
    snapshots: false,
    todos: false,
    files: false,
    bgProcesses: false,
    worktree: false,
    gitCommit: false,
    preview: false,
    visualRenders: false,
    computerUse: false,
    orchestratorSettings: false,
    toolImages: false,
  };

  const BUILTIN_SNIPPETS = [
    {
      id: "builtin-review",
      title: "严格代码审查",
      content: "请对当前工作区未提交的改动进行严格代码审查，按 P0/P1/P2 列出真实缺陷并给出最小修复建议。",
      isBuiltin: true,
    },
    {
      id: "builtin-test",
      title: "运行并修复测试",
      content: "请运行当前项目的类型检查与相关单元测试；如果存在失败项，请定位根因并彻底修复。",
      isBuiltin: true,
    },
    {
      id: "builtin-explain",
      title: "梳理实现与数据流",
      content: "请用简洁的简体中文梳理当前模块的核心数据流、关键文件与边界条件。",
      isBuiltin: true,
    },
    {
      id: "builtin-commit",
      title: "生成提交说明",
      content: "请基于当前 Git Diff 生成一条符合 Conventional Commits 规范的简洁中文提交说明（仅输出建议，不执行 commit）。",
      isBuiltin: true,
    },
  ];

  function loadPersistedDrafts() {
    try {
      const raw = localStorage.getItem(DRAFTS_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
      const out = {};
      const entries = Object.entries(parsed).slice(-MAX_PERSISTED_DRAFTS);
      for (const [k, v] of entries) {
        if (typeof k === "string" && typeof v === "string" && v) {
          out[k] = v.slice(0, MAX_DRAFT_CHARS);
        }
      }
      return out;
    } catch {
      return {};
    }
  }

  function persistDraftsMap(draftsMap) {
    try {
      const entries = Object.entries(draftsMap || {})
        .filter(([k, v]) => typeof k === "string" && typeof v === "string" && v.length > 0)
        .slice(-MAX_PERSISTED_DRAFTS);
      const compact = {};
      for (const [k, v] of entries) {
        compact[k] = v.slice(0, MAX_DRAFT_CHARS);
      }
      localStorage.setItem(DRAFTS_STORAGE_KEY, JSON.stringify(compact));
    } catch {}
  }

  function loadPersistedSnippets() {
    const builtins = BUILTIN_SNIPPETS.map((s) => Object.assign({}, s));
    try {
      const raw = localStorage.getItem(SNIPPETS_STORAGE_KEY);
      if (!raw) return builtins;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return builtins;
      const custom = parsed
        .filter((s) => s && typeof s === "object" && !s.isBuiltin && typeof s.id === "string" && typeof s.title === "string" && typeof s.content === "string")
        .map((s) => ({
          id: s.id,
          title: s.title.trim().slice(0, 60) || "快捷指令",
          content: s.content.slice(0, 4000),
          isBuiltin: false,
        }));
      return builtins.concat(custom);
    } catch {
      return builtins;
    }
  }

  function persistCustomSnippets(list) {
    try {
      const custom = (list || [])
        .filter((s) => s && !s.isBuiltin)
        .map((s) => ({ id: s.id, title: s.title, content: s.content, isBuiltin: false }));
      localStorage.setItem(SNIPPETS_STORAGE_KEY, JSON.stringify(custom));
    } catch {}
  }

  function loadPersistedNotifyPrefs() {
    const def = { onApproval: true, onComplete: true, onError: true };
    try {
      const raw = localStorage.getItem(NOTIFY_PREFS_STORAGE_KEY);
      if (!raw) return def;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return def;
      return {
        onApproval: parsed.onApproval !== false,
        onComplete: parsed.onComplete !== false,
        onError: parsed.onError !== false,
      };
    } catch {
      return def;
    }
  }

  function persistNotifyPrefs(prefs) {
    try {
      localStorage.setItem(NOTIFY_PREFS_STORAGE_KEY, JSON.stringify({
        onApproval: Boolean(prefs.onApproval),
        onComplete: Boolean(prefs.onComplete),
        onError: Boolean(prefs.onError),
      }));
    } catch {}
  }

  const state = {
    authed: false,
    memToken: "",
    deviceLabel: "",
    allowRemoteFullAccess: false,
    capabilities: Object.assign({}, DEFAULT_CAPABILITIES),
    projects: [],
    models: [],
    defaultModelId: null,
    defaultThoughtLevel: null,
    orchestratorSettings: null,
    sessionOrchestratorOverrides: {},
    cliModelLabels: [],
    sessions: [],
    activeSessionId: null,
    transcript: {
      session: null,
      blocks: [],
      pendingPermissions: [],
      pendingAsks: [],
      pendingPlans: [],
      isRunning: false,
    },
    queuedPrompts: [],
    todos: [],
    draftsBySession: loadPersistedDrafts(),
    snippets: loadPersistedSnippets(),
    notifyPrefs: loadPersistedNotifyPrefs(),
    notifiedKeys: new Set(),
    chatSearchOpen: false,
    chatSearchQuery: "",
    chatSearchMatches: [],
    chatSearchIdx: 0,
    assistMode: null, // "file" | "slash" | null
    assistQuery: "",
    assistFiles: [],
    assistFilesProjectPath: null,
    assistLoading: false,
    assistError: null,
    skillsCache: { sessionId: null, items: [], loading: false },
    queueBusyIds: new Set(),
    approvals: { permissions: [], asks: [], plans: [] },
    diff: { status: null, entries: [], projectPath: null, loading: false, error: null },
    quota: { data: null, loading: false, error: null, fetchedAt: null },
    quotaModalOpen: false,
    topologyModalOpen: false,
    todoModalOpen: false,
    snippetsModalOpen: false,
    notifyModalOpen: false,
    topologyZoom: 0.95,
    view: "chat", // "chat" | "diff"
    drawerOpen: false,
    controlsOpen: false,
    newSessionOpen: false,
    connState: "connecting", // "live" | "connecting" | "offline"
    liveStream: createEmptyLiveStream(),
    autoScroll: true,
    expandedDiffFiles: new Set(),
    askMultiSelected: new Map(),
    askCustomOpen: new Set(),
    planPermSelection: new Map(),
    computerPolicy: null,
    computerGrantPrompt: null,
    computerLastAction: null,
    computerBusy: false,
    computerEmergencyShortcut: "",
  };

  let assistDebounceTimer = null;
  let assistFileReqSeq = 0;
  let assistSlashReqSeq = 0;

  function setSessionDraft(sid, text) {
    if (!sid) return;
    const val = String(text || "").slice(0, MAX_DRAFT_CHARS);
    const next = Object.assign({}, state.draftsBySession);
    delete next[sid];
    if (val.length > 0) {
      next[sid] = val;
    }
    const keys = Object.keys(next);
    while (keys.length > MAX_PERSISTED_DRAFTS) {
      const oldest = keys.shift();
      if (oldest) delete next[oldest];
    }
    state.draftsBySession = next;
    persistDraftsMap(next);
  }

  function getSessionDraft(sid) {
    if (!sid) return "";
    return state.draftsBySession[sid] || "";
  }

  function resizePromptBox(box) {
    if (!box) return;
    box.style.height = "auto";
    box.style.height = Math.min(130, Math.max(36, box.scrollHeight)) + "px";
  }

  function syncPromptBoxFromDraft(sid) {
    const box = document.getElementById("promptBox");
    if (!box) return;
    box.value = getSessionDraft(sid);
    resizePromptBox(box);
    updateComposerButton();
  }

  function closeAllModals() {
    state.quotaModalOpen = false;
    state.topologyModalOpen = false;
    state.todoModalOpen = false;
    state.snippetsModalOpen = false;
    state.notifyModalOpen = false;
    state.newSessionOpen = false;
    if (typeof closeWorkspaceToolsState === "function") {
      closeWorkspaceToolsState();
    }
    const imgLb = document.getElementById("toolImageLightboxOverlay");
    if (imgLb) imgLb.remove();
    const host = document.getElementById("modalHost");
    if (host) host.innerHTML = "";
  }

  let eventSource = null;
  let globalEscapeBound = false;
  let connectSeq = 0;
  let reconnectAttempt = 0;
  let reconnectTimer = null;
  let reloadTimer = null;
  let computerUseTimer = null;
  let rafStreamPending = false;
  let toastTimer = null;
  const thoughtTransCache = new Map();
  const thoughtTransInFlight = new Set();
  const thoughtShowOriginal = new Set();

  const TOOL_IMAGE_EXTS = [".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".ico", ".avif", ".svg"];
  const TOOL_IMAGE_INPUT_KEYS = ["path", "Path", "filePath", "file_path", "TargetFile", "relPath", "outputPath", "imagePath", "AbsolutePath"];
  const MAX_TOOL_IMAGE_CACHE = 48;
  const toolImageCache = new Map();
  const toolImageInFlight = new Set();
  const toolImageFailed = new Set();
  const toolImageLightboxGroups = new Map();

  function cleanToolImgPath(rawPath) {
    let cleaned = String(rawPath || "").trim();
    if (
      (cleaned.startsWith("<") && cleaned.endsWith(">")) ||
      (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
      (cleaned.startsWith("'") && cleaned.endsWith("'"))
    ) {
      cleaned = cleaned.slice(1, -1).trim();
    }
    return cleaned;
  }

  function isPreviewableImagePath(rawPath) {
    if (typeof rawPath !== "string") return false;
    const cleaned = cleanToolImgPath(rawPath);
    if (!cleaned || /[\\r\\n\\0\\x00-\\x1f\\x7f]/.test(cleaned)) return false;
    if (/^(?:https?:|data:|blob:|javascript:|vbscript:|about:)/i.test(cleaned)) return false;
    let normalized = cleaned.replace(/[?#].*$/, "");
    if (/^file:\\/\\//i.test(normalized)) {
      normalized = normalized.replace(/^file:\\/\\//i, "");
      try { normalized = decodeURIComponent(normalized); } catch {}
    }
    const lower = normalized.replace(/\\\\/g, "/").toLowerCase();
    const baseName = lower.split("/").pop() || "";
    return TOOL_IMAGE_EXTS.some((ext) => baseName.length > ext.length && baseName.endsWith(ext));
  }

  function normalizeToolImgKey(rawPath) {
    let cleaned = cleanToolImgPath(rawPath).replace(/[?#].*$/, "");
    if (/^file:\\/\\//i.test(cleaned)) {
      cleaned = cleaned.replace(/^file:\\/\\//i, "");
      try { cleaned = decodeURIComponent(cleaned); } catch {}
    }
    cleaned = cleaned.replace(/\\\\/g, "/");
    cleaned = cleaned.replace(/^\\/([a-zA-Z]:\\/)/, "$1");
    cleaned = cleaned.replace(/^\\.\\//, "");
    return cleaned.toLowerCase();
  }

  function extractToolImgBasename(rawPath) {
    const cleaned = cleanToolImgPath(rawPath).replace(/[?#].*$/, "");
    const segs = cleaned.replace(/\\\\/g, "/").split("/").filter(Boolean);
    return segs[segs.length - 1] || (cleaned || "image");
  }

  function extractToolCallImagePaths(tool) {
    if (!tool || typeof tool !== "object") return [];
    const seen = new Set();
    const out = [];
    const pushIfImage = (raw) => {
      if (out.length >= 8 || typeof raw !== "string") return;
      const candidate = cleanToolImgPath(raw);
      if (!isPreviewableImagePath(candidate)) return;
      const key = normalizeToolImgKey(candidate);
      if (!key || seen.has(key)) return;
      seen.add(key);
      out.push(candidate);
    };
    if (Array.isArray(tool.changedPaths)) {
      for (const p of tool.changedPaths) pushIfImage(p);
    }
    if (tool.rawInput && typeof tool.rawInput === "object") {
      for (const k of TOOL_IMAGE_INPUT_KEYS) pushIfImage(tool.rawInput[k]);
    }
    if (typeof tool.output === "string" && tool.output.trim()) {
      const output = tool.output;
      const savedLineRe = /Saved(?:\\s+image)?(?:\\s+file)?\\s*(?:to)?:\\s*([^\\r\\n]+)/gi;
      for (const m of output.matchAll(savedLineRe)) {
        if (m[1]) pushIfImage(m[1]);
      }
      const mdImgRe = /!\\[[^\\]]*\\]\\(([^)\\r\\n]+)\\)/g;
      for (const m of output.matchAll(mdImgRe)) {
        if (m[1]) {
          const rawDest = m[1].trim().replace(/\\s+(?:"[^"]*"|'[^']*')\\s*$/, "");
          pushIfImage(rawDest);
        }
      }
      const jsonPathRe = /"(?:savedPath|filePath|imagePath|outputPath|path)"\\s*:\\s*"((?:[^"\\\\]|\\\\.)+)"/gi;
      for (const m of output.matchAll(jsonPathRe)) {
        if (m[1]) {
          const unescaped = m[1].replace(/\\\\\\\\/g, "\\\\").replace(/\\\\\\//g, "/").replace(/\\\\"/g, '"');
          pushIfImage(unescaped);
        }
      }
    }
    return out;
  }

  function collectToolViewedImages(tools, maxImages = 12) {
    if (!Array.isArray(tools) || tools.length === 0 || maxImages <= 0) return [];
    const entries = new Map();
    for (const tool of tools) {
      if (!tool || tool.status === "failed") continue;
      const isInFlight = tool.status === "pending" || tool.status === "in_progress";
      const paths = extractToolCallImagePaths(tool);
      for (const p of paths) {
        const key = normalizeToolImgKey(p);
        if (!key) continue;
        const existing = entries.get(key);
        if (existing) {
          if (!isInFlight) existing.pending = false;
        } else if (entries.size < maxImages) {
          entries.set(key, { path: p, pending: isInFlight });
        }
      }
    }
    return Array.from(entries.values()).map((it) => ({
      path: it.path,
      label: extractToolImgBasename(it.path),
      pending: it.pending,
    }));
  }

  function getCachedToolImage(cacheKey) {
    const hit = toolImageCache.get(cacheKey);
    if (!hit) return null;
    toolImageCache.delete(cacheKey);
    toolImageCache.set(cacheKey, hit);
    return hit;
  }

  function setCachedToolImage(cacheKey, value) {
    if (toolImageCache.has(cacheKey)) {
      toolImageCache.delete(cacheKey);
    } else if (toolImageCache.size >= MAX_TOOL_IMAGE_CACHE) {
      const oldest = toolImageCache.keys().next().value;
      if (oldest !== undefined) toolImageCache.delete(oldest);
    }
    toolImageCache.set(cacheKey, value);
  }

  function requestToolImage(sessionId, rawPath, onReady) {
    if (!sessionId || !rawPath) return;
    const cacheKey = sessionId + "|" + rawPath;
    if (toolImageCache.has(cacheKey) || toolImageInFlight.has(cacheKey) || toolImageFailed.has(cacheKey)) return;
    toolImageInFlight.add(cacheKey);
    api("/api/sessions/" + encodeURIComponent(sessionId) + "/images/read?path=" + encodeURIComponent(rawPath))
      .then((res) => {
        if (res && res.ok && res.dataUrl) {
          setCachedToolImage(cacheKey, {
            dataUrl: res.dataUrl,
            fileName: res.fileName || extractToolImgBasename(rawPath),
          });
          if (typeof onReady === "function") onReady();
        } else {
          toolImageFailed.add(cacheKey);
          if (typeof onReady === "function") onReady();
        }
      })
      .catch(() => {
        toolImageFailed.add(cacheKey);
        if (typeof onReady === "function") onReady();
      })
      .finally(() => {
        toolImageInFlight.delete(cacheKey);
      });
  }

  function openToolImageLightbox(items, initialIndex) {
    if (!Array.isArray(items) || items.length === 0) return;
    const prev = document.getElementById("toolImageLightboxOverlay");
    if (prev) prev.remove();
    let idx = Math.max(0, Math.min(items.length - 1, Number(initialIndex) || 0));
    const overlay = document.createElement("div");
    overlay.id = "toolImageLightboxOverlay";
    overlay.className = "tool-img-lightbox";

    const close = () => {
      document.removeEventListener("keydown", onKey);
      overlay.remove();
    };
    const onKey = (ev) => {
      if (ev.key === "Escape") close();
      else if (ev.key === "ArrowLeft" && items.length > 1) {
        idx = (idx - 1 + items.length) % items.length;
        renderStage();
      } else if (ev.key === "ArrowRight" && items.length > 1) {
        idx = (idx + 1) % items.length;
        renderStage();
      }
    };
    document.addEventListener("keydown", onKey);

    const renderStage = () => {
      const cur = items[idx];
      const countText = items.length > 1 ? " (" + (idx + 1) + "/" + items.length + ")" : "";
      overlay.innerHTML =
        '<div class="tool-img-lightbox-top">' +
          '<span class="tool-img-lightbox-name">' + escapeHtml((cur.label || "image") + countText) + '</span>' +
          '<button type="button" class="compact" id="toolImgLbClose" style="height:36px;padding:0 14px;border-radius:999px;background:rgba(255,255,255,0.16);color:#f8fafc;border-color:rgba(255,255,255,0.28);font-weight:600">✕ 关闭</button>' +
        '</div>' +
        '<div class="tool-img-lightbox-stage">' +
          (items.length > 1 ? '<button type="button" class="tool-img-lightbox-nav prev" id="toolImgLbPrev">‹</button>' : "") +
          '<img src="' + escapeHtml(cur.dataUrl) + '" alt="' + escapeHtml(cur.label || "image") + '" id="toolImgLbImg" />' +
          (items.length > 1 ? '<button type="button" class="tool-img-lightbox-nav next" id="toolImgLbNext">›</button>' : "") +
        '</div>' +
        '<div class="tool-img-lightbox-bottom">' +
          '<button type="button" class="tool-img-lightbox-close-pill" id="toolImgLbCloseBottom">✕ 关闭预览</button>' +
        '</div>';
      const closeBtn = overlay.querySelector("#toolImgLbClose");
      if (closeBtn) closeBtn.onclick = (e) => { e.stopPropagation(); close(); };
      const closeBottomBtn = overlay.querySelector("#toolImgLbCloseBottom");
      if (closeBottomBtn) closeBottomBtn.onclick = (e) => { e.stopPropagation(); close(); };
      const imgEl = overlay.querySelector("#toolImgLbImg");
      if (imgEl) imgEl.onclick = close;
      const prevBtn = overlay.querySelector("#toolImgLbPrev");
      if (prevBtn) prevBtn.onclick = (e) => { e.stopPropagation(); idx = (idx - 1 + items.length) % items.length; renderStage(); };
      const nextBtn = overlay.querySelector("#toolImgLbNext");
      if (nextBtn) nextBtn.onclick = (e) => { e.stopPropagation(); idx = (idx + 1) % items.length; renderStage(); };
    };

    let touchStartX = 0;
    let touchStartY = 0;
    let touchActive = false;
    overlay.addEventListener("touchstart", (ev) => {
      if (ev.touches && ev.touches.length === 1) {
        touchStartX = ev.touches[0].clientX;
        touchStartY = ev.touches[0].clientY;
        touchActive = true;
      } else {
        touchActive = false;
      }
    }, { passive: true });
    overlay.addEventListener("touchend", (ev) => {
      if (!touchActive || !ev.changedTouches || ev.changedTouches.length === 0) return;
      touchActive = false;
      const dx = ev.changedTouches[0].clientX - touchStartX;
      const dy = ev.changedTouches[0].clientY - touchStartY;
      if (dy > 65 && dy > Math.abs(dx) * 1.15) {
        close();
      } else if (items.length > 1 && Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        idx = dx < 0 ? (idx + 1) % items.length : (idx - 1 + items.length) % items.length;
        renderStage();
      }
    }, { passive: true });

    overlay.onclick = (ev) => {
      if (ev.target === overlay || ev.target === overlay.querySelector(".tool-img-lightbox-stage")) close();
    };
    renderStage();
    document.body.appendChild(overlay);
  }
  let liveThinkTransTimer = null;
  let liveThinkLastLen = 0;
  let liveThinkTranslated = "";
  let liveThinkShowOriginal = false;

  function isLikelyEnglishThought(text) {
    const trimmed = String(text || "").trim();
    if (trimmed.length < 12) return false;
    let latin = 0;
    let cjk = 0;
    for (let i = 0; i < trimmed.length; i += 1) {
      const code = trimmed.charCodeAt(i);
      if ((code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3400 && code <= 0x4dbf)) cjk += 1;
      else if ((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)) latin += 1;
    }
    if (latin < 12) return false;
    return cjk / (latin + cjk) < 0.18;
  }

  function cacheThoughtTrans(orig, zh) {
    if (thoughtTransCache.size >= 200) {
      const oldest = thoughtTransCache.keys().next().value;
      if (oldest !== undefined) thoughtTransCache.delete(oldest);
    }
    thoughtTransCache.set(orig, zh);
  }

  function requestThoughtTranslation(rawText, onDone) {
    if (!state.capabilities.translateThought || !isLikelyEnglishThought(rawText)) return;
    if (thoughtTransCache.has(rawText) || thoughtTransInFlight.has(rawText)) return;
    thoughtTransInFlight.add(rawText);
    api("/api/thoughts/translate", {
      method: "POST",
      body: JSON.stringify({ text: rawText, targetLang: "zh-CN" }),
    })
      .then((res) => {
        if (res && res.translated && res.text) {
          cacheThoughtTrans(rawText, res.text);
          if (typeof onDone === "function") onDone(res.text);
        }
      })
      .catch(() => {})
      .finally(() => {
        thoughtTransInFlight.delete(rawText);
      });
  }

  function scheduleLiveThoughtTranslation(rawText) {
    if (!state.capabilities.translateThought || !isLikelyEnglishThought(rawText)) return;
    const cached = thoughtTransCache.get(rawText);
    if (cached) {
      liveThinkTranslated = cached;
      return;
    }
    const delta = rawText.length - liveThinkLastLen;
    if (liveThinkTransTimer && delta < 160) return;
    clearTimeout(liveThinkTransTimer);
    const delayMs = delta >= 160 ? 500 : 1200;
    liveThinkTransTimer = setTimeout(() => {
      liveThinkTransTimer = null;
      const snapshot = state.liveStream.thinking;
      if (!snapshot || !isLikelyEnglishThought(snapshot)) return;
      liveThinkLastLen = snapshot.length;
      api("/api/thoughts/translate", {
        method: "POST",
        body: JSON.stringify({ text: snapshot, targetLang: "zh-CN" }),
      })
        .then((res) => {
          if (res && res.translated && res.text) {
            cacheThoughtTrans(snapshot, res.text);
            if (state.liveStream.thinking === snapshot || state.liveStream.thinking.startsWith(snapshot)) {
              liveThinkTranslated = res.text;
              scheduleLiveStreamRender();
            }
          }
        })
        .catch(() => {});
    }, delayMs);
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[ch]));
  }

  function showToast(msg) {
    let el = document.getElementById("agyToast");
    if (!el) {
      el = document.createElement("div");
      el.id = "agyToast";
      el.className = "toast";
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2600);
  }

  const VISUAL_SANDBOX_CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:; form-action 'none'; base-uri 'none';";
  const VISUAL_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;
  const VISUAL_CACHE_LIMIT = 60;
  const VISUAL_MIN_HEIGHT = 80;
  const VISUAL_MAX_HEIGHT = 2000;
  const VISUAL_DEFAULT_HEIGHT = 360;
  const visualHtmlCache = new Map();
  const visualHtmlInFlight = new Map();
  const visualInlineStore = new Map();
  const visualFrameRegistry = new Map();
  let visualFrameSeq = 0;
  let visualInlineSeq = 0;
  let activeVisualFullscreenCleanup = null;

  function clampVisualHeight(raw, maxCap) {
    const cap = typeof maxCap === "number" ? maxCap : VISUAL_MAX_HEIGHT;
    if (typeof raw !== "number" || !isFinite(raw)) return VISUAL_DEFAULT_HEIGHT;
    return Math.max(VISUAL_MIN_HEIGHT, Math.min(cap, Math.round(raw)));
  }

  function getVisualThemeVars(isDark) {
    if (isDark) {
      return {
        "--background": "transparent",
        "--foreground": "#f1f5f9",
        "--card": "#171e29",
        "--card-foreground": "#f1f5f9",
        "--muted": "#1e2736",
        "--muted-foreground": "#94a3b8",
        "--border": "rgba(255, 255, 255, 0.11)",
        "--accent": "#3b82f6",
        "--accent-foreground": "#ffffff",
        "--success": "#34d399",
        "--warning": "#fbbf24",
        "--destructive": "#f87171",
        "--info": "#38bdf8",
        "--chart-1": "#60a5fa",
        "--chart-2": "#22d3ee",
        "--chart-3": "#fbbf24",
        "--chart-4": "#a78bfa",
        "--chart-5": "#fb7185",
        "--chart-6": "#34d399",
        "--radius": "12px",
        "--font-sans": '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif',
        "--font-mono": "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
        "--bg": "transparent",
        "--surface": "#171e29",
        "--fg": "#f1f5f9",
        "--error": "#f87171",
      };
    }
    return {
      "--background": "transparent",
      "--foreground": "#111827",
      "--card": "#ffffff",
      "--card-foreground": "#111827",
      "--muted": "#f3f4f6",
      "--muted-foreground": "#4b5563",
      "--border": "rgba(15, 23, 42, 0.1)",
      "--accent": "#2563eb",
      "--accent-foreground": "#ffffff",
      "--success": "#16a34a",
      "--warning": "#d97706",
      "--destructive": "#dc2626",
      "--info": "#0284c7",
      "--chart-1": "#2563eb",
      "--chart-2": "#0891b2",
      "--chart-3": "#d97706",
      "--chart-4": "#7c3aed",
      "--chart-5": "#e11d48",
      "--chart-6": "#059669",
      "--radius": "12px",
      "--font-sans": '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif',
      "--font-mono": "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
      "--bg": "transparent",
      "--surface": "#ffffff",
      "--fg": "#111827",
      "--error": "#dc2626",
    };
  }

  function isAsciiWs(c) {
    return c === 32 || c === 9 || c === 10 || c === 13 || c === 12;
  }

  function scanHtmlTagEnd(html, start) {
    let quote = 0;
    for (let i = start + 1; i < html.length; i += 1) {
      const ch = html.charCodeAt(i);
      if (quote !== 0) {
        if (ch === quote) quote = 0;
        continue;
      }
      if (ch === 34 || ch === 39) quote = ch;
      else if (ch === 62) return i;
    }
    return -1;
  }

  function isSelfClosingHtmlTag(html, tagStart, tagEnd) {
    let i = tagEnd - 1;
    while (i > tagStart && isAsciiWs(html.charCodeAt(i))) i -= 1;
    return html.charCodeAt(i) === 47;
  }

  function matchHtmlTagNameAt(html, pos, name) {
    if (html.slice(pos + 1, pos + 1 + name.length).toLowerCase() !== name) return false;
    const nextIdx = pos + 1 + name.length;
    if (nextIdx >= html.length) return false;
    const ch = html.charCodeAt(nextIdx);
    return isAsciiWs(ch) || ch === 62 || ch === 47;
  }

  function findRealHeadInsertIdx(html) {
    let pos = html.charCodeAt(0) === 0xfeff ? 1 : 0;
    let seenDoctype = false;
    let seenHtml = false;
    while (pos < html.length) {
      while (pos < html.length && isAsciiWs(html.charCodeAt(pos))) pos += 1;
      if (pos >= html.length) return null;
      if (html.charCodeAt(pos) !== 60) return null;
      if (html.startsWith("<!--", pos)) {
        const closeIdx = html.indexOf("-->", pos + 4);
        if (closeIdx === -1) return null;
        pos = closeIdx + 3;
        continue;
      }
      if (
        !seenDoctype &&
        !seenHtml &&
        html.slice(pos, pos + 9).toLowerCase() === "<!doctype" &&
        pos + 9 < html.length &&
        (isAsciiWs(html.charCodeAt(pos + 9)) || html.charCodeAt(pos + 9) === 62)
      ) {
        const tagEnd = scanHtmlTagEnd(html, pos);
        if (tagEnd === -1) return null;
        seenDoctype = true;
        pos = tagEnd + 1;
        continue;
      }
      if (!seenHtml && matchHtmlTagNameAt(html, pos, "html")) {
        const tagEnd = scanHtmlTagEnd(html, pos);
        if (tagEnd === -1 || isSelfClosingHtmlTag(html, pos, tagEnd)) return null;
        seenHtml = true;
        pos = tagEnd + 1;
        continue;
      }
      if (matchHtmlTagNameAt(html, pos, "head")) {
        const tagEnd = scanHtmlTagEnd(html, pos);
        if (tagEnd === -1 || isSelfClosingHtmlTag(html, pos, tagEnd)) return null;
        return tagEnd + 1;
      }
      return null;
    }
    return null;
  }

  function findRealHtmlOpenRange(html) {
    let pos = html.charCodeAt(0) === 0xfeff ? 1 : 0;
    let seenDoctype = false;
    while (pos < html.length) {
      while (pos < html.length && isAsciiWs(html.charCodeAt(pos))) pos += 1;
      if (pos >= html.length || html.charCodeAt(pos) !== 60) return null;
      if (html.startsWith("<!--", pos)) {
        const closeIdx = html.indexOf("-->", pos + 4);
        if (closeIdx === -1) return null;
        pos = closeIdx + 3;
        continue;
      }
      if (
        !seenDoctype &&
        html.slice(pos, pos + 9).toLowerCase() === "<!doctype" &&
        pos + 9 < html.length &&
        (isAsciiWs(html.charCodeAt(pos + 9)) || html.charCodeAt(pos + 9) === 62)
      ) {
        const tagEnd = scanHtmlTagEnd(html, pos);
        if (tagEnd === -1) return null;
        seenDoctype = true;
        pos = tagEnd + 1;
        continue;
      }
      if (matchHtmlTagNameAt(html, pos, "html")) {
        const tagEnd = scanHtmlTagEnd(html, pos);
        if (tagEnd === -1 || isSelfClosingHtmlTag(html, pos, tagEnd)) return null;
        return { start: pos, end: tagEnd + 1 };
      }
      return null;
    }
    return null;
  }

  function enforceVisualCsp(html) {
    const cspMeta = '<meta http-equiv="Content-Security-Policy" content="' + VISUAL_SANDBOX_CSP + '" />';
    const stripped = String(html || "").replace(
      /<meta\\b[^>]*\\bhttp-equiv\\s*=\\s*(?:"[^"]*content-security-policy[^"]*"|'[^']*content-security-policy[^']*'|[^\\s>]*content-security-policy[^\\s>]*)[^>]*>/gi,
      "",
    );
    const insertAt = findRealHeadInsertIdx(stripped);
    if (insertAt !== null) {
      return stripped.slice(0, insertAt) + "\\n  " + cspMeta + stripped.slice(insertAt);
    }
    return '<!DOCTYPE html><html><head><meta charset="UTF-8" />' + cspMeta + "</head><body>" + stripped + "</body></html>";
  }

  function buildVisualSrcDoc(rawHtml, opts) {
    const isDark = Boolean(opts && opts.isDark);
    const frameId = String((opts && opts.frameId) || "vframe");
    const isSvg = Boolean(opts && opts.isSvg);
    const vars = getVisualThemeVars(isDark);
    const varLines = Object.keys(vars).map((k) => "  " + k + ": " + vars[k] + ";").join("\\n");
    const themeTag =
      '<style id="agy-visual-theme">\\n' +
      ":root {\\n  color-scheme: " + (isDark ? "dark" : "light") + ";\\n" + varLines + "\\n}\\n" +
      "*, *::before, *::after { box-sizing: border-box; }\\n" +
      "html, body { margin: 0; padding: 0; background: transparent; color: var(--foreground); font-family: var(--font-sans); font-size: 13.5px; line-height: 1.55; -webkit-font-smoothing: antialiased; overflow-x: auto; }\\n" +
      "svg, img { max-width: 100%; height: auto; }\\n" +
      "table { border-collapse: collapse; width: 100%; }\\n" +
      "th, td { border-bottom: 1px solid var(--border); padding: 8px 10px; text-align: left; }\\n" +
      "th { color: var(--muted-foreground); font-weight: 600; font-size: 12px; }\\n" +
      ".agy-svg-wrap { display: flex; justify-content: center; align-items: center; width: 100%; padding: 8px; }\\n" +
      "</style>";
    const runtimeScript =
      "<scr" + 'ipt data-agy-visual-runtime="1">\\n' +
      "(function(){\\n" +
      "  var frameId = " + JSON.stringify(frameId) + ";\\n" +
      "  var MIN_H = " + VISUAL_MIN_HEIGHT + ", MAX_H = " + VISUAL_MAX_HEIGHT + ", lastHeight = 0, observerAttached = false;\\n" +
      "  function measureHeight(){\\n" +
      "    var b = document.body, d = document.documentElement;\\n" +
      "    if (!b && !d) return 0;\\n" +
      "    var bs = b ? b.scrollHeight : 0, bo = b ? b.offsetHeight : 0, rb = 0;\\n" +
      "    if (b) {\\n" +
      "      for (var i = 0; i < b.children.length; i += 1) {\\n" +
      "        var c = b.children[i];\\n" +
      '        if (!c || c.tagName === "SCRIPT" || c.tagName === "STYLE") continue;\\n' +
      "        var r = c.getBoundingClientRect();\\n" +
      "        if (r && r.bottom > rb) rb = r.bottom;\\n" +
      "      }\\n" +
      "    }\\n" +
      "    var raw = Math.max(bs, bo, Math.ceil(rb));\\n" +
      "    if (!raw || !isFinite(raw)) return 0;\\n" +
      "    return Math.max(MIN_H, Math.min(MAX_H, Math.ceil(raw)));\\n" +
      "  }\\n" +
      "  function reportHeight(force){\\n" +
      "    var h = measureHeight();\\n" +
      "    if (h <= 0 || !window.parent) return;\\n" +
      "    if (!force && Math.abs(h - lastHeight) <= 1) return;\\n" +
      "    lastHeight = h;\\n" +
      '    try { window.parent.postMessage({ type: "agy-visual-height", frameId: frameId, height: h }, "*"); } catch (_) {}\\n' +
      "  }\\n" +
      "  function attachBodyObserver(){\\n" +
      '    if (observerAttached || typeof ResizeObserver === "undefined" || !document.body) return;\\n' +
      "    observerAttached = true;\\n" +
      "    try { new ResizeObserver(function(){ reportHeight(false); }).observe(document.body); } catch (_) {}\\n" +
      "  }\\n" +
      '  window.addEventListener("message", function(ev){\\n' +
      "    var data = ev && ev.data;\\n" +
      '    if (!data || typeof data !== "object") return;\\n' +
      '    if (data.type === "agy-visual-theme" && (!data.frameId || data.frameId === frameId)) {\\n' +
      "      var dark = Boolean(data.isDark);\\n" +
      "      var r = document.documentElement;\\n" +
      "      if (r) {\\n" +
      '        r.setAttribute("data-theme", dark ? "dark" : "light");\\n' +
      '        r.style.colorScheme = dark ? "dark" : "light";\\n' +
      "        var vs = data.variables;\\n" +
      '        if (vs && typeof vs === "object") {\\n' +
      "          for (var k in vs) {\\n" +
      '            if (Object.prototype.hasOwnProperty.call(vs, k) && k.indexOf("--") === 0) r.style.setProperty(k, String(vs[k]));\\n' +
      "          }\\n" +
      "        }\\n" +
      "      }\\n" +
      "      reportHeight(false);\\n" +
      "    }\\n" +
      "  });\\n" +
      '  window.addEventListener("DOMContentLoaded", function(){ attachBodyObserver(); reportHeight(true); });\\n' +
      '  window.addEventListener("load", function(){ attachBodyObserver(); reportHeight(true); });\\n' +
      "  attachBodyObserver();\\n" +
      "  setTimeout(function(){ attachBodyObserver(); reportHeight(true); }, 60);\\n" +
      "  setTimeout(function(){ reportHeight(false); }, 240);\\n" +
      "  setTimeout(function(){ reportHeight(false); }, 600);\\n" +
      "})();\\n" +
      "</scr" + "ipt>";

    const trimmed = String(rawHtml || "").trim();
    const realHeadIdx = !isSvg ? findRealHeadInsertIdx(trimmed) : null;
    let assembled = "";
    if (realHeadIdx !== null) {
      let doc = trimmed.slice(0, realHeadIdx) + "\\n" + themeTag + "\\n" + runtimeScript + "\\n" + trimmed.slice(realHeadIdx);
      const htmlRange = findRealHtmlOpenRange(doc);
      if (htmlRange) {
        const openTag = doc.slice(htmlRange.start, htmlRange.end);
        if (!/\\bdata-theme\\s*=/i.test(openTag)) {
          const tagged = '<html data-theme="' + (isDark ? "dark" : "light") + '"' + openTag.slice(5);
          doc = doc.slice(0, htmlRange.start) + tagged + doc.slice(htmlRange.end);
        }
      }
      assembled = doc;
    } else {
      const bodyInner = isSvg ? '<div class="agy-svg-wrap">' + trimmed + "</div>" : trimmed;
      assembled =
        '<!DOCTYPE html><html lang="zh-CN" data-theme="' + (isDark ? "dark" : "light") + '">' +
        '<head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" />' +
        themeTag + runtimeScript + "</head><body>" + bodyInner + "</body></html>";
    }
    return enforceVisualCsp(assembled);
  }

  function tryParseVisualRecord(raw) {
    if (!raw) return null;
    if (typeof raw === "object" && !Array.isArray(raw)) return raw;
    if (typeof raw !== "string") return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const candidates = [];
    if (trimmed.startsWith("{")) {
      candidates.push(trimmed);
    } else {
      const firstBrace = trimmed.indexOf("{");
      const lastBrace = trimmed.lastIndexOf("}");
      if (firstBrace >= 0 && lastBrace > firstBrace) {
        candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
      }
    }
    for (const candidate of candidates) {
      try {
        const parsed = JSON.parse(candidate);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
      } catch {}
    }
    return null;
  }

  function makeInlineVisualFallbackId(seed) {
    const str = String(seed || "");
    const cleaned = str.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48);
    if (cleaned.length >= 8) return ("inl_" + cleaned).slice(0, 64);
    let hash = 2166136261;
    for (let i = 0; i < str.length; i += 1) {
      hash ^= str.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const hex = (hash >>> 0).toString(16).padStart(8, "0");
    return ("inl_" + cleaned + hex).slice(0, 64);
  }

  function isVisualTitleOrName(tool) {
    if (!tool) return false;
    const title = String(tool.title || "").trim().toLowerCase();
    if (
      title === "html_render" ||
      title.endsWith("_html_render") ||
      title.endsWith(":html_render") ||
      title.includes("/html_render") ||
      title.includes(" html_render")
    ) {
      return true;
    }
    const inputObj = tryParseVisualRecord(tool.rawInput);
    return Boolean(inputObj && typeof inputObj.name === "string" && inputObj.name.trim().toLowerCase() === "html_render");
  }

  function extractVisualRef(tool) {
    if (!tool) return null;
    const inputObj = tryParseVisualRecord(tool.rawInput);
    const outObj = tryParseVisualRecord(tool.output);
    if (outObj) {
      const nested = outObj.visualRender && typeof outObj.visualRender === "object" && !Array.isArray(outObj.visualRender)
        ? outObj.visualRender
        : outObj;
      const visualId = nested.visualId;
      if (typeof visualId === "string" && VISUAL_ID_RE.test(visualId)) {
        const titleRaw =
          (typeof nested.title === "string" && nested.title.trim()) ||
          (inputObj && typeof inputObj.title === "string" && inputObj.title.trim()) ||
          "Visual Reply";
        const heightRaw =
          typeof nested.height === "number"
            ? nested.height
            : (inputObj && typeof inputObj.height === "number" ? inputObj.height : undefined);
        return {
          visualId,
          title: titleRaw.slice(0, 120),
          height: clampVisualHeight(heightRaw, VISUAL_MAX_HEIGHT),
        };
      }
    }
    if (
      isVisualTitleOrName(tool) &&
      tool.status !== "in_progress" &&
      tool.status !== "pending" &&
      tool.status !== "failed" &&
      inputObj &&
      typeof inputObj.html === "string" &&
      inputObj.html.trim().length > 0
    ) {
      const titleRaw = (typeof inputObj.title === "string" && inputObj.title.trim()) || "Visual Reply";
      const heightRaw = typeof inputObj.height === "number" ? inputObj.height : undefined;
      const seed = tool.toolCallId || (titleRaw + ":" + inputObj.html.length + ":" + inputObj.html.slice(0, 64));
      return {
        visualId: makeInlineVisualFallbackId(seed),
        title: titleRaw.slice(0, 120),
        height: clampVisualHeight(heightRaw, VISUAL_MAX_HEIGHT),
        inlineHtml: inputObj.html,
      };
    }
    return null;
  }

  function isVisualToolCall(tool) {
    if (!tool) return false;
    if (extractVisualRef(tool)) return true;
    return isVisualTitleOrName(tool);
  }

  function extractVisualFromBlock(b) {
    if (!b || b.kind !== "tool_call") return null;
    const payload = b.payload || {};
    const toolCallId = String(payload.toolCallId || b.id || "");
    const toolLike = {
      toolCallId,
      title: typeof payload.title === "string" ? payload.title : (typeof payload.name === "string" ? payload.name : ""),
      kind: typeof payload.kind === "string" ? payload.kind : "",
      status: typeof payload.status === "string" ? payload.status : "completed",
      rawInput: payload.rawInput,
      output: payload.output,
    };
    if (!isVisualToolCall(toolLike)) return null;
    const ref = extractVisualRef(toolLike);
    if (!ref) return null;
    return {
      toolCallId,
      reference: ref,
    };
  }

  function partitionLiveVisuals(entries) {
    const byCallId = new Map();
    for (const e of entries) {
      if (!e || e.kind !== "tool" || !e.tool) continue;
      if (!isVisualToolCall(e.tool)) continue;
      const ref = extractVisualRef(e.tool);
      if (!ref) continue;
      byCallId.set(e.tool.toolCallId, ref);
    }
    if (byCallId.size === 0) return { procEntries: entries, visuals: [] };
    const procEntries = [];
    const emitted = new Set();
    const visuals = [];
    for (const e of entries) {
      if (e && e.kind === "tool" && e.tool && byCallId.has(e.tool.toolCallId)) {
        const ref = byCallId.get(e.tool.toolCallId);
        if (ref && !emitted.has(ref.visualId)) {
          emitted.add(ref.visualId);
          visuals.push(ref);
        }
        continue;
      }
      procEntries.push(e);
    }
    return { procEntries, visuals };
  }

  function fetchVisualHtml(visualId) {
    if (!visualId || !VISUAL_ID_RE.test(visualId)) {
      return Promise.reject(new Error("无效的视觉卡片 ID"));
    }
    if (visualHtmlCache.has(visualId)) {
      const cached = visualHtmlCache.get(visualId);
      visualHtmlCache.delete(visualId);
      visualHtmlCache.set(visualId, cached);
      return Promise.resolve(cached);
    }
    if (visualHtmlInFlight.has(visualId)) {
      return visualHtmlInFlight.get(visualId);
    }
    const reqPromise = api("/api/visuals/" + encodeURIComponent(visualId))
      .then((res) => {
        if (!res || typeof res.html !== "string") {
          throw new Error("未返回有效的 HTML 视觉内容");
        }
        const serverTitle = typeof res.title === "string" && res.title.trim() ? res.title.trim() : "";
        const serverHeight =
          typeof res.height === "number" && isFinite(res.height) && res.height > 0
            ? clampVisualHeight(res.height, VISUAL_MAX_HEIGHT)
            : null;
        const entry = {
          visualId: res.visualId || visualId,
          title: serverTitle,
          height: serverHeight,
          html: res.html,
        };
        visualHtmlCache.set(visualId, entry);
        if (visualHtmlCache.size > VISUAL_CACHE_LIMIT) {
          const oldest = visualHtmlCache.keys().next().value;
          if (oldest !== undefined) visualHtmlCache.delete(oldest);
        }
        return entry;
      })
      .finally(() => {
        visualHtmlInFlight.delete(visualId);
      });
    visualHtmlInFlight.set(visualId, reqPromise);
    return reqPromise;
  }

  function pruneDetachedVisualFrames() {
    for (const [fid, rec] of Array.from(visualFrameRegistry.entries())) {
      if (!rec || !rec.iframe || !rec.iframe.isConnected) {
        visualFrameRegistry.delete(fid);
      }
    }
  }

  function postVisualThemeToFrame(frame, fid, isDark) {
    if (!frame || !frame.contentWindow) return;
    try {
      frame.contentWindow.postMessage(
        { type: "agy-visual-theme", frameId: fid, isDark: Boolean(isDark), variables: getVisualThemeVars(Boolean(isDark)) },
        "*",
      );
    } catch {}
  }

  function broadcastVisualTheme(isDark) {
    pruneDetachedVisualFrames();
    for (const [fid, rec] of visualFrameRegistry.entries()) {
      postVisualThemeToFrame(rec.iframe, fid, isDark);
    }
  }

  window.addEventListener("message", (ev) => {
    if (ev.origin !== "null") return;
    const data = ev.data;
    if (!data || typeof data !== "object" || data.type !== "agy-visual-height") return;
    if (typeof data.frameId !== "string") return;
    const rec = visualFrameRegistry.get(data.frameId);
    if (!rec || !rec.iframe || !rec.iframe.isConnected) {
      visualFrameRegistry.delete(data.frameId);
      return;
    }
    if (rec.iframe.contentWindow !== ev.source) return;
    if (rec.isFull) return;
    if (typeof data.height !== "number" || !isFinite(data.height)) return;
    const nextH = clampVisualHeight(data.height, VISUAL_MAX_HEIGHT);
    rec.iframe.style.height = nextH + "px";
  });

  function closeVisualFullscreen() {
    if (typeof activeVisualFullscreenCleanup === "function") {
      activeVisualFullscreenCleanup();
      activeVisualFullscreenCleanup = null;
    }
  }

  function openVisualFullscreen(title, rawHtml, isSvg) {
    closeVisualFullscreen();
    const backdrop = document.createElement("div");
    backdrop.className = "visual-fs-backdrop";
    const dialog = document.createElement("div");
    dialog.className = "visual-fs-dialog";
    const head = document.createElement("div");
    head.className = "visual-head";
    const titleEl = document.createElement("div");
    titleEl.className = "visual-title";
    titleEl.textContent = title || "Visual Reply";
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "visual-btn";
    closeBtn.textContent = "关闭";
    head.appendChild(titleEl);
    head.appendChild(closeBtn);

    const frameId = "agy-vis-fs-" + (++visualFrameSeq);
    const frame = document.createElement("iframe");
    frame.className = "visual-fs-frame";
    frame.title = (title || "Visual Reply") + " 全屏预览";
    frame.setAttribute("sandbox", "allow-scripts allow-forms");
    frame.setAttribute("referrerpolicy", "no-referrer");
    frame.onload = () => postVisualThemeToFrame(frame, frameId, currentTheme === "dark");
    frame.srcdoc = buildVisualSrcDoc(rawHtml, { isDark: currentTheme === "dark", frameId, isSvg });

    dialog.appendChild(head);
    dialog.appendChild(frame);
    backdrop.appendChild(dialog);
    document.body.appendChild(backdrop);
    visualFrameRegistry.set(frameId, { iframe: frame, isFull: true });

    const onKeyDown = (e) => {
      if (e.key === "Escape") closeVisualFullscreen();
    };
    const cleanup = () => {
      window.removeEventListener("keydown", onKeyDown);
      visualFrameRegistry.delete(frameId);
      if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
    };
    activeVisualFullscreenCleanup = cleanup;
    window.addEventListener("keydown", onKeyDown);
    closeBtn.onclick = () => closeVisualFullscreen();
    backdrop.onclick = (e) => {
      if (e.target === backdrop) closeVisualFullscreen();
    };
  }

  function renderVisualPlaceholderHtml(opts) {
    const title = String((opts && opts.title) || "Visual Reply");
    const height = clampVisualHeight(opts && opts.height, VISUAL_MAX_HEIGHT);
    const badge = opts && opts.lang ? String(opts.lang).toUpperCase() : "VISUAL";
    const attrs = ['data-visual-card="1"', 'data-visual-title="' + escapeHtml(title) + '"', 'data-visual-height="' + height + '"'];
    if (opts && opts.visualId) attrs.push('data-visual-id="' + escapeHtml(opts.visualId) + '"');
    if (opts && opts.inlineKey) attrs.push('data-inline-key="' + escapeHtml(opts.inlineKey) + '"');
    if (opts && opts.lang) attrs.push('data-visual-lang="' + escapeHtml(opts.lang) + '"');
    return (
      '<div class="visual-card" ' + attrs.join(" ") + ">" +
        '<div class="visual-head">' +
          '<div class="visual-title"><span class="visual-badge">' + escapeHtml(badge) + '</span><span data-vis-title-text="1">' + escapeHtml(title) + "</span></div>" +
          '<div class="visual-actions">' +
            '<button type="button" class="visual-btn active" data-vis-mode="preview">预览</button>' +
            '<button type="button" class="visual-btn" data-vis-mode="source">源码</button>' +
            '<button type="button" class="visual-btn" data-vis-copy="1">复制</button>' +
            '<button type="button" class="visual-btn" data-vis-full="1">全屏</button>' +
          "</div>" +
        "</div>" +
        '<div class="visual-body"><div class="visual-state">正在加载视觉卡片…</div></div>' +
      "</div>"
    );
  }

  function hydrateVisualCards(container) {
    if (!container) return;
    pruneDetachedVisualFrames();
    container.querySelectorAll('[data-visual-card="1"]').forEach((card) => {
      if (card.dataset.hydrated) return;
      card.dataset.hydrated = "1";
      const body = card.querySelector(".visual-body");
      if (!body) return;
      const visualId = card.getAttribute("data-visual-id") || "";
      const inlineKey = card.getAttribute("data-inline-key") || "";
      const lang = (card.getAttribute("data-visual-lang") || "").toLowerCase();
      const isSvg = lang === "svg";
      const cardTitleAttr = (card.getAttribute("data-visual-title") || "").trim();
      const rawHeightAttr = Number(card.getAttribute("data-visual-height"));
      const hasExplicitHeight = isFinite(rawHeightAttr) && rawHeightAttr > 0;
      let title = cardTitleAttr || "Visual Reply";
      let initialHeight = hasExplicitHeight ? clampVisualHeight(rawHeightAttr, VISUAL_MAX_HEIGHT) : VISUAL_DEFAULT_HEIGHT;
      let rawHtml = "";
      let viewMode = "preview";
      let frameId = "";

      const titleSpan = card.querySelector('[data-vis-title-text="1"]');
      const previewBtn = card.querySelector('[data-vis-mode="preview"]');
      const sourceBtn = card.querySelector('[data-vis-mode="source"]');
      const copyBtn = card.querySelector('[data-vis-copy="1"]');
      const fullBtn = card.querySelector('[data-vis-full="1"]');

      const renderBody = () => {
        if (frameId) {
          visualFrameRegistry.delete(frameId);
          frameId = "";
        }
        body.innerHTML = "";
        if (!rawHtml) {
          body.innerHTML = '<div class="visual-state">暂无可视化内容</div>';
          return;
        }
        if (viewMode === "source") {
          const pre = document.createElement("pre");
          pre.className = "visual-code";
          const codeEl = document.createElement("code");
          codeEl.textContent = rawHtml;
          pre.appendChild(codeEl);
          body.appendChild(pre);
          return;
        }
        const curFrameId = "agy-vis-" + (++visualFrameSeq);
        frameId = curFrameId;
        const frame = document.createElement("iframe");
        frame.className = "visual-frame";
        frame.title = title;
        frame.style.height = initialHeight + "px";
        frame.setAttribute("sandbox", "allow-scripts allow-forms");
        frame.setAttribute("referrerpolicy", "no-referrer");
        frame.onload = () => postVisualThemeToFrame(frame, curFrameId, currentTheme === "dark");
        frame.srcdoc = buildVisualSrcDoc(rawHtml, { isDark: currentTheme === "dark", frameId: curFrameId, isSvg });
        body.appendChild(frame);
        visualFrameRegistry.set(curFrameId, { iframe: frame, isFull: false });
      };

      const setMode = (next) => {
        viewMode = next;
        if (previewBtn) previewBtn.classList.toggle("active", next === "preview");
        if (sourceBtn) sourceBtn.classList.toggle("active", next === "source");
        if (rawHtml) renderBody();
      };

      if (previewBtn) previewBtn.onclick = () => setMode("preview");
      if (sourceBtn) sourceBtn.onclick = () => setMode("source");
      if (copyBtn) {
        copyBtn.onclick = () => {
          if (!rawHtml) return;
          copyPlainText(rawHtml, "已复制视觉源码");
        };
      }
      if (fullBtn) {
        fullBtn.onclick = () => {
          if (!rawHtml) return;
          openVisualFullscreen(title, rawHtml, isSvg);
        };
      }

      const loadRemote = () => {
        body.innerHTML = '<div class="visual-state">正在加载视觉卡片…</div>';
        fetchVisualHtml(visualId)
          .then((res) => {
            if (!card.isConnected) return;
            rawHtml = res.html;
            if (res.title && (!cardTitleAttr || cardTitleAttr === "Visual Reply")) {
              title = res.title;
              if (titleSpan) titleSpan.textContent = title;
            }
            if (!hasExplicitHeight && typeof res.height === "number" && isFinite(res.height) && res.height > 0) {
              initialHeight = clampVisualHeight(res.height, VISUAL_MAX_HEIGHT);
            }
            renderBody();
          })
          .catch((err) => {
            if (!card.isConnected) return;
            body.innerHTML = "";
            const box = document.createElement("div");
            box.className = "visual-state err";
            const msg = document.createElement("div");
            msg.textContent = "加载失败：" + ((err && err.message) || "请稍后重试");
            const retryBtn = document.createElement("button");
            retryBtn.type = "button";
            retryBtn.className = "visual-btn";
            retryBtn.textContent = "重试";
            retryBtn.onclick = () => loadRemote();
            box.appendChild(msg);
            box.appendChild(retryBtn);
            body.appendChild(box);
          });
      };

      if (inlineKey) {
        rawHtml = visualInlineStore.get(inlineKey) || "";
        renderBody();
      } else if (visualId) {
        loadRemote();
      }
    });
  }

  function renderSafeMarkdown(rawText) {
    const src = String(rawText || "")
      .replace(/\\r\\n?/g, "\\n")
      .replace(/<!--\\s*FOLLOW_UPS:[\\s\\S]*?-->/g, "")
      .replace(/\\u0000/g, "");
    if (!src) return "";
    const codeBlocks = [];
    const inlineCodes = [];
    let withPlaceholders = src.replace(/\`\`\`([a-zA-Z0-9_:-]*)\\n([\\s\\S]*?)\`\`\`/g, (_, lang, code) => {
      const idx = codeBlocks.length;
      codeBlocks.push({ lang: lang || "code", code });
      return "\\n\\u0000CODEBLOCK" + idx + "\\u0000\\n";
    });
    withPlaceholders = withPlaceholders.replace(/\`([^\`\\n]+)\`/g, (_, code) => {
      const idx = inlineCodes.length;
      inlineCodes.push(code);
      return "\\u0000INLINECODE" + idx + "\\u0000";
    });
    let safe = escapeHtml(withPlaceholders);
    // Bold
    safe = safe.replace(/\\*\\*([^\\n*]+)\\*\\*/g, "<strong>$1</strong>");
    // Safe http/https markdown links (reject quotes/angle entities in href)
    safe = safe.replace(/\\[([^\\]]+)\\]\\((https?:\\/\\/[^\\s)<>"']+?)\\)/g, (_, label, rawUrl) => {
      if (/&(?:quot|lt|gt|#39);/i.test(rawUrl)) return label + " (" + rawUrl + ")";
      return '<a href="' + rawUrl + '" target="_blank" rel="noopener noreferrer">' + label + "</a>";
    });
    // Local file:// links cannot open from mobile browser -> render clean filename badge
    safe = safe.replace(/\\[([^\\]]+)\\]\\(file:\\/\\/\\/[^\\s)]+\\)/gi, (_, label) => "<code>" + label + "</code>");
    // Italic
    safe = safe.replace(/(^|[^*])\\*([^\\n*]+)\\*(?!\\*)/g, "$1<em>$2</em>");
    // Headings & lists line by line
    const lines = safe.split("\\n");
    const out = [];
    let inList = false;
    for (const line of lines) {
      const trimmed = line.trim();
      if (/^\\u0000CODEBLOCK(\\d+)\\u0000$/.test(trimmed)) {
        if (inList) { out.push("</ul>"); inList = false; }
        out.push(trimmed);
      } else if (/^###\\s+/.test(line)) {
        if (inList) { out.push("</ul>"); inList = false; }
        out.push("<h3>" + line.replace(/^###\\s+/, "") + "</h3>");
      } else if (/^##\\s+/.test(line)) {
        if (inList) { out.push("</ul>"); inList = false; }
        out.push("<h2>" + line.replace(/^##\\s+/, "") + "</h2>");
      } else if (/^#\\s+/.test(line)) {
        if (inList) { out.push("</ul>"); inList = false; }
        out.push("<h1>" + line.replace(/^#\\s+/, "") + "</h1>");
      } else if (/^[-*]\\s+/.test(line)) {
        if (!inList) { out.push("<ul>"); inList = true; }
        out.push("<li>" + line.replace(/^[-*]\\s+/, "") + "</li>");
      } else {
        if (inList) { out.push("</ul>"); inList = false; }
        out.push(line ? "<p>" + line + "</p>" : "");
      }
    }
    if (inList) out.push("</ul>");
    let html = out.join("");
    html = html.replace(/\\u0000INLINECODE(\\d+)\\u0000/g, (_, idxStr) => {
      const code = inlineCodes[Number(idxStr)];
      return code === undefined ? "" : "<code>" + escapeHtml(code) + "</code>";
    });
    html = html.replace(/\\u0000CODEBLOCK(\\d+)\\u0000/g, (_, idxStr) => {
      const item = codeBlocks[Number(idxStr)];
      if (!item) return "";
      const normLang = String(item.lang || "").trim().toLowerCase();
      if (normLang === "html:viz" || normLang === "viz" || normLang === "svg") {
        const inlineKey = "iv_" + (++visualInlineSeq);
        visualInlineStore.set(inlineKey, item.code);
        if (visualInlineStore.size > 200) {
          const oldest = visualInlineStore.keys().next().value;
          if (oldest !== undefined) visualInlineStore.delete(oldest);
        }
        return renderVisualPlaceholderHtml({
          inlineKey,
          title: normLang === "svg" ? "SVG 图形" : "内联视觉卡片",
          lang: normLang,
          height: 320,
        });
      }
      return (
        '<div class="code-block">' +
        '<div class="code-head"><span>' + escapeHtml(item.lang) + '</span>' +
        '<button type="button" class="copy-code-btn" data-copy-idx="' + idxStr + '">复制</button></div>' +
        '<pre><code>' + escapeHtml(item.code) + '</code></pre></div>'
      );
    });
    return html;
  }

  function bindCopyButtons(container) {
    if (!container) return;
    container.querySelectorAll(".copy-code-btn").forEach((btn) => {
      if (btn.dataset.bound) return;
      btn.dataset.bound = "1";
      btn.onclick = () => {
        const pre = btn.closest(".code-block")?.querySelector("pre");
        if (!pre) return;
        navigator.clipboard?.writeText(pre.textContent || "").then(() => showToast("已复制代码")).catch(() => {});
      };
    });
  }

  function getApiBasePrefix() {
    const m = String(location.pathname || "").match(/^(\\/t\\/[^/]+)/);
    return m ? m[1] : "";
  }

  async function api(path, opts = {}) {
    const method = (opts.method || "GET").toUpperCase();
    const headers = Object.assign({}, opts.headers || {});
    if (opts.body !== undefined && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }
    if (method !== "GET" && method !== "HEAD") {
      headers["X-AGY-Remote"] = "1";
    }
    if (state.memToken) {
      headers["Authorization"] = "Bearer " + state.memToken;
    }
    const url = typeof path === "string" && path.startsWith("/api/") ? getApiBasePrefix() + path : path;
    const res = await fetch(url, Object.assign({}, opts, {
      method,
      headers,
      credentials: "same-origin",
    }));
    if (res.status === 401) {
      if (state.authed) {
        handleLoggedOut("会话已失效或已被桌面端吊销，请重新配对。");
      }
      throw new Error("Unauthorized");
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ("HTTP " + res.status));
    return data;
  }

  function handleLoggedOut(errMsg = "") {
    state.authed = false;
    state.memToken = "";
    state.deviceLabel = "";
    state.allowRemoteFullAccess = false;
    state.capabilities = Object.assign({}, DEFAULT_CAPABILITIES);
    state.projects = [];
    state.models = [];
    state.defaultModelId = null;
    state.defaultThoughtLevel = null;
    state.orchestratorSettings = null;
    state.sessionOrchestratorOverrides = {};
    state.cliModelLabels = [];
    state.sessions = [];
    state.activeSessionId = null;
    state.notifiedKeys.clear();
    visualHtmlCache.clear();
    visualHtmlInFlight.clear();
    visualInlineStore.clear();
    visualFrameRegistry.clear();
    closeVisualFullscreen();
    clearTimeout(assistDebounceTimer);
    assistDebounceTimer = null;
    if (computerUseTimer) { clearInterval(computerUseTimer); computerUseTimer = null; }
    state.computerPolicy = null;
    state.computerGrantPrompt = null;
    state.computerLastAction = null;
    state.computerBusy = false;
    state.computerEmergencyShortcut = "";
    closeWorkspaceToolsState();
    if (eventSource) { eventSource.close(); eventSource = null; }
    clearTimeout(reconnectTimer);
    renderPair(errMsg);
  }

  async function logout() {
    try {
      await api("/api/logout", { method: "POST", body: JSON.stringify({ revoke: true }) });
    } catch {}
    handleLoggedOut("");
  }

  async function pairWithCode(code, label) {
    const basePrefix = getApiBasePrefix();
    // Strip pairing code from address bar immediately before network roundtrip
    if (location.hash || location.search) {
      history.replaceState({}, "", (basePrefix || "") + "/");
    }
    const res = await fetch(basePrefix + "/api/pair", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-AGY-Remote": "1" },
      body: JSON.stringify({
        code: String(code || "").trim(),
        label: String(label || "").trim() || (navigator.userAgent.includes("iPhone") ? "iPhone" : navigator.userAgent.includes("Android") ? "Android" : "Mobile Browser"),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "配对码无效或已过期");
    // Probe whether HttpOnly cookie works; fall back to in-memory token only if cookie blocked
    try {
      await fetch(basePrefix + "/api/status", { credentials: "same-origin" }).then((r) => {
        if (!r.ok && data.token) state.memToken = data.token;
      });
    } catch {
      if (data.token) state.memToken = data.token;
    }
    await bootAuthed();
  }

  function renderPair(errMsg = "") {
    root.innerHTML = \`
      <div class="pair-screen">
        <div class="pair-wrap">
          <div class="pair-brand">
            <div class="pair-logo">A</div>
            <h1>AGY Remote · 连接桌面端</h1>
            <p>清新高效掌控你的桌面 AI 编程工作站</p>
          </div>
          <div class="pair-card">
            <div style="font-size:12px;font-weight:600;color:var(--fg-sec);margin-bottom:8px">输入桌面端「设置 → 远程控制」的 6 位配对码</div>
            <input id="codeInput" class="pair-code-input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000" />
            <input id="labelInput" style="margin-top:10px" placeholder="设备名称（如 我的 iPhone，可选）" />
            <button id="pairBtn" class="primary" style="margin-top:14px;width:100%">配对并连接</button>
            <div id="pairErr" class="err">\${escapeHtml(errMsg)}</div>
          </div>
        </div>
      </div>
    \`;
    const btn = document.getElementById("pairBtn");
    const codeInput = document.getElementById("codeInput");
    const labelInput = document.getElementById("labelInput");
    const submit = async () => {
      if (!codeInput.value.trim()) return;
      btn.disabled = true;
      try {
        await pairWithCode(codeInput.value, labelInput.value);
      } catch (e) {
        renderPair(e && e.message ? e.message : String(e));
      }
    };
    btn.onclick = submit;
    codeInput.onkeydown = (ev) => { if (ev.key === "Enter") void submit(); };
  }

  function mountShell() {
    root.innerHTML = \`
      <div class="app-shell">
        <div id="drawerBackdrop" class="drawer-backdrop hidden"></div>
        <aside id="drawer" class="drawer">
          <div class="drawer-head">
            <div class="drawer-brand">
              <div class="drawer-logo">A</div>
              <strong style="font-size:14.5px;letter-spacing:-0.015em">AGY Remote</strong>
            </div>
            <button id="drawerNewBtn" class="compact primary">+ 新建</button>
          </div>
          <div id="drawerBody" class="drawer-body"></div>
          <div class="drawer-foot">
            <div style="display:flex;align-items:center;justify-content:space-between;font-size:12px;color:var(--muted)">
              <span id="deviceLabelEl" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap"></span>
              <button id="refreshAllBtn" class="compact ghost">刷新</button>
            </div>
            <button id="logoutBtn" class="compact danger" style="width:100%">退出配对</button>
          </div>
        </aside>

        <div class="main-col">
          <header class="topbar">
            <div class="topbar-left">
              <button id="menuBtn" class="icon-pill mobile-only-menu" aria-label="会话列表">
                <span>☰</span><span id="menuBadge" class="badge hidden" style="position:absolute;top:-4px;right:-4px">0</span>
              </button>
              <button id="titleBtn" class="title-trigger">
                <span id="sessionTitleEl" class="title-text">AGY Remote</span>
                <span class="title-sub"><span id="connDot" class="dot warn"></span><span id="connText">连接中</span><span id="sessionMetaEl">· Agent</span><span>▾</span></span>
              </button>
            </div>
            <div class="topbar-right">
              <button id="chatSearchToggleBtn" class="icon-pill" aria-label="搜索对话" title="搜索当前会话消息">🔍</button>
              <button id="computerGrantTopBtn" class="icon-pill hidden" aria-label="授予电脑操控租约" title="授予电脑操控租约">🖥</button>
              <button id="workspaceToolsBtn" class="icon-pill" aria-label="工作区工具" title="工作区文件 / 后台日志 / 预览">🧰</button>
              <button id="notifyToggleBtn" class="icon-pill" aria-label="推送通知设置" title="浏览器推送通知设置">🔔</button>
              <button id="quotaToggleBtn" class="compact quota-pill" aria-label="查看模型额度" title="查看模型剩余额度"><span>◔</span><span id="quotaPillText">额度</span></button>
              <button id="themeToggleBtn" class="icon-pill" aria-label="切换深浅主题">\${currentTheme === "dark" ? "☀" : "☾"}</button>
              <button id="diffToggleBtn" class="compact"><span>Diff</span><span id="diffBadge" class="badge muted hidden">0</span></button>
              <button id="topNewBtn" class="icon-pill" aria-label="新建会话" style="color:var(--fg);font-weight:700;font-size:18px">+</button>
            </div>
          </header>

          <div id="controlsStrip" class="controls-strip hidden"></div>
          <div id="globalBanner" class="global-banner hidden"></div>
          <div id="topologyBanner" class="topo-banner hidden"></div>
          <div id="todoStrip" class="todo-strip hidden"></div>
          <div id="chatSearchBar" class="chat-search-bar hidden">
            <input id="chatSearchInput" placeholder="搜索当前会话消息…" autocomplete="off" />
            <span id="chatSearchCount" class="chat-search-count">0/0</span>
            <button type="button" id="chatSearchPrevBtn" class="icon-pill" style="width:30px;min-width:30px;height:30px;min-height:30px" aria-label="上一条">↑</button>
            <button type="button" id="chatSearchNextBtn" class="icon-pill" style="width:30px;min-width:30px;height:30px;min-height:30px" aria-label="下一条">↓</button>
            <button type="button" id="chatSearchCloseBtn" class="icon-pill" style="width:30px;min-width:30px;height:30px;min-height:30px" aria-label="关闭搜索">✕</button>
          </div>

          <div id="computerUseBar" class="computer-use-bar hidden"></div>
          <div id="chatContainer" class="messages-wrap">
            <div id="msgList" class="messages">
              <div id="blocksSlot"></div>
              <div id="liveStreamSlot"></div>
            </div>
            <button id="scrollBottomBtn" class="scroll-bottom-btn hidden">↓ 回到底部</button>
          </div>

          <div id="diffView" class="diff-view hidden"></div>
          <div id="approvalDock" class="approval-dock hidden"></div>

          <div class="composer-outer">
            <div id="queueBar" class="queue-bar hidden"></div>
            <div id="composerAssist" class="composer-assist hidden"></div>
            <div class="composer">
              <div class="composer-tools">
                <button type="button" id="assistAtBtn" class="composer-tool-btn" title="引用文件 (@)" aria-label="引用文件">@</button>
                <button type="button" id="assistSlashBtn" class="composer-tool-btn" title="斜杠命令与技能 (/)" aria-label="斜杠命令">/</button>
                <button type="button" id="snippetsBtn" class="composer-tool-btn" title="快捷指令 (Snippets)" aria-label="快捷指令">⚡</button>
              </div>
              <textarea id="promptBox" rows="1" placeholder="输入指令发送到当前会话…（支持 @文件 /命令）"></textarea>
              <div class="composer-actions">
                <button type="button" id="compactStopBtn" class="danger composer-stop-mini hidden" title="停止当前生成" aria-label="停止当前生成">■</button>
                <button type="button" id="sendOrCancelBtn" class="primary composer-send">发送</button>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div id="modalHost"></div>
    \`;

    document.getElementById("menuBtn").onclick = () => toggleDrawer(true);
    document.getElementById("drawerBackdrop").onclick = () => toggleDrawer(false);
    document.getElementById("chatSearchToggleBtn").onclick = () => toggleChatSearch(!state.chatSearchOpen);
    document.getElementById("computerGrantTopBtn").onclick = () => void grantComputerUseLease();
    document.getElementById("workspaceToolsBtn").onclick = () => openWorkspaceTools();
    document.getElementById("notifyToggleBtn").onclick = () => openNotifyPrefsModal();
    document.getElementById("quotaToggleBtn").onclick = () => {
      openQuotaModal();
      void loadQuota(false);
    };
    document.getElementById("themeToggleBtn").onclick = () => {
      applyTheme(currentTheme === "dark" ? "light" : "dark");
      showToast(currentTheme === "dark" ? "已切换至深夜模式" : "已切换至晨雾瓷白");
    };
    document.getElementById("titleBtn").onclick = () => {
      state.controlsOpen = !state.controlsOpen;
      renderControlsStrip();
    };
    document.getElementById("diffToggleBtn").onclick = () => {
      state.view = state.view === "diff" ? "chat" : "diff";
      renderViewVisibility();
      if (state.view === "diff") void loadDiff();
    };
    document.getElementById("topNewBtn").onclick = () => openNewSessionModal();
    document.getElementById("drawerNewBtn").onclick = () => {
      toggleDrawer(false);
      openNewSessionModal();
    };
    document.getElementById("refreshAllBtn").onclick = () => void syncAll();
    document.getElementById("logoutBtn").onclick = () => void logout();

    const msgList = document.getElementById("msgList");
    const blocksSlot = document.getElementById("blocksSlot");
    const liveStreamSlot = document.getElementById("liveStreamSlot");
    const scrollBtn = document.getElementById("scrollBottomBtn");
    let lastScrollTop = 0;
    let programmaticScrollUntil = 0;
    let userScrolledUp = false;
    let touchStartY = null;

    function scrollToBottomNow() {
      programmaticScrollUntil = performance.now() + 120;
      userScrolledUp = false;
      msgList.scrollTop = msgList.scrollHeight;
      lastScrollTop = msgList.scrollTop;
    }
    msgList.__snapToBottom = scrollToBottomNow;

    msgList.addEventListener("wheel", (ev) => {
      if (ev.deltaY < 0) {
        programmaticScrollUntil = 0;
        userScrolledUp = true;
      }
    }, { passive: true });
    msgList.addEventListener("touchstart", (ev) => {
      touchStartY = ev.touches && ev.touches[0] ? ev.touches[0].clientY : null;
    }, { passive: true });
    msgList.addEventListener("touchmove", (ev) => {
      if (touchStartY !== null && ev.touches && ev.touches[0]) {
        // Swiping finger down scrolls viewport upward toward older history
        if (ev.touches[0].clientY - touchStartY > 4) {
          programmaticScrollUntil = 0;
          userScrolledUp = true;
        }
      }
    }, { passive: true });
    msgList.addEventListener("touchend", () => {
      touchStartY = null;
    }, { passive: true });

    msgList.addEventListener("scroll", () => {
      const now = performance.now();
      const dist = Math.max(0, msgList.scrollHeight - msgList.scrollTop - msgList.clientHeight);
      const movedUp = msgList.scrollTop < lastScrollTop - 2;
      if (now < programmaticScrollUntil && !userScrolledUp) {
        lastScrollTop = msgList.scrollTop;
        scrollBtn.classList.add("hidden");
        return;
      }
      if (dist <= 64 && !userScrolledUp) {
        state.autoScroll = true;
      } else if (userScrolledUp || (movedUp && dist > 72)) {
        if (dist > 72) state.autoScroll = false;
      } else if (state.autoScroll && dist > 0) {
        // Content grew downward while pinned (e.g. expanded details card / streaming block) -> keep pinned
        scrollToBottomNow();
        scrollBtn.classList.add("hidden");
        return;
      }
      lastScrollTop = msgList.scrollTop;
      userScrolledUp = false;
      scrollBtn.classList.toggle("hidden", state.autoScroll);
    });
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(() => {
        if (state.autoScroll) {
          scrollToBottomNow();
          scrollBtn.classList.add("hidden");
        }
      });
      ro.observe(msgList);
      if (blocksSlot) ro.observe(blocksSlot);
      if (liveStreamSlot) ro.observe(liveStreamSlot);
    }
    scrollBtn.onclick = () => {
      state.autoScroll = true;
      scrollToBottomNow();
      scrollBtn.classList.add("hidden");
    };

    const promptBox = document.getElementById("promptBox");
    promptBox.addEventListener("input", () => {
      resizePromptBox(promptBox);
      setSessionDraft(state.activeSessionId, promptBox.value);
      updateComposerButton();
      detectComposerAssist(promptBox);
    });
    promptBox.addEventListener("click", () => {
      detectComposerAssist(promptBox);
    });
    promptBox.addEventListener("keyup", (ev) => {
      if (ev.key === "Escape" && state.assistMode) {
        closeComposerAssist();
        return;
      }
      if (ev.key === "ArrowLeft" || ev.key === "ArrowRight" || ev.key === "Home" || ev.key === "End") {
        detectComposerAssist(promptBox);
      }
    });
    promptBox.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape" && state.assistMode) {
        ev.preventDefault();
        closeComposerAssist();
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && ev.key === "Enter") {
        const hasText = Boolean((promptBox.value || "").trim());
        if (!state.transcript.isRunning || (hasText && state.capabilities.promptQueue)) {
          ev.preventDefault();
          void handleComposerAction();
        }
      }
    });
    document.getElementById("sendOrCancelBtn").onclick = () => void handleComposerAction();
    document.getElementById("compactStopBtn").onclick = () => void cancelActiveTurn();
    document.getElementById("assistAtBtn").onclick = () => triggerAssistPrefix("@");
    document.getElementById("assistSlashBtn").onclick = () => triggerAssistPrefix("/");
    document.getElementById("snippetsBtn").onclick = () => openSnippetsModal();

    const chatSearchInput = document.getElementById("chatSearchInput");
    chatSearchInput.addEventListener("input", () => {
      state.chatSearchQuery = chatSearchInput.value || "";
      state.chatSearchIdx = 0;
      applyChatSearch(true);
    });
    chatSearchInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        stepChatSearch(ev.shiftKey ? -1 : 1);
      } else if (ev.key === "Escape") {
        ev.preventDefault();
        toggleChatSearch(false);
      }
    });
    document.getElementById("chatSearchPrevBtn").onclick = () => stepChatSearch(-1);
    document.getElementById("chatSearchNextBtn").onclick = () => stepChatSearch(1);
    document.getElementById("chatSearchCloseBtn").onclick = () => toggleChatSearch(false);

    if (!globalEscapeBound) {
      globalEscapeBound = true;
      document.addEventListener("keydown", (ev) => {
        if (ev.key !== "Escape") return;
        if (document.getElementById("toolImageLightboxOverlay") || document.querySelector(".visual-fullscreen-overlay")) {
          return;
        }
        const host = document.getElementById("modalHost");
        if (host && host.children.length > 0) {
          ev.preventDefault();
          closeAllModals();
          return;
        }
        if (state.chatSearchOpen) {
          ev.preventDefault();
          toggleChatSearch(false);
          return;
        }
        if (state.drawerOpen) {
          ev.preventDefault();
          toggleDrawer(false);
          return;
        }
        if (state.controlsOpen) {
          state.controlsOpen = false;
          renderControlsStrip();
        }
      });
    }
  }

  function toggleDrawer(open) {
    state.drawerOpen = open;
    document.getElementById("drawer")?.classList.toggle("open", open);
    document.getElementById("drawerBackdrop")?.classList.toggle("hidden", !open);
  }

  function updateConnIndicator() {
    const dot = document.getElementById("connDot");
    const txt = document.getElementById("connText");
    if (!dot || !txt) return;
    if (state.connState === "live") {
      dot.className = "dot ok";
      txt.textContent = "实时";
    } else if (state.connState === "offline") {
      dot.className = "dot err";
      txt.textContent = "离线";
    } else {
      dot.className = "dot warn pulse";
      txt.textContent = "重连中";
    }
  }

  function updateComposerButton() {
    const btn = document.getElementById("sendOrCancelBtn");
    const stopMini = document.getElementById("compactStopBtn");
    const box = document.getElementById("promptBox");
    if (!btn) return;
    const hasText = Boolean(box && (box.value || "").trim());
    if (state.transcript.isRunning) {
      if (hasText && state.capabilities.promptQueue) {
        if (stopMini) stopMini.classList.remove("hidden");
        btn.className = "primary composer-send";
        btn.textContent = "排队";
      } else {
        if (stopMini) stopMini.classList.add("hidden");
        btn.className = "danger composer-send";
        btn.textContent = "停止";
      }
    } else {
      if (stopMini) stopMini.classList.add("hidden");
      btn.className = "primary composer-send";
      btn.textContent = "发送";
    }
  }

  // ---- #1 Prompt Queue & Mid-Turn Steer ----
  async function refreshQueue(sid) {
    const targetSid = sid || state.activeSessionId;
    if (!targetSid || !state.capabilities.promptQueue) return;
    try {
      const res = await api("/api/sessions/" + encodeURIComponent(targetSid) + "/queue");
      if (state.activeSessionId !== targetSid) return;
      state.queuedPrompts = Array.isArray(res.queue) ? res.queue : [];
      renderQueueBar();
    } catch {}
  }

  function renderQueueBar() {
    const bar = document.getElementById("queueBar");
    if (!bar) return;
    const list = state.queuedPrompts || [];
    if (state.view !== "chat" || list.length === 0) {
      bar.innerHTML = "";
      bar.classList.add("hidden");
      return;
    }
    bar.classList.remove("hidden");
    const itemsHtml = list.map((item, idx) => {
      const id = String(item.id || idx);
      const busy = state.queueBusyIds.has(id);
      const rawText = String(item.text || "").replace(/\\s+/g, " ").trim() || "(仅附件)";
      const attCount = Array.isArray(item.attachments) ? item.attachments.length : 0;
      return (
        '<div class="queue-item">' +
          '<div class="queue-item-text">' +
            '<span class="queue-item-idx">#' + (idx + 1) + '</span>' +
            '<span class="queue-item-summary" title="' + escapeHtml(rawText) + '">' + escapeHtml(rawText) + '</span>' +
            (attCount > 0 ? '<span class="badge muted">📎 ' + attCount + '</span>' : "") +
          '</div>' +
          '<div class="queue-item-btns">' +
            '<button type="button" class="primary" data-queue-steer="' + escapeHtml(id) + '"' + (busy ? " disabled" : "") + '>' + (busy ? "处理中…" : "立即引导") + '</button>' +
            '<button type="button" class="danger" data-queue-remove="' + escapeHtml(id) + '"' + (busy ? " disabled" : "") + '>移除</button>' +
          '</div>' +
        '</div>'
      );
    }).join("");
    bar.innerHTML =
      '<div class="queue-bar-head"><span>⏳ 排队中指令（' + list.length + '）</span><span style="font-weight:500;color:var(--muted)">将按顺序自动执行</span></div>' +
      itemsHtml;

    bar.querySelectorAll("[data-queue-steer]").forEach((btn) => {
      btn.onclick = async () => {
        const itemId = btn.getAttribute("data-queue-steer");
        const sid = state.activeSessionId;
        if (!itemId || !sid || state.queueBusyIds.has(itemId)) return;
        state.queueBusyIds.add(itemId);
        renderQueueBar();
        try {
          const res = await api("/api/sessions/" + encodeURIComponent(sid) + "/queue/" + encodeURIComponent(itemId) + "/steer", {
            method: "POST",
          });
          if (!res || res.ok === false) {
            showToast((res && (res.reason || res.error)) || "当前无法引导该排队指令");
            await refreshQueue(sid);
          } else {
            showToast("已立即引导当前对话");
            await refreshQueue(sid);
            scheduleReloadTranscript(sid);
          }
        } catch (err) {
          showToast(err && err.message ? err.message : String(err));
        } finally {
          state.queueBusyIds.delete(itemId);
          renderQueueBar();
        }
      };
    });

    bar.querySelectorAll("[data-queue-remove]").forEach((btn) => {
      btn.onclick = async () => {
        const itemId = btn.getAttribute("data-queue-remove");
        const sid = state.activeSessionId;
        if (!itemId || !sid || state.queueBusyIds.has(itemId)) return;
        state.queueBusyIds.add(itemId);
        renderQueueBar();
        try {
          await api("/api/sessions/" + encodeURIComponent(sid) + "/queue/" + encodeURIComponent(itemId), {
            method: "DELETE",
          });
          state.queuedPrompts = (state.queuedPrompts || []).filter((q) => String(q.id) !== itemId);
          showToast("已移出队列");
        } catch (err) {
          showToast(err && err.message ? err.message : String(err));
        } finally {
          state.queueBusyIds.delete(itemId);
          renderQueueBar();
        }
      };
    });
  }

  // ---- #2 @File Autocomplete, / Commands & Skills, Snippets ----
  function closeComposerAssist() {
    clearTimeout(assistDebounceTimer);
    assistDebounceTimer = null;
    assistFileReqSeq += 1;
    assistSlashReqSeq += 1;
    state.assistMode = null;
    state.assistQuery = "";
    state.assistLoading = false;
    state.assistError = null;
    const panel = document.getElementById("composerAssist");
    if (panel) {
      panel.innerHTML = "";
      panel.classList.add("hidden");
    }
  }

  function triggerAssistPrefix(prefix) {
    const box = document.getElementById("promptBox");
    if (!box) return;
    if (prefix === "/") {
      const val = box.value || "";
      if (!val.startsWith("/")) {
        box.value = "/" + val;
      }
      box.focus();
      box.setSelectionRange(1, 1);
    } else {
      const start = typeof box.selectionStart === "number" ? box.selectionStart : box.value.length;
      const end = typeof box.selectionEnd === "number" ? box.selectionEnd : start;
      const before = box.value.slice(0, start);
      const after = box.value.slice(end);
      const needSpace = before.length > 0 && !/[\\s(]$/.test(before);
      const insert = (needSpace ? " @" : "@");
      box.value = before + insert + after;
      const nextPos = before.length + insert.length;
      box.focus();
      box.setSelectionRange(nextPos, nextPos);
    }
    resizePromptBox(box);
    setSessionDraft(state.activeSessionId, box.value);
    updateComposerButton();
    detectComposerAssist(box);
  }

  function detectComposerAssist(box) {
    if (!box || !state.activeSessionId) {
      closeComposerAssist();
      return;
    }
    const cursor = typeof box.selectionStart === "number" ? box.selectionStart : (box.value || "").length;
    const before = (box.value || "").slice(0, cursor);

    // 1. Check @file query before cursor
    const atMatch = before.match(/(?:^|[\\s(])@([^\\s@]{0,80})$/);
    if (atMatch) {
      const query = atMatch[1] || "";
      state.assistMode = "file";
      state.assistQuery = query;
      if (!state.capabilities.contextPicker) {
        state.assistLoading = false;
        state.assistFiles = [];
        state.assistError = "当前桌面端未启用 @文件 补全接口";
        renderComposerAssist();
        return;
      }
      state.assistLoading = true;
      state.assistError = null;
      renderComposerAssist();
      clearTimeout(assistDebounceTimer);
      const reqSeq = ++assistFileReqSeq;
      const sid = state.activeSessionId;
      assistDebounceTimer = setTimeout(async () => {
        try {
          const res = await api(
            "/api/sessions/" + encodeURIComponent(sid) + "/files/search?q=" + encodeURIComponent(query) + "&limit=20",
          );
          if (reqSeq !== assistFileReqSeq || state.activeSessionId !== sid || state.assistMode !== "file") return;
          state.assistFiles = Array.isArray(res.files) ? res.files : [];
          state.assistFilesProjectPath = res.projectPath || null;
          state.assistLoading = false;
          state.assistError = null;
          renderComposerAssist();
        } catch (err) {
          if (reqSeq !== assistFileReqSeq || state.activeSessionId !== sid || state.assistMode !== "file") return;
          state.assistFiles = [];
          state.assistLoading = false;
          state.assistError = err && err.message ? err.message : "检索文件失败";
          renderComposerAssist();
        }
      }, 250);
      return;
    }

    // 2. Check leading /command or /skill
    const slashMatch = before.match(/^\\/([^\\s/]{0,60})$/);
    if (slashMatch) {
      clearTimeout(assistDebounceTimer);
      assistDebounceTimer = null;
      const query = (slashMatch[1] || "").toLowerCase();
      state.assistMode = "slash";
      state.assistQuery = query;
      state.assistError = null;
      const sid = state.activeSessionId;
      if (state.capabilities.contextPicker && state.skillsCache.sessionId !== sid && !state.skillsCache.loading) {
        state.skillsCache = { sessionId: sid, items: [], loading: true };
        const reqSeq = ++assistSlashReqSeq;
        renderComposerAssist();
        api("/api/sessions/" + encodeURIComponent(sid) + "/skills")
          .then((res) => {
            if (reqSeq !== assistSlashReqSeq || state.activeSessionId !== sid) return;
            state.skillsCache = {
              sessionId: sid,
              items: Array.isArray(res.skills) ? res.skills : [],
              loading: false,
            };
            if (state.assistMode === "slash") renderComposerAssist();
          })
          .catch(() => {
            if (reqSeq !== assistSlashReqSeq || state.activeSessionId !== sid) return;
            state.skillsCache = { sessionId: sid, items: [], loading: false };
            if (state.assistMode === "slash") renderComposerAssist();
          });
      } else {
        renderComposerAssist();
      }
      return;
    }

    if (state.assistMode) {
      closeComposerAssist();
    }
  }

  function applyFileAssistPick(relPath) {
    const box = document.getElementById("promptBox");
    if (!box) return;
    const cursor = typeof box.selectionStart === "number" ? box.selectionStart : box.value.length;
    const before = box.value.slice(0, cursor);
    const after = box.value.slice(cursor);
    const replacedBefore = before.replace(/(^|[\\s(])@[^\\s@]{0,80}$/, "$1@" + relPath + " ");
    box.value = replacedBefore + after;
    const nextPos = replacedBefore.length;
    box.focus();
    box.setSelectionRange(nextPos, nextPos);
    resizePromptBox(box);
    setSessionDraft(state.activeSessionId, box.value);
    updateComposerButton();
    closeComposerAssist();
  }

  async function runSessionCompact() {
    const sid = state.activeSessionId;
    if (!sid) return;
    if (state.transcript.isRunning) {
      showToast("会话运行中暂不可压缩上下文");
      return;
    }
    if (!state.capabilities.compact) {
      showToast("当前桌面端未启用 /compact 接口");
      return;
    }
    const box = document.getElementById("promptBox");
    let focus = "";
    if (box) {
      const raw = (box.value || "").trim();
      const rest = raw.replace(/^\\/compact\\b/i, "").trim();
      if (rest) focus = rest;
      box.value = "";
      resizePromptBox(box);
      setSessionDraft(sid, "");
      updateComposerButton();
    }
    closeComposerAssist();
    showToast("正在压缩对话上下文…");
    try {
      await api("/api/sessions/" + encodeURIComponent(sid) + "/compact", {
        method: "POST",
        body: JSON.stringify(focus ? { focus } : {}),
      });
      showToast("上下文压缩完成");
      await loadTranscript(sid);
    } catch (err) {
      showToast(err && err.message ? err.message : String(err));
    }
  }

  function applySlashSkillPick(slugOrName) {
    const box = document.getElementById("promptBox");
    if (!box) return;
    const cursor = typeof box.selectionStart === "number" ? box.selectionStart : box.value.length;
    const after = box.value.slice(cursor);
    const prefix = "/" + slugOrName + " ";
    box.value = prefix + after.replace(/^\\s*/, "");
    box.focus();
    box.setSelectionRange(prefix.length, prefix.length);
    resizePromptBox(box);
    setSessionDraft(state.activeSessionId, box.value);
    updateComposerButton();
    closeComposerAssist();
  }

  function renderComposerAssist() {
    const panel = document.getElementById("composerAssist");
    if (!panel) return;
    if (!state.assistMode || state.view !== "chat") {
      panel.innerHTML = "";
      panel.classList.add("hidden");
      return;
    }
    panel.classList.remove("hidden");

    if (state.assistMode === "file") {
      let listHtml = "";
      if (state.assistLoading) {
        listHtml = '<div style="padding:12px;text-align:center;font-size:12px;color:var(--muted)">正在检索工作区文件…</div>';
      } else if (state.assistError) {
        listHtml = '<div style="padding:12px;text-align:center;font-size:12px;color:var(--danger-fg)">' + escapeHtml(state.assistError) + '</div>';
      } else if (!state.assistFilesProjectPath && state.assistFiles.length === 0) {
        listHtml = '<div style="padding:12px;text-align:center;font-size:12px;color:var(--muted)">当前会话未绑定项目目录，暂无可引用的工作区文件</div>';
      } else if (state.assistFiles.length === 0) {
        listHtml = '<div style="padding:12px;text-align:center;font-size:12px;color:var(--muted)">未匹配到相关文件</div>';
      } else {
        listHtml = state.assistFiles.map((f) =>
          '<button type="button" class="assist-item" data-pick-file="' + escapeHtml(f) + '">' +
            '<div class="assist-item-main">' +
              '<span class="assist-item-title" style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace">@' + escapeHtml(f) + '</span>' +
            '</div>' +
            '<span style="font-size:11px;color:var(--accent);flex-shrink:0">插入</span>' +
          '</button>'
        ).join("");
      }
      panel.innerHTML =
        '<div class="assist-head"><span>@ 引用工作区文件' + (state.assistQuery ? ' · "' + escapeHtml(state.assistQuery) + '"' : "") + '</span>' +
        '<button type="button" id="assistCloseBtn" class="ghost compact" style="min-height:22px;padding:0 6px;font-size:11px">关闭</button></div>' +
        '<div class="assist-list">' + listHtml + '</div>';
      document.getElementById("assistCloseBtn").onclick = () => closeComposerAssist();
      panel.querySelectorAll("[data-pick-file]").forEach((btn) => {
        btn.onclick = () => {
          const rel = btn.getAttribute("data-pick-file");
          if (rel) applyFileAssistPick(rel);
        };
      });
      return;
    }

    // Slash commands & skills
    const q = (state.assistQuery || "").toLowerCase();
    const items = [];
    if (!q || "compact".includes(q) || "压缩".includes(q)) {
      items.push({
        kind: "compact",
        cmd: "compact",
        title: "/compact",
        desc: state.transcript.isRunning ? "会话运行中暂不可压缩上下文" : "压缩历史对话上下文并释放窗口额度",
        disabled: state.transcript.isRunning || !state.capabilities.compact,
      });
    }
    const skills = state.skillsCache.sessionId === state.activeSessionId ? (state.skillsCache.items || []) : [];
    for (const sk of skills) {
      const slug = String(sk.slug || sk.name || sk.id || "").trim();
      if (!slug) continue;
      const hay = (slug + " " + (sk.name || "") + " " + (sk.description || "")).toLowerCase();
      if (q && !hay.includes(q)) continue;
      items.push({
        kind: "skill",
        cmd: slug,
        title: "/" + slug,
        desc: sk.description || sk.name || "项目技能",
        scope: sk.scope || "",
        disabled: false,
      });
    }
    let listHtml = "";
    if (state.skillsCache.loading && items.length <= 1) {
      listHtml += '<div style="padding:8px 10px;font-size:11.5px;color:var(--muted)">正在加载技能列表…</div>';
    }
    if (items.length === 0) {
      listHtml += '<div style="padding:12px;text-align:center;font-size:12px;color:var(--muted)">未找到匹配的斜杠命令或技能</div>';
    } else {
      listHtml += items.map((it) =>
        '<button type="button" class="assist-item" data-pick-slash-kind="' + escapeHtml(it.kind) + '" data-pick-slash-cmd="' + escapeHtml(it.cmd) + '"' + (it.disabled ? " disabled" : "") + '>' +
          '<div class="assist-item-main">' +
            '<span class="assist-item-title" style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace">' + escapeHtml(it.title) + '</span>' +
            '<span class="assist-item-desc">' + escapeHtml(it.desc) + '</span>' +
          '</div>' +
          '<span class="badge muted" style="flex-shrink:0">' + (it.kind === "compact" ? "命令" : escapeHtml(it.scope || "Skill")) + '</span>' +
        '</button>'
      ).join("");
    }
    panel.innerHTML =
      '<div class="assist-head"><span>/ 斜杠命令与技能</span>' +
      '<button type="button" id="assistCloseBtn" class="ghost compact" style="min-height:22px;padding:0 6px;font-size:11px">关闭</button></div>' +
      '<div class="assist-list">' + listHtml + '</div>';
    document.getElementById("assistCloseBtn").onclick = () => closeComposerAssist();
    panel.querySelectorAll("[data-pick-slash-cmd]").forEach((btn) => {
      btn.onclick = () => {
        const kind = btn.getAttribute("data-pick-slash-kind");
        const cmd = btn.getAttribute("data-pick-slash-cmd");
        if (kind === "compact") {
          void runSessionCompact();
        } else if (cmd) {
          applySlashSkillPick(cmd);
        }
      };
    });
  }

  function openSnippetsModal(editingId = null) {
    closeAllModals();
    state.snippetsModalOpen = true;
    renderSnippetsModal(editingId);
  }

  function renderSnippetsModal(editingId = null) {
    const host = document.getElementById("modalHost");
    if (!host) return;
    if (!state.snippetsModalOpen) {
      host.innerHTML = "";
      return;
    }
    const editing = editingId ? state.snippets.find((s) => s.id === editingId && !s.isBuiltin) : null;
    const cardsHtml = (state.snippets || []).map((s) =>
      '<div class="snippet-card">' +
        '<div class="snippet-card-head">' +
          '<div style="display:flex;align-items:center;gap:6px;min-width:0;flex:1">' +
            '<strong style="font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + escapeHtml(s.title) + '</strong>' +
            (s.isBuiltin ? '<span class="badge muted">内置</span>' : "") +
          '</div>' +
          '<div style="display:inline-flex;gap:4px;flex-shrink:0">' +
            '<button type="button" class="compact primary" style="min-height:26px;padding:2px 9px" data-snippet-use="' + escapeHtml(s.id) + '">填入</button>' +
            (!s.isBuiltin ? '<button type="button" class="compact" style="min-height:26px;padding:2px 8px" data-snippet-edit="' + escapeHtml(s.id) + '">编辑</button>' : "") +
            (!s.isBuiltin ? '<button type="button" class="compact danger" style="min-height:26px;padding:2px 8px" data-snippet-del="' + escapeHtml(s.id) + '">删除</button>' : "") +
          '</div>' +
        '</div>' +
        '<div style="font-size:12px;color:var(--fg-sec);white-space:pre-wrap;max-height:72px;overflow:hidden">' + escapeHtml(s.content) + '</div>' +
      '</div>'
    ).join("");

    host.innerHTML =
      '<div class="modal-backdrop" id="snippetsBackdrop">' +
        '<div class="modal-card" role="dialog" aria-modal="true" style="max-width:480px;max-height:84vh;overflow-y:auto">' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px">' +
            '<h2 style="margin:0">⚡ 快捷指令（Snippets）</h2>' +
            '<button type="button" id="snippetsCloseBtn" class="icon-pill" aria-label="关闭">✕</button>' +
          '</div>' +
          '<div style="display:flex;flex-direction:column;gap:8px">' + cardsHtml + '</div>' +
          '<div style="border-top:1px solid var(--border);padding-top:11px;display:flex;flex-direction:column;gap:8px">' +
            '<div style="font-size:12px;font-weight:700;color:var(--fg)">' + (editing ? "编辑自定义快捷指令" : "新增自定义快捷指令") + '</div>' +
            '<input id="snippetTitleInput" placeholder="标题（如：排查构建报错）" maxlength="60" value="' + escapeHtml(editing ? editing.title : "") + '" />' +
            '<textarea id="snippetContentInput" rows="3" placeholder="输入快捷指令内容…" maxlength="4000">' + escapeHtml(editing ? editing.content : "") + '</textarea>' +
            '<div style="display:flex;gap:8px;justify-content:flex-end">' +
              (editing ? '<button type="button" id="snippetCancelEditBtn" class="compact">取消编辑</button>' : "") +
              '<button type="button" id="snippetSaveBtn" class="compact primary">' + (editing ? "保存修改" : "+ 添加快捷指令") + '</button>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';

    const close = () => {
      state.snippetsModalOpen = false;
      host.innerHTML = "";
    };
    document.getElementById("snippetsCloseBtn").onclick = close;
    document.getElementById("snippetsBackdrop").onclick = (ev) => {
      if (ev.target && ev.target.id === "snippetsBackdrop") close();
    };
    const cancelEditBtn = document.getElementById("snippetCancelEditBtn");
    if (cancelEditBtn) cancelEditBtn.onclick = () => renderSnippetsModal(null);

    document.getElementById("snippetSaveBtn").onclick = () => {
      const title = (document.getElementById("snippetTitleInput").value || "").trim().slice(0, 60);
      const content = (document.getElementById("snippetContentInput").value || "").trim().slice(0, 4000);
      if (!title || !content) {
        showToast("请填写快捷指令标题和内容");
        return;
      }
      if (editing) {
        state.snippets = state.snippets.map((s) => (s.id === editing.id ? Object.assign({}, s, { title, content }) : s));
        showToast("已更新快捷指令");
      } else {
        state.snippets = state.snippets.concat([{
          id: "snip-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
          title,
          content,
          isBuiltin: false,
        }]);
        showToast("已添加快捷指令");
      }
      persistCustomSnippets(state.snippets);
      renderSnippetsModal(null);
    };

    host.querySelectorAll("[data-snippet-use]").forEach((btn) => {
      btn.onclick = () => {
        const id = btn.getAttribute("data-snippet-use");
        const item = state.snippets.find((s) => s.id === id);
        if (!item) return;
        const box = document.getElementById("promptBox");
        if (box) {
          const cur = box.value || "";
          box.value = cur.trim() ? cur.replace(/\\s+$/, "") + "\\n" + item.content : item.content;
          resizePromptBox(box);
          setSessionDraft(state.activeSessionId, box.value);
          updateComposerButton();
          box.focus();
        }
        close();
        showToast("已填入：" + item.title);
      };
    });
    host.querySelectorAll("[data-snippet-edit]").forEach((btn) => {
      btn.onclick = () => renderSnippetsModal(btn.getAttribute("data-snippet-edit"));
    });
    host.querySelectorAll("[data-snippet-del]").forEach((btn) => {
      btn.onclick = () => {
        const id = btn.getAttribute("data-snippet-del");
        state.snippets = state.snippets.filter((s) => s.id !== id || s.isBuiltin);
        persistCustomSnippets(state.snippets);
        showToast("已删除快捷指令");
        renderSnippetsModal(null);
      };
    });
  }

  // ---- #4 Todo Strip / Modal & Browser Lifecycle Notifications ----
  async function refreshTodos(sid) {
    const targetSid = sid || state.activeSessionId;
    if (!targetSid || !state.capabilities.todos) return;
    try {
      const res = await api("/api/sessions/" + encodeURIComponent(targetSid) + "/todos");
      if (state.activeSessionId !== targetSid) return;
      state.todos = Array.isArray(res.todos) ? res.todos : [];
      renderTodoStrip();
      if (state.todoModalOpen) renderTodoModal();
    } catch {}
  }

  function renderTodoStrip() {
    const strip = document.getElementById("todoStrip");
    if (!strip) return;
    const list = state.todos || [];
    if (state.view !== "chat" || list.length === 0) {
      strip.innerHTML = "";
      strip.classList.add("hidden");
      return;
    }
    const total = list.length;
    const doneCount = list.filter((t) => t.status === "completed").length;
    const activeItem = list.find((t) => t.status === "in_progress") || list.find((t) => t.status === "pending") || null;
    const pct = total > 0 ? Math.round((doneCount / total) * 100) : 0;
    const summaryText = activeItem
      ? ((activeItem.status === "in_progress" ? "进行中：" : "待开始：") + String(activeItem.content || ""))
      : "全部任务已完成";
    strip.classList.remove("hidden");
    strip.innerHTML =
      '<div class="todo-strip-main">' +
        '<span class="topo-chip ' + (doneCount === total ? "neutral" : "running") + '">☑ 任务进度 ' + doneCount + '/' + total + '</span>' +
        '<div class="todo-mini-bar"><div class="todo-mini-fill" style="width:' + pct + '%"></div></div>' +
        '<span style="color:var(--fg-sec);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;flex:1">' + escapeHtml(summaryText) + '</span>' +
      '</div>' +
      '<span style="color:var(--muted);font-size:11px;flex-shrink:0">清单 ›</span>';
    strip.onclick = () => openTodoModal();
  }

  function openTodoModal() {
    closeAllModals();
    state.todoModalOpen = true;
    renderTodoModal();
  }

  function renderTodoModal() {
    const host = document.getElementById("modalHost");
    if (!host) return;
    if (!state.todoModalOpen) {
      host.innerHTML = "";
      return;
    }
    const list = state.todos || [];
    const total = list.length;
    const doneCount = list.filter((t) => t.status === "completed").length;
    const pct = total > 0 ? Math.round((doneCount / total) * 100) : 0;
    const rowsHtml = list.length === 0
      ? '<div class="msg system">当前会话暂无 Todo 清单。</div>'
      : list.map((t) => {
          const st = String(t.status || "pending");
          const icon = st === "completed" ? "✓" : st === "in_progress" ? "◐" : st === "cancelled" ? "✕" : "○";
          const iconColor = st === "completed" ? "var(--ok)" : st === "in_progress" ? "var(--accent)" : st === "cancelled" ? "var(--danger)" : "var(--muted)";
          const prio = String(t.priority || "medium");
          return (
            '<div class="todo-modal-row ' + (st === "completed" ? "completed" : "") + '">' +
              '<span style="font-weight:700;color:' + iconColor + ';flex-shrink:0;margin-top:1px">' + icon + '</span>' +
              '<span style="flex:1;min-width:0;line-height:1.5;' + (st === "completed" ? "text-decoration:line-through;color:var(--muted)" : "color:var(--fg)") + '">' + escapeHtml(t.content || "") + '</span>' +
              '<span class="todo-prio ' + escapeHtml(prio) + '">' + escapeHtml(prio) + '</span>' +
            '</div>'
          );
        }).join("");

    host.innerHTML =
      '<div class="modal-backdrop" id="todoBackdrop">' +
        '<div class="modal-card" role="dialog" aria-modal="true" style="max-width:480px;max-height:82vh;overflow-y:auto">' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px">' +
            '<h2 style="margin:0">任务清单（' + doneCount + '/' + total + '）</h2>' +
            '<div style="display:flex;align-items:center;gap:6px">' +
              '<button type="button" id="todoRefreshBtn" class="compact">↻ 刷新</button>' +
              '<button type="button" id="todoCloseBtn" class="icon-pill" aria-label="关闭">✕</button>' +
            '</div>' +
          '</div>' +
          '<div class="quota-bar-track"><div class="quota-bar-fill" style="width:' + pct + '%;background:var(--accent)"></div></div>' +
          '<div style="display:flex;flex-direction:column;gap:7px">' + rowsHtml + '</div>' +
        '</div>' +
      '</div>';

    const close = () => {
      state.todoModalOpen = false;
      host.innerHTML = "";
    };
    document.getElementById("todoCloseBtn").onclick = close;
    document.getElementById("todoBackdrop").onclick = (ev) => {
      if (ev.target && ev.target.id === "todoBackdrop") close();
    };
    document.getElementById("todoRefreshBtn").onclick = () => void refreshTodos(state.activeSessionId);
  }

  function openNotifyPrefsModal() {
    closeAllModals();
    state.notifyModalOpen = true;
    renderNotifyPrefsModal();
  }

  function renderNotifyPrefsModal() {
    const host = document.getElementById("modalHost");
    if (!host) return;
    if (!state.notifyModalOpen) {
      host.innerHTML = "";
      return;
    }
    const supported = typeof Notification !== "undefined";
    const perm = supported ? Notification.permission : "unsupported";
    const permText = perm === "granted"
      ? "已授权（后台/失焦时推送系统通知）"
      : perm === "denied"
        ? "已被浏览器拒绝（请在地址栏权限设置中开启）"
        : perm === "default"
          ? "尚未授权（点击下方按钮一键申请）"
          : "当前浏览器环境不支持桌面通知（仅页内 Toast）";
    const prefs = state.notifyPrefs;

    host.innerHTML =
      '<div class="modal-backdrop" id="notifyBackdrop">' +
        '<div class="modal-card" role="dialog" aria-modal="true">' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px">' +
            '<h2 style="margin:0">🔔 推送通知设置</h2>' +
            '<button type="button" id="notifyCloseBtn" class="icon-pill" aria-label="关闭">✕</button>' +
          '</div>' +
          '<div class="quota-summary-card">' +
            '<div style="min-width:0">' +
              '<div style="font-size:12.5px;font-weight:700;color:var(--fg)">浏览器通知权限</div>' +
              '<div style="font-size:11.5px;color:var(--muted);margin-top:2px">' + escapeHtml(permText) + '</div>' +
            '</div>' +
            (supported && perm === "default"
              ? '<button type="button" id="reqNotifyPermBtn" class="compact primary" style="flex-shrink:0">开启授权</button>'
              : "") +
          '</div>' +
          '<div style="display:flex;flex-direction:column;gap:8px">' +
            '<div class="notify-row">' +
              '<div><div style="font-size:13px;font-weight:650">待审批提醒</div><div style="font-size:11px;color:var(--muted)">权限确认、提问卡片、计划审批</div></div>' +
              '<button type="button" class="toggle-pill ' + (prefs.onApproval ? "on" : "") + '" data-notify-pref="onApproval">' + (prefs.onApproval ? "已开" : "已关") + '</button>' +
            '</div>' +
            '<div class="notify-row">' +
              '<div><div style="font-size:13px;font-weight:650">任务完成提醒</div><div style="font-size:11px;color:var(--muted)">Agent 完成本轮生成后提醒</div></div>' +
              '<button type="button" class="toggle-pill ' + (prefs.onComplete ? "on" : "") + '" data-notify-pref="onComplete">' + (prefs.onComplete ? "已开" : "已关") + '</button>' +
            '</div>' +
            '<div class="notify-row">' +
              '<div><div style="font-size:13px;font-weight:650">异常报错提醒</div><div style="font-size:11px;color:var(--muted)">任务执行出错或中断时提醒</div></div>' +
              '<button type="button" class="toggle-pill ' + (prefs.onError ? "on" : "") + '" data-notify-pref="onError">' + (prefs.onError ? "已开" : "已关") + '</button>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';

    const close = () => {
      state.notifyModalOpen = false;
      host.innerHTML = "";
    };
    document.getElementById("notifyCloseBtn").onclick = close;
    document.getElementById("notifyBackdrop").onclick = (ev) => {
      if (ev.target && ev.target.id === "notifyBackdrop") close();
    };
    const reqBtn = document.getElementById("reqNotifyPermBtn");
    if (reqBtn) {
      reqBtn.onclick = async () => {
        try {
          const result = await Notification.requestPermission();
          showToast(result === "granted" ? "已开启浏览器通知权限" : "通知权限未授予");
        } catch {}
        renderNotifyPrefsModal();
      };
    }
    host.querySelectorAll("[data-notify-pref]").forEach((btn) => {
      btn.onclick = () => {
        const key = btn.getAttribute("data-notify-pref");
        if (!key) return;
        state.notifyPrefs[key] = !state.notifyPrefs[key];
        persistNotifyPrefs(state.notifyPrefs);
        renderNotifyPrefsModal();
      };
    });
  }

  function rememberNotifiedKey(key) {
    if (state.notifiedKeys.has(key)) return false;
    state.notifiedKeys.add(key);
    while (state.notifiedKeys.size > MAX_NOTIFIED_KEYS) {
      const oldest = state.notifiedKeys.values().next().value;
      if (oldest === undefined) break;
      state.notifiedKeys.delete(oldest);
    }
    return true;
  }

  function maybeFireBrowserNotification(kind, dedupKey, title, body, sessionId) {
    const prefKey = kind === "approval" ? "onApproval" : kind === "complete" ? "onComplete" : "onError";
    if (!state.notifyPrefs[prefKey]) return;
    if (!rememberNotifiedKey(dedupKey)) return;

    const isUnfocused = Boolean(document.hidden || (typeof document.hasFocus === "function" && !document.hasFocus()));
    const isOtherSession = Boolean(sessionId && sessionId !== state.activeSessionId);
    if (kind === "approval" || kind === "error" || isOtherSession) {
      showToast(title + (body ? "：" + String(body).slice(0, 48) : ""));
    }
    if (!isUnfocused) return;
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    try {
      const n = new Notification(title, {
        body: String(body || "").slice(0, 140),
        tag: dedupKey,
      });
      n.onclick = () => {
        try { window.focus(); } catch {}
        if (sessionId && sessionId !== state.activeSessionId) {
          state.view = "chat";
          renderViewVisibility();
          void selectSession(sessionId);
        }
        n.close();
      };
    } catch {}
  }

  // ---- #8 Chat In-Session Search & Workspace Tools Entry ----
  function toggleChatSearch(open) {
    state.chatSearchOpen = Boolean(open);
    const bar = document.getElementById("chatSearchBar");
    const input = document.getElementById("chatSearchInput");
    if (!bar) return;
    if (state.chatSearchOpen && state.view !== "chat") {
      state.view = "chat";
      renderViewVisibility();
    }
    bar.classList.toggle("hidden", !state.chatSearchOpen);
    if (state.chatSearchOpen) {
      if (input) {
        input.value = state.chatSearchQuery || "";
        input.focus();
        input.select();
      }
      applyChatSearch(false);
    } else {
      state.chatSearchMatches = [];
      state.chatSearchIdx = 0;
      clearChatSearchHighlights();
    }
  }

  function clearChatSearchHighlights() {
    const slot = document.getElementById("blocksSlot");
    if (!slot) return;
    slot.querySelectorAll(".search-match, .search-match-active").forEach((el) => {
      el.classList.remove("search-match", "search-match-active");
    });
  }

  function applyChatSearch(shouldScroll) {
    clearChatSearchHighlights();
    const countEl = document.getElementById("chatSearchCount");
    const slot = document.getElementById("blocksSlot");
    const q = (state.chatSearchQuery || "").trim().toLowerCase();
    if (!state.chatSearchOpen || !slot || !q) {
      state.chatSearchMatches = [];
      state.chatSearchIdx = 0;
      if (countEl) countEl.textContent = "0/0";
      return;
    }
    const matches = [];
    slot.querySelectorAll("[data-msg-idx]").forEach((el) => {
      const txt = (el.textContent || "").toLowerCase();
      if (txt.includes(q)) {
        el.classList.add("search-match");
        matches.push(el);
      }
    });
    state.chatSearchMatches = matches;
    if (matches.length === 0) {
      state.chatSearchIdx = 0;
      if (countEl) countEl.textContent = "0/0";
      return;
    }
    if (state.chatSearchIdx >= matches.length || state.chatSearchIdx < 0) {
      state.chatSearchIdx = 0;
    }
    highlightActiveSearchMatch(shouldScroll);
  }

  function highlightActiveSearchMatch(shouldScroll) {
    const matches = state.chatSearchMatches || [];
    const countEl = document.getElementById("chatSearchCount");
    matches.forEach((el, idx) => {
      el.classList.toggle("search-match-active", idx === state.chatSearchIdx);
    });
    if (countEl) {
      countEl.textContent = matches.length > 0 ? (state.chatSearchIdx + 1) + "/" + matches.length : "0/0";
    }
    if (shouldScroll && matches[state.chatSearchIdx]) {
      state.autoScroll = false;
      try {
        matches[state.chatSearchIdx].scrollIntoView({ behavior: "smooth", block: "center" });
      } catch {}
    }
  }

  function stepChatSearch(delta) {
    const matches = state.chatSearchMatches || [];
    if (matches.length === 0) return;
    state.chatSearchIdx = (state.chatSearchIdx + delta + matches.length) % matches.length;
    highlightActiveSearchMatch(true);
  }

  // ---- #5 / #6 / #8 Three-in-One Workspace Tools Modal ----
  function createEmptyWsTools() {
    return {
      open: false,
      tab: "files", // "files" | "bg" | "preview"
      // #5 Files
      treeLoading: false,
      treeError: null,
      projectPath: null,
      treeEntries: [],
      expandedDirs: new Set(),
      loadingDirs: new Set(),
      fileFilter: "",
      viewingFile: null, // { path, content, truncated, language }
      fileReadLoading: false,
      fileReadError: null,
      // #6 Bg Processes
      bgLoading: false,
      bgError: null,
      bgProcesses: [],
      selectedBgId: null,
      bgOutput: "",
      bgOutputTruncated: false,
      bgOutputLoading: false,
      bgStoppingIds: new Set(),
      // #8 Preview
      previewLoading: false,
      previewError: null,
      previewTargets: [],
      selectedPreviewId: null,
      previewViewport: "mobile", // "mobile" | "desktop"
      previewContentLoading: false,
      previewContentError: null,
      previewHtml: "",
      previewSrcUrl: "",
    };
  }

  let wsTools = createEmptyWsTools();
  let wsTreeSeq = 0;
  let wsFileSeq = 0;
  let wsBgListSeq = 0;
  let wsBgOutSeq = 0;
  let wsPreviewSeq = 0;
  let wsBgPollTimer = null;

  function stopWsBgPoll() {
    if (wsBgPollTimer) {
      clearInterval(wsBgPollTimer);
      wsBgPollTimer = null;
    }
  }

  function closeWorkspaceToolsState() {
    wsTreeSeq += 1;
    wsFileSeq += 1;
    wsBgListSeq += 1;
    wsBgOutSeq += 1;
    wsPreviewSeq += 1;
    stopWsBgPoll();
    wsTools = createEmptyWsTools();
  }

  function insertFileRefIntoComposer(relPath) {
    if (!relPath) return;
    const box = document.getElementById("promptBox");
    closeAllModals();
    if (state.view !== "chat") {
      state.view = "chat";
      renderViewVisibility();
    }
    if (box) {
      const cur = box.value || "";
      const ref = "@" + relPath + " ";
      const needSpace = cur.length > 0 && !/[\\s(]$/.test(cur);
      box.value = cur + (needSpace ? " " : "") + ref;
      resizePromptBox(box);
      setSessionDraft(state.activeSessionId, box.value);
      updateComposerButton();
      box.focus();
      const end = box.value.length;
      box.setSelectionRange(end, end);
    }
    showToast("已引用 @" + relPath);
  }

  function findTreeNodeByPath(nodes, targetPath) {
    for (const n of nodes || []) {
      if (n.relPath === targetPath) return n;
      if (Array.isArray(n.children) && n.children.length > 0) {
        const hit = findTreeNodeByPath(n.children, targetPath);
        if (hit) return hit;
      }
    }
    return null;
  }

  async function loadWsFileTreeRoot() {
    const sid = state.activeSessionId;
    if (!sid) return;
    if (!state.capabilities.files) {
      wsTools.treeLoading = false;
      wsTools.treeError = "当前桌面端未启用只读文件浏览接口";
      renderWorkspaceToolsModal();
      return;
    }
    const seq = ++wsTreeSeq;
    wsTools.treeLoading = true;
    wsTools.treeError = null;
    renderWorkspaceToolsModal();
    try {
      const res = await api("/api/sessions/" + encodeURIComponent(sid) + "/files/tree?dir=&depth=2");
      if (seq !== wsTreeSeq || !wsTools.open || state.activeSessionId !== sid) return;
      wsTools.projectPath = res.projectPath || null;
      wsTools.treeEntries = Array.isArray(res.entries) ? res.entries : [];
      wsTools.treeLoading = false;
      wsTools.treeError = null;
      renderWorkspaceToolsModal();
    } catch (err) {
      if (seq !== wsTreeSeq || !wsTools.open || state.activeSessionId !== sid) return;
      wsTools.treeLoading = false;
      wsTools.treeError = err && err.message ? err.message : "加载目录树失败";
      renderWorkspaceToolsModal();
    }
  }

  async function toggleWsTreeDir(relPath) {
    const sid = state.activeSessionId;
    if (!sid || !relPath) return;
    if (wsTools.expandedDirs.has(relPath)) {
      wsTools.expandedDirs.delete(relPath);
      renderWorkspaceToolsModal();
      return;
    }
    wsTools.expandedDirs.add(relPath);
    const node = findTreeNodeByPath(wsTools.treeEntries, relPath);
    if (node && node.isDir && (!Array.isArray(node.children) || node.children.length === 0) && !wsTools.loadingDirs.has(relPath)) {
      const expectedTreeSeq = wsTreeSeq;
      wsTools.loadingDirs.add(relPath);
      renderWorkspaceToolsModal();
      try {
        const res = await api(
          "/api/sessions/" + encodeURIComponent(sid) + "/files/tree?dir=" + encodeURIComponent(relPath) + "&depth=2",
        );
        if (expectedTreeSeq !== wsTreeSeq || !wsTools.open || state.activeSessionId !== sid) return;
        const target = findTreeNodeByPath(wsTools.treeEntries, relPath);
        if (target) target.children = Array.isArray(res.entries) ? res.entries : [];
      } catch (err) {
        if (expectedTreeSeq !== wsTreeSeq || !wsTools.open || state.activeSessionId !== sid) return;
        showToast(err && err.message ? err.message : "加载子目录失败");
      } finally {
        wsTools.loadingDirs.delete(relPath);
        if (expectedTreeSeq === wsTreeSeq && wsTools.open && state.activeSessionId === sid) renderWorkspaceToolsModal();
      }
      return;
    }
    renderWorkspaceToolsModal();
  }

  async function openWsFilePreview(relPath) {
    const sid = state.activeSessionId;
    if (!sid || !relPath) return;
    const seq = ++wsFileSeq;
    wsTools.fileReadLoading = true;
    wsTools.fileReadError = null;
    wsTools.viewingFile = { path: relPath, content: "", truncated: false, language: "" };
    renderWorkspaceToolsModal();
    try {
      const res = await api(
        "/api/sessions/" + encodeURIComponent(sid) + "/files/read?path=" + encodeURIComponent(relPath),
      );
      if (seq !== wsFileSeq || !wsTools.open || state.activeSessionId !== sid) return;
      wsTools.viewingFile = {
        path: res.path || relPath,
        content: typeof res.content === "string" ? res.content : "",
        truncated: Boolean(res.truncated),
        language: res.language || "",
      };
      wsTools.fileReadLoading = false;
      wsTools.fileReadError = null;
      renderWorkspaceToolsModal();
    } catch (err) {
      if (seq !== wsFileSeq || !wsTools.open || state.activeSessionId !== sid) return;
      wsTools.fileReadLoading = false;
      wsTools.fileReadError = err && err.message ? err.message : "读取文件失败";
      renderWorkspaceToolsModal();
    }
  }

  async function loadWsBgList(silent = false) {
    const sid = state.activeSessionId;
    if (!sid) return;
    if (!state.capabilities.bgProcesses) {
      wsTools.bgLoading = false;
      wsTools.bgError = "当前桌面端未启用后台命令日志接口";
      renderWorkspaceToolsModal();
      return;
    }
    const seq = ++wsBgListSeq;
    if (!silent) {
      wsTools.bgLoading = true;
      wsTools.bgError = null;
      renderWorkspaceToolsModal();
    }
    try {
      const res = await api("/api/sessions/" + encodeURIComponent(sid) + "/bg?all=1");
      if (seq !== wsBgListSeq || !wsTools.open || state.activeSessionId !== sid) return;
      const list = Array.isArray(res.processes) ? res.processes : [];
      wsTools.bgProcesses = list;
      wsTools.bgLoading = false;
      wsTools.bgError = null;
      if (list.length > 0 && (!wsTools.selectedBgId || !list.some((p) => p.id === wsTools.selectedBgId))) {
        wsTools.selectedBgId = list[0].id;
      } else if (list.length === 0) {
        wsTools.selectedBgId = null;
        wsTools.bgOutput = "";
        stopWsBgPoll();
      }
      renderWorkspaceToolsModal();
      if (wsTools.selectedBgId) {
        await loadWsBgOutput(wsTools.selectedBgId, silent);
        syncWsBgPolling();
      }
    } catch (err) {
      if (seq !== wsBgListSeq || !wsTools.open || state.activeSessionId !== sid) return;
      wsTools.bgLoading = false;
      wsTools.bgError = err && err.message ? err.message : "加载后台进程失败";
      renderWorkspaceToolsModal();
    }
  }

  async function loadWsBgOutput(bgId, silent = false) {
    const sid = state.activeSessionId;
    if (!bgId || !wsTools.open) return;
    const seq = ++wsBgOutSeq;
    if (!silent) {
      wsTools.bgOutputLoading = true;
      renderWorkspaceToolsModal();
    }
    try {
      const res = await api("/api/bg/" + encodeURIComponent(bgId) + "/output");
      if (seq !== wsBgOutSeq || !wsTools.open || state.activeSessionId !== sid || wsTools.selectedBgId !== bgId) return;
      wsTools.bgOutput = typeof res.output === "string" ? res.output : "";
      wsTools.bgOutputTruncated = Boolean(res.truncated);
      wsTools.bgOutputLoading = false;
      renderWorkspaceToolsModal();
      const term = document.getElementById("wsBgTerminal");
      if (term) term.scrollTop = term.scrollHeight;
    } catch (err) {
      if (seq !== wsBgOutSeq || !wsTools.open || state.activeSessionId !== sid || wsTools.selectedBgId !== bgId) return;
      wsTools.bgOutputLoading = false;
      if (!silent) showToast(err && err.message ? err.message : "拉取输出失败");
      renderWorkspaceToolsModal();
    }
  }

  function syncWsBgPolling() {
    stopWsBgPoll();
    if (!wsTools.open || wsTools.tab !== "bg" || !wsTools.selectedBgId) return;
    const proc = (wsTools.bgProcesses || []).find((p) => p.id === wsTools.selectedBgId);
    if (!proc || proc.status !== "running") return;
    const targetId = proc.id;
    const targetSid = state.activeSessionId;
    wsBgPollTimer = setInterval(async () => {
      if (!wsTools.open || wsTools.tab !== "bg" || state.activeSessionId !== targetSid || wsTools.selectedBgId !== targetId) {
        stopWsBgPoll();
        return;
      }
      const seq = ++wsBgListSeq;
      try {
        const listRes = await api("/api/sessions/" + encodeURIComponent(targetSid) + "/bg?all=1");
        if (seq !== wsBgListSeq || !wsTools.open || wsTools.tab !== "bg" || state.activeSessionId !== targetSid || wsTools.selectedBgId !== targetId) {
          return;
        }
        wsTools.bgProcesses = Array.isArray(listRes.processes) ? listRes.processes : [];
        const updated = wsTools.bgProcesses.find((p) => p.id === targetId);
        await loadWsBgOutput(targetId, true);
        if (wsTools.selectedBgId === targetId && (!updated || updated.status !== "running")) {
          stopWsBgPoll();
        }
      } catch {}
    }, 3000);
  }

  async function stopWsBgProcess(bgId) {
    if (!bgId || wsTools.bgStoppingIds.has(bgId)) return;
    wsTools.bgStoppingIds.add(bgId);
    renderWorkspaceToolsModal();
    try {
      await api("/api/bg/" + encodeURIComponent(bgId) + "/stop", { method: "POST" });
      showToast("已发送停止后台进程信号");
      await loadWsBgList(true);
    } catch (err) {
      showToast(err && err.message ? err.message : String(err));
    } finally {
      wsTools.bgStoppingIds.delete(bgId);
      if (wsTools.open) renderWorkspaceToolsModal();
    }
  }

  async function loadWsPreviewTargets() {
    const sid = state.activeSessionId;
    if (!sid) return;
    if (!state.capabilities.preview) {
      wsTools.previewLoading = false;
      wsTools.previewError = "当前桌面端未启用本地实时预览接口";
      renderWorkspaceToolsModal();
      return;
    }
    const seq = ++wsPreviewSeq;
    wsTools.previewLoading = true;
    wsTools.previewError = null;
    renderWorkspaceToolsModal();
    try {
      const res = await api("/api/sessions/" + encodeURIComponent(sid) + "/preview/targets");
      if (seq !== wsPreviewSeq || !wsTools.open || state.activeSessionId !== sid) return;
      const list = Array.isArray(res.targets) ? res.targets : [];
      wsTools.previewTargets = list;
      wsTools.previewLoading = false;
      wsTools.previewError = null;
      if (list.length > 0 && (!wsTools.selectedPreviewId || !list.some((t) => t.id === wsTools.selectedPreviewId))) {
        wsTools.selectedPreviewId = list[0].id;
      } else if (list.length === 0) {
        wsTools.selectedPreviewId = null;
        wsTools.previewHtml = "";
        wsTools.previewSrcUrl = "";
      }
      renderWorkspaceToolsModal();
      const sel = list.find((t) => t.id === wsTools.selectedPreviewId);
      if (sel) await loadWsPreviewContent(sel);
    } catch (err) {
      if (seq !== wsPreviewSeq || !wsTools.open || state.activeSessionId !== sid) return;
      wsTools.previewLoading = false;
      wsTools.previewError = err && err.message ? err.message : "发现预览目标失败";
      renderWorkspaceToolsModal();
    }
  }

  async function loadWsPreviewContent(target) {
    const sid = state.activeSessionId;
    if (!target || !wsTools.open) return;
    const seq = ++wsPreviewSeq;
    wsTools.previewContentLoading = true;
    wsTools.previewContentError = null;
    wsTools.previewHtml = "";
    wsTools.previewSrcUrl = "";
    renderWorkspaceToolsModal();
    try {
      const basePrefix = getApiBasePrefix();
      const rawPath = String(target.path || "/");
      const normPath = rawPath.startsWith("/") ? rawPath : "/" + rawPath;
      const proxyPath = basePrefix + "/api/preview/proxy/" + encodeURIComponent(String(target.port)) + normPath;
      const headers = {};
      if (state.memToken) headers["Authorization"] = "Bearer " + state.memToken;
      let res = await fetch(proxyPath, { method: "GET", headers, credentials: "same-origin" });
      if (res.status === 401) {
        const tkt = await api("/api/events/ticket", { method: "POST" });
        const ticket = tkt && tkt.ticket ? tkt.ticket : "";
        if (ticket) {
          const sep = proxyPath.includes("?") ? "&" : "?";
          res = await fetch(proxyPath + sep + "ticket=" + encodeURIComponent(ticket), {
            method: "GET",
            credentials: "same-origin",
          });
        }
      }
      if (seq !== wsPreviewSeq || !wsTools.open || state.activeSessionId !== sid || wsTools.selectedPreviewId !== target.id) return;
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || ("预览加载失败 (HTTP " + res.status + ")"));
      }
      const html = await res.text();
      if (seq !== wsPreviewSeq || !wsTools.open || state.activeSessionId !== sid || wsTools.selectedPreviewId !== target.id) return;
      wsTools.previewHtml = html;
      wsTools.previewContentLoading = false;
      wsTools.previewContentError = null;
      renderWorkspaceToolsModal();
    } catch (err) {
      if (seq !== wsPreviewSeq || !wsTools.open || state.activeSessionId !== sid || wsTools.selectedPreviewId !== target.id) return;
      wsTools.previewContentLoading = false;
      wsTools.previewContentError = err && err.message ? err.message : "预览加载失败";
      renderWorkspaceToolsModal();
    }
  }

  function openWorkspaceTools(initialTab = "files") {
    if (!state.activeSessionId) {
      showToast("请先选择一个会话");
      return;
    }
    closeAllModals();
    wsTools = createEmptyWsTools();
    wsTools.open = true;
    wsTools.tab = initialTab === "bg" || initialTab === "preview" ? initialTab : "files";
    renderWorkspaceToolsModal();
    if (wsTools.tab === "files") void loadWsFileTreeRoot();
    else if (wsTools.tab === "bg") void loadWsBgList(false);
    else void loadWsPreviewTargets();
  }

  function renderWsTreeNodesHtml(nodes, depth, filterLower) {
    let html = "";
    for (const node of nodes || []) {
      const name = String(node.name || "");
      const rel = String(node.relPath || name);
      if (node.isDir) {
        const children = Array.isArray(node.children) ? node.children : [];
        const childHtml = filterLower
          ? renderWsTreeNodesHtml(children, depth + 1, filterLower)
          : (wsTools.expandedDirs.has(rel) ? renderWsTreeNodesHtml(children, depth + 1, "") : "");
        const selfMatch = !filterLower || rel.toLowerCase().includes(filterLower);
        if (filterLower && !selfMatch && !childHtml) continue;
        const isOpen = filterLower ? true : wsTools.expandedDirs.has(rel);
        const isLoadingDir = wsTools.loadingDirs.has(rel);
        html +=
          '<div class="ws-tree-row" data-ws-dir="' + escapeHtml(rel) + '" style="padding-left:' + (8 + depth * 14) + 'px">' +
            '<span class="ws-tree-name"><span>' + (isOpen ? "📂" : "📁") + '</span><span>' + escapeHtml(name) + '</span>' +
            (isLoadingDir ? '<span style="font-size:10.5px;color:var(--muted)">加载中…</span>' : "") + '</span>' +
            '<span style="color:var(--muted);font-size:11px">' + (isOpen ? "▾" : "›") + '</span>' +
          '</div>' + childHtml;
      } else {
        if (filterLower && !rel.toLowerCase().includes(filterLower)) continue;
        html +=
          '<div class="ws-tree-row" data-ws-file="' + escapeHtml(rel) + '" style="padding-left:' + (8 + depth * 14) + 'px">' +
            '<span class="ws-tree-name" title="' + escapeHtml(rel) + '"><span>📄</span><span>' + escapeHtml(name) + '</span></span>' +
            '<button type="button" class="compact" style="min-height:24px;padding:1px 8px;font-size:11px;flex-shrink:0" data-ws-ref="' + escapeHtml(rel) + '">@ 引用</button>' +
          '</div>';
      }
    }
    return html;
  }

  function renderWorkspaceToolsModal() {
    const host = document.getElementById("modalHost");
    if (!host) return;
    if (!wsTools.open) {
      host.innerHTML = "";
      return;
    }
    let tabBodyHtml = "";

    if (wsTools.tab === "files") {
      if (wsTools.viewingFile) {
        const vf = wsTools.viewingFile;
        let codeHtml = "";
        if (wsTools.fileReadLoading) {
          codeHtml = '<div class="msg system" style="margin:12px">正在读取文件内容…</div>';
        } else if (wsTools.fileReadError) {
          codeHtml = '<div class="msg system" style="margin:12px;color:var(--danger-fg)">' + escapeHtml(wsTools.fileReadError) + '</div>';
        } else {
          const lines = String(vf.content || "").split("\\n");
          codeHtml = lines.map((ln, idx) =>
            '<div class="ws-code-line"><span class="ws-code-ln">' + (idx + 1) + '</span><span class="ws-code-txt">' + escapeHtml(ln) + '</span></div>'
          ).join("");
        }
        tabBodyHtml =
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap">' +
            '<div style="display:flex;align-items:center;gap:6px;min-width:0;flex:1">' +
              '<button type="button" id="wsBackToTreeBtn" class="compact">← 返回</button>' +
              '<span style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;font-weight:650;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + escapeHtml(vf.path) + '">' + escapeHtml(vf.path) + '</span>' +
              (vf.language ? '<span class="badge muted">' + escapeHtml(vf.language) + '</span>' : "") +
            '</div>' +
            '<div style="display:flex;align-items:center;gap:6px;flex-shrink:0">' +
              '<button type="button" id="wsFileRefBtn" class="compact primary">@ 引用</button>' +
              '<button type="button" id="wsFileCopyBtn" class="compact">复制代码</button>' +
            '</div>' +
          '</div>' +
          (vf.truncated ? '<div style="padding:6px 10px;border-radius:10px;background:var(--warn-soft);color:var(--warn-fg);font-size:11.5px">⚠ 文件较长，已按只读安全上限截断展示</div>' : "") +
          '<div class="ws-code-wrap">' + codeHtml + '</div>';
      } else {
        let treeHtml = "";
        if (wsTools.treeLoading) {
          treeHtml = '<div class="msg system">正在加载工作区文件树…</div>';
        } else if (wsTools.treeError) {
          treeHtml = '<div class="msg system" style="color:var(--danger-fg)">' + escapeHtml(wsTools.treeError) + '</div>';
        } else if (!wsTools.projectPath && wsTools.treeEntries.length === 0) {
          treeHtml = '<div class="msg system">当前会话未绑定项目目录，暂无可浏览的工作区文件。</div>';
        } else {
          const fLower = (wsTools.fileFilter || "").trim().toLowerCase();
          const rendered = renderWsTreeNodesHtml(wsTools.treeEntries, 0, fLower);
          treeHtml = rendered || '<div class="msg system">未匹配到符合条件的文件</div>';
        }
        tabBodyHtml =
          '<input id="wsFileFilterInput" placeholder="过滤工作区文件名或路径…" value="' + escapeHtml(wsTools.fileFilter || "") + '" style="min-height:34px;padding:6px 10px;font-size:13px" />' +
          '<div class="ws-scroll">' + treeHtml + '</div>';
      }
    } else if (wsTools.tab === "bg") {
      if (wsTools.bgLoading && wsTools.bgProcesses.length === 0) {
        tabBodyHtml = '<div class="msg system">正在加载后台任务列表…</div>';
      } else if (wsTools.bgError) {
        tabBodyHtml = '<div class="msg system" style="color:var(--danger-fg)">' + escapeHtml(wsTools.bgError) + '</div>';
      } else if (wsTools.bgProcesses.length === 0) {
        tabBodyHtml = '<div class="msg system">当前没有记录中的后台命令进程。</div>';
      } else {
        const cardsHtml = wsTools.bgProcesses.map((p) => {
          const sel = p.id === wsTools.selectedBgId;
          const isRunning = p.status === "running";
          const stLabel = isRunning ? "运行中" : p.status === "failed" || (typeof p.exitCode === "number" && p.exitCode !== 0) ? "异常结束" : "已结束";
          const stCls = isRunning ? "in_progress" : (p.status === "failed" || (typeof p.exitCode === "number" && p.exitCode !== 0)) ? "failed" : "completed";
          const durMs = p.startedAt ? Math.max(0, (p.endedAt || Date.now()) - p.startedAt) : 0;
          const stopping = wsTools.bgStoppingIds.has(p.id);
          return (
            '<div class="ws-bg-card' + (sel ? " selected" : "") + '" data-ws-bg-select="' + escapeHtml(p.id) + '">' +
              '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px">' +
                '<span style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;font-weight:650;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1" title="' + escapeHtml(p.command || "") + '">' + escapeHtml(p.command || p.id) + '</span>' +
                '<span class="tool-status ' + stCls + '">' + stLabel + '</span>' +
                (isRunning ? '<button type="button" class="compact danger" style="min-height:24px;padding:1px 8px;font-size:11px" data-ws-bg-stop="' + escapeHtml(p.id) + '"' + (stopping ? " disabled" : "") + '>' + (stopping ? "停止中…" : "停止") + '</button>' : "") +
              '</div>' +
              '<div style="font-size:11px;color:var(--muted);display:flex;gap:10px;flex-wrap:wrap">' +
                (typeof p.exitCode === "number" ? '<span>退出码: ' + escapeHtml(p.exitCode) + '</span>' : "") +
                (durMs > 0 ? '<span>耗时: ' + escapeHtml(formatProcDuration(durMs) || "<1s") + '</span>' : "") +
                (p.cwd ? '<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + escapeHtml(p.cwd) + '</span>' : "") +
              '</div>' +
            '</div>'
          );
        }).join("");
        const termText = wsTools.bgOutputLoading && !wsTools.bgOutput
          ? "正在拉取进程日志…"
          : (wsTools.bgOutput || "(暂无输出日志)");
        tabBodyHtml =
          '<div class="ws-scroll" style="gap:6px">' + cardsHtml + '</div>' +
          (wsTools.bgOutputTruncated ? '<div style="font-size:11px;color:var(--warn-fg)">⚠ 仅展示最新尾部日志（已按安全上限截断）</div>' : "") +
          '<pre id="wsBgTerminal" class="ws-terminal">' + escapeHtml(termText) + '</pre>';
      }
    } else {
      // #8 Preview tab
      const targets = wsTools.previewTargets || [];
      const activeTarget = targets.find((t) => t.id === wsTools.selectedPreviewId) || null;
      if (wsTools.previewLoading && targets.length === 0) {
        tabBodyHtml = '<div class="msg system">正在探测桌面端 Preview 与本地 Dev Server…</div>';
      } else if (wsTools.previewError) {
        tabBodyHtml = '<div class="msg system" style="color:var(--danger-fg)">' + escapeHtml(wsTools.previewError) + '</div>';
      } else if (targets.length === 0) {
        tabBodyHtml = '<div class="msg system">未发现活跃的本地 Dev Server 或桌面预览页，启动开发服务器后点击刷新重试。</div>';
      } else {
        const targetBtns = targets.map((t) =>
          '<button type="button" class="compact ' + (t.id === wsTools.selectedPreviewId ? "primary" : "") + '" style="min-height:28px;padding:2px 10px" data-ws-preview-target="' + escapeHtml(t.id) + '">' +
            escapeHtml((t.title || "Port " + t.port) + " :" + t.port) +
          '</button>'
        ).join("");
        let stageInner = "";
        if (wsTools.previewContentLoading) {
          stageInner = '<div class="msg system" style="margin:auto">正在通过受控代理加载预览页面…</div>';
        } else if (wsTools.previewContentError) {
          stageInner = '<div class="msg system" style="margin:auto;color:var(--danger-fg)">' + escapeHtml(wsTools.previewContentError) + '</div>';
        } else if (activeTarget) {
          stageInner =
            '<iframe id="wsPreviewIframe" class="ws-preview-frame' + (wsTools.previewViewport === "mobile" ? " mobile-vp" : "") + '"' +
            ' title="本地预览" sandbox="allow-scripts allow-forms" referrerpolicy="no-referrer"></iframe>';
        }
        tabBodyHtml =
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">' +
            '<div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;min-width:0">' + targetBtns + '</div>' +
            '<div style="display:inline-flex;align-items:center;gap:4px;flex-shrink:0">' +
              '<button type="button" class="compact ' + (wsTools.previewViewport === "mobile" ? "primary" : "") + '" style="min-height:28px;padding:2px 9px" data-ws-vp="mobile">📱 手机</button>' +
              '<button type="button" class="compact ' + (wsTools.previewViewport === "desktop" ? "primary" : "") + '" style="min-height:28px;padding:2px 9px" data-ws-vp="desktop">🖥 桌面</button>' +
            '</div>' +
          '</div>' +
          '<div class="ws-preview-stage">' + stageInner + '</div>';
      }
    }

    host.innerHTML =
      '<div class="modal-backdrop" id="wsToolsBackdrop">' +
        '<div class="ws-modal-card" role="dialog" aria-modal="true">' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px">' +
            '<h2 style="margin:0;font-size:15.5px">🧰 工作区工具箱</h2>' +
            '<div style="display:flex;align-items:center;gap:6px">' +
              '<button type="button" id="wsRefreshBtn" class="compact">↻ 刷新</button>' +
              '<button type="button" id="wsCloseBtn" class="icon-pill" aria-label="关闭工作区工具箱">✕</button>' +
            '</div>' +
          '</div>' +
          '<div class="ws-tabs">' +
            '<button type="button" class="ws-tab-btn ' + (wsTools.tab === "files" ? "active" : "") + '" data-ws-tab="files">📁 文件</button>' +
            '<button type="button" class="ws-tab-btn ' + (wsTools.tab === "bg" ? "active" : "") + '" data-ws-tab="bg">⚙ 后台</button>' +
            '<button type="button" class="ws-tab-btn ' + (wsTools.tab === "preview" ? "active" : "") + '" data-ws-tab="preview">🌐 预览</button>' +
          '</div>' +
          '<div class="ws-body">' + tabBodyHtml + '</div>' +
        '</div>' +
      '</div>';

    // Set iframe srcdoc safely via DOM property to avoid double-escaping
    const previewFrame = document.getElementById("wsPreviewIframe");
    if (previewFrame && wsTools.previewHtml) {
      previewFrame.srcdoc = wsTools.previewHtml;
    }

    const close = () => {
      closeWorkspaceToolsState();
      host.innerHTML = "";
    };
    document.getElementById("wsCloseBtn").onclick = close;
    document.getElementById("wsToolsBackdrop").onclick = (ev) => {
      if (ev.target && ev.target.id === "wsToolsBackdrop") close();
    };
    document.getElementById("wsRefreshBtn").onclick = () => {
      if (wsTools.tab === "files") {
        if (wsTools.viewingFile) void openWsFilePreview(wsTools.viewingFile.path);
        else void loadWsFileTreeRoot();
      } else if (wsTools.tab === "bg") {
        void loadWsBgList(false);
      } else {
        void loadWsPreviewTargets();
      }
    };

    host.querySelectorAll("[data-ws-tab]").forEach((btn) => {
      btn.onclick = () => {
        const nextTab = btn.getAttribute("data-ws-tab");
        if (!nextTab || nextTab === wsTools.tab) return;
        stopWsBgPoll();
        wsTools.tab = nextTab;
        renderWorkspaceToolsModal();
        if (nextTab === "files" && wsTools.treeEntries.length === 0 && !wsTools.treeLoading) {
          void loadWsFileTreeRoot();
        } else if (nextTab === "bg") {
          void loadWsBgList(false);
        } else if (nextTab === "preview") {
          void loadWsPreviewTargets();
        }
      };
    });

    const filterInput = document.getElementById("wsFileFilterInput");
    if (filterInput) {
      filterInput.oninput = () => {
        const pos = filterInput.selectionStart;
        wsTools.fileFilter = filterInput.value || "";
        renderWorkspaceToolsModal();
        const nextInput = document.getElementById("wsFileFilterInput");
        if (nextInput) {
          nextInput.focus();
          if (typeof pos === "number") nextInput.setSelectionRange(pos, pos);
        }
      };
    }

    const backTreeBtn = document.getElementById("wsBackToTreeBtn");
    if (backTreeBtn) {
      backTreeBtn.onclick = () => {
        wsTools.viewingFile = null;
        wsTools.fileReadError = null;
        renderWorkspaceToolsModal();
      };
    }
    const fileRefBtn = document.getElementById("wsFileRefBtn");
    if (fileRefBtn && wsTools.viewingFile) {
      fileRefBtn.onclick = () => insertFileRefIntoComposer(wsTools.viewingFile.path);
    }
    const fileCopyBtn = document.getElementById("wsFileCopyBtn");
    if (fileCopyBtn && wsTools.viewingFile) {
      fileCopyBtn.onclick = () => copyPlainText(wsTools.viewingFile.content || "", "已复制文件内容");
    }

    host.querySelectorAll("[data-ws-dir]").forEach((row) => {
      row.onclick = () => {
        const rel = row.getAttribute("data-ws-dir");
        if (rel) void toggleWsTreeDir(rel);
      };
    });
    host.querySelectorAll("[data-ws-ref]").forEach((btn) => {
      btn.onclick = (ev) => {
        ev.stopPropagation();
        const rel = btn.getAttribute("data-ws-ref");
        if (rel) insertFileRefIntoComposer(rel);
      };
    });
    host.querySelectorAll("[data-ws-file]").forEach((row) => {
      row.onclick = () => {
        const rel = row.getAttribute("data-ws-file");
        if (rel) void openWsFilePreview(rel);
      };
    });

    host.querySelectorAll("[data-ws-bg-stop]").forEach((btn) => {
      btn.onclick = (ev) => {
        ev.stopPropagation();
        const id = btn.getAttribute("data-ws-bg-stop");
        if (id) void stopWsBgProcess(id);
      };
    });
    host.querySelectorAll("[data-ws-bg-select]").forEach((card) => {
      card.onclick = () => {
        const id = card.getAttribute("data-ws-bg-select");
        if (!id || id === wsTools.selectedBgId) return;
        wsTools.selectedBgId = id;
        wsTools.bgOutput = "";
        renderWorkspaceToolsModal();
        void loadWsBgOutput(id, false).then(() => syncWsBgPolling());
      };
    });

    host.querySelectorAll("[data-ws-preview-target]").forEach((btn) => {
      btn.onclick = () => {
        const tid = btn.getAttribute("data-ws-preview-target");
        const found = (wsTools.previewTargets || []).find((t) => t.id === tid);
        if (!found) return;
        wsTools.selectedPreviewId = found.id;
        void loadWsPreviewContent(found);
      };
    });
    host.querySelectorAll("[data-ws-vp]").forEach((btn) => {
      btn.onclick = () => {
        const vp = btn.getAttribute("data-ws-vp");
        if (vp === "mobile" || vp === "desktop") {
          wsTools.previewViewport = vp;
          renderWorkspaceToolsModal();
        }
      };
    });
  }

  function copyPlainText(text, successMsg) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      navigator.clipboard.writeText(text).then(() => showToast(successMsg)).catch(() => showToast("复制失败"));
      return;
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      showToast(successMsg);
    } catch {
      showToast("复制失败");
    }
  }

  function quoteAssistantText(rawText) {
    const box = document.getElementById("promptBox");
    if (!box) return;
    const cleaned = String(rawText || "")
      .replace(/<!--\\s*FOLLOW_UPS:[\\s\\S]*?-->/g, "")
      .replace(/\\s+/g, " ")
      .trim()
      .slice(0, 160);
    if (!cleaned) return;
    const quoteBlock = "> " + cleaned + (rawText.trim().length > 160 ? "…" : "") + "\\n\\n";
    const cur = box.value || "";
    box.value = cur.trim() ? cur.replace(/\\s+$/, "") + "\\n\\n" + quoteBlock : quoteBlock;
    resizePromptBox(box);
    setSessionDraft(state.activeSessionId, box.value);
    updateComposerButton();
    box.focus();
    const end = box.value.length;
    box.setSelectionRange(end, end);
    showToast("已引用到输入框");
  }

  function formatRelTime(ts) {
    if (!ts) return "";
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 60) return "刚刚";
    if (diffSec < 3600) return Math.floor(diffSec / 60) + "分钟前";
    if (diffSec < 86400) return Math.floor(diffSec / 3600) + "小时前";
    return Math.floor(diffSec / 86400) + "天前";
  }

  function countApprovalsForSession(sid) {
    let n = 0;
    for (const p of state.approvals.permissions || []) if (p.sessionId === sid) n++;
    for (const a of state.approvals.asks || []) if (a.sessionId === sid) n++;
    for (const pl of state.approvals.plans || []) if (pl.sessionId === sid && pl.status === "pending") n++;
    return n;
  }

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs && typeof attrs === "object") {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === "className") node.className = String(v);
        else if (k === "textContent") node.textContent = String(v);
        else if (k === "disabled") node.disabled = Boolean(v);
        else if (k.startsWith("on") && typeof v === "function") node[k] = v;
        else node.setAttribute(k, String(v));
      }
    }
    if (Array.isArray(children)) {
      for (const child of children) {
        if (child === undefined || child === null || child === false) continue;
        if (typeof child === "string" || typeof child === "number") {
          node.appendChild(document.createTextNode(String(child)));
        } else {
          node.appendChild(child);
        }
      }
    }
    return node;
  }

  function getActiveComputerGrant() {
    const policy = state.computerPolicy;
    if (!policy || !policy.enabled) return null;
    const grant = policy.activeGrant;
    if (!grant || grant.revoked) return null;
    const now = Date.now();
    if (!(Number(grant.expiresAt) > now)) return null;
    if (!(Number(grant.stepsUsed || 0) < Number(grant.maxSteps || 0))) return null;
    return grant;
  }

  function formatComputerCountdown(ms) {
    const totalSec = Math.max(0, Math.ceil(ms / 1000));
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return String(mins).padStart(2, "0") + ":" + String(secs).padStart(2, "0");
  }

  function getComputerGrantDefaults() {
    const policy = state.computerPolicy;
    const steps = Math.max(1, Number((policy && policy.defaultMaxSteps) || 20));
    const ttlSec = Math.max(60, Number((policy && policy.defaultTtlSeconds) || 300));
    const mins = Math.max(1, Math.round(ttlSec / 60));
    return { steps, mins };
  }

  function stopComputerUseTimer() {
    if (computerUseTimer) {
      clearInterval(computerUseTimer);
      computerUseTimer = null;
    }
  }

  function syncComputerUseTimer(active) {
    if (!active) {
      stopComputerUseTimer();
      return;
    }
    if (computerUseTimer) return;
    computerUseTimer = setInterval(() => {
      const grant = getActiveComputerGrant();
      if (!grant) {
        stopComputerUseTimer();
        renderComputerUseBar();
        renderControlsStrip();
        return;
      }
      const cd = document.getElementById("computerUseCountdown");
      if (cd) {
        cd.textContent = formatComputerCountdown(Math.max(0, Number(grant.expiresAt) - Date.now()));
      } else {
        renderComputerUseBar();
      }
    }, 1000);
  }

  function updateComputerGrantTopButton() {
    const btn = document.getElementById("computerGrantTopBtn");
    if (!btn) return;
    const canPreGrant = Boolean(
      state.capabilities.computerUse &&
      !getActiveComputerGrant() &&
      (!state.computerPolicy || state.computerPolicy.enabled !== false),
    );
    btn.classList.toggle("hidden", !canPreGrant);
    btn.disabled = Boolean(state.computerBusy);
  }

  function renderComputerUseBar() {
    updateComputerGrantTopButton();
    const bar = document.getElementById("computerUseBar");
    if (!bar) return;
    bar.replaceChildren();
    bar.className = "computer-use-bar";

    if (!state.capabilities.computerUse) {
      stopComputerUseTimer();
      bar.classList.add("hidden");
      return;
    }

    const activeGrant = getActiveComputerGrant();
    if (activeGrant) {
      bar.classList.add("state-active");
      const maxSteps = Math.max(0, Number(activeGrant.maxSteps || 0));
      const stepsUsed = Math.max(0, Number(activeGrant.stepsUsed || 0));
      const remainingSteps = Math.max(0, maxSteps - stepsUsed);
      const remainMs = Math.max(0, Number(activeGrant.expiresAt) - Date.now());

      const mainChildren = [
        el("span", { className: "cu-title-row" }, [
          el("span", { className: "cu-dot", "aria-hidden": "true" }),
          el("span", { textContent: "电脑操控中" }),
        ]),
        el("span", { className: "cu-metrics" }, [
          el("span", { className: "cu-chip", textContent: "剩余 " + remainingSteps + "/" + maxSteps + " 步" }),
          el("span", {
            className: "cu-chip",
            id: "computerUseCountdown",
            textContent: formatComputerCountdown(remainMs),
          }),
        ]),
      ];
      if (state.computerLastAction) {
        const lastText = String(state.computerLastAction);
        mainChildren.push(
          el("span", {
            className: "cu-detail",
            title: lastText,
            textContent: "最近：" + lastText,
          }),
        );
      }

      const actionsEl = el("div", { className: "cu-actions" }, [
        el("button", {
          type: "button",
          className: "compact cu-stop-btn",
          disabled: Boolean(state.computerBusy),
          textContent: state.computerBusy ? "停止中…" : "紧急停止",
          onclick: () => void triggerComputerEmergencyStop(),
        }),
      ]);

      bar.appendChild(el("div", { className: "cu-main" }, mainChildren));
      bar.appendChild(actionsEl);
      syncComputerUseTimer(true);
      return;
    }

    stopComputerUseTimer();

    const prompt = state.computerGrantPrompt;
    const promptMatches = Boolean(
      prompt && (!prompt.sessionId || prompt.sessionId === state.activeSessionId),
    );
    if (promptMatches) {
      bar.classList.add("state-prompt");
      const { steps, mins } = getComputerGrantDefaults();
      const rawReason = String(prompt.reason || "").trim();
      const rawTool = String(prompt.toolName || "").trim();
      const reasonSummary = rawReason
        ? (rawTool && !rawReason.includes(rawTool) ? (rawTool + "：" + rawReason) : rawReason)
        : (rawTool || "请求临时桌面操控权限");

      const mainEl = el("div", { className: "cu-main" }, [
        el("span", { className: "cu-title-row" }, [
          el("span", { textContent: "AI 请求电脑操控授权" }),
        ]),
        el("span", { className: "cu-detail", textContent: reasonSummary }),
      ]);

      const actionsEl = el("div", { className: "cu-actions" }, [
        el("button", {
          type: "button",
          className: "compact primary",
          disabled: Boolean(state.computerBusy),
          textContent: state.computerBusy
            ? "授权中…"
            : ("授予临时租约（" + steps + " 步 / " + mins + " 分钟）"),
          onclick: () => void grantComputerUseLease(),
        }),
        el("button", {
          type: "button",
          className: "compact ghost cu-close-btn",
          "aria-label": "关闭授权提示",
          title: "关闭提示",
          textContent: "✕",
          onclick: () => {
            state.computerGrantPrompt = null;
            renderComputerUseBar();
          },
        }),
      ]);

      bar.appendChild(mainEl);
      bar.appendChild(actionsEl);
      return;
    }

    bar.classList.add("hidden");
  }

  async function refreshComputerStatus() {
    if (!state.capabilities.computerUse) {
      stopComputerUseTimer();
      state.computerPolicy = null;
      state.computerGrantPrompt = null;
      state.computerLastAction = null;
      renderComputerUseBar();
      return;
    }
    try {
      const data = await api("/api/computer/status");
      state.computerPolicy = data && data.policy ? data.policy : null;
      state.computerGrantPrompt = data && data.pendingGrantPrompt ? data.pendingGrantPrompt : null;
      state.computerLastAction = data && data.lastActionLabel ? String(data.lastActionLabel) : null;
      if (data && typeof data.emergencyShortcut === "string") {
        state.computerEmergencyShortcut = data.emergencyShortcut;
      }
      renderComputerUseBar();
      renderControlsStrip();
    } catch {}
  }

  async function grantComputerUseLease() {
    if (state.computerBusy || !state.capabilities.computerUse) return;
    state.computerBusy = true;
    renderComputerUseBar();
    renderControlsStrip();
    try {
      const res = await api("/api/computer/grant", {
        method: "POST",
        body: JSON.stringify({ sessionId: state.activeSessionId || null }),
      });
      if (res && res.policy) {
        state.computerPolicy = res.policy;
      }
      state.computerGrantPrompt = null;
      showToast("已授予电脑操控临时租约");
    } catch (err) {
      showToast(err && err.message ? err.message : String(err));
    } finally {
      state.computerBusy = false;
      renderComputerUseBar();
      renderControlsStrip();
    }
  }

  async function triggerComputerEmergencyStop() {
    if (state.computerBusy) return;
    state.computerBusy = true;
    renderComputerUseBar();
    renderControlsStrip();
    try {
      const res = await api("/api/computer/emergency-stop", {
        method: "POST",
        body: JSON.stringify({}),
      });
      if (res && res.policy) {
        state.computerPolicy = res.policy;
      }
      state.computerGrantPrompt = null;
      showToast("已紧急停止电脑操控");
    } catch (err) {
      showToast(err && err.message ? err.message : String(err));
    } finally {
      state.computerBusy = false;
      renderComputerUseBar();
      renderControlsStrip();
    }
  }

  function renderGlobalApprovalBanner() {
    const banner = document.getElementById("globalBanner");
    const menuBadge = document.getElementById("menuBadge");
    if (!banner || !menuBadge) return;
    const total =
      (state.approvals.permissions || []).length +
      (state.approvals.asks || []).length +
      (state.approvals.plans || []).filter((p) => p.status === "pending").length;
    menuBadge.textContent = String(total);
    menuBadge.classList.toggle("hidden", total === 0);

    const otherList = [];
    for (const p of state.approvals.permissions || []) if (p.sessionId !== state.activeSessionId) otherList.push(p.sessionId);
    for (const a of state.approvals.asks || []) if (a.sessionId !== state.activeSessionId) otherList.push(a.sessionId);
    for (const pl of state.approvals.plans || []) if (pl.sessionId !== state.activeSessionId && pl.status === "pending") otherList.push(pl.sessionId);

    if (otherList.length === 0) {
      banner.classList.add("hidden");
      return;
    }
    const targetSid = otherList[0];
    banner.innerHTML = '<span>⚠ 其他会话有 <strong>' + otherList.length + '</strong> 项待审批</span><span>点击前往 →</span>';
    banner.classList.remove("hidden");
    banner.onclick = () => {
      state.view = "chat";
      renderViewVisibility();
      void selectSession(targetSid);
    };
  }

  function renderDrawer() {
    const body = document.getElementById("drawerBody");
    const devEl = document.getElementById("deviceLabelEl");
    if (devEl) devEl.textContent = state.deviceLabel || "已配对设备";
    if (!body) return;

    const projectMap = new Map();
    for (const p of state.projects || []) projectMap.set(p.id, p);

    const groups = new Map();
    for (const s of state.sessions || []) {
      const key = s.projectId || "__general__";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(s);
    }

    if (groups.size === 0) {
      body.innerHTML = '<div style="padding:16px;text-align:center;color:var(--muted);font-size:13px">暂无会话，点击上方 + 新建</div>';
      return;
    }

    let html = "";
    for (const [key, list] of groups.entries()) {
      const proj = key === "__general__" ? null : projectMap.get(key);
      const groupTitle = proj ? proj.name : "通用会话";
      html += '<div><div class="proj-group-title"><span>' + escapeHtml(groupTitle) + '</span><span>' + list.length + '</span></div>';
      for (const s of list) {
        const active = s.id === state.activeSessionId;
        const pendingCount = countApprovalsForSession(s.id);
        html += \`
          <button type="button" class="session-btn \${active ? "active" : ""}" data-sid="\${escapeHtml(s.id)}">
            <div class="session-row-top">
              <span class="session-title">\${escapeHtml(s.title || "Untitled")}</span>
              \${pendingCount > 0 ? '<span class="badge">' + pendingCount + '</span>' : ""}
            </div>
            <div class="session-meta">
              <span>\${escapeHtml(s.mode)}</span>
              <span>·</span>
              <span>\${escapeHtml(s.permissionMode)}</span>
              <span>·</span>
              <span>\${escapeHtml(formatRelTime(s.updatedAt))}</span>
            </div>
          </button>
        \`;
      }
      html += "</div>";
    }
    body.innerHTML = html;
    body.querySelectorAll("[data-sid]").forEach((el) => {
      el.onclick = () => {
        toggleDrawer(false);
        void selectSession(el.getAttribute("data-sid"));
      };
    });
  }

  function renderHeaderAndControls() {
    const sess = state.transcript.session || state.sessions.find((s) => s.id === state.activeSessionId) || null;
    const titleEl = document.getElementById("sessionTitleEl");
    if (titleEl) {
      titleEl.textContent = sess ? sess.title : "AGY Remote";
    }
    const metaEl = document.getElementById("sessionMetaEl");
    if (metaEl) {
      metaEl.textContent = sess ? ("· " + String(sess.mode || "agent").toUpperCase()) : "";
    }
    const diffBadge = document.getElementById("diffBadge");
    if (diffBadge) {
      const dirty = state.diff.status ? state.diff.status.dirtyCount : 0;
      diffBadge.textContent = String(dirty);
      diffBadge.classList.toggle("hidden", !dirty);
    }
    renderControlsStrip();
    updateComposerButton();
  }

  const CUSTOM_ORCH_ID = "agy-custom-orchestrator";
  const ORCH_EFFORT_ORDER = ["low", "medium", "high", "xhigh"];
  const ORCH_EFFORT_LABELS = { low: "Low", medium: "Medium", high: "High", xhigh: "XHigh" };

  function isCustomOrchId(id) {
    return id === CUSTOM_ORCH_ID;
  }

  function isCloudOrchModel(m) {
    if (!m || m.id === CUSTOM_ORCH_ID) return false;
    return /orchestrator/i.test(m.id || "") || /^orchestrator\\b/i.test((m.name || "").trim());
  }

  function isAnyOrchModel(m) {
    return Boolean(m && (m.id === CUSTOM_ORCH_ID || isCloudOrchModel(m)));
  }

  function getAllowedEffortsForModel(m) {
    if (!m) return [];
    const labels = Array.isArray(state.cliModelLabels) ? state.cliModelLabels : [];
    if (labels.length > 0) {
      const prefix = String(m.id || "").toLowerCase() + "-";
      const matched = {};
      for (const item of labels) {
        const lid = String((item && item.id) || "").toLowerCase();
        if (!lid.startsWith(prefix)) continue;
        const suffix = lid.slice(prefix.length);
        if (ORCH_EFFORT_ORDER.includes(suffix)) matched[suffix] = true;
      }
      const hits = ORCH_EFFORT_ORDER.filter((e) => matched[e]).map((e) => ({
        value: e,
        label: ORCH_EFFORT_LABELS[e] || e,
      }));
      if (hits.length > 0) return hits;
    }
    const allowsXHigh = /(?:^|-)neon(?:$|-)|(?:^|-)hydrogen(?:$|-)/i.test(String(m.id || ""));
    const seen = {};
    const raw = Array.isArray(m.thoughtLevels) ? m.thoughtLevels : [];
    const out = [];
    for (const lvl of raw) {
      const v = String((lvl && lvl.value) || "").trim().toLowerCase();
      if (!v || seen[v]) continue;
      if (v === "xhigh" && !allowsXHigh) continue;
      seen[v] = true;
      out.push({ value: v, label: ORCH_EFFORT_LABELS[v] || String(lvl.label || v) });
    }
    return out;
  }

  function resolveEffectiveOrchPair(sessionId) {
    const allModels = Array.isArray(state.models) ? state.models : [];
    const standard = allModels.filter((m) => !isAnyOrchModel(m));
    if (standard.length === 0) return null;
    const findPref = (ids) => {
      for (const id of ids) {
        const hit = standard.find((m) => m.id === id);
        if (hit) return hit;
      }
      return standard[0];
    };
    const defPlannerModel = findPref(["gemini-4-neon", "gemini-4-carbon", "claude-opus-5-5"]);
    const defExecutorModel = findPref(["gemini-4-hydrogen", "claude-sonnet-5-5"]);
    const cfg = state.orchestratorSettings || {};
    const ov = sessionId && state.sessionOrchestratorOverrides
      ? state.sessionOrchestratorOverrides[sessionId]
      : null;
    const pickRole = (ovId, ovEff, cfgId, cfgEff, fallbackModel, fallbackEff) => {
      let model = ovId ? standard.find((m) => m.id === ovId) : null;
      let eff = ovEff || null;
      if (!model && cfgId) {
        model = standard.find((m) => m.id === cfgId) || null;
        eff = cfgEff || null;
      }
      if (!model) {
        model = fallbackModel;
        eff = fallbackEff;
      }
      const allowed = getAllowedEffortsForModel(model);
      let finalEff = eff;
      if (allowed.length > 0) {
        if (!finalEff || !allowed.some((a) => a.value === finalEff)) {
          const pref = allowed.find((a) => a.value === fallbackEff)
            || allowed.find((a) => a.value === "high")
            || allowed[0];
          finalEff = pref ? pref.value : null;
        }
      } else {
        finalEff = null;
      }
      const effortLabel = finalEff ? (ORCH_EFFORT_LABELS[finalEff] || finalEff) : "";
      return {
        modelId: model.id,
        thoughtLevel: finalEff,
        modelName: model.name,
        label: effortLabel ? (model.name + " " + effortLabel) : model.name,
      };
    };
    const planner = pickRole(
      ov && ov.plannerModelId,
      ov && ov.plannerThoughtLevel,
      cfg.plannerModelId,
      cfg.plannerThoughtLevel,
      defPlannerModel,
      "high",
    );
    const executor = pickRole(
      null,
      null,
      cfg.executorModelId,
      cfg.executorThoughtLevel,
      defExecutorModel,
      "medium",
    );
    return {
      planner,
      executor,
      isSingleModelDegenerate:
        planner.modelId === executor.modelId
        && (planner.thoughtLevel || null) === (executor.thoughtLevel || null),
    };
  }

  function supportsCustomOrchestratorUi() {
    return Boolean(
      (state.capabilities && state.capabilities.orchestratorSettings) || state.orchestratorSettings,
    );
  }

  function getSelectableModels(sessionId) {
    const base = (Array.isArray(state.models) ? state.models : []).filter((m) => m.id !== CUSTOM_ORCH_ID);
    if (base.length === 0) return [];
    if (!supportsCustomOrchestratorUi()) return base;
    const standard = base.filter((m) => !isCloudOrchModel(m));
    if (standard.length === 0) return base;
    const pair = resolveEffectiveOrchPair(sessionId);
    const customOpt = {
      id: CUSTOM_ORCH_ID,
      name: "Orchestrator",
      description: pair ? (pair.planner.label + " → " + pair.executor.label) : "Plan-and-Execute",
      thoughtLevels: [],
    };
    const idx = base.findIndex((m) => isCloudOrchModel(m));
    if (idx < 0) return [customOpt].concat(base);
    return base.slice(0, idx).concat([customOpt], base.slice(idx));
  }

  function buildOrchComboOptions() {
    const standard = (Array.isArray(state.models) ? state.models : []).filter((m) => !isAnyOrchModel(m));
    const opts = [];
    for (const m of standard) {
      const efforts = getAllowedEffortsForModel(m);
      if (efforts.length === 0) {
        opts.push({ key: m.id + "::", modelId: m.id, thoughtLevel: null, label: m.name });
      } else {
        for (const eff of efforts) {
          opts.push({
            key: m.id + "::" + eff.value,
            modelId: m.id,
            thoughtLevel: eff.value,
            label: m.name + " (" + eff.label + ")",
          });
        }
      }
    }
    return opts;
  }

  async function saveOrchestratorSettings(patch) {
    try {
      const res = await api("/api/models/orchestrator", {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      if (res && res.orchestratorSettings) {
        state.orchestratorSettings = res.orchestratorSettings;
      }
      if (res && res.sessionOrchestratorOverrides && typeof res.sessionOrchestratorOverrides === "object") {
        state.sessionOrchestratorOverrides = res.sessionOrchestratorOverrides;
      }
      renderControlsStrip();
      showToast("Orchestrator 编排配置已更新");
    } catch (err) {
      showToast(err && err.message ? err.message : String(err));
      renderControlsStrip();
    }
  }

  function renderControlsStrip() {
    const strip = document.getElementById("controlsStrip");
    if (!strip) return;
    const sess = state.transcript.session || state.sessions.find((s) => s.id === state.activeSessionId);
    if (!state.controlsOpen || !sess) {
      strip.classList.add("hidden");
      return;
    }
    strip.classList.remove("hidden");
    const selectableModels = getSelectableModels(sess.id);
    const activeModel = selectableModels.find((m) => m.id === (sess.modelId || state.defaultModelId)) || selectableModels[0];
    const isCustomOrch = Boolean(activeModel && isCustomOrchId(activeModel.id));
    const isCloudOrch = Boolean(activeModel && isCloudOrchModel(activeModel));
    const isOrchModel = isCustomOrch || isCloudOrch;
    const thoughtLevels = isOrchModel ? [] : ((activeModel && activeModel.thoughtLevels) || []);
    const fullDisabled = !state.allowRemoteFullAccess && sess.permissionMode !== "full-access";
    const orchPair = isCustomOrch ? resolveEffectiveOrchPair(sess.id) : null;
    const orchComboOpts = isCustomOrch ? buildOrchComboOptions() : [];
    const plannerComboKey = orchPair ? (orchPair.planner.modelId + "::" + (orchPair.planner.thoughtLevel || "")) : "";
    const executorComboKey = orchPair ? (orchPair.executor.modelId + "::" + (orchPair.executor.thoughtLevel || "")) : "";

    strip.innerHTML = \`
      <div class="mode-pills">
        \${["agent", "plan", "goal"].map((m) => \`
          <button type="button" class="mode-pill \${sess.mode === m ? "active" : ""}" data-set-mode="\${m}">\${m.toUpperCase()}</button>
        \`).join("")}
      </div>
      <div class="control-grid">
        <label>
          <span>权限模式</span>
          <select id="ctrlPermSelect">
            <option value="ask" \${sess.permissionMode === "ask" ? "selected" : ""}>Ask (逐次确认)</option>
            <option value="accept-edits" \${sess.permissionMode === "accept-edits" ? "selected" : ""}>Accept Edits</option>
            <option value="auto" \${sess.permissionMode === "auto" ? "selected" : ""}>Auto</option>
            <option value="full-access" \${sess.permissionMode === "full-access" ? "selected" : ""} \${fullDisabled ? "disabled" : ""}>Full Access\${fullDisabled ? " (桌面策略保护)" : ""}</option>
          </select>
        </label>
        <label>
          <span>模型</span>
          <select id="ctrlModelSelect">
            <option value="">默认模型</option>
            \${selectableModels.map((m) => \`<option value="\${escapeHtml(m.id)}" \${sess.modelId === m.id ? "selected" : ""}>\${escapeHtml(m.name)}</option>\`).join("")}
          </select>
        </label>
        \${isCustomOrch && orchPair ? \`
          <label>
            <span>Orchestrator (Planner)</span>
            <select id="ctrlOrchPlannerSelect">
              \${orchComboOpts.map((opt) => \`<option value="\${escapeHtml(opt.key)}" \${opt.key === plannerComboKey ? "selected" : ""}>\${escapeHtml(opt.label)}</option>\`).join("")}
            </select>
          </label>
          <label>
            <span>Executor</span>
            <select id="ctrlOrchExecutorSelect">
              \${orchComboOpts.map((opt) => \`<option value="\${escapeHtml(opt.key)}" \${opt.key === executorComboKey ? "selected" : ""}>\${escapeHtml(opt.label)}</option>\`).join("")}
            </select>
          </label>
          <div style="grid-column:1 / -1;display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11px;color:var(--muted)">
            <span>\${orchPair.isSingleModelDegenerate ? "Planner 与 Executor 相同，将自动退化为单模型直通。" : ("双模型编排：" + escapeHtml(orchPair.planner.label) + " → " + escapeHtml(orchPair.executor.label))}</span>
            <button type="button" class="compact" id="ctrlOrchResetBtn">恢复默认</button>
          </div>
        \` : isCloudOrch ? \`
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11px;color:var(--muted);align-self:end;padding-bottom:6px">
            <span>云端自动编排（自动调度思考深度）</span>
            \${supportsCustomOrchestratorUi() ? \`<button type="button" class="compact" id="ctrlSwitchCustomOrchBtn">切换可配置 Orchestrator</button>\` : ""}
          </div>
        \` : thoughtLevels.length > 0 ? \`
          <label>
            <span>思考深度</span>
            <select id="ctrlThoughtSelect">
              <option value="">默认</option>
              \${thoughtLevels.map((tl) => \`<option value="\${escapeHtml(tl.value)}" \${sess.thoughtLevel === tl.value ? "selected" : ""}>\${escapeHtml(tl.label)}</option>\`).join("")}
            </select>
          </label>
        \` : ""}
      </div>
    \`;

    strip.querySelectorAll("[data-set-mode]").forEach((btn) => {
      btn.onclick = () => void patchActiveSession({ mode: btn.getAttribute("data-set-mode") });
    });
    const permSel = document.getElementById("ctrlPermSelect");
    if (permSel) permSel.onchange = () => void patchActiveSession({ permissionMode: permSel.value });
    const modelSel = document.getElementById("ctrlModelSelect");
    if (modelSel) {
      modelSel.onchange = () => {
        const nextId = modelSel.value || null;
        const effectiveId = nextId || state.defaultModelId;
        const targetModel = selectableModels.find((m) => m.id === effectiveId);
        const targetIsOrch = targetModel
          ? isAnyOrchModel(targetModel)
          : (isCustomOrchId(effectiveId) || /orchestrator/i.test(effectiveId || ""));
        void patchActiveSession(targetIsOrch ? { modelId: nextId, thoughtLevel: null } : { modelId: nextId });
      };
    }
    const orchPlannerSel = document.getElementById("ctrlOrchPlannerSelect");
    if (orchPlannerSel) {
      orchPlannerSel.onchange = () => {
        const hit = orchComboOpts.find((opt) => opt.key === orchPlannerSel.value);
        if (!hit) return;
        void saveOrchestratorSettings({
          orchestratorSettings: {
            plannerModelId: hit.modelId,
            plannerThoughtLevel: hit.thoughtLevel,
          },
          sessionId: sess.id,
          sessionOverride: null,
        });
      };
    }
    const orchExecutorSel = document.getElementById("ctrlOrchExecutorSelect");
    if (orchExecutorSel) {
      orchExecutorSel.onchange = () => {
        const hit = orchComboOpts.find((opt) => opt.key === orchExecutorSel.value);
        if (!hit) return;
        void saveOrchestratorSettings({
          orchestratorSettings: {
            executorModelId: hit.modelId,
            executorThoughtLevel: hit.thoughtLevel,
          },
        });
      };
    }
    const orchResetBtn = document.getElementById("ctrlOrchResetBtn");
    if (orchResetBtn) {
      orchResetBtn.onclick = () => {
        void saveOrchestratorSettings({
          orchestratorSettings: {
            plannerModelId: null,
            plannerThoughtLevel: null,
            executorModelId: null,
            executorThoughtLevel: null,
          },
          sessionId: sess.id,
          sessionOverride: null,
        });
      };
    }
    const switchCustomBtn = document.getElementById("ctrlSwitchCustomOrchBtn");
    if (switchCustomBtn) {
      switchCustomBtn.onclick = () => {
        void patchActiveSession({ modelId: CUSTOM_ORCH_ID, thoughtLevel: null });
      };
    }
    const thoughtSel = document.getElementById("ctrlThoughtSelect");
    if (thoughtSel) thoughtSel.onchange = () => void patchActiveSession({ thoughtLevel: thoughtSel.value || null });

    const paletteRow = el("div", {
      style: "display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:8px;margin-top:8px;border-top:1px solid var(--border);font-size:11px;color:var(--muted)"
    }, [
      el("span", { textContent: "外观色系" }),
      el("div", { style: "display:flex;align-items:center;gap:6px" },
        Object.keys(PALETTE_CANVAS).map((pid) => {
          const item = PALETTE_CANVAS[pid];
          const isAct = currentPalette === pid;
          return el("button", {
            type: "button",
            title: item.label,
            "aria-label": item.label,
            style: "width:20px;height:20px;border-radius:50%;padding:0;cursor:pointer;background:" + item.dot + ";border:" + (isAct ? "2px solid var(--accent)" : "1px solid var(--border-strong)"),
            onclick: () => {
              applyPalette(pid);
              renderControlsStrip();
              showToast("已切换至 " + item.label);
            }
          });
        })
      )
    ]);
    strip.appendChild(paletteRow);

    if (
      state.capabilities.computerUse &&
      !getActiveComputerGrant() &&
      (!state.computerPolicy || state.computerPolicy.enabled !== false)
    ) {
      const { steps, mins } = getComputerGrantDefaults();
      const cuRow = el("div", { className: "controls-cu-row" }, [
        el("span", { className: "controls-cu-hint", textContent: "电脑操控（Computer Use）" }),
        el("button", {
          type: "button",
          className: "compact primary",
          disabled: Boolean(state.computerBusy),
          textContent: state.computerBusy
            ? "授权中…"
            : ("授予电脑操控租约（" + steps + " 步 / " + mins + " 分钟）"),
          onclick: () => void grantComputerUseLease(),
        }),
      ]);
      strip.appendChild(cuRow);
    }
  }

  async function patchActiveSession(patch) {
    if (!state.activeSessionId) return;
    try {
      const updated = await api("/api/sessions/" + encodeURIComponent(state.activeSessionId), {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      state.transcript.session = updated;
      state.sessions = state.sessions.map((s) => (s.id === updated.id ? updated : s));
      renderHeaderAndControls();
      renderDrawer();
      showToast("会话配置已更新");
    } catch (err) {
      showToast(err && err.message ? err.message : String(err));
      renderControlsStrip();
    }
  }

  function shortToolName(title, kind, changedPaths) {
    if (Array.isArray(changedPaths) && changedPaths.length > 0) {
      const segs = String(changedPaths[0]).replace(/\\\\/g, "/").split("/").filter(Boolean);
      if (segs.length > 0) return segs[segs.length - 1];
    }
    const raw = String(title || kind || "工具调用").replace(/^File\\s+/i, "").trim();
    if (raw.includes("/") || raw.includes("\\\\")) {
      const segs = raw.replace(/\\\\/g, "/").split("/").filter(Boolean);
      const tail = segs[segs.length - 1];
      if (tail && tail.includes(".")) return tail;
    }
    return raw;
  }

  function renderStepGroup(items, openByDefault = false) {
    if (!items || items.length === 0) return "";
    const running = items.find((it) => (it.status || "completed") !== "completed" && it.status !== "failed");
    const failedCount = items.filter((it) => it.status === "failed").length;
    const completedCount = items.filter((it) => (it.status || "completed") === "completed").length;
    const last = running || items[items.length - 1];
    const lastLabel = shortToolName(last.title, last.kind, last.changedPaths);
    const headline = running
      ? ("⏳ 正在执行 · " + lastLabel)
      : failedCount > 0
        ? ("⚠ 已完成 " + items.length + " 个步骤（" + failedCount + " 项异常）")
        : items.length === 1
          ? ("✓ 已完成 · " + lastLabel)
          : ("✓ 已完成 " + items.length + " 个操作步骤");
    const rightTag = running ? (completedCount + "/" + items.length) : "详情 ›";

    const listHtml = items.map((it) => {
      const st = it.status || "completed";
      const detailsParts = [];
      if (it.rawInput && Object.keys(it.rawInput).length > 0) {
        detailsParts.push("Input:\\n" + JSON.stringify(it.rawInput, null, 2).slice(0, 1500));
      }
      if (Array.isArray(it.changedPaths) && it.changedPaths.length > 0) {
        detailsParts.push("Files:\\n" + it.changedPaths.join("\\n"));
      }
      if (it.output) {
        detailsParts.push("Output:\\n" + String(it.output).slice(0, 2000));
      }
      const stText = st === "completed" ? "完成" : st === "failed" ? "失败" : "运行中";
      return \`
        <details class="step-item">
          <summary title="\${escapeHtml(it.title || it.kind || "Tool")}">
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">\${escapeHtml(shortToolName(it.title, it.kind, it.changedPaths))}</span>
            <span class="tool-status \${escapeHtml(st)}">\${escapeHtml(stText)}</span>
          </summary>
          \${detailsParts.length > 0 ? '<div class="step-item-body">' + escapeHtml(detailsParts.join("\\n\\n")) + '</div>' : ""}
        </details>
      \`;
    }).join("");

    return \`
      <details class="fold-card" \${openByDefault ? "open" : ""}>
        <summary>
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">\${escapeHtml(headline)}</span>
          <span style="font-size:11.5px;color:var(--muted);flex-shrink:0">\${escapeHtml(rightTag)}</span>
        </summary>
        <div class="step-list">\${listHtml}</div>
      </details>
    \`;
  }

  function normalizeLegacyTurnBlocks(rawBlocks) {
    const out = [];
    const isProc = (b) => b && (b.kind === "thinking" || b.kind === "tool_call" || b.kind === "permission" || b.kind === "ask");
    let i = 0;
    while (i < rawBlocks.length) {
      const start = rawBlocks[i];
      if (!start || !start.turnId || start.role === "user") {
        if (start) out.push(start);
        i += 1;
        continue;
      }
      const tid = start.turnId;
      const slice = [];
      while (i < rawBlocks.length && rawBlocks[i] && rawBlocks[i].turnId === tid && rawBlocks[i].role !== "user") {
        slice.push(rawBlocks[i]);
        i += 1;
      }
      const textIdxs = [];
      for (let j = 0; j < slice.length; j += 1) {
        if (slice[j].role === "assistant" && slice[j].kind === "text") textIdxs.push(j);
      }
      if (textIdxs.length === 1) {
        const tIdx = textIdxs[0];
        if (slice.slice(tIdx + 1).some(isProc)) {
          const procs = [];
          const before = [];
          const after = [];
          for (let j = 0; j < slice.length; j += 1) {
            if (j === tIdx) continue;
            if (isProc(slice[j])) procs.push(slice[j]);
            else if (j < tIdx) before.push(slice[j]);
            else after.push(slice[j]);
          }
          out.push(...before, ...procs, slice[tIdx], ...after);
          continue;
        }
      }
      out.push(...slice);
    }
    return out;
  }

  function isProcBlock(b) {
    return Boolean(b && (b.kind === "thinking" || b.kind === "tool_call" || b.kind === "permission" || b.kind === "ask"));
  }

  function classifyProcToolCategory(kind, title) {
    const k = String(kind || "").toLowerCase();
    const t = String(title || "").toLowerCase();
    if (k === "read" || t.includes("read_file") || t.includes("view_file") || t.includes("list_dir")) return "read";
    if (k === "edit" || k === "delete" || k === "move" || t.includes("edit_file") || t.includes("write_file") || t.includes("apply_patch")) return "edit";
    if (k === "execute" || k === "command" || t.includes("run_command") || t.includes("bash") || t.includes("shell")) return "command";
    if (k === "search" || k === "fetch" || t.includes("grep") || t.includes("glob") || t.includes("search_web")) return "search";
    return "other";
  }

  function formatProcToolTitle(tool) {
    const cat = classifyProcToolCategory(tool.kind, tool.title);
    const input = tool.rawInput && typeof tool.rawInput === "object" ? tool.rawInput : {};
    const rawPath = input.Path || input.path || input.file_path || input.AbsolutePath || (Array.isArray(tool.changedPaths) && tool.changedPaths[0]) || "";
    const baseName = rawPath ? String(rawPath).trim().split(/[\\\\/]/).filter(Boolean).pop() : "";
    const cmd = input.CommandLine || input.command || input.cmd || "";
    const query = input.query || input.Query || input.pattern || "";
    if (cat === "read" && baseName) return { label: "读取 " + baseName, category: cat };
    if (cat === "edit" && baseName) return { label: "编辑 " + baseName, category: cat };
    if (cat === "command" && cmd) {
      const firstLine = String(cmd).trim().split(/\\r?\\n/)[0] || "";
      return { label: "执行 " + firstLine.slice(0, 56) + (firstLine.length > 56 ? "…" : ""), category: cat };
    }
    if (cat === "search" && query) {
      const clean = String(query).trim();
      return { label: "搜索 " + clean.slice(0, 44) + (clean.length > 44 ? "…" : ""), category: cat };
    }
    return { label: String(tool.title || tool.name || "执行步骤"), category: cat };
  }

  function normalizeProcStatus(raw, settled) {
    const v = String(raw || "");
    if (v === "failed" || v === "error") return "failed";
    if (v === "completed" || v === "done" || v === "succeeded") return "completed";
    return settled ? "completed" : "in_progress";
  }

  function blockToProcEntry(b, settled) {
    const payload = b.payload || {};
    if (b.kind === "thinking") {
      const text = String(payload.text || "").trim();
      return text ? { kind: "thinking", id: String(b.id || text.slice(0, 24)), text } : null;
    }
    if (b.kind === "tool_call") {
      const tool = {
        toolCallId: String(payload.toolCallId || b.id || ""),
        title: String(payload.title || payload.name || "工具调用"),
        kind: String(payload.kind || ""),
        status: normalizeProcStatus(payload.status, settled),
        rawInput: payload.rawInput && typeof payload.rawInput === "object" ? payload.rawInput : null,
        output: payload.output !== undefined ? String(payload.output) : "",
        changedPaths: Array.isArray(payload.changedPaths) ? payload.changedPaths.map(String) : [],
      };
      const meta = formatProcToolTitle(tool);
      return { kind: "tool", id: String(b.id || tool.toolCallId), tool, label: meta.label, category: meta.category };
    }
    if (b.kind === "permission") {
      return { kind: "permission", id: String(b.id || "perm"), title: String(payload.toolTitle || payload.title || "权限审批"), decision: payload.decision ? String(payload.decision) : "" };
    }
    if (b.kind === "ask") {
      return { kind: "ask", id: String(b.id || "ask"), title: String(payload.title || payload.prompt || "交互确认"), answer: payload.answer ? String(payload.answer) : "" };
    }
    return null;
  }

  function liveItemToProcEntry(item, settled) {
    if (item.kind === "thinking") {
      return item.text && item.text.trim() ? { kind: "thinking", id: item.id, text: item.text } : null;
    }
    const tool = {
      ...item.tool,
      status: normalizeProcStatus(item.tool.status, settled),
    };
    const meta = formatProcToolTitle(tool);
    return { kind: "tool", id: item.id, tool, label: meta.label, category: meta.category };
  }

  function summarizeProcEntries(entries) {
    let think = 0, read = 0, edit = 0, cmd = 0, search = 0, other = 0, failed = 0;
    for (const e of entries) {
      if (e.kind === "thinking") { think += 1; continue; }
      if (e.kind === "tool") {
        if (e.tool.status === "failed") failed += 1;
        if (e.category === "read") read += 1;
        else if (e.category === "edit") edit += 1;
        else if (e.category === "command") cmd += 1;
        else if (e.category === "search") search += 1;
        else other += 1;
      } else {
        other += 1;
      }
    }
    const parts = [];
    if (read > 0) parts.push("读取 " + read + " 个文件");
    if (edit > 0) parts.push("编辑 " + edit + " 处");
    if (cmd > 0) parts.push(cmd + " 条命令");
    if (search > 0) parts.push(search + " 次检索");
    if (other > 0) parts.push(other + " 项操作");
    if (parts.length === 0 && think > 0) parts.push(think > 1 ? think + " 段思考" : "思考过程");
    return { headline: parts.join(" · ") || (entries.length + " 步操作"), failed };
  }

  function resolveActiveTurnId() {
    if (state.liveStream.turnId) return state.liveStream.turnId;
    if (!state.transcript.isRunning) return null;
    const blocks = state.transcript.blocks || [];
    for (let i = blocks.length - 1; i >= 0; i -= 1) {
      if (blocks[i] && blocks[i].turnId) return blocks[i].turnId;
    }
    return null;
  }

  function findLiveSegStart(blocks, tid) {
    if (!tid) return 0;
    for (let i = blocks.length - 1; i >= 0; i -= 1) {
      if (blocks[i] && blocks[i].turnId === tid && blocks[i].role === "user") return i + 1;
    }
    return 0;
  }

  function filterSupersededBlocks(blocks, tid, hasLiveProc, hasLiveText) {
    if (!tid || (!hasLiveProc && !hasLiveText)) return blocks;
    const segStart = findLiveSegStart(blocks, tid);
    return blocks.filter((b, idx) => {
      if (!b || b.turnId !== tid || b.role === "user" || idx < segStart) return true;
      if (hasLiveProc && isProcBlock(b)) return false;
      if (hasLiveText && b.role === "assistant" && b.kind === "text") return false;
      return true;
    });
  }

  function mergePersistedAndLiveEntries(blocks, tid, liveTimeline, settled) {
    const segStart = findLiveSegStart(blocks, tid);
    const persisted = tid
      ? blocks.slice(segStart).filter((b) => b && b.turnId === tid && isProcBlock(b)).map((b) => blockToProcEntry(b, settled)).filter(Boolean)
      : [];
    const live = (liveTimeline || []).map((item) => liveItemToProcEntry(item, settled)).filter(Boolean);
    if (persisted.length === 0) return live;
    if (live.length === 0) return persisted;
    const merged = persisted.slice();
    const toolIdx = new Map();
    const thinkIdxs = [];
    for (let i = 0; i < merged.length; i += 1) {
      if (merged[i].kind === "tool") toolIdx.set(merged[i].tool.toolCallId, i);
      else if (merged[i].kind === "thinking") thinkIdxs.push(i);
    }
    let thinkCursor = 0;
    for (const item of live) {
      if (item.kind === "tool") {
        const idx = toolIdx.get(item.tool.toolCallId);
        if (idx !== undefined) {
          const prev = merged[idx];
          merged[idx] = {
            ...prev,
            ...item,
            tool: {
              ...prev.tool,
              ...item.tool,
              rawInput: item.tool.rawInput || prev.tool.rawInput,
              output: item.tool.output || prev.tool.output,
              changedPaths: (item.tool.changedPaths && item.tool.changedPaths.length) ? item.tool.changedPaths : prev.tool.changedPaths,
            },
          };
        } else {
          toolIdx.set(item.tool.toolCallId, merged.length);
          merged.push(item);
        }
        continue;
      }
      if (item.kind !== "thinking") continue;
      const liveTrim = item.text.trim();
      if (!liveTrim) continue;
      let matched = -1;
      for (let j = thinkCursor; j < thinkIdxs.length; j += 1) {
        const idx = thinkIdxs[j];
        const exTrim = merged[idx].text.trim();
        if (exTrim === liveTrim || liveTrim.startsWith(exTrim) || exTrim.startsWith(liveTrim)) {
          matched = idx;
          thinkCursor = j + 1;
          break;
        }
      }
      if (matched !== -1) {
        if (item.text.length >= merged[matched].text.length) merged[matched] = { ...merged[matched], text: item.text };
      } else {
        thinkIdxs.push(merged.length);
        thinkCursor = thinkIdxs.length;
        merged.push(item);
      }
    }
    return merged;
  }

  function formatProcDuration(ms) {
    if (!ms || ms < 200) return "";
    const sec = ms / 1000;
    return sec < 60 ? sec.toFixed(1) + "s" : Math.floor(sec / 60) + "m " + Math.round(sec % 60) + "s";
  }

  function tryParseJsonObj(raw) {
    if (!raw || typeof raw !== "string") return null;
    const trimmed = raw.trim();
    if (!trimmed.startsWith("{")) return null;
    try {
      const parsed = JSON.parse(trimmed);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  function isSubagentDelegationTool(tool) {
    const title = String((tool && (tool.rawTitle || tool.title)) || "").toLowerCase();
    if (title.includes("delegate_task") || title.includes("invoke_subagent")) return true;
    const rawIn = tool && tool.rawInput;
    if (rawIn && Array.isArray(rawIn.tasks) && rawIn.tasks.length > 0) return true;
    if (
      rawIn &&
      typeof rawIn.task === "string" &&
      (typeof rawIn.subagent === "string" || typeof rawIn.isolation === "string" || typeof rawIn.role === "string")
    ) {
      return true;
    }
    return false;
  }

  function isSubagentPlumbingTool(tool) {
    const title = String((tool && (tool.rawTitle || tool.title)) || "").toLowerCase();
    return (
      title.includes("session_wait") ||
      title.includes("task_status") ||
      title.includes("session_list") ||
      title.includes("session_read")
    );
  }

  function expandDelegationTools(tools) {
    const expanded = [];
    for (const tool of tools) {
      const rawIn = (tool && tool.rawInput) || {};
      const inputTasks = Array.isArray(rawIn.tasks)
        ? rawIn.tasks.filter((x) => x && typeof x === "object" && !Array.isArray(x))
        : [];
      const outObj = tryParseJsonObj(tool && tool.output);
      const outResults = outObj && outObj.batch === true && Array.isArray(outObj.results)
        ? outObj.results.filter((x) => x && typeof x === "object" && !Array.isArray(x))
        : [];
      const count = Math.max(inputTasks.length, outResults.length);
      if (count === 0) {
        expanded.push(tool);
        continue;
      }
      const inherited = {};
      if (typeof rawIn.permissionMode === "string") inherited.permissionMode = rawIn.permissionMode;
      if (typeof rawIn.isolation === "string") inherited.isolation = rawIn.isolation;
      if (typeof rawIn.mode === "string") inherited.mode = rawIn.mode;
      for (let i = 0; i < count; i += 1) {
        const itemIn = inputTasks[i] || {};
        const itemOut = outResults[i] || null;
        const outSt = itemOut && typeof itemOut.status === "string" ? itemOut.status : null;
        let st = tool.status;
        if (outSt === "failed") st = "failed";
        else if (outSt === "completed" || outSt === "cancelled") st = "completed";
        else if (outSt === "running") st = "in_progress";
        const itemTitle =
          (itemOut && typeof itemOut.title === "string" && itemOut.title) ||
          (typeof itemIn.title === "string" && itemIn.title) ||
          tool.rawTitle ||
          tool.title;
        expanded.push({
          ...tool,
          toolCallId: String(tool.toolCallId || "tc") + "#" + i,
          title: itemTitle,
          rawTitle: itemTitle,
          status: st,
          rawInput: { ...inherited, ...itemIn },
          output: itemOut ? JSON.stringify(itemOut) : undefined,
        });
      }
    }
    return expanded;
  }

  function parseDelegationTool(tool) {
    const rawIn = (tool && tool.rawInput) || {};
    const outObj = tryParseJsonObj(tool && tool.output);
    const plainOut = !outObj && typeof (tool && tool.output) === "string" ? tool.output.trim() : "";
    const role =
      (outObj && typeof outObj.role === "string" && outObj.role) ||
      (typeof rawIn.role === "string" && rawIn.role) ||
      (typeof rawIn.Role === "string" && rawIn.Role) ||
      null;
    const subagentName =
      (outObj && typeof outObj.subagentName === "string" && outObj.subagentName) ||
      (outObj && typeof outObj.subagentSlug === "string" && outObj.subagentSlug) ||
      (typeof rawIn.subagent === "string" && rawIn.subagent) ||
      (typeof rawIn.TypeName === "string" && rawIn.TypeName) ||
      null;
    const task =
      (typeof rawIn.task === "string" && rawIn.task) ||
      (typeof rawIn.Prompt === "string" && rawIn.Prompt) ||
      "";
    const title =
      (outObj && typeof outObj.title === "string" && outObj.title) ||
      (typeof rawIn.title === "string" && rawIn.title) ||
      subagentName ||
      role ||
      "子智能体任务";
    const outStatus = outObj && typeof outObj.status === "string" ? outObj.status : null;
    let status = "running";
    if (tool.status === "failed" || outStatus === "failed") status = "failed";
    else if (outStatus === "cancelled") status = "cancelled";
    else if (outStatus === "completed") status = "completed";
    else if (outStatus === "running" || tool.status === "in_progress" || tool.status === "pending") status = "running";
    else if (tool.status === "completed") status = "completed";
    const startedAt = outObj && typeof outObj.startedAt === "number" ? outObj.startedAt : null;
    const finishedAt = outObj && typeof outObj.finishedAt === "number" ? outObj.finishedAt : null;
    const durationMs =
      outObj && typeof outObj.durationMs === "number"
        ? outObj.durationMs
        : startedAt && finishedAt && finishedAt > startedAt
          ? finishedAt - startedAt
          : null;
    return {
      childSessionId: outObj && typeof outObj.childSessionId === "string" ? outObj.childSessionId : null,
      role: subagentName || role || "Subagent",
      title,
      task,
      status,
      durationMs,
      summary: (outObj && typeof outObj.summary === "string" ? outObj.summary : null) || (status !== "failed" && plainOut ? plainOut : null),
      error: (outObj && typeof outObj.error === "string" ? outObj.error : null) || (status === "failed" && plainOut ? plainOut : null),
    };
  }

  function buildRunningSessionIdSet() {
    const set = new Set();
    if (state.activeSessionId && (state.transcript.isRunning || state.liveStream.active)) {
      set.add(state.activeSessionId);
    }
    for (const s of state.sessions || []) {
      if (s && s.workerStatus === "running") set.add(s.id);
    }
    return set;
  }

  function buildSmoothCubicPath(x1, y1, x2, y2) {
    const dx = Math.max(22, Math.abs(x2 - x1) * 0.5);
    return "M " + x1 + " " + y1 + " C " + (x1 + dx) + " " + y1 + ", " + (x2 - dx) + " " + y2 + ", " + x2 + " " + y2;
  }

  function topoEdgeStroke(status) {
    if (status === "running") return "var(--accent)";
    if (status === "completed") return "var(--ok)";
    if (status === "failed") return "var(--danger)";
    if (status === "waiting") return "var(--border-strong)";
    return "var(--muted)";
  }

  function topoStatusDotHtml(status) {
    if (status === "running") return '<span class="dot pulse" style="background:var(--accent)"></span>';
    if (status === "completed") return '<span class="dot ok"></span>';
    if (status === "failed") return '<span class="dot err"></span>';
    return '<span class="dot" style="background:var(--muted);opacity:0.55"></span>';
  }

  function computeDelegationFlowLayout(workers) {
    const parentWidth = 134;
    const parentHeight = 58;
    const workerWidth = 196;
    const workerHeight = 60;
    const barrierWidth = 148;
    const barrierHeight = 58;
    const colGap = 36;
    const rowGap = 12;
    const padding = 14;

    const leafSpan = (item) => {
      if (!item.children || item.children.length === 0) return 1;
      return item.children.reduce((sum, c) => sum + leafSpan(c), 0);
    };
    let maxDepth = 0;
    const detectDepth = (list, depth) => {
      for (const item of list) {
        if (depth > maxDepth) maxDepth = depth;
        if (item.children && item.children.length > 0) detectDepth(item.children, depth + 1);
      }
    };
    detectDepth(workers, 0);

    const totalSlots = Math.max(1, workers.reduce((sum, w) => sum + leafSpan(w), 0));
    const slotStep = workerHeight + rowGap;
    const contentHeight = totalSlots * workerHeight + Math.max(0, totalSlots - 1) * rowGap;
    const height = Math.max(parentHeight, barrierHeight, contentHeight) + padding * 2;

    const parentX = padding;
    const parentY = Math.round((height - parentHeight) / 2);
    const parentBox = { id: "__parent__", x: parentX, y: parentY, width: parentWidth, height: parentHeight };

    const firstWorkerColX = parentX + parentWidth + colGap;
    const workerColStride = workerWidth + colGap;
    const barrierX = firstWorkerColX + (maxDepth + 1) * workerColStride;
    const barrierY = Math.round((height - barrierHeight) / 2);
    const barrierBox = { id: "__barrier__", x: barrierX, y: barrierY, width: barrierWidth, height: barrierHeight };

    const workerBoxes = [];
    const edges = [];
    const startY = Math.round((height - contentHeight) / 2);
    let cursorSlot = 0;

    const placeSubtree = (item, depth, parentAnchor) => {
      const span = leafSpan(item);
      const topSlot = cursorSlot;
      const x = firstWorkerColX + depth * workerColStride;
      const y = Math.round(startY + topSlot * slotStep + ((span - 1) * slotStep) / 2);
      workerBoxes.push({ id: item.id, x, y, width: workerWidth, height: workerHeight, item, depth });
      edges.push({
        id: parentAnchor.id + "->" + item.id,
        path: buildSmoothCubicPath(parentAnchor.x, parentAnchor.y, x, y + workerHeight / 2),
        status: item.status,
      });
      if (item.children && item.children.length > 0) {
        for (const child of item.children) {
          placeSubtree(child, depth + 1, { id: item.id, x: x + workerWidth, y: y + workerHeight / 2 });
        }
      } else {
        cursorSlot += 1;
        edges.push({
          id: item.id + "->__barrier__",
          path: buildSmoothCubicPath(x + workerWidth, y + workerHeight / 2, barrierX, barrierY + barrierHeight / 2),
          status: item.status === "running" ? "waiting" : item.status,
        });
      }
    };

    for (const w of workers) {
      placeSubtree(w, 0, { id: "__parent__", x: parentX + parentWidth, y: parentY + parentHeight / 2 });
    }
    return { width: barrierX + barrierWidth + padding, height, parentBox, workerBoxes, barrierBox, edges };
  }

  function renderSubagentGroupCardHtml(groupId, tools) {
    const expanded = expandDelegationTools(tools);
    if (expanded.length === 0) return "";
    const runningSet = buildRunningSessionIdSet();
    const byId = new Map();
    const childrenByParent = new Map();
    for (const s of state.sessions || []) {
      byId.set(s.id, s);
      if (s.parentSessionId && !s.isScheduled) {
        if (!childrenByParent.has(s.parentSessionId)) childrenByParent.set(s.parentSessionId, []);
        childrenByParent.get(s.parentSessionId).push(s);
      }
    }
    const directChildren = state.activeSessionId ? (childrenByParent.get(state.activeSessionId) || []) : [];
    const consumed = new Set();

    const buildNested = (pid, visited) => {
      const kids = childrenByParent.get(pid) || [];
      const out = [];
      for (const kid of kids) {
        if (visited.has(kid.id)) continue;
        visited.add(kid.id);
        const st = runningSet.has(kid.id) || kid.workerStatus === "running"
          ? "running"
          : kid.workerStatus === "completed"
            ? "completed"
            : kid.workerStatus === "failed"
              ? "failed"
              : kid.workerStatus === "cancelled"
                ? "cancelled"
                : "idle";
        out.push({
          id: kid.id,
          childSessionId: kid.id,
          title: kid.title || "子智能体",
          role: kid.workerRole || "Worker",
          status: st,
          worktreeBranch: kid.worktreeBranch || null,
          needsApproval: countApprovalsForSession(kid.id) > 0,
          durationLabel: kid.updatedAt > kid.createdAt ? formatProcDuration(kid.updatedAt - kid.createdAt) : "",
          summary: kid.workerSummary || null,
          task: kid.workerTask || null,
          children: buildNested(kid.id, visited),
        });
      }
      return out;
    };

    const parsedList = expanded.map((tool) => ({ tool, parsed: parseDelegationTool(tool) }));
    const workers = [];
    for (const entry of parsedList) {
      let childSession = null;
      if (entry.parsed.childSessionId && byId.has(entry.parsed.childSessionId)) {
        childSession = byId.get(entry.parsed.childSessionId);
        consumed.add(childSession.id);
      }
      entry.childSession = childSession;
    }
    for (const entry of parsedList) {
      if (!entry.childSession) {
        const avail = directChildren.filter((c) => !consumed.has(c.id));
        const normTask = entry.parsed.task.trim();
        const normTitle = entry.parsed.title.trim();
        let hit = null;
        if (normTask) hit = avail.find((c) => String(c.workerTask || "").trim() === normTask) || null;
        if (!hit && normTitle) hit = avail.find((c) => String(c.title || "").trim() === normTitle) || null;
        if (hit) {
          consumed.add(hit.id);
          entry.childSession = hit;
        }
      }
      const childSession = entry.childSession;
      const cid = entry.parsed.childSessionId || (childSession ? childSession.id : null);
      let st = entry.parsed.status;
      if (cid && runningSet.has(cid)) st = "running";
      else if (childSession && childSession.workerStatus === "completed") st = "completed";
      else if (childSession && childSession.workerStatus === "failed") st = "failed";
      else if (childSession && childSession.workerStatus === "cancelled") st = "cancelled";

      workers.push({
        id: String(entry.tool.toolCallId || entry.parsed.title),
        childSessionId: cid,
        title: entry.parsed.title,
        role: entry.parsed.role,
        status: st,
        worktreeBranch: childSession ? childSession.worktreeBranch : null,
        needsApproval: cid ? countApprovalsForSession(cid) > 0 : false,
        durationLabel: entry.parsed.durationMs ? formatProcDuration(entry.parsed.durationMs) : "",
        summary: (childSession && childSession.workerSummary) || entry.parsed.summary || null,
        error: entry.parsed.error || null,
        task: entry.parsed.task || (childSession && childSession.workerTask) || null,
        children: cid ? buildNested(cid, new Set([cid])) : [],
      });
    }

    let totalAll = 0;
    let settledAll = 0;
    let runningAll = 0;
    let failedAll = 0;
    const countAll = (list) => {
      for (const w of list) {
        totalAll += 1;
        if (w.status === "running") runningAll += 1;
        else {
          settledAll += 1;
          if (w.status === "failed") failedAll += 1;
        }
        if (w.children && w.children.length > 0) countAll(w.children);
      }
    };
    countAll(workers);

    const viewMode = subagentViewModes.get(groupId) || "graph";
    const isOpen = subagentOpenOverrides.has(groupId) ? Boolean(subagentOpenOverrides.get(groupId)) : true;
    const activeSess = state.transcript.session || (state.sessions || []).find((s) => s.id === state.activeSessionId);
    const parentTitle = (activeSess && activeSess.title) || "主会话";
    const headerTitle = runningAll > 0
      ? "并行执行中 (" + runningAll + "/" + totalAll + ")"
      : failedAll > 0
        ? "子任务含异常 (" + failedAll + "/" + totalAll + ")"
        : totalAll > 1
          ? "已完成 " + settledAll + "/" + totalAll + " 个子任务"
          : "子智能体 · " + (workers[0] ? workers[0].title : "已完成");

    let bodyHtml = "";
    if (isOpen) {
      if (viewMode === "graph") {
        const layout = computeDelegationFlowLayout(workers);
        const edgesSvg = layout.edges.map((ed) => {
          const anim = ed.status === "running";
          const dashed = anim || ed.status === "waiting" || ed.status === "cancelled";
          return (
            '<path d="' + ed.path + '" fill="none" stroke="' + topoEdgeStroke(ed.status) + '"' +
            ' stroke-width="' + (anim ? "1.85" : "1.45") + '"' +
            ' stroke-opacity="' + (ed.status === "waiting" ? "0.45" : "0.78") + '"' +
            (dashed ? ' stroke-dasharray="5 5"' : "") +
            (anim ? ' style="animation:agyTopoFlow 1.1s linear infinite"' : "") +
            ' />'
          );
        }).join("");

        const workersHtml = layout.workerBoxes.map(({ item, x, y, width, height }) => {
          const clickable = Boolean(item.childSessionId);
          return (
            '<div class="topo-node status-' + escapeHtml(item.status) + (clickable ? " clickable" : "") + '"' +
              (clickable ? ' data-jump-session="' + escapeHtml(item.childSessionId) + '"' : "") +
              ' style="left:' + x + 'px;top:' + y + 'px;width:' + width + 'px;height:' + height + 'px">' +
              '<div class="topo-node-row">' +
                topoStatusDotHtml(item.status) +
                '<span class="topo-node-title" title="' + escapeHtml(item.title) + '">' + escapeHtml(item.title) + '</span>' +
                (item.needsApproval ? '<span style="color:var(--warn);font-size:11px">⚠</span>' : clickable ? '<span style="color:var(--muted);font-size:10px">↗</span>' : "") +
              '</div>' +
              '<div class="topo-node-meta">' +
                '<span class="topo-role-tag">' + escapeHtml(item.role) + '</span>' +
                (item.worktreeBranch ? '<span style="color:var(--accent);font-family:monospace;max-width:60px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">⎇ ' + escapeHtml(item.worktreeBranch) + '</span>' : "") +
                (item.durationLabel ? '<span style="margin-left:auto;font-family:monospace">' + escapeHtml(item.durationLabel) + '</span>' : "") +
              '</div>' +
            '</div>'
          );
        }).join("");

        const allSettled = totalAll > 0 && runningAll === 0;
        const ratio = totalAll > 0 ? settledAll / totalAll : 1;
        const r = 9;
        const circ = (2 * Math.PI * r).toFixed(2);
        const offset = (2 * Math.PI * r * (1 - ratio)).toFixed(2);
        const barrierTitle = allSettled ? (failedAll > 0 ? "已汇合 · 含异常" : "全部就绪 · 已汇总") : "等待子智能体返回";
        const barrierCls = allSettled ? (failedAll > 0 ? " barrier-failed" : " barrier-ready") : "";
        const barrierIcon = allSettled
          ? '<span style="font-size:15px;font-weight:700;color:' + (failedAll > 0 ? "var(--danger)" : "var(--ok)") + '">⇄</span>'
          : '<svg width="24" height="24" style="transform:rotate(-90deg);flex-shrink:0"><circle cx="12" cy="12" r="9" fill="none" stroke="var(--border-strong)" stroke-width="2.2"/><circle cx="12" cy="12" r="9" fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="' + circ + '" stroke-dashoffset="' + offset + '"/></svg>';

        bodyHtml =
          '<div class="topo-canvas" data-testid="lan-delegation-topology-graph">' +
            '<div class="topo-stage" style="width:' + layout.width + 'px;height:' + layout.height + 'px">' +
              '<svg class="topo-svg" width="' + layout.width + '" height="' + layout.height + '">' + edgesSvg + '</svg>' +
              '<div class="topo-node" style="left:' + layout.parentBox.x + 'px;top:' + layout.parentBox.y + 'px;width:' + layout.parentBox.width + 'px;height:' + layout.parentBox.height + 'px">' +
                '<div class="topo-node-row">' + topoStatusDotHtml(runningAll > 0 ? "running" : "completed") + '<span class="topo-node-title">' + escapeHtml(parentTitle) + '</span></div>' +
                '<div class="topo-node-meta" style="padding-left:13px">' + workers.length + ' 条分支</div>' +
              '</div>' +
              workersHtml +
              '<div class="topo-node' + barrierCls + '" style="left:' + layout.barrierBox.x + 'px;top:' + layout.barrierBox.y + 'px;width:' + layout.barrierBox.width + 'px;height:' + layout.barrierBox.height + 'px;flex-direction:row;align-items:center;gap:8px">' +
                barrierIcon +
                '<div style="min-width:0;flex:1">' +
                  '<div class="topo-node-title">' + escapeHtml(barrierTitle) + '</div>' +
                  '<div style="font-size:10px;font-family:monospace;color:var(--muted);margin-top:2px">已返回 ' + settledAll + '/' + totalAll + '</div>' +
                '</div>' +
              '</div>' +
            '</div>' +
          '</div>';
      } else {
        bodyHtml = workers.map((w) => {
          const rowKey = groupId + "::" + w.id;
          const rowOpen = subagentRowExpanded.has(rowKey);
          const hasDetail = Boolean(w.summary || w.error || w.task);
          return (
            '<div class="subagent-list-row">' +
              '<div style="display:flex;align-items:center;gap:7px">' +
                '<div style="display:flex;align-items:center;gap:6px;min-width:0;flex:1;cursor:' + (hasDetail ? "pointer" : "default") + '"' + (hasDetail ? ' data-sub-row="' + escapeHtml(rowKey) + '"' : "") + '>' +
                  topoStatusDotHtml(w.status) +
                  '<span class="topo-role-tag">' + escapeHtml(w.role) + '</span>' +
                  '<span style="font-weight:600;color:var(--fg);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0">' + escapeHtml(w.title) + '</span>' +
                '</div>' +
                (w.durationLabel ? '<span style="font-family:monospace;font-size:10.5px;color:var(--muted)">' + escapeHtml(w.durationLabel) + '</span>' : "") +
                (w.status === "running" && w.childSessionId ? '<button type="button" class="compact danger" style="min-height:24px;padding:1px 7px;font-size:10.5px" data-stop-session="' + escapeHtml(w.childSessionId) + '">停止</button>' : "") +
                (w.childSessionId ? '<button type="button" class="compact" style="min-height:24px;padding:1px 8px;font-size:10.5px" data-jump-session="' + escapeHtml(w.childSessionId) + '">进入 ↗</button>' : "") +
              '</div>' +
              (rowOpen && hasDetail
                ? '<div style="margin-top:6px;padding:7px 9px;border-radius:10px;border:1px solid var(--border);background:var(--bg);font-size:11.5px;white-space:pre-wrap;max-height:150px;overflow:auto;color:' + (w.error ? "var(--danger-fg)" : "var(--fg-sec)") + '">' + escapeHtml(w.error || w.summary || w.task || "") + '</div>'
                : "") +
            '</div>'
          );
        }).join("");
      }
    }

    return (
      '<div class="subagent-card" data-testid="lan-subagent-group-card">' +
        '<div class="subagent-card-head">' +
          '<div class="subagent-card-title" data-sub-toggle="' + escapeHtml(groupId) + '">' +
            topoStatusDotHtml(runningAll > 0 ? "running" : failedAll > 0 ? "failed" : "completed") +
            '<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + escapeHtml(headerTitle) + '</span>' +
          '</div>' +
          '<div style="display:flex;align-items:center;gap:6px;flex-shrink:0">' +
            '<div class="subagent-seg-switch">' +
              '<button type="button" class="subagent-seg-btn' + (viewMode === "graph" ? " active" : "") + '" data-sub-view="' + escapeHtml(groupId) + '|graph">拓扑</button>' +
              '<button type="button" class="subagent-seg-btn' + (viewMode === "list" ? " active" : "") + '" data-sub-view="' + escapeHtml(groupId) + '|list">列表</button>' +
            '</div>' +
            '<button type="button" class="ghost compact" style="min-height:24px;padding:0 5px" data-sub-toggle="' + escapeHtml(groupId) + '">' + (isOpen ? "▾" : "›") + '</button>' +
          '</div>' +
        '</div>' +
        bodyHtml +
      '</div>'
    );
  }

  function buildSessionFamilyTree() {
    const activeId = state.activeSessionId;
    if (!activeId) return null;
    const byId = new Map();
    const childrenMap = new Map();
    for (const s of state.sessions || []) {
      if (!s || s.isScheduled) continue;
      byId.set(s.id, s);
    }
    for (const s of byId.values()) {
      if (s.parentSessionId && s.parentSessionId !== s.id && byId.has(s.parentSessionId)) {
        if (!childrenMap.has(s.parentSessionId)) childrenMap.set(s.parentSessionId, []);
        childrenMap.get(s.parentSessionId).push(s);
      }
    }
    let cur = byId.get(activeId);
    if (!cur) return null;
    const walked = new Set([cur.id]);
    while (cur.parentSessionId && !walked.has(cur.parentSessionId) && byId.has(cur.parentSessionId)) {
      cur = byId.get(cur.parentSessionId);
      walked.add(cur.id);
    }
    const rootSession = cur;
    const runningSet = buildRunningSessionIdSet();
    const buildNode = (sess, depth, pathIds) => {
      const kids = (childrenMap.get(sess.id) || []).slice().sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      const children = [];
      let descendantCount = 0;
      let runningDescendantCount = 0;
      let pendingApprovalDescendantCount = 0;
      for (const kid of kids) {
        if (pathIds.has(kid.id)) continue;
        pathIds.add(kid.id);
        const childNode = buildNode(kid, depth + 1, pathIds);
        pathIds.delete(kid.id);
        children.push(childNode);
        descendantCount += 1 + childNode.descendantCount;
        runningDescendantCount += (runningSet.has(kid.id) ? 1 : 0) + childNode.runningDescendantCount;
        pendingApprovalDescendantCount += countApprovalsForSession(kid.id) + childNode.pendingApprovalDescendantCount;
      }
      return { session: sess, depth, children, descendantCount, runningDescendantCount, pendingApprovalDescendantCount };
    };
    const root = buildNode(rootSession, 0, new Set([rootSession.id]));
    if (root.descendantCount === 0) return null;
    return {
      root,
      rootSessionId: rootSession.id,
      totalNodes: 1 + root.descendantCount,
      runningNodes: (runningSet.has(rootSession.id) ? 1 : 0) + root.runningDescendantCount,
      pendingApprovalNodes: countApprovalsForSession(rootSession.id) + root.pendingApprovalDescendantCount,
      isViewingChild: activeId !== rootSession.id,
      runningSet,
    };
  }

  function computeSessionForestLayout(rootNode, runningSet) {
    const nodeWidth = 200;
    const nodeHeight = 60;
    const colGap = 36;
    const rowGap = 12;
    const padding = 16;
    const placements = [];
    const edges = [];
    const leafSlots = (n) => (n.children.length === 0 ? 1 : n.children.reduce((s, c) => s + leafSlots(c), 0));
    const resolveSt = (n) => {
      const s = n.session;
      if (runningSet.has(s.id) || s.workerStatus === "running") return "running";
      if (s.workerStatus === "completed") return "completed";
      if (s.workerStatus === "failed") return "failed";
      if (s.workerStatus === "cancelled") return "cancelled";
      return "idle";
    };
    const totalLeaf = leafSlots(rootNode);
    const slotStride = nodeHeight + rowGap;
    let cursor = 0;
    let maxX = padding;
    const place = (node, anchor) => {
      const span = leafSlots(node);
      const startSlot = cursor;
      const x = padding + node.depth * (nodeWidth + colGap);
      const y = Math.round(padding + startSlot * slotStride + ((span - 1) * slotStride) / 2);
      placements.push({ node, x, y, width: nodeWidth, height: nodeHeight, status: resolveSt(node) });
      if (x + nodeWidth > maxX) maxX = x + nodeWidth;
      if (anchor) {
        edges.push({
          id: anchor.id + "->" + node.session.id,
          path: buildSmoothCubicPath(anchor.x, anchor.y, x, y + nodeHeight / 2),
          status: resolveSt(node),
        });
      }
      if (node.children.length === 0) {
        cursor += 1;
      } else {
        for (const child of node.children) {
          place(child, { id: node.session.id, x: x + nodeWidth, y: y + nodeHeight / 2 });
        }
      }
    };
    place(rootNode, null);
    const height = Math.max(padding * 2 + nodeHeight, totalLeaf * nodeHeight + Math.max(0, totalLeaf - 1) * rowGap + padding * 2);
    return { width: maxX + padding, height, placements, edges };
  }

  function renderTopologyBanner() {
    const banner = document.getElementById("topologyBanner");
    if (!banner) return;
    const family = buildSessionFamilyTree();
    if (!family || state.view !== "chat") {
      banner.classList.add("hidden");
      return;
    }
    banner.classList.remove("hidden");
    banner.innerHTML =
      '<div class="topo-banner-main">' +
        (family.isViewingChild
          ? '<button type="button" class="compact" id="topoReturnRootBtn" style="min-height:26px;padding:2px 9px;border-radius:999px;font-size:11px">← 主会话</button>'
          : "") +
        '<div id="topoBannerOpenArea" style="display:flex;align-items:center;gap:6px;min-width:0;flex:1;cursor:pointer">' +
          '<span style="color:var(--accent);font-weight:700">☍</span>' +
          '<span style="font-weight:650;color:var(--fg);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">会话拓扑 · ' + family.totalNodes + ' 节点</span>' +
          (family.runningNodes > 0 ? '<span class="topo-chip running"><span class="dot pulse" style="background:var(--accent)"></span>' + family.runningNodes + ' 运行中</span>' : "") +
          (family.pendingApprovalNodes > 0 ? '<span class="topo-chip warn">⚠ ' + family.pendingApprovalNodes + '</span>' : "") +
        '</div>' +
      '</div>' +
      '<button type="button" id="topoOpenBtn" class="compact" style="min-height:28px;padding:2px 10px;border-radius:999px;border-color:var(--border-accent);background:var(--accent-soft);color:var(--accent-text);font-size:11px">拓扑图 ›</button>';

    const retBtn = document.getElementById("topoReturnRootBtn");
    if (retBtn) {
      retBtn.onclick = () => void selectSession(family.rootSessionId);
    }
    const openFn = () => openTopologyModal();
    document.getElementById("topoBannerOpenArea").onclick = openFn;
    document.getElementById("topoOpenBtn").onclick = openFn;
    if (state.topologyModalOpen) renderTopologyModal();
  }

  function openTopologyModal() {
    closeAllModals();
    state.topologyModalOpen = true;
    renderTopologyModal();
  }

  function renderTopologyModal() {
    const host = document.getElementById("modalHost");
    if (!host) return;
    if (!state.topologyModalOpen) {
      host.innerHTML = "";
      return;
    }
    const family = buildSessionFamilyTree();
    if (!family) {
      state.topologyModalOpen = false;
      host.innerHTML = "";
      return;
    }
    const layout = computeSessionForestLayout(family.root, family.runningSet);
    const zoom = state.topologyZoom || 0.95;
    const edgesSvg = layout.edges.map((ed) => {
      const anim = ed.status === "running";
      const dashed = anim || ed.status === "cancelled";
      return (
        '<path d="' + ed.path + '" fill="none" stroke="' + topoEdgeStroke(ed.status) + '"' +
        ' stroke-width="' + (anim ? "1.85" : "1.45") + '" stroke-opacity="0.78"' +
        (dashed ? ' stroke-dasharray="5 5"' : "") +
        (anim ? ' style="animation:agyTopoFlow 1.1s linear infinite"' : "") +
        ' />'
      );
    }).join("");

    const nodesHtml = layout.placements.map(({ node, x, y, width, height, status }) => {
      const s = node.session;
      const isActive = s.id === state.activeSessionId;
      const isRunning = status === "running";
      const pending = countApprovalsForSession(s.id);
      return (
        '<div class="topo-node clickable status-' + escapeHtml(status) + (isActive ? " active-node" : "") + '"' +
          ' data-forest-jump="' + escapeHtml(s.id) + '"' +
          ' style="left:' + x + 'px;top:' + y + 'px;width:' + width + 'px;height:' + height + 'px">' +
          '<div class="topo-node-row">' +
            topoStatusDotHtml(status) +
            '<span class="topo-node-title" title="' + escapeHtml(s.title) + '">' + escapeHtml(s.title || "Untitled") + '</span>' +
            (isRunning
              ? '<button type="button" class="compact danger" style="min-height:20px;padding:0 6px;font-size:10px" data-forest-stop="' + escapeHtml(s.id) + '">■</button>'
              : isActive
                ? '<span style="padding:1px 6px;border-radius:999px;background:var(--accent);color:#fff;font-size:9.5px;font-weight:700">当前</span>'
                : '<span style="color:var(--muted);font-size:10px">↗</span>') +
          '</div>' +
          '<div class="topo-node-meta" style="padding-left:13px">' +
            '<span class="topo-role-tag">' + escapeHtml(s.workerRole || (node.depth === 0 ? "主会话" : "子会话")) + '</span>' +
            (s.worktreeBranch ? '<span style="color:var(--accent);font-family:monospace;max-width:66px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">⎇ ' + escapeHtml(s.worktreeBranch) + '</span>' : "") +
            (pending > 0
              ? '<span style="margin-left:auto;color:var(--warn-fg);font-weight:700">⚠ ' + pending + '</span>'
              : node.descendantCount > 0
                ? '<span style="margin-left:auto;font-family:monospace">↳ ' + node.descendantCount + '</span>'
                : "") +
          '</div>' +
        '</div>'
      );
    }).join("");

    host.innerHTML =
      '<div class="modal-backdrop" id="topoModalBackdrop">' +
        '<div class="topo-modal-card" role="dialog" aria-modal="true" data-testid="lan-session-forest-modal">' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px">' +
            '<div style="min-width:0">' +
              '<div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">' +
                '<h2 style="margin:0;font-size:15.5px">会话拓扑图</h2>' +
                '<span class="topo-chip neutral">' + family.totalNodes + ' 节点</span>' +
                (family.runningNodes > 0 ? '<span class="topo-chip running">' + family.runningNodes + ' 运行中</span>' : "") +
              '</div>' +
              '<div style="font-size:11.5px;color:var(--muted);margin-top:2px">点击任意节点即可直接切换进入对应会话查看进度</div>' +
            '</div>' +
            '<button type="button" id="topoCloseBtn" class="icon-pill" aria-label="关闭拓扑图">✕</button>' +
          '</div>' +
          '<div class="topo-forest-wrap">' +
            '<div class="topo-zoom-bar">' +
              '<button type="button" id="topoZoomOut" aria-label="缩小">−</button>' +
              '<span style="min-width:38px;text-align:center;font-family:monospace;font-size:10.5px;color:var(--fg-sec)">' + Math.round(zoom * 100) + '%</span>' +
              '<button type="button" id="topoZoomIn" aria-label="放大">+</button>' +
              '<button type="button" id="topoZoomReset" aria-label="重置">⟳</button>' +
            '</div>' +
            '<div class="topo-canvas" style="flex:1;border-top:none">' +
              '<div style="position:relative;width:' + Math.ceil(layout.width * zoom) + 'px;height:' + Math.ceil(layout.height * zoom) + 'px">' +
                '<div style="position:relative;width:' + layout.width + 'px;height:' + layout.height + 'px;transform:scale(' + zoom + ');transform-origin:top left">' +
                  '<svg class="topo-svg" width="' + layout.width + '" height="' + layout.height + '">' + edgesSvg + '</svg>' +
                  nodesHtml +
                '</div>' +
              '</div>' +
            '</div>' +
          '</div>' +
          (family.isViewingChild
            ? '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px">' +
                '<span style="font-size:11.5px;color:var(--muted)">当前正在查看子智能体会话</span>' +
                '<button type="button" id="topoModalReturnBtn" class="compact primary" style="border-radius:999px">← 返回主会话</button>' +
              '</div>'
            : "") +
        '</div>' +
      '</div>';

    const close = () => {
      state.topologyModalOpen = false;
      host.innerHTML = "";
    };
    document.getElementById("topoCloseBtn").onclick = close;
    document.getElementById("topoModalBackdrop").onclick = (ev) => {
      if (ev.target && ev.target.id === "topoModalBackdrop") close();
    };
    document.getElementById("topoZoomOut").onclick = () => {
      state.topologyZoom = Math.max(0.55, Math.round((state.topologyZoom - 0.15) * 100) / 100);
      renderTopologyModal();
    };
    document.getElementById("topoZoomIn").onclick = () => {
      state.topologyZoom = Math.min(1.4, Math.round((state.topologyZoom + 0.15) * 100) / 100);
      renderTopologyModal();
    };
    document.getElementById("topoZoomReset").onclick = () => {
      state.topologyZoom = 0.95;
      renderTopologyModal();
    };
    const retBtn = document.getElementById("topoModalReturnBtn");
    if (retBtn) {
      retBtn.onclick = () => {
        close();
        void selectSession(family.rootSessionId);
      };
    }
    host.querySelectorAll("[data-forest-stop]").forEach((btn) => {
      btn.onclick = (ev) => {
        ev.stopPropagation();
        const sid = btn.getAttribute("data-forest-stop");
        if (!sid) return;
        api("/api/sessions/" + encodeURIComponent(sid) + "/cancel", { method: "POST" })
          .then(() => {
            showToast("已发送停止子智能体信号");
            void loadSessions();
          })
          .catch((e) => showToast(e && e.message ? e.message : String(e)));
      };
    });
    host.querySelectorAll("[data-forest-jump]").forEach((el) => {
      el.onclick = () => {
        const sid = el.getAttribute("data-forest-jump");
        if (!sid) return;
        close();
        state.view = "chat";
        renderViewVisibility();
        void selectSession(sid);
      };
    });
  }

  function renderProcessDisclosureHtml(opts) {
    const { key, entries, isRunning, hasAnswerText, durationMs, isLiveSlot } = opts;
    if (!entries || entries.length === 0) return "";
    const displayEntries = [];
    for (const e of entries) {
      if (e.kind === "tool") {
        if (isSubagentDelegationTool(e.tool)) {
          const prev = displayEntries[displayEntries.length - 1];
          if (prev && prev.kind === "subagent_group") {
            prev.tools.push(e.tool);
          } else {
            displayEntries.push({ kind: "subagent_group", id: key + "-subgrp-" + displayEntries.length, tools: [e.tool] });
          }
          continue;
        }
        if (isSubagentPlumbingTool(e.tool) && e.tool.status !== "failed") {
          if (e.tool.status === "in_progress" || e.tool.status === "pending") {
            const prev = displayEntries[displayEntries.length - 1];
            if (!prev || prev.kind !== "subagent_wait") {
              displayEntries.push({ kind: "subagent_wait", id: key + "-subwait-" + displayEntries.length });
            }
          }
          continue;
        }
      }
      displayEntries.push(e);
    }
    if (displayEntries.length === 0) return "";

    const summary = summarizeProcEntries(entries);
    const defaultOpen = isRunning && !hasAnswerText;
    const isOpen = processOpenOverrides.has(key) ? Boolean(processOpenOverrides.get(key)) : defaultOpen;
    const statusLabel = isRunning ? "正在执行" : summary.failed > 0 ? "执行含异常" : "已完成执行";
    const dotHtml = isRunning
      ? '<span class="dot ok pulse"></span>'
      : summary.failed > 0
        ? '<span class="dot err"></span>'
        : '<span class="dot ok"></span>';
    const durLabel = formatProcDuration(durationMs);

    const subagentGroups = displayEntries.filter((e) => e.kind === "subagent_group");
    const viewedTools = entries.filter((e) => e.kind === "tool" && e.tool).map((e) => e.tool);
    const viewedImages = (state.capabilities.toolImages && state.activeSessionId)
      ? collectToolViewedImages(viewedTools)
      : [];
    let galleryHtml = "";
    if (viewedImages.length > 0 && state.activeSessionId) {
      const sid = state.activeSessionId;
      const lbItems = [];
      const stripEntries = [];
      for (const img of viewedImages) {
        if (img.pending) {
          stripEntries.push({ kind: "pending", label: img.label });
          continue;
        }
        const cacheKey = sid + "|" + img.path;
        const cached = getCachedToolImage(cacheKey);
        if (cached) {
          const lbIdx = lbItems.length;
          lbItems.push({ dataUrl: cached.dataUrl, label: cached.fileName || img.label });
          stripEntries.push({
            kind: "loaded",
            label: img.label,
            dataUrl: cached.dataUrl,
            lbIdx,
          });
        } else if (!toolImageFailed.has(cacheKey)) {
          requestToolImage(sid, img.path, () => {
            if (isLiveSlot) renderLiveStream();
            else renderBlocks();
          });
        }
      }
      if (lbItems.length > 0) {
        toolImageLightboxGroups.set(key, lbItems);
      } else {
        toolImageLightboxGroups.delete(key);
      }
      if (stripEntries.length > 0) {
        const isMulti = stripEntries.length > 1;
        const stripParts = stripEntries.map((entry) => {
          if (entry.kind === "pending") {
            return '<div class="tool-img-pending' + (isMulti ? " multi" : "") + '" title="' + escapeHtml(entry.label) + '"></div>';
          }
          if (isMulti) {
            return (
              '<button type="button" class="tool-img-thumb multi" title="' + escapeHtml(entry.label) + '" data-tool-img-group="' + escapeHtml(key) + '" data-tool-img-idx="' + entry.lbIdx + '">' +
                '<div class="tool-img-stage"><img src="' + escapeHtml(entry.dataUrl) + '" alt="' + escapeHtml(entry.label) + '" loading="lazy" /></div>' +
                '<span class="tool-img-caption">' + escapeHtml(entry.label) + '</span>' +
              '</button>'
            );
          }
          return (
            '<button type="button" class="tool-img-thumb" title="' + escapeHtml(entry.label) + '" data-tool-img-group="' + escapeHtml(key) + '" data-tool-img-idx="' + entry.lbIdx + '">' +
              '<img src="' + escapeHtml(entry.dataUrl) + '" alt="' + escapeHtml(entry.label) + '" loading="lazy" />' +
            '</button>'
          );
        });
        galleryHtml = '<div class="tool-img-gallery' + (isMulti ? " multi" : "") + '">' + stripParts.join("") + '</div>';
      }
    }
    const collapsedSubagentHtml = !isOpen && subagentGroups.length > 0
      ? '<div style="width:100%;margin-top:8px;display:flex;flex-direction:column;gap:8px">' +
          subagentGroups.map((g) => renderSubagentGroupCardHtml(g.id, g.tools)).join("") +
        '</div>'
      : "";

    let railHtml = "";
    if (isOpen) {
      const lastIdx = displayEntries.length - 1;
      const stepsHtml = displayEntries.map((e, idx) => {
        if (e.kind === "subagent_group") {
          return (
            '<div class="process-step">' +
              '<span class="process-dot"></span>' +
              renderSubagentGroupCardHtml(e.id, e.tools) +
            '</div>'
          );
        }
        if (e.kind === "subagent_wait") {
          return (
            '<div class="process-step">' +
              '<span class="process-dot running"></span>' +
              '<div class="process-step-row"><span style="color:var(--muted)">正在等待子智能体返回…</span></div>' +
            '</div>'
          );
        }
        if (e.kind === "thinking") {
          const isStreamingThis = isRunning && idx === lastIdx;
          const bid = String(e.id);
          const translated = thoughtTransCache.get(e.text);
          if (!translated && state.capabilities.translateThought && isLikelyEnglishThought(e.text)) {
            requestThoughtTranslation(e.text, () => {
              if (isLiveSlot) renderLiveStream();
              else renderBlocks();
            });
          }
          const showOrig = thoughtShowOriginal.has(bid);
          const display = translated && !showOrig ? translated : e.text;
          const firstLine = (display.split(/\\r?\\n/).map((l) => l.trim()).find(Boolean) || display).replace(/^[#>*\\x60\\-\\s]+/, "");
          const isStepOpen = isStreamingThis || thinkExpandedIds.has(bid);
          const toggleBtn = translated
            ? '<button type="button" class="compact" style="min-height:20px;padding:1px 7px;font-size:10px;border-radius:999px;border-color:var(--border-accent);color:var(--accent)" data-thought-toggle="' + escapeHtml(bid) + '">' + (showOrig ? "译文" : "原文") + "</button>"
            : "";
          return (
            '<div class="process-step">' +
              '<span class="process-dot ' + (isStreamingThis ? "running" : "thinking") + '"></span>' +
              '<div class="process-step-row">' +
                '<span class="process-think-preview" data-think-expand="' + escapeHtml(bid) + '">💡 ' + escapeHtml(isStreamingThis ? "正在思考…" : firstLine) + '</span>' +
                '<span style="display:inline-flex;align-items:center;gap:5px;flex-shrink:0">' + toggleBtn + '<span style="color:var(--muted);font-size:11px">' + (isStepOpen ? "▾" : "›") + '</span></span>' +
              '</div>' +
              (isStepOpen ? '<div class="process-think-body">' + escapeHtml(display) + '</div>' : "") +
            '</div>'
          );
        }
        if (e.kind === "tool") {
          const t = e.tool;
          const running = t.status !== "completed" && t.status !== "failed";
          const dotCls = t.status === "failed" ? "failed" : running ? "running" : e.category;
          const detailChunks = [];
          if (t.rawInput && Object.keys(t.rawInput).length > 0) detailChunks.push("Input:\\n" + JSON.stringify(t.rawInput, null, 2).slice(0, 1400));
          if (Array.isArray(t.changedPaths) && t.changedPaths.length > 0) detailChunks.push("Files:\\n" + t.changedPaths.join("\\n"));
          if (t.output) detailChunks.push("Output:\\n" + String(t.output).slice(0, 1800));
          const badge = running
            ? '<span style="font-size:10px;padding:1px 6px;border-radius:999px;background:var(--accent-soft);color:var(--accent);font-weight:600">运行中</span>'
            : t.status === "failed"
              ? '<span style="font-size:10px;padding:1px 6px;border-radius:999px;background:var(--danger-soft);color:var(--danger-fg);font-weight:600">失败</span>'
              : "";
          if (detailChunks.length > 0) {
            return (
              '<div class="process-step">' +
                '<span class="process-dot ' + escapeHtml(dotCls) + '"></span>' +
                '<details><summary class="process-step-row" style="list-style:none;cursor:pointer"><span class="process-tool-label">' + escapeHtml(e.label) + '</span><span style="display:inline-flex;align-items:center;gap:6px;flex-shrink:0">' + badge + '<span style="color:var(--muted)">›</span></span></summary>' +
                '<pre class="process-tool-details">' + escapeHtml(detailChunks.join("\\n\\n")) + '</pre></details>' +
              '</div>'
            );
          }
          return (
            '<div class="process-step">' +
              '<span class="process-dot ' + escapeHtml(dotCls) + '"></span>' +
              '<div class="process-step-row"><span class="process-tool-label">' + escapeHtml(e.label) + '</span>' + badge + '</div>' +
            '</div>'
          );
        }
        if (e.kind === "permission") {
          const dec = String(e.decision || "").toLowerCase();
          const decCls = (dec.includes("deny") || dec.includes("reject"))
            ? "danger"
            : (dec.includes("allow") || dec.includes("approve"))
              ? "ok"
              : "";
          const decBadge = e.decision
            ? '<span class="approval-chip ' + decCls + '" style="padding:1px 7px;font-size:10px">' + escapeHtml(e.decision) + '</span>'
            : "";
          return (
            '<div class="process-step">' +
              '<span class="process-dot"></span>' +
              '<div class="process-step-row"><span style="color:var(--muted)">权限确认</span>' + decBadge + '<span class="process-tool-label">' + escapeHtml(e.title) + '</span></div>' +
            '</div>'
          );
        }
        return (
          '<div class="process-step">' +
            '<span class="process-dot"></span>' +
            '<div class="process-step-row"><span style="color:var(--muted)">交互确认:</span><span class="process-tool-label">' + escapeHtml(e.title) + '</span>' + (e.answer ? '<span class="approval-chip mono" style="padding:1px 7px;font-size:10px">' + escapeHtml(e.answer) + '</span>' : "") + '</div>' +
          '</div>'
        );
      }).join("");
      railHtml = '<div class="process-rail">' + stepsHtml + '</div>';
    }

    return (
      '<div class="process-disclosure' + (isOpen ? " open" : "") + '">' +
        '<button type="button" class="process-pill' + (isRunning ? " running" : "") + '" data-proc-toggle="' + escapeHtml(key) + '" data-proc-default="' + (defaultOpen ? "1" : "0") + '">' +
          dotHtml +
          '<span class="process-pill-title">' + escapeHtml(statusLabel) + '</span>' +
          '<span style="color:var(--muted)">·</span>' +
          '<span class="process-pill-summary">' + escapeHtml(summary.headline) + '</span>' +
          (durLabel ? '<span class="process-pill-time">' + escapeHtml(durLabel) + '</span>' : "") +
          '<span class="process-pill-chev">›</span>' +
        '</button>' +
        galleryHtml +
        collapsedSubagentHtml +
        railHtml +
      '</div>'
    );
  }

  function bindProcessInteractions(container, rerender) {
    container.querySelectorAll("[data-tool-img-group]").forEach((btn) => {
      btn.onclick = (ev) => {
        ev.stopPropagation();
        const gid = btn.getAttribute("data-tool-img-group") || "";
        const idx = Number.parseInt(btn.getAttribute("data-tool-img-idx") || "0", 10) || 0;
        const items = toolImageLightboxGroups.get(gid);
        if (items && items.length > 0) {
          openToolImageLightbox(items, idx);
        }
      };
    });
    container.querySelectorAll("[data-retry-tool-img-path]").forEach((btn) => {
      btn.onclick = (ev) => {
        ev.stopPropagation();
        const sid = btn.getAttribute("data-retry-tool-img-sid") || "";
        const rawPath = btn.getAttribute("data-retry-tool-img-path") || "";
        if (!sid || !rawPath) return;
        toolImageFailed.delete(sid + "|" + rawPath);
        requestToolImage(sid, rawPath, rerender);
        rerender();
      };
    });
    container.querySelectorAll("[data-proc-toggle]").forEach((btn) => {
      btn.onclick = () => {
        const key = btn.getAttribute("data-proc-toggle");
        if (!key) return;
        const cur = processOpenOverrides.has(key)
          ? Boolean(processOpenOverrides.get(key))
          : btn.getAttribute("data-proc-default") === "1";
        processOpenOverrides.set(key, !cur);
        rerender();
      };
    });
    container.querySelectorAll("[data-think-expand]").forEach((el) => {
      el.onclick = () => {
        const bid = el.getAttribute("data-think-expand");
        if (!bid) return;
        if (thinkExpandedIds.has(bid)) thinkExpandedIds.delete(bid);
        else thinkExpandedIds.add(bid);
        rerender();
      };
    });
    container.querySelectorAll("[data-thought-toggle]").forEach((btn) => {
      btn.onclick = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const bid = btn.getAttribute("data-thought-toggle");
        if (!bid) return;
        if (thoughtShowOriginal.has(bid)) thoughtShowOriginal.delete(bid);
        else thoughtShowOriginal.add(bid);
        rerender();
      };
    });
    container.querySelectorAll("[data-sub-view]").forEach((btn) => {
      btn.onclick = (ev) => {
        ev.stopPropagation();
        const raw = btn.getAttribute("data-sub-view") || "";
        const sep = raw.lastIndexOf("|");
        if (sep === -1) return;
        const gid = raw.slice(0, sep);
        const mode = raw.slice(sep + 1);
        subagentViewModes.set(gid, mode);
        subagentOpenOverrides.set(gid, true);
        rerender();
      };
    });
    container.querySelectorAll("[data-sub-toggle]").forEach((btn) => {
      btn.onclick = () => {
        const gid = btn.getAttribute("data-sub-toggle");
        if (!gid) return;
        const cur = subagentOpenOverrides.has(gid) ? Boolean(subagentOpenOverrides.get(gid)) : true;
        subagentOpenOverrides.set(gid, !cur);
        rerender();
      };
    });
    container.querySelectorAll("[data-sub-row]").forEach((el) => {
      el.onclick = () => {
        const rk = el.getAttribute("data-sub-row");
        if (!rk) return;
        if (subagentRowExpanded.has(rk)) subagentRowExpanded.delete(rk);
        else subagentRowExpanded.add(rk);
        rerender();
      };
    });
    container.querySelectorAll("[data-jump-session]").forEach((el) => {
      el.onclick = (ev) => {
        ev.stopPropagation();
        const sid = el.getAttribute("data-jump-session");
        if (!sid) return;
        state.view = "chat";
        renderViewVisibility();
        void selectSession(sid);
      };
    });
    container.querySelectorAll("[data-stop-session]").forEach((btn) => {
      btn.onclick = (ev) => {
        ev.stopPropagation();
        const sid = btn.getAttribute("data-stop-session");
        if (!sid) return;
        api("/api/sessions/" + encodeURIComponent(sid) + "/cancel", { method: "POST" })
          .then(() => {
            showToast("已发送停止子智能体信号");
            void loadSessions();
          })
          .catch((e) => showToast(e && e.message ? e.message : String(e)));
      };
    });
  }

  function hasActiveLiveOutput() {
    return Boolean(
      state.liveStream.active ||
      state.liveStream.settling ||
      state.liveStream.text ||
      state.liveStream.thinking ||
      (state.liveStream.timeline && state.liveStream.timeline.length > 0) ||
      state.liveStream.toolCalls.size > 0
    );
  }

  function renderBlocks() {
    const slot = document.getElementById("blocksSlot");
    if (!slot) return;
    const activeTid = resolveActiveTurnId();
    const showLive = hasActiveLiveOutput();
    const mergedLiveCount = showLive
      ? mergePersistedAndLiveEntries(state.transcript.blocks || [], activeTid, state.liveStream.timeline, !state.liveStream.active).length
      : 0;
    const filteredRaw = showLive
      ? filterSupersededBlocks(state.transcript.blocks || [], activeTid, mergedLiveCount > 0, Boolean(state.liveStream.text))
      : (state.transcript.blocks || []);
    const blocks = normalizeLegacyTurnBlocks(filteredRaw);

    if (blocks.length === 0 && !showLive) {
      slot.innerHTML = '<div class="msg system">当前会话暂无消息，在下方输入指令开始交互。</div>';
      return;
    }

    renderedAssistantTexts.clear();
    const completedVisualCallIds = new Set();
    for (const blk of blocks) {
      const vis = extractVisualFromBlock(blk);
      if (vis && vis.toolCallId) completedVisualCallIds.add(vis.toolCallId);
    }
    const emittedVisualIds = new Set();
    let msgIdx = 0;
    const parts = [];
    let i = 0;
    while (i < blocks.length) {
      const b = blocks[i];
      if (!b) break;
      if (isProcBlock(b)) {
        const directVisual = extractVisualFromBlock(b);
        if (directVisual) {
          if (!emittedVisualIds.has(directVisual.reference.visualId)) {
            emittedVisualIds.add(directVisual.reference.visualId);
            let inlineKey = "";
            if (directVisual.reference.inlineHtml) {
              inlineKey = "inl-" + (++visualInlineSeq);
              visualInlineStore.set(inlineKey, directVisual.reference.inlineHtml);
              if (visualInlineStore.size > 120) {
                const oldestKey = visualInlineStore.keys().next().value;
                if (oldestKey) visualInlineStore.delete(oldestKey);
              }
            }
            parts.push(renderVisualPlaceholderHtml({
              visualId: directVisual.reference.visualId,
              inlineKey: inlineKey || undefined,
              title: directVisual.reference.title,
              height: directVisual.reference.height,
            }));
          }
          i += 1;
          continue;
        }
        if (b.kind === "tool_call") {
          const bp = b.payload || {};
          const callId = String(bp.toolCallId || b.id || "");
          if (completedVisualCallIds.has(callId)) {
            i += 1;
            continue;
          }
        }
        const tid = b.turnId || null;
        const group = [];
        while (i < blocks.length && blocks[i] && isProcBlock(blocks[i]) && (blocks[i].turnId || null) === tid) {
          if (extractVisualFromBlock(blocks[i])) break;
          if (blocks[i].kind === "tool_call") {
            const np = blocks[i].payload || {};
            const nCallId = String(np.toolCallId || blocks[i].id || "");
            if (completedVisualCallIds.has(nCallId)) {
              i += 1;
              continue;
            }
          }
          group.push(blocks[i]);
          i += 1;
        }
        let sealedBySteer = false;
        if (tid) {
          for (let k = i; k < blocks.length; k += 1) {
            if (!blocks[k] || blocks[k].turnId !== tid) break;
            if (blocks[k].role === "user") { sealedBySteer = true; break; }
          }
        }
        const procRunning = Boolean(tid && state.transcript.isRunning && activeTid === tid && !sealedBySteer);
        const entries = group.map((g) => blockToProcEntry(g, !procRunning)).filter(Boolean);
        if (entries.length > 0) {
          const t0 = group[0].createdAt || 0;
          const t1 = group[group.length - 1].createdAt || 0;
          parts.push(renderProcessDisclosureHtml({
            key: "proc-" + (group[0].id || i),
            entries,
            isRunning: procRunning,
            hasAnswerText: !procRunning,
            durationMs: t0 > 0 && t1 > t0 ? t1 - t0 : 0,
            isLiveSlot: false,
          }));
        }
        continue;
      }

      i += 1;
      const payload = b.payload || {};
      if (b.kind === "text") {
        const text = String(payload.text || "");
        if (b.role === "user") {
          const rawAtts = Array.isArray(payload.attachments) ? payload.attachments : [];
          const imgAtts = [];
          const fileAtts = [];
          for (const rawAtt of rawAtts) {
            if (!rawAtt || typeof rawAtt !== "object") continue;
            const attPath = typeof rawAtt.path === "string" ? rawAtt.path.trim() : "";
            const attName =
              typeof rawAtt.name === "string" && rawAtt.name.trim()
                ? rawAtt.name.trim()
                : (attPath ? attPath.split(/[\\/]/).pop() || attPath : "");
            if (rawAtt.type === "image" && attPath) {
              imgAtts.push({ path: attPath, label: attName || "图片" });
            } else if (attName || attPath) {
              fileAtts.push(attName || attPath);
            }
          }
          if (!text && imgAtts.length === 0 && fileAtts.length === 0) continue;
          const idxStr = String(msgIdx++);
          let imgGalleryHtml = "";
          if (imgAtts.length > 0 && state.capabilities.toolImages && state.activeSessionId) {
            const sid = state.activeSessionId;
            const lbKey = "user-att:" + (b.id || idxStr);
            const lbItems = [];
            const stripEntries = [];
            for (const img of imgAtts) {
              const cacheKey = sid + "|" + img.path;
              const cached = getCachedToolImage(cacheKey);
              if (cached) {
                const lbIdx = lbItems.length;
                lbItems.push({ dataUrl: cached.dataUrl, label: cached.fileName || img.label });
                stripEntries.push({
                  kind: "loaded",
                  label: img.label,
                  dataUrl: cached.dataUrl,
                  lbIdx,
                });
              } else if (toolImageFailed.has(cacheKey)) {
                stripEntries.push({
                  kind: "failed",
                  label: img.label,
                  path: img.path,
                  sid,
                });
              } else {
                stripEntries.push({ kind: "pending", label: img.label });
                requestToolImage(sid, img.path, () => {
                  renderBlocks();
                });
              }
            }
            if (lbItems.length > 0) {
              toolImageLightboxGroups.set(lbKey, lbItems);
            } else {
              toolImageLightboxGroups.delete(lbKey);
            }
            if (stripEntries.length > 0) {
              const isMulti = stripEntries.length > 1;
              const stripParts = stripEntries.map((entry) => {
                if (entry.kind === "pending") {
                  return '<div class="tool-img-pending' + (isMulti ? " multi" : "") + '" title="' + escapeHtml(entry.label) + '"></div>';
                }
                if (entry.kind === "failed") {
                  return (
                    '<button type="button" class="user-att-chip" style="cursor:pointer" title="' + escapeHtml(entry.label) + '（点击重试）" data-retry-tool-img-sid="' + escapeHtml(entry.sid) + '" data-retry-tool-img-path="' + escapeHtml(entry.path) + '">' +
                      '🖼️ ' + escapeHtml(entry.label) + ' · 重试' +
                    '</button>'
                  );
                }
                if (isMulti) {
                  return (
                    '<button type="button" class="tool-img-thumb multi" title="' + escapeHtml(entry.label) + '" data-tool-img-group="' + escapeHtml(lbKey) + '" data-tool-img-idx="' + entry.lbIdx + '">' +
                      '<div class="tool-img-stage"><img src="' + escapeHtml(entry.dataUrl) + '" alt="' + escapeHtml(entry.label) + '" loading="lazy" /></div>' +
                      '<span class="tool-img-caption">' + escapeHtml(entry.label) + '</span>' +
                    '</button>'
                  );
                }
                return (
                  '<button type="button" class="tool-img-thumb" title="' + escapeHtml(entry.label) + '" data-tool-img-group="' + escapeHtml(lbKey) + '" data-tool-img-idx="' + entry.lbIdx + '">' +
                    '<img src="' + escapeHtml(entry.dataUrl) + '" alt="' + escapeHtml(entry.label) + '" loading="lazy" />' +
                  '</button>'
                );
              });
              imgGalleryHtml = '<div class="tool-img-gallery' + (isMulti ? " multi" : "") + '">' + stripParts.join("") + '</div>';
            }
          } else if (imgAtts.length > 0) {
            imgGalleryHtml = '<div class="user-att-row">' + imgAtts.map((img) => '<span class="user-att-chip">🖼️ ' + escapeHtml(img.label) + '</span>').join("") + '</div>';
          }
          const fileRowHtml = fileAtts.length > 0
            ? '<div class="user-att-row">' + fileAtts.map((fn) => '<span class="user-att-chip">📎 ' + escapeHtml(fn) + '</span>').join("") + '</div>'
            : "";
          const steerTag = payload.steered ? '<span class="steered-badge">引导</span>' : "";
          const textBubbleHtml = text
            ? '<div class="msg user" data-msg-idx="' + idxStr + '">' + steerTag + escapeHtml(text) + '</div>'
            : "";
          parts.push('<div class="user-msg-group">' + imgGalleryHtml + fileRowHtml + textBubbleHtml + '</div>');
        } else {
          if (!text) continue;
          const idxStr = String(msgIdx++);
          const isAssistant = b.role === "assistant";
          if (isAssistant) {
            renderedAssistantTexts.set(idxStr, text);
          }
          const actionsHtml = isAssistant
            ? '<div class="msg-actions">' +
                '<button type="button" class="msg-action-btn" data-copy-msg="' + idxStr + '">复制</button>' +
                '<button type="button" class="msg-action-btn" data-quote-msg="' + idxStr + '">引用</button>' +
              '</div>'
            : "";
          parts.push(
            '<div class="msg ' + escapeHtml(b.role) + '" data-msg-idx="' + idxStr + '">' +
              '<div class="msg-body">' + renderSafeMarkdown(text) + '</div>' +
              actionsHtml +
            '</div>',
          );
        }
      } else if (b.kind === "compaction") {
        parts.push('<div class="msg system">上下文已压缩摘要</div>');
      } else if (b.kind === "error") {
        parts.push('<div class="msg system" style="color:var(--danger-fg);border-color:var(--danger-border);background:var(--danger-soft)">' + escapeHtml(payload.message || payload.text || "Error") + '</div>');
      }
    }

    slot.innerHTML = parts.join("");
    bindProcessInteractions(slot, () => renderBlocks());
    bindCopyButtons(slot);
    hydrateVisualCards(slot);
    slot.querySelectorAll("[data-copy-msg]").forEach((btn) => {
      btn.onclick = () => {
        const raw = renderedAssistantTexts.get(btn.getAttribute("data-copy-msg"));
        if (raw) copyPlainText(raw, "已复制回复");
      };
    });
    slot.querySelectorAll("[data-quote-msg]").forEach((btn) => {
      btn.onclick = () => {
        const raw = renderedAssistantTexts.get(btn.getAttribute("data-quote-msg"));
        if (raw) quoteAssistantText(raw);
      };
    });
    if (state.chatSearchOpen) {
      applyChatSearch(false);
    }
    maybeScrollToBottom();
  }

  function scheduleLiveStreamRender() {
    if (rafStreamPending) return;
    rafStreamPending = true;
    requestAnimationFrame(() => {
      rafStreamPending = false;
      renderLiveStream();
    });
  }

  function renderLiveStream() {
    const slot = document.getElementById("liveStreamSlot");
    if (!slot) return;
    if (!hasActiveLiveOutput()) {
      slot.innerHTML = "";
      pruneDetachedVisualFrames();
      return;
    }
    let procSlot = slot.querySelector(":scope > .live-proc-slot");
    let visualsSlot = slot.querySelector(":scope > .live-visuals-slot");
    let textSlot = slot.querySelector(":scope > .live-text-slot");
    if (!procSlot || !visualsSlot || !textSlot) {
      slot.innerHTML = "";
      procSlot = document.createElement("div");
      procSlot.className = "live-proc-slot";
      visualsSlot = document.createElement("div");
      visualsSlot.className = "live-visuals-slot";
      textSlot = document.createElement("div");
      textSlot.className = "live-text-slot";
      slot.appendChild(procSlot);
      slot.appendChild(visualsSlot);
      slot.appendChild(textSlot);
    }

    const activeTid = resolveActiveTurnId();
    const liveTimeline = state.liveStream.timeline && state.liveStream.timeline.length > 0
      ? state.liveStream.timeline
      : [
          ...(state.liveStream.thinking ? [{ kind: "thinking", id: "live-think-0", text: state.liveStream.thinking }] : []),
          ...Array.from(state.liveStream.toolCalls.values()).map((t) => ({ kind: "tool", id: "live-tool-" + t.toolCallId, tool: t })),
        ];
    const mergedEntries = mergePersistedAndLiveEntries(state.transcript.blocks || [], activeTid, liveTimeline, !state.liveStream.active);
    const partitioned = partitionLiveVisuals(mergedEntries);

    // 1. Live process disclosure slot
    if (partitioned.procEntries.length > 0) {
      const elapsed = state.liveStream.startedAt ? Math.max(0, Date.now() - state.liveStream.startedAt) : 0;
      procSlot.innerHTML = renderProcessDisclosureHtml({
        key: "live-proc-" + (activeTid || "current"),
        entries: partitioned.procEntries,
        isRunning: state.liveStream.active,
        hasAnswerText: Boolean(state.liveStream.text) && !state.liveStream.settling,
        durationMs: elapsed,
        isLiveSlot: true,
      });
      bindProcessInteractions(procSlot, () => renderLiveStream());
      bindCopyButtons(procSlot);
    } else if (procSlot.childNodes.length > 0) {
      procSlot.innerHTML = "";
    }

    // 2. Live visual cards slot: incrementally reuse mounted [data-visual-id] nodes so iframes never flicker on text_delta
    if (partitioned.visuals.length === 0) {
      if (visualsSlot.childNodes.length > 0) {
        visualsSlot.innerHTML = "";
        pruneDetachedVisualFrames();
      }
    } else {
      const activeVisualIds = new Set(partitioned.visuals.map((v) => v.visualId));
      Array.from(visualsSlot.children).forEach((child) => {
        const vid = child.getAttribute("data-visual-id") || "";
        if (!activeVisualIds.has(vid)) {
          child.remove();
        }
      });
      let appended = false;
      for (const visRef of partitioned.visuals) {
        const existing = visualsSlot.querySelector(':scope > [data-visual-id="' + visRef.visualId + '"]');
        if (existing) continue;
        let inlineKey = "";
        if (visRef.inlineHtml) {
          inlineKey = "inl-" + (++visualInlineSeq);
          visualInlineStore.set(inlineKey, visRef.inlineHtml);
          if (visualInlineStore.size > 120) {
            const oldestKey = visualInlineStore.keys().next().value;
            if (oldestKey) visualInlineStore.delete(oldestKey);
          }
        }
        const holder = document.createElement("div");
        holder.innerHTML = renderVisualPlaceholderHtml({
          visualId: visRef.visualId,
          inlineKey: inlineKey || undefined,
          title: visRef.title,
          height: visRef.height,
        });
        const cardEl = holder.firstElementChild;
        if (cardEl) {
          visualsSlot.appendChild(cardEl);
          appended = true;
        }
      }
      if (appended) {
        hydrateVisualCards(visualsSlot);
      }
    }

    // 3. Live text slot
    if (state.liveStream.text) {
      textSlot.innerHTML = '<div class="msg assistant live"><div class="msg-body">' + renderSafeMarkdown(state.liveStream.text) + '</div></div>';
      bindCopyButtons(textSlot);
      hydrateVisualCards(textSlot);
    } else if (state.liveStream.active && partitioned.procEntries.length === 0 && partitioned.visuals.length === 0) {
      textSlot.innerHTML = '<div class="msg system"><span class="dot ok pulse"></span> Agent 正在响应…</div>';
    } else if (textSlot.childNodes.length > 0) {
      textSlot.innerHTML = "";
    }

    maybeScrollToBottom();
  }

  function maybeScrollToBottom() {
    if (!state.autoScroll) return;
    const msgList = document.getElementById("msgList");
    if (!msgList) return;
    if (typeof msgList.__snapToBottom === "function") {
      msgList.__snapToBottom();
    } else {
      msgList.scrollTop = msgList.scrollHeight;
    }
  }

  function parseAskOptionLabel(rawLabel) {
    const trimmed = String(rawLabel || "").trim();
    if (!trimmed) return { text: "", recommended: false };
    const prefixRe = /^(?:\\(recommended\\)|\\[recommended\\]|（推荐）|\\(推荐\\))\\s*/i;
    const suffixRe = /\\s*(?:\\(recommended\\)|\\[recommended\\]|（推荐）|\\(推荐\\))$/i;
    let text = trimmed;
    let recommended = false;
    if (prefixRe.test(text)) {
      recommended = true;
      text = text.replace(prefixRe, "").trim();
    }
    if (suffixRe.test(text)) {
      recommended = true;
      text = text.replace(suffixRe, "").trim();
    }
    return { text: text || trimmed, recommended };
  }

  function renderApprovalDock() {
    const dock = document.getElementById("approvalDock");
    if (!dock) return;
    // Preserve custom ask input drafts across updates
    const prevAskDrafts = {};
    dock.querySelectorAll("[data-ask-input]").forEach((el) => {
      const k = el.getAttribute("data-ask-input");
      if (k) prevAskDrafts[k] = el.value;
    });

    const perms = state.transcript.pendingPermissions || [];
    const asks = state.transcript.pendingAsks || [];
    const plans = (state.transcript.pendingPlans || []).filter((p) => p.status === "pending");

    // Prune stale UI selection maps for already-resolved asks/plans
    const liveAskIds = new Set(asks.map((a) => a.requestId));
    for (const k of Array.from(state.askMultiSelected.keys())) {
      if (!liveAskIds.has(k)) state.askMultiSelected.delete(k);
    }
    for (const k of Array.from(state.askCustomOpen.values())) {
      if (!liveAskIds.has(k)) state.askCustomOpen.delete(k);
    }
    const livePlanIds = new Set(plans.map((p) => p.id));
    for (const k of Array.from(state.planPermSelection.keys())) {
      if (!livePlanIds.has(k)) state.planPermSelection.delete(k);
    }

    if (perms.length === 0 && asks.length === 0 && plans.length === 0) {
      dock.innerHTML = "";
      dock.classList.add("hidden");
      return;
    }

    const permsHtml = perms.map((p) => {
      const opts = p.options || [];
      const optFor = (kinds) => {
        const found = opts.find((o) => kinds.includes(o.kind));
        return found ? found.optionId : "";
      };
      const allowOnceOpt = optFor(["allow_once"]);
      const allowAlwaysOpt = optFor(["allow_always"]);
      const denyOpt = optFor(["reject_once", "reject_always"]);
      const kindLower = String(p.toolKind || "").toLowerCase();
      const riskCls = (kindLower === "execute" || kindLower === "command" || kindLower === "delete")
        ? "danger"
        : (kindLower === "edit" || kindLower === "write" || kindLower === "move")
          ? "warn"
          : "";
      const riskLabel = riskCls === "danger" ? "高风险" : riskCls === "warn" ? "中风险" : "低风险";
      const rawPreview = p.rawInput && Object.keys(p.rawInput).length > 0
        ? '<details class="fold-card"><summary><span>查看工具参数</span></summary><div class="fold-body">' + escapeHtml(JSON.stringify(p.rawInput, null, 2).slice(0, 1500)) + '</div></details>'
        : "";
      return \`
        <div class="approval-card">
          <div class="approval-card-header">
            <div class="approval-card-header-top">
              <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px">
                <span class="approval-eyebrow warn">🔐 需要权限确认</span>
                <span class="approval-chip \${riskCls}">\${riskLabel}</span>
                <span class="approval-chip mono">\${escapeHtml(p.toolKind)}</span>
              </div>
            </div>
            <div class="approval-title">\${escapeHtml(p.toolTitle)}</div>
            \${p.reason ? '<div style="font-size:12px;color:var(--fg-sec)">' + escapeHtml(p.reason) + '</div>' : ""}
          </div>
          \${rawPreview ? '<div class="approval-card-body">' + rawPreview + '</div>' : ""}
          <div class="approval-card-footer">
            <div class="approval-actions" style="width:100%">
              <button type="button" class="danger" data-perm="\${escapeHtml(p.requestId)}" data-dec="deny" data-optid="\${escapeHtml(denyOpt)}">拒绝</button>
              <button type="button" data-perm="\${escapeHtml(p.requestId)}" data-dec="allow_session" data-optid="\${escapeHtml(allowAlwaysOpt)}">本会话允许</button>
              <button type="button" class="primary" data-perm="\${escapeHtml(p.requestId)}" data-dec="allow_once" data-optid="\${escapeHtml(allowOnceOpt)}">允许一次</button>
            </div>
          </div>
        </div>
      \`;
    }).join("");

    const plansHtml = plans.map((pl) => {
      const selectedMode = state.planPermSelection.get(pl.id) || "accept-edits";
      return \`
        <div class="approval-card plan-card">
          <div class="approval-card-header">
            <div class="approval-card-header-top">
              <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px">
                <span class="approval-eyebrow ok">📋 执行计划待批准</span>
                <span class="approval-chip mono">v\${escapeHtml(pl.version)}</span>
              </div>
            </div>
            <div class="approval-title">\${escapeHtml(pl.title)}</div>
          </div>
          <div class="approval-card-body">
            <details class="fold-card" open>
              <summary><span>展开 / 收起执行计划</span></summary>
              <div class="fold-body" style="font-family:inherit;white-space:normal"><div class="msg-body">\${renderSafeMarkdown(pl.planMarkdown)}</div></div>
            </details>
          </div>
          <div class="approval-card-footer">
            <div class="field-label" style="flex:1;min-width:180px">
              <span>批准后执行权限</span>
              <select data-plan-perm="\${escapeHtml(pl.id)}">
                <option value="ask" \${selectedMode === "ask" ? "selected" : ""}>Ask (逐次确认)</option>
                <option value="accept-edits" \${selectedMode === "accept-edits" ? "selected" : ""}>Accept Edits (推荐)</option>
                <option value="auto" \${selectedMode === "auto" ? "selected" : ""}>Auto</option>
                <option value="full-access" \${selectedMode === "full-access" ? "selected" : ""} \${!state.allowRemoteFullAccess ? "disabled" : ""}>Full Access\${!state.allowRemoteFullAccess ? " (受保护)" : ""}</option>
              </select>
            </div>
            <div class="approval-actions">
              <button type="button" class="danger" data-plan-resolve="\${escapeHtml(pl.id)}" data-plan-dec="rejected">拒绝计划</button>
              <button type="button" class="primary" data-plan-resolve="\${escapeHtml(pl.id)}" data-plan-dec="approved">批准并执行</button>
            </div>
          </div>
        </div>
      \`;
    }).join("");

    const asksHtml = asks.map((a) => {
      const multi = Boolean(a.multiSelect);
      const selectedSet = state.askMultiSelected.get(a.requestId) || new Set();
      const opts = a.options || [];
      const isCustomOpen = opts.length === 0 || state.askCustomOpen.has(a.requestId) || Boolean(prevAskDrafts[a.requestId]);
      return \`
        <div class="approval-card ask-card">
          <div class="approval-card-header">
            <div class="approval-card-header-top">
              <span class="approval-eyebrow">💬 \${multi ? "需要你的选择（可多选）" : "需要你的选择"}</span>
              \${multi ? '<span class="approval-chip">可多选</span>' : ""}
            </div>
            <div class="approval-title">\${escapeHtml(a.title || "智能体提问")}</div>
            \${a.prompt && a.prompt !== a.title ? '<div style="font-size:12.5px;color:var(--fg-sec);white-space:pre-wrap">' + escapeHtml(a.prompt) + '</div>' : ""}
          </div>
          <div class="approval-card-body">
            \${opts.length > 0 ? \`
              <div class="ask-option-list">
                \${opts.map((opt, idx) => {
                  const oid = opt.optionId || opt.id || "";
                  const isSel = selectedSet.has(oid);
                  const parsed = parseAskOptionLabel(opt.label);
                  return \`
                    <button type="button" class="ask-option-btn \${parsed.recommended ? "recommended" : ""} \${isSel ? "selected" : ""}" data-ask="\${escapeHtml(a.requestId)}" data-ask-multi="\${multi ? "1" : "0"}" data-opt="\${escapeHtml(oid)}">
                      \${multi
                        ? '<span class="ask-check">' + (isSel ? "✓" : "") + '</span>'
                        : '<span class="ask-keycap">' + (idx < 9 ? (idx + 1) : "•") + '</span>'}
                      <span style="flex:1;min-width:0;display:flex;flex-direction:column;gap:2px">
                        <span style="display:flex;flex-wrap:wrap;align-items:center;gap:6px">
                          <span style="font-size:13px;font-weight:500">\${escapeHtml(parsed.text)}</span>
                          \${parsed.recommended ? '<span class="ask-rec-badge">推荐</span>' : ""}
                        </span>
                        \${opt.description ? '<span style="font-size:11.5px;color:var(--muted)">' + escapeHtml(opt.description) + '</span>' : ""}
                      </span>
                      \${!multi ? '<span style="color:var(--muted);font-size:13px">›</span>' : ""}
                    </button>
                  \`;
                }).join("")}
              </div>
            \` : ""}
            <div class="ask-custom-box \${isCustomOpen ? "open" : ""}">
              <button type="button" class="ask-custom-trigger" data-ask-custom-toggle="\${escapeHtml(a.requestId)}">✎ 自定义回答…</button>
              \${isCustomOpen ? '<input data-ask-input="' + escapeHtml(a.requestId) + '" placeholder="输入自定义回复…" style="width:100%" />' : ""}
            </div>
          </div>
          <div class="approval-card-footer">
            <button type="button" data-ask-decline="\${escapeHtml(a.requestId)}">跳过 / 拒绝</button>
            <div style="display:flex;gap:8px">
              \${multi && opts.length > 0 ? '<button type="button" class="primary" data-ask-multi-submit="' + escapeHtml(a.requestId) + '">提交已选选项</button>' : ""}
              \${isCustomOpen ? '<button type="button" class="primary" data-ask-custom="' + escapeHtml(a.requestId) + '">提交</button>' : ""}
            </div>
          </div>
        </div>
      \`;
    }).join("");

    dock.innerHTML = permsHtml + plansHtml + asksHtml;
    dock.classList.remove("hidden");

    dock.querySelectorAll("[data-ask-input]").forEach((el) => {
      const k = el.getAttribute("data-ask-input");
      if (k && prevAskDrafts[k]) el.value = prevAskDrafts[k];
    });

    const setCardControlsDisabled = (el, disabled) => {
      const card = el.closest(".approval-card");
      if (!card) {
        el.disabled = disabled;
        return;
      }
      card.querySelectorAll("button, select, input").forEach((ctrl) => {
        ctrl.disabled = disabled;
      });
    };

    dock.querySelectorAll("[data-perm]").forEach((el) => {
      el.onclick = async () => {
        setCardControlsDisabled(el, true);
        try {
          const optionId = el.getAttribute("data-optid") || undefined;
          await api("/api/permissions/" + encodeURIComponent(el.getAttribute("data-perm")), {
            method: "POST",
            body: JSON.stringify({ decision: el.getAttribute("data-dec"), optionId }),
          });
          await Promise.all([loadTranscript(state.activeSessionId), loadApprovals()]);
        } catch (err) {
          showToast(err && err.message ? err.message : String(err));
          setCardControlsDisabled(el, false);
        }
      };
    });

    dock.querySelectorAll("[data-plan-perm]").forEach((sel) => {
      sel.onchange = () => {
        state.planPermSelection.set(sel.getAttribute("data-plan-perm"), sel.value);
      };
    });

    dock.querySelectorAll("[data-plan-resolve]").forEach((el) => {
      el.onclick = async () => {
        setCardControlsDisabled(el, true);
        const id = el.getAttribute("data-plan-resolve");
        const dec = el.getAttribute("data-plan-dec");
        const permissionMode = dec === "approved" ? (state.planPermSelection.get(id) || "accept-edits") : undefined;
        try {
          await api("/api/plans/" + encodeURIComponent(id) + "/resolve", {
            method: "POST",
            body: JSON.stringify({ decision: dec, permissionMode }),
          });
          showToast(dec === "approved" ? "计划已批准，开始执行" : "已拒绝计划");
          await Promise.all([loadTranscript(state.activeSessionId), loadApprovals()]);
        } catch (err) {
          showToast(err && err.message ? err.message : String(err));
          setCardControlsDisabled(el, false);
        }
      };
    });

    dock.querySelectorAll("[data-ask]").forEach((el) => {
      el.onclick = async () => {
        const reqId = el.getAttribute("data-ask");
        const optId = el.getAttribute("data-opt");
        const isMulti = el.getAttribute("data-ask-multi") === "1";
        if (!reqId || !optId) return;
        if (isMulti) {
          const set = state.askMultiSelected.get(reqId) || new Set();
          if (set.has(optId)) set.delete(optId); else set.add(optId);
          state.askMultiSelected.set(reqId, set);
          renderApprovalDock();
          return;
        }
        setCardControlsDisabled(el, true);
        try {
          await api("/api/asks/" + encodeURIComponent(reqId), {
            method: "POST",
            body: JSON.stringify({ optionIds: [optId] }),
          });
          await Promise.all([loadTranscript(state.activeSessionId), loadApprovals()]);
        } catch (err) {
          showToast(err && err.message ? err.message : String(err));
          setCardControlsDisabled(el, false);
        }
      };
    });

    dock.querySelectorAll("[data-ask-multi-submit]").forEach((el) => {
      el.onclick = async () => {
        const reqId = el.getAttribute("data-ask-multi-submit");
        const set = state.askMultiSelected.get(reqId);
        if (!set || set.size === 0) { showToast("请至少选择一个选项"); return; }
        setCardControlsDisabled(el, true);
        try {
          await api("/api/asks/" + encodeURIComponent(reqId), {
            method: "POST",
            body: JSON.stringify({ optionIds: Array.from(set) }),
          });
          state.askMultiSelected.delete(reqId);
          await Promise.all([loadTranscript(state.activeSessionId), loadApprovals()]);
        } catch (err) {
          showToast(err && err.message ? err.message : String(err));
          setCardControlsDisabled(el, false);
        }
      };
    });

    dock.querySelectorAll("[data-ask-custom-toggle]").forEach((el) => {
      el.onclick = () => {
        const reqId = el.getAttribute("data-ask-custom-toggle");
        if (!reqId) return;
        if (state.askCustomOpen.has(reqId)) state.askCustomOpen.delete(reqId);
        else state.askCustomOpen.add(reqId);
        renderApprovalDock();
        const inputEl = dock.querySelector('[data-ask-input="' + reqId + '"]');
        if (inputEl && typeof inputEl.focus === "function") inputEl.focus();
      };
    });

    dock.querySelectorAll("[data-ask-decline]").forEach((el) => {
      el.onclick = async () => {
        const reqId = el.getAttribute("data-ask-decline");
        if (!reqId) return;
        setCardControlsDisabled(el, true);
        try {
          await api("/api/asks/" + encodeURIComponent(reqId), {
            method: "POST",
            body: JSON.stringify({ optionIds: [] }),
          });
          state.askMultiSelected.delete(reqId);
          state.askCustomOpen.delete(reqId);
          await Promise.all([loadTranscript(state.activeSessionId), loadApprovals()]);
        } catch (err) {
          showToast(err && err.message ? err.message : String(err));
          setCardControlsDisabled(el, false);
        }
      };
    });

    dock.querySelectorAll("[data-ask-custom]").forEach((el) => {
      el.onclick = async () => {
        const reqId = el.getAttribute("data-ask-custom");
        const card = el.closest(".approval-card");
        const inputEl = card ? card.querySelector("[data-ask-input]") : null;
        const customAnswer = inputEl ? (inputEl.value || "").trim() : "";
        if (!customAnswer) return;
        setCardControlsDisabled(el, true);
        try {
          await api("/api/asks/" + encodeURIComponent(reqId), {
            method: "POST",
            body: JSON.stringify({ optionIds: [], customAnswer }),
          });
          await Promise.all([loadTranscript(state.activeSessionId), loadApprovals()]);
        } catch (err) {
          showToast(err && err.message ? err.message : String(err));
          setCardControlsDisabled(el, false);
        }
      };
    });
  }

  function renderViewVisibility() {
    const chat = document.getElementById("chatContainer");
    const diff = document.getElementById("diffView");
    const btn = document.getElementById("diffToggleBtn");
    const searchBar = document.getElementById("chatSearchBar");
    if (!chat || !diff || !btn) return;
    const isDiff = state.view === "diff";
    chat.classList.toggle("hidden", isDiff);
    diff.classList.toggle("hidden", !isDiff);
    btn.classList.toggle("primary", isDiff);
    if (searchBar) searchBar.classList.toggle("hidden", isDiff || !state.chatSearchOpen);
    renderTopologyBanner();
    renderTodoStrip();
    renderQueueBar();
    renderComposerAssist();
    if (isDiff) renderDiffView();
  }

  function renderDiffLines(diffText, relPath) {
    const lines = String(diffText || "").split("\\n");
    let oldLine = 0;
    let newLine = 0;
    let inHunk = false;
    return lines.map((line) => {
      if (line.startsWith("@@")) {
        const m = line.match(/^@@\\s+-(\\d+)(?:,\\d+)?\\s+\\+(\\d+)(?:,\\d+)?\\s+@@/);
        if (m) {
          oldLine = parseInt(m[1], 10) || 1;
          newLine = parseInt(m[2], 10) || 1;
          inHunk = true;
        }
        return '<div class="diff-line hunk">' + escapeHtml(line) + '</div>';
      }
      if (!inHunk || line.startsWith("+++") || line.startsWith("---") || line.startsWith("diff --git") || line.startsWith("index ")) {
        return '<div class="diff-line">' + escapeHtml(line) + '</div>';
      }
      let cls = "diff-line-row clickable";
      let displayLn = "";
      let annotLine = 0;
      if (line.startsWith("+")) {
        cls += " diff-line add";
        annotLine = newLine;
        displayLn = String(newLine);
        newLine += 1;
      } else if (line.startsWith("-")) {
        cls += " diff-line del";
        annotLine = oldLine;
        displayLn = String(oldLine);
        oldLine += 1;
      } else {
        cls += " diff-line";
        annotLine = newLine;
        displayLn = String(newLine);
        oldLine += 1;
        newLine += 1;
      }
      return (
        '<div class="' + cls + '" style="padding:0" title="点击针对此行批注并回传 Agent"' +
          ' data-diff-annot-file="' + escapeHtml(relPath || "") + '"' +
          ' data-diff-annot-line="' + escapeHtml(String(annotLine)) + '">' +
          '<span class="diff-ln">' + escapeHtml(displayLn) + '</span>' +
          '<span class="diff-line-txt">' + escapeHtml(line) + '</span>' +
        '</div>'
      );
    }).join("");
  }

  function openDiffAnnotModal(relPath, lineNum) {
    const sid = state.activeSessionId;
    if (!sid || !relPath) return;
    closeAllModals();
    const host = document.getElementById("modalHost");
    if (!host) return;
    const targetRef = lineNum ? ("@" + relPath + ":" + lineNum) : ("@" + relPath);
    host.innerHTML =
      '<div class="modal-backdrop" id="diffAnnotBackdrop">' +
        '<div class="modal-card" role="dialog" aria-modal="true">' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px">' +
            '<h2 style="margin:0">💬 批注并回传 Agent</h2>' +
            '<button type="button" id="diffAnnotCloseBtn" class="icon-pill" aria-label="关闭">✕</button>' +
          '</div>' +
          '<div style="font-size:12px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;padding:7px 10px;border-radius:10px;background:var(--accent-soft);color:var(--accent-text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' +
            escapeHtml(targetRef) +
          '</div>' +
          '<label class="field-label">' +
            '<span>修改意见</span>' +
            '<textarea id="diffAnnotInput" rows="4" placeholder="例如：这里需要补上空值保护，并补充对应单测…"></textarea>' +
          '</label>' +
          '<div class="approval-actions">' +
            '<button type="button" id="diffAnnotCancelBtn">取消</button>' +
            '<button type="button" id="diffAnnotSendBtn" class="primary">发送给 Agent</button>' +
          '</div>' +
        '</div>' +
      '</div>';

    const close = () => { host.innerHTML = ""; };
    document.getElementById("diffAnnotCloseBtn").onclick = close;
    document.getElementById("diffAnnotCancelBtn").onclick = close;
    document.getElementById("diffAnnotBackdrop").onclick = (ev) => {
      if (ev.target && ev.target.id === "diffAnnotBackdrop") close();
    };
    const inputEl = document.getElementById("diffAnnotInput");
    if (inputEl) inputEl.focus();

    document.getElementById("diffAnnotSendBtn").onclick = async () => {
      const comment = (inputEl ? inputEl.value : "").trim();
      if (!comment) {
        showToast("请输入批注意见");
        return;
      }
      const btn = document.getElementById("diffAnnotSendBtn");
      btn.disabled = true;
      const promptText = "请针对 " + targetRef + " 修改：" + comment;
      try {
        await api("/api/sessions/" + encodeURIComponent(sid) + "/prompt", {
          method: "POST",
          body: JSON.stringify({ text: promptText }),
        });
        close();
        state.view = "chat";
        renderViewVisibility();
        if (state.transcript.isRunning && state.capabilities.promptQueue) {
          showToast("批注已加入排队指令");
          await refreshQueue(sid);
        } else {
          showToast("批注已发送给 Agent");
          await loadTranscript(sid);
        }
      } catch (err) {
        showToast(err && err.message ? err.message : String(err));
        btn.disabled = false;
      }
    };
  }

  function openSnapshotsModal() {
    const sid = state.activeSessionId;
    if (!sid) return;
    if (!state.capabilities.snapshots) {
      showToast("当前桌面端未启用快照回滚接口");
      return;
    }
    closeAllModals();
    const host = document.getElementById("modalHost");
    if (!host) return;
    const modalState = {
      loading: true,
      error: null,
      groups: [],
      confirmTurnId: null,
      rollingTurnId: null,
    };
    let closed = false;

    const render = () => {
      if (closed) return;
      let bodyHtml = "";
      if (modalState.loading) {
        bodyHtml = '<div class="msg system">正在加载可回滚的轮次快照…</div>';
      } else if (modalState.error) {
        bodyHtml = '<div class="msg system" style="color:var(--danger-fg)">' + escapeHtml(modalState.error) + '</div>';
      } else if (modalState.groups.length === 0) {
        bodyHtml = '<div class="msg system">当前会话暂无可回滚的文件修改快照。</div>';
      } else {
        bodyHtml = modalState.groups.map((g) => {
          const confirming = modalState.confirmTurnId === g.turnId;
          const rolling = modalState.rollingTurnId === g.turnId;
          const filesHtml = g.files.map((f) =>
            '<span style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;padding:2px 7px;border-radius:7px;background:var(--surface);border:1px solid var(--border)">' +
              escapeHtml(f.relPath) + (f.rolledBack ? " (已回滚)" : "") +
            '</span>'
          ).join("");
          return (
            '<div class="snapshot-card">' +
              '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">' +
                '<div style="display:flex;align-items:center;gap:6px">' +
                  '<strong style="font-size:12.5px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace">Turn ' + escapeHtml(String(g.turnId).slice(0, 10)) + '</strong>' +
                  '<span style="font-size:11px;color:var(--muted)">' + escapeHtml(formatRelTime(g.latestAt)) + ' · ' + g.files.length + ' 个文件</span>' +
                  (g.allRolledBack ? '<span class="badge muted">已回滚</span>' : "") +
                '</div>' +
                '<div style="display:inline-flex;gap:5px">' +
                  (confirming
                    ? '<button type="button" class="compact danger" data-snap-confirm="' + escapeHtml(g.turnId) + '"' + (rolling ? " disabled" : "") + '>' + (rolling ? "回滚中…" : "确认回滚") + '</button>' +
                      '<button type="button" class="compact" data-snap-cancel="1"' + (rolling ? " disabled" : "") + '>取消</button>'
                    : '<button type="button" class="compact warn" data-snap-ask="' + escapeHtml(g.turnId) + '"' + (modalState.rollingTurnId ? " disabled" : "") + '>回滚此轮</button>') +
                '</div>' +
              '</div>' +
              '<div style="display:flex;flex-wrap:wrap;gap:5px">' + filesHtml + '</div>' +
            '</div>'
          );
        }).join("");
      }

      host.innerHTML =
        '<div class="modal-backdrop" id="snapBackdrop">' +
          '<div class="modal-card" role="dialog" aria-modal="true" style="max-width:520px;max-height:82vh;overflow-y:auto">' +
            '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px">' +
              '<h2 style="margin:0">⏪ 按轮次快照回滚</h2>' +
              '<button type="button" id="snapCloseBtn" class="icon-pill" aria-label="关闭">✕</button>' +
            '</div>' +
            '<div style="font-size:12px;color:var(--muted)">将工作区文件恢复至指定轮次修改前的快照状态，操作前请确认未保存改动。</div>' +
            '<div style="display:flex;flex-direction:column;gap:8px">' + bodyHtml + '</div>' +
          '</div>' +
        '</div>';

      const close = () => {
        closed = true;
        host.innerHTML = "";
      };
      document.getElementById("snapCloseBtn").onclick = close;
      document.getElementById("snapBackdrop").onclick = (ev) => {
        if (ev.target && ev.target.id === "snapBackdrop" && !modalState.rollingTurnId) close();
      };
      host.querySelectorAll("[data-snap-ask]").forEach((btn) => {
        btn.onclick = () => {
          modalState.confirmTurnId = btn.getAttribute("data-snap-ask");
          render();
        };
      });
      host.querySelectorAll("[data-snap-cancel]").forEach((btn) => {
        btn.onclick = () => {
          modalState.confirmTurnId = null;
          render();
        };
      });
      host.querySelectorAll("[data-snap-confirm]").forEach((btn) => {
        btn.onclick = async () => {
          const turnId = btn.getAttribute("data-snap-confirm");
          if (!turnId || modalState.rollingTurnId) return;
          modalState.rollingTurnId = turnId;
          render();
          try {
            const res = await api(
              "/api/sessions/" + encodeURIComponent(sid) + "/snapshots/" + encodeURIComponent(turnId) + "/rollback",
              { method: "POST" },
            );
            if (!res || res.ok === false) {
              throw new Error((res && (res.reason || res.error)) || "快照回滚失败，可能存在文件冲突");
            }
            const cnt = Array.isArray(res.rolledBackPaths) ? res.rolledBackPaths.length : 0;
            showToast(cnt > 0 ? ("已回滚 " + cnt + " 个文件") : "快照回滚完成");
            close();
            await Promise.all([loadDiff(false), loadTranscript(sid)]);
          } catch (err) {
            showToast(err && err.message ? err.message : "快照回滚失败");
            modalState.rollingTurnId = null;
            modalState.confirmTurnId = null;
            if (!closed && document.getElementById("snapBackdrop") && state.activeSessionId === sid) {
              render();
            }
          }
        };
      });
    };

    render();
    api("/api/sessions/" + encodeURIComponent(sid) + "/snapshots")
      .then((res) => {
        if (closed || !document.getElementById("snapBackdrop") || state.activeSessionId !== sid) return;
        const list = Array.isArray(res.snapshots) ? res.snapshots : [];
        const byTurn = new Map();
        for (const s of list) {
          const tid = String(s.turnId || "unknown");
          if (!byTurn.has(tid)) byTurn.set(tid, { turnId: tid, latestAt: 0, files: [] });
          const grp = byTurn.get(tid);
          grp.files.push(s);
          if ((s.createdAt || 0) > grp.latestAt) grp.latestAt = s.createdAt || 0;
        }
        modalState.groups = Array.from(byTurn.values())
          .map((g) => Object.assign(g, { allRolledBack: g.files.length > 0 && g.files.every((f) => Boolean(f.rolledBack)) }))
          .sort((a, b) => b.latestAt - a.latestAt);
        modalState.loading = false;
        render();
      })
      .catch((err) => {
        if (closed || !document.getElementById("snapBackdrop") || state.activeSessionId !== sid) return;
        modalState.loading = false;
        modalState.error = err && err.message ? err.message : "加载快照失败";
        render();
      });
  }

  function openGitCommitModal() {
    const sid = state.activeSessionId;
    if (!sid) return;
    if (!state.capabilities.gitCommit) {
      showToast("当前桌面端未启用 Git 提交接口");
      return;
    }
    closeAllModals();
    const host = document.getElementById("modalHost");
    if (!host) return;
    const dirtyCount = state.diff.status ? state.diff.status.dirtyCount : (state.diff.entries || []).length;
    host.innerHTML =
      '<div class="modal-backdrop" id="gitCommitBackdrop">' +
        '<div class="modal-card" role="dialog" aria-modal="true">' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px">' +
            '<h2 style="margin:0">✓ Git 提交变更</h2>' +
            '<button type="button" id="gitCommitCloseBtn" class="icon-pill" aria-label="关闭">✕</button>' +
          '</div>' +
          '<div style="font-size:12px;color:var(--muted)">将暂存并提交当前工作区的 <strong>' + dirtyCount + '</strong> 个改动文件（仅本地 commit，不会自动 push）。</div>' +
          '<div class="chip-row">' +
            '<button type="button" class="prefix-chip" data-commit-prefix="feat: ">feat:</button>' +
            '<button type="button" class="prefix-chip" data-commit-prefix="fix: ">fix:</button>' +
            '<button type="button" class="prefix-chip" data-commit-prefix="refactor: ">refactor:</button>' +
            '<button type="button" class="prefix-chip" data-commit-prefix="chore: ">chore:</button>' +
          '</div>' +
          '<label class="field-label">' +
            '<span>提交说明（必填，最多 500 字）</span>' +
            '<textarea id="gitCommitMsgInput" rows="3" maxlength="500" placeholder="例如：feat: 补齐局域网 WebUI 工作区工具箱"></textarea>' +
          '</label>' +
          '<div class="approval-actions">' +
            '<button type="button" id="gitCommitCancelBtn">取消</button>' +
            '<button type="button" id="gitCommitConfirmBtn" class="primary">确认提交</button>' +
          '</div>' +
        '</div>' +
      '</div>';

    const close = () => { host.innerHTML = ""; };
    const msgInput = document.getElementById("gitCommitMsgInput");
    document.getElementById("gitCommitCloseBtn").onclick = close;
    document.getElementById("gitCommitCancelBtn").onclick = close;
    document.getElementById("gitCommitBackdrop").onclick = (ev) => {
      if (ev.target && ev.target.id === "gitCommitBackdrop") close();
    };
    host.querySelectorAll("[data-commit-prefix]").forEach((chip) => {
      chip.onclick = () => {
        const prefix = chip.getAttribute("data-commit-prefix") || "";
        if (!msgInput) return;
        const cur = (msgInput.value || "").replace(/^(?:feat|fix|refactor|chore):\\s*/i, "");
        msgInput.value = prefix + cur;
        msgInput.focus();
      };
    });
    if (msgInput) msgInput.focus();

    document.getElementById("gitCommitConfirmBtn").onclick = async () => {
      const message = (msgInput ? msgInput.value : "").trim();
      if (!message) {
        showToast("请输入提交说明");
        return;
      }
      const btn = document.getElementById("gitCommitConfirmBtn");
      btn.disabled = true;
      btn.textContent = "提交中…";
      try {
        const res = await api("/api/sessions/" + encodeURIComponent(sid) + "/git/commit", {
          method: "POST",
          body: JSON.stringify({ message }),
        });
        if (!res || res.ok === false) {
          throw new Error((res && (res.error || res.reason)) || "Git 提交失败");
        }
        const hash = res && res.commitHash ? String(res.commitHash).slice(0, 8) : "";
        showToast(hash ? ("提交成功 (" + hash + ")") : "Git 提交成功");
        close();
        await loadDiff(false);
      } catch (err) {
        showToast(err && err.message ? err.message : "Git 提交失败");
        btn.disabled = false;
        btn.textContent = "确认提交";
      }
    };
  }

  function renderDiffView() {
    const el = document.getElementById("diffView");
    if (!el) return;
    const st = state.diff.status;
    const entries = state.diff.entries || [];
    let totalAdd = 0;
    let totalDel = 0;
    for (const entry of entries) {
      for (const line of String(entry.diff || "").split("\\n")) {
        if (line.startsWith("+") && !line.startsWith("+++")) totalAdd++;
        else if (line.startsWith("-") && !line.startsWith("---")) totalDel++;
      }
    }
    let bodyHtml = "";
    if (state.diff.loading) {
      bodyHtml = '<div class="msg system">正在加载工作区代码变更…</div>';
    } else if (state.diff.error) {
      bodyHtml = '<div class="msg system">' + escapeHtml(state.diff.error) + '</div>';
    } else if (!st || !st.isGitRepo) {
      bodyHtml = '<div class="msg system">当前会话未绑定 Git 仓库，无可审阅的代码变更。</div>';
    } else if (entries.length === 0) {
      bodyHtml = '<div class="msg system">工作区干净，暂无未提交改动。</div>';
    } else {
      bodyHtml = entries.map((entry) => {
        const open = state.expandedDiffFiles.has(entry.relPath) || entries.length === 1;
        return \`
          <div class="diff-file-card">
            <div class="diff-file-head" data-diff-file="\${escapeHtml(entry.relPath)}">
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0">\${escapeHtml(entry.relPath)}</span>
              <div style="display:inline-flex;align-items:center;gap:6px;flex-shrink:0">
                <button type="button" class="compact" style="min-height:24px;padding:1px 8px;font-size:11px" data-diff-file-annot="\${escapeHtml(entry.relPath)}">批注</button>
                <span class="diff-tag \${escapeHtml(entry.status)}">\${escapeHtml(entry.status)}</span>
              </div>
            </div>
            \${open ? '<div class="diff-code">' + renderDiffLines(entry.diff, entry.relPath) + '</div>' : ""}
          </div>
        \`;
      }).join("");
    }

    const canCommit = Boolean(state.capabilities.gitCommit && st && st.isGitRepo && entries.length > 0);
    const canRollback = Boolean(state.capabilities.snapshots);

    el.innerHTML = \`
      <div class="diff-header">
        <div class="diff-header-row" style="flex-wrap:wrap">
          <span class="badge muted" style="font-family:ui-monospace,monospace;padding:4px 10px;height:auto">🌿 \${escapeHtml(st && st.branch ? st.branch : "未绑定分支")}</span>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            \${canRollback ? '<button type="button" id="diffRollbackBtn" class="compact warn">⏪ 回滚快照</button>' : ""}
            \${canCommit ? '<button type="button" id="diffCommitBtn" class="compact primary">✓ 提交变更</button>' : ""}
            <button type="button" id="diffRefreshBtn" class="compact">刷新</button>
            <button type="button" id="diffCloseBtn" class="compact">返回对话</button>
          </div>
        </div>
        <div class="diff-bento">
          <div class="diff-stat-card">
            <div class="diff-stat-label">改动文件</div>
            <div class="diff-stat-val">\${st && st.isGitRepo ? st.dirtyCount : 0} <span style="font-size:12px;font-weight:500;color:var(--muted)">个文件</span></div>
          </div>
          <div class="diff-stat-card">
            <div class="diff-stat-label">增删行数</div>
            <div class="diff-stat-val"><span style="color:var(--diff-add-fg)">+\${totalAdd}</span> <span style="color:var(--diff-del-fg);margin-left:6px">-\${totalDel}</span></div>
          </div>
        </div>
      </div>
      <div class="diff-list">\${bodyHtml}</div>
    \`;

    const rbBtn = document.getElementById("diffRollbackBtn");
    if (rbBtn) rbBtn.onclick = () => openSnapshotsModal();
    const cmBtn = document.getElementById("diffCommitBtn");
    if (cmBtn) cmBtn.onclick = () => openGitCommitModal();
    document.getElementById("diffRefreshBtn").onclick = () => void loadDiff();
    document.getElementById("diffCloseBtn").onclick = () => {
      state.view = "chat";
      renderViewVisibility();
    };
    el.querySelectorAll("[data-diff-file-annot]").forEach((btn) => {
      btn.onclick = (ev) => {
        ev.stopPropagation();
        const rel = btn.getAttribute("data-diff-file-annot");
        if (rel) openDiffAnnotModal(rel, null);
      };
    });
    el.querySelectorAll("[data-diff-annot-file]").forEach((row) => {
      row.onclick = () => {
        const rel = row.getAttribute("data-diff-annot-file");
        const ln = row.getAttribute("data-diff-annot-line");
        if (rel) openDiffAnnotModal(rel, ln ? Number(ln) : null);
      };
    });
    el.querySelectorAll("[data-diff-file]").forEach((head) => {
      head.onclick = () => {
        const rel = head.getAttribute("data-diff-file");
        if (state.expandedDiffFiles.has(rel)) state.expandedDiffFiles.delete(rel);
        else state.expandedDiffFiles.add(rel);
        renderDiffView();
      };
    });
  }

  let newSessProbeSeq = 0;

  function openNewSessionModal() {
    closeAllModals();
    state.newSessionOpen = true;
    const host = document.getElementById("modalHost");
    if (!host) return;
    const defaultModel = state.defaultModelId || "";
    const selectableModels = getSelectableModels(null);
    host.innerHTML = \`
      <div class="modal-backdrop" id="newSessBackdrop">
        <div class="modal-card" role="dialog" aria-modal="true" style="max-height:86vh;overflow-y:auto">
          <h2>新建远程会话</h2>
          <label class="field-label">
            <span>所属项目</span>
            <select id="newSessProject">
              <option value="">通用会话（无项目目录）</option>
              \${state.projects.map((p) => \`<option value="\${escapeHtml(p.id)}">\${escapeHtml(p.name)}</option>\`).join("")}
            </select>
          </label>
          <div id="newSessWorktreeWrap" class="hidden" style="padding:10px 12px;border-radius:12px;border:1px solid var(--border);background:var(--subtle);display:flex;flex-direction:column;gap:8px"></div>
          <label class="field-label">
            <span>会话标题（可选）</span>
            <input id="newSessTitle" placeholder="例如：排查线上支付回调" />
          </label>
          \${selectableModels.length > 0 ? \`
            <label class="field-label">
              <span>初始模型</span>
              <select id="newSessModel">
                <option value="">默认模型</option>
                \${selectableModels.map((m) => \`<option value="\${escapeHtml(m.id)}" \${defaultModel === m.id ? "selected" : ""}>\${escapeHtml(m.name)}</option>\`).join("")}
              </select>
            </label>
          \` : ""}
          <div class="control-grid">
            <label class="field-label">
              <span>运行模式</span>
              <select id="newSessMode">
                <option value="agent">Agent</option>
                <option value="plan">Plan</option>
                <option value="goal">Goal</option>
              </select>
            </label>
            <label class="field-label">
              <span>权限模式</span>
              <select id="newSessPerm">
                <option value="ask">Ask</option>
                <option value="accept-edits">Accept Edits</option>
                <option value="auto">Auto</option>
                <option value="full-access" \${!state.allowRemoteFullAccess ? "disabled" : ""}>Full Access\${!state.allowRemoteFullAccess ? " (受保护)" : ""}</option>
              </select>
            </label>
          </div>
          <div class="approval-actions">
            <button type="button" id="cancelNewSess">取消</button>
            <button type="button" id="confirmNewSess" class="primary">创建会话</button>
          </div>
        </div>
      </div>
    \`;

    let wtState = { probed: null, enabled: false, branch: "" };
    const wtWrap = document.getElementById("newSessWorktreeWrap");
    const renderWorktreeSection = (loading = false) => {
      if (!wtWrap) return;
      if (loading) {
        wtWrap.classList.remove("hidden");
        wtWrap.innerHTML = '<div style="font-size:12px;color:var(--muted)">正在探测项目 Git Worktree 能力…</div>';
        return;
      }
      const p = wtState.probed;
      if (!p || !p.isGitRepo) {
        wtWrap.classList.add("hidden");
        wtWrap.innerHTML = "";
        return;
      }
      wtWrap.classList.remove("hidden");
      if (!p.canCreate) {
        wtWrap.innerHTML = '<div style="font-size:12px;color:var(--muted)">⎇ Git Worktree 暂不可用：' + escapeHtml(p.reason || "仓库状态不支持创建独立工作树") + '</div>';
        return;
      }
      wtWrap.innerHTML =
        '<label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:12.5px;font-weight:650;color:var(--fg)">' +
          '<input type="checkbox" id="newSessWtCheck" style="width:16px;height:16px;margin:0"' + (wtState.enabled ? " checked" : "") + ' />' +
          '<span>⎇ Git Worktree 隔离分支</span>' +
          (p.currentBranch ? '<span class="badge muted" style="margin-left:auto">基于 ' + escapeHtml(p.currentBranch) + '</span>' : "") +
        '</label>' +
        (wtState.enabled
          ? '<input id="newSessWtBranch" placeholder="分支名（可选，如 feat/mobile-fix；禁止空格或 ..）" value="' + escapeHtml(wtState.branch) + '" style="min-height:34px;padding:6px 10px;font-size:12.5px" />'
          : '<div style="font-size:11px;color:var(--muted)">勾选后将在独立 Worktree 目录中开发，不污染主工作区</div>');
      const chk = document.getElementById("newSessWtCheck");
      if (chk) {
        chk.onchange = () => {
          wtState.enabled = Boolean(chk.checked);
          renderWorktreeSection(false);
        };
      }
      const brInput = document.getElementById("newSessWtBranch");
      if (brInput) {
        brInput.oninput = () => { wtState.branch = brInput.value || ""; };
      }
    };

    const projSel = document.getElementById("newSessProject");
    if (projSel) {
      projSel.onchange = async () => {
        const pid = projSel.value || "";
        wtState = { probed: null, enabled: false, branch: "" };
        const seq = ++newSessProbeSeq;
        if (!pid || !state.capabilities.worktree) {
          renderWorktreeSection(false);
          return;
        }
        renderWorktreeSection(true);
        try {
          const probe = await api("/api/projects/" + encodeURIComponent(pid) + "/worktree/probe");
          if (seq !== newSessProbeSeq || !state.newSessionOpen) return;
          wtState.probed = probe || null;
          renderWorktreeSection(false);
        } catch {
          if (seq !== newSessProbeSeq || !state.newSessionOpen) return;
          wtState.probed = null;
          renderWorktreeSection(false);
        }
      };
    }

    const close = () => {
      newSessProbeSeq += 1;
      state.newSessionOpen = false;
      host.innerHTML = "";
    };
    document.getElementById("cancelNewSess").onclick = close;
    document.getElementById("newSessBackdrop").onclick = (ev) => {
      if (ev.target && ev.target.id === "newSessBackdrop") close();
    };
    document.getElementById("confirmNewSess").onclick = async () => {
      const btn = document.getElementById("confirmNewSess");
      btn.disabled = true;
      try {
        const projectId = document.getElementById("newSessProject").value || null;
        const title = document.getElementById("newSessTitle").value.trim() || undefined;
        const mode = document.getElementById("newSessMode").value;
        const permissionMode = document.getElementById("newSessPerm").value;
        const modelEl = document.getElementById("newSessModel");
        const modelId = modelEl && modelEl.value ? modelEl.value : undefined;
        const payload = { projectId, title, mode, permissionMode };
        if (modelId) payload.modelId = modelId;
        if (projectId && wtState.enabled && wtState.probed && wtState.probed.canCreate) {
          payload.worktree = true;
          const br = (wtState.branch || "").trim();
          if (br) payload.worktreeBranch = br;
        }
        const created = await api("/api/sessions", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        close();
        state.sessions = [created, ...state.sessions.filter((s) => s.id !== created.id)];
        state.view = "chat";
        renderViewVisibility();
        await selectSession(created.id);
        showToast(payload.worktree ? "已创建 Worktree 隔离会话" : "已创建新会话");
      } catch (err) {
        showToast(err && err.message ? err.message : String(err));
        btn.disabled = false;
      }
    };
  }

  async function cancelActiveTurn() {
    const targetSid = state.activeSessionId;
    if (!targetSid) return;
    try {
      await api("/api/sessions/" + encodeURIComponent(targetSid) + "/cancel", { method: "POST" });
      showToast("已发送停止信号");
    } catch (err) {
      showToast(err && err.message ? err.message : String(err));
    }
  }

  async function handleComposerAction() {
    const targetSid = state.activeSessionId;
    if (!targetSid) {
      showToast("请先选择或新建一个会话");
      return;
    }
    const box = document.getElementById("promptBox");
    const text = (box ? box.value : "").trim();

    if (state.transcript.isRunning) {
      if (!text || !state.capabilities.promptQueue) {
        await cancelActiveTurn();
        return;
      }
      const btn = document.getElementById("sendOrCancelBtn");
      btn.disabled = true;
      try {
        await api("/api/sessions/" + encodeURIComponent(targetSid) + "/prompt", {
          method: "POST",
          body: JSON.stringify({ text }),
        });
        if (box) {
          box.value = "";
          resizePromptBox(box);
        }
        setSessionDraft(targetSid, "");
        closeComposerAssist();
        updateComposerButton();
        showToast("已加入队列，可在上方点击「立即引导」");
        await refreshQueue(targetSid);
      } catch (err) {
        showToast(err && err.message ? err.message : String(err));
      } finally {
        btn.disabled = false;
        updateComposerButton();
      }
      return;
    }

    if (!text) return;
    if (/^\\/compact(?:\\s|$)/i.test(text) && state.capabilities.compact) {
      await runSessionCompact();
      return;
    }
    const btn = document.getElementById("sendOrCancelBtn");
    btn.disabled = true;
    try {
      await api("/api/sessions/" + encodeURIComponent(targetSid) + "/prompt", {
        method: "POST",
        body: JSON.stringify({ text }),
      });
      if (box) {
        box.value = "";
        resizePromptBox(box);
      }
      setSessionDraft(targetSid, "");
      closeComposerAssist();
      state.autoScroll = true;
      if (state.activeSessionId === targetSid) {
        await loadTranscript(targetSid);
      }
    } catch (err) {
      showToast(err && err.message ? err.message : String(err));
    } finally {
      btn.disabled = false;
      updateComposerButton();
    }
  }

  async function loadStatus() {
    const st = await api("/api/status");
    state.deviceLabel = st.label || "";
    state.allowRemoteFullAccess = Boolean(st.allowRemoteFullAccess);
    state.capabilities = Object.assign({}, DEFAULT_CAPABILITIES, st.capabilities || {});
    updateComposerButton();
    if (state.capabilities.computerUse) {
      void refreshComputerStatus();
    } else {
      renderComputerUseBar();
    }
  }

  async function loadMeta() {
    const tasks = [];
    if (state.capabilities.projects) {
      tasks.push(api("/api/projects").then((list) => { state.projects = Array.isArray(list) ? list : []; }).catch(() => {}));
    }
    if (state.capabilities.models) {
      tasks.push(api("/api/models").then((res) => {
        state.models = Array.isArray(res.models) ? res.models : [];
        state.defaultModelId = res.defaultModelId || null;
        state.defaultThoughtLevel = res.defaultThoughtLevel || null;
        state.orchestratorSettings = res.orchestratorSettings || null;
        state.sessionOrchestratorOverrides = (res.sessionOrchestratorOverrides && typeof res.sessionOrchestratorOverrides === "object")
          ? res.sessionOrchestratorOverrides
          : {};
        state.cliModelLabels = Array.isArray(res.cliModelLabels) ? res.cliModelLabels : [];
        renderControlsStrip();
      }).catch(() => {}));
    }
    await Promise.all(tasks);
  }

  async function loadApprovals() {
    if (!state.capabilities.approvals) return;
    try {
      const data = await api("/api/approvals");
      state.approvals = {
        permissions: data.permissions || [],
        asks: data.asks || [],
        plans: data.plans || [],
      };
      renderGlobalApprovalBanner();
      renderTopologyBanner();
      renderDrawer();
    } catch {}
  }

  async function loadSessions() {
    const list = await api("/api/sessions");
    state.sessions = Array.isArray(list) ? list : [];
    if (!state.activeSessionId && state.sessions.length > 0) {
      state.activeSessionId = state.sessions[0].id;
    } else if (state.activeSessionId && !state.sessions.some((s) => s.id === state.activeSessionId)) {
      state.activeSessionId = state.sessions[0] ? state.sessions[0].id : null;
    }
    renderDrawer();
    renderHeaderAndControls();
    renderTopologyBanner();
  }

  async function selectSession(sid) {
    const prevSid = state.activeSessionId;
    const box = document.getElementById("promptBox");
    if (prevSid && box) {
      setSessionDraft(prevSid, box.value);
    }
    state.activeSessionId = sid;
    closeAllModals();
    closeComposerAssist();
    state.queuedPrompts = [];
    state.todos = [];
    state.queueBusyIds.clear();
    state.skillsCache = { sessionId: null, items: [], loading: false };
    state.liveStream = createEmptyLiveStream();
    clearTimeout(liveThinkTransTimer);
    liveThinkTransTimer = null;
    liveThinkLastLen = 0;
    liveThinkTranslated = "";
    liveThinkShowOriginal = false;
    state.autoScroll = true;
    state.diff = { status: null, entries: [], projectPath: null, loading: false, error: null };
    syncPromptBoxFromDraft(sid);
    renderDrawer();
    renderTopologyBanner();
    renderComputerUseBar();
    renderQueueBar();
    renderTodoStrip();
    await loadTranscript(sid);
    void loadDiff(true);
  }

  async function loadTranscript(sid) {
    if (!sid) return;
    const data = await api("/api/sessions/" + encodeURIComponent(sid) + "/transcript");
    if (state.activeSessionId !== sid) return;
    state.transcript = {
      session: data.session || null,
      blocks: data.blocks || [],
      pendingPermissions: data.pendingPermissions || [],
      pendingAsks: data.pendingAsks || [],
      pendingPlans: data.pendingPlans || [],
      isRunning: Boolean(data.isRunning),
    };
    state.queuedPrompts = Array.isArray(data.queuedPrompts) ? data.queuedPrompts : [];
    state.todos = Array.isArray(data.todos) ? data.todos : [];
    if (!state.transcript.isRunning || state.liveStream.settling) {
      state.liveStream = createEmptyLiveStream();
    }
    renderHeaderAndControls();
    renderTopologyBanner();
    renderTodoStrip();
    renderQueueBar();
    if (state.todoModalOpen) renderTodoModal();
    renderBlocks();
    renderLiveStream();
    maybeScrollToBottom();
    renderApprovalDock();
    renderGlobalApprovalBanner();
  }

  function getMinQuotaPercent(data) {
    const groups = data && data.officialQuota && Array.isArray(data.officialQuota.groups)
      ? data.officialQuota.groups
      : [];
    let min = null;
    for (const g of groups) {
      for (const b of (g.buckets || [])) {
        if (typeof b.remainingFraction === "number" && Number.isFinite(b.remainingFraction)) {
          const pct = Math.max(0, Math.min(100, Math.round(b.remainingFraction * 100)));
          if (min === null || pct < min) min = pct;
        }
      }
    }
    return min;
  }

  function formatQuotaCountdown(iso) {
    if (!iso) return "";
    const ts = Date.parse(iso);
    if (!Number.isFinite(ts) || ts <= 0) return "";
    const diffMs = ts - Date.now();
    if (diffMs <= 0) return "即将重置";
    const mins = Math.ceil(diffMs / 60000);
    if (mins < 60) return mins + " 分钟后重置";
    const hrs = Math.floor(mins / 60);
    const rem = mins % 60;
    return rem > 0 ? hrs + " 小时 " + rem + " 分后重置" : hrs + " 小时后重置";
  }

  function formatCompactTokens(n) {
    const v = Number(n || 0);
    if (!Number.isFinite(v) || v <= 0) return "0";
    if (v >= 1000000) return (v / 1000000).toFixed(1) + "M";
    if (v >= 1000) return (v / 1000).toFixed(1) + "K";
    return String(Math.round(v));
  }

  function updateQuotaPill() {
    const btn = document.getElementById("quotaToggleBtn");
    const txt = document.getElementById("quotaPillText");
    if (!btn || !txt) return;
    const minPct = getMinQuotaPercent(state.quota.data);
    txt.textContent = minPct !== null ? minPct + "%" : "额度";
    btn.classList.remove("tone-ok", "tone-warn", "tone-danger");
    if (minPct !== null) {
      if (minPct <= 15) btn.classList.add("tone-danger");
      else if (minPct <= 40) btn.classList.add("tone-warn");
      else btn.classList.add("tone-ok");
    }
  }

  async function loadQuota(force = false, silent = false) {
    if (!state.capabilities.quota) {
      if (!silent) {
        state.quota.error = "当前桌面端尚未启用额度查询接口";
        if (state.quotaModalOpen) renderQuotaModal();
      }
      return;
    }
    if (!silent) {
      state.quota.loading = true;
      state.quota.error = null;
      if (state.quotaModalOpen) renderQuotaModal();
    }
    try {
      const data = await api("/api/quota" + (force ? "?force=1" : ""));
      state.quota = { data, loading: false, error: null, fetchedAt: Date.now() };
    } catch (err) {
      state.quota.loading = false;
      if (!silent) {
        state.quota.error = err && err.message ? err.message : String(err);
      }
    }
    updateQuotaPill();
    if (state.quotaModalOpen) renderQuotaModal();
  }

  function openQuotaModal() {
    closeAllModals();
    state.quotaModalOpen = true;
    renderQuotaModal();
  }

  function renderQuotaModal() {
    const host = document.getElementById("modalHost");
    if (!host) return;
    if (!state.quotaModalOpen) {
      host.innerHTML = "";
      return;
    }
    const q = state.quota;
    const data = q.data;
    const groups = data && data.officialQuota && Array.isArray(data.officialQuota.groups)
      ? data.officialQuota.groups
      : [];

    let bodyHtml = "";
    if (!state.capabilities.quota) {
      bodyHtml = '<div class="msg system">当前桌面端版本未启用额度查询接口，请更新并重启电脑端 AGY Desktop。</div>';
    } else if (q.loading && !data) {
      bodyHtml = '<div class="msg system">正在拉取模型剩余额度…</div>';
    } else if (q.error && !data) {
      bodyHtml = '<div class="msg system" style="color:var(--danger-fg);border-color:var(--danger-border);background:var(--danger-soft)">' + escapeHtml(q.error) + '</div>';
    } else if (!data) {
      bodyHtml = '<div class="msg system">暂无额度数据，点击右上角刷新重试。</div>';
    } else {
      const summaryParts = [];
      const baseTier = data.tierName || data.profileName || "AGY 账户";
      const tier = data.tierMultiple ? baseTier + " · " + data.tierMultiple : baseTier;
      summaryParts.push(
        '<div class="quota-summary-card">' +
          '<div style="min-width:0">' +
            '<div style="font-size:13.5px;font-weight:700;color:var(--fg)">' + escapeHtml(tier) + '</div>' +
            '<div style="font-size:11.5px;color:var(--muted);margin-top:2px">' + escapeHtml(data.summary || "额度状态正常") + '</div>' +
          '</div>' +
          (q.fetchedAt ? '<span style="font-size:10.5px;color:var(--muted);white-space:nowrap">' + escapeHtml(formatRelTime(q.fetchedAt)) + '</span>' : "") +
        '</div>'
      );

      if (data.lastRateLimit && data.lastRateLimit.message) {
        summaryParts.push(
          '<div style="padding:9px 11px;border-radius:12px;border:1px solid var(--warn-border);background:var(--warn-soft);color:var(--warn-fg);font-size:12px;word-break:break-word;line-height:1.45">⚠ 限流预警：' +
            escapeHtml(data.lastRateLimit.message) +
          '</div>'
        );
      }

      if (groups.length > 0) {
        for (const g of groups) {
          const bucketsHtml = (g.buckets || []).map((b) => {
            const pct = typeof b.remainingFraction === "number"
              ? Math.max(0, Math.min(100, Math.round(b.remainingFraction * 100)))
              : null;
            const fillColor = pct === null ? "var(--accent)" : pct <= 15 ? "var(--danger)" : pct <= 40 ? "var(--warn)" : "var(--ok)";
            const cd = formatQuotaCountdown(b.resetTime);
            return (
              '<div style="display:flex;flex-direction:column;gap:4px">' +
                '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px">' +
                  '<span style="font-weight:600;color:var(--fg);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + escapeHtml(b.name || b.id || "模型组") + '</span>' +
                  '<span style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:700;color:' + fillColor + '">' + (pct !== null ? pct + "%" : "--") + '</span>' +
                '</div>' +
                '<div class="quota-bar-track"><div class="quota-bar-fill" style="width:' + (pct !== null ? pct : 0) + '%;background:' + fillColor + '"></div></div>' +
                (cd || b.window
                  ? '<div style="display:flex;justify-content:space-between;font-size:10.5px;color:var(--muted)"><span>' + escapeHtml(b.window || "") + '</span><span>' + escapeHtml(cd) + '</span></div>'
                  : "") +
              '</div>'
            );
          }).join("");
          const modelsLine = Array.isArray(g.models) && g.models.length > 0
            ? '<div class="quota-model-chips">' + g.models.map((m) => '<span class="quota-model-chip">' + escapeHtml(m) + '</span>').join("") + '</div>'
            : (g.description
              ? '<div style="font-size:11px;color:var(--muted);line-height:1.4">' + escapeHtml(g.description) + '</div>'
              : "");
          summaryParts.push(
            '<div class="quota-group-card">' +
              '<div style="display:flex;flex-direction:column;gap:4px">' +
                '<div style="font-size:11.5px;font-weight:700;color:var(--muted);letter-spacing:0.02em">' + escapeHtml(g.name || "官方配额组") + '</div>' +
                modelsLine +
              '</div>' +
              bucketsHtml +
            '</div>'
          );
        }
      }

      if (data.window5h || data.window24h || data.window7d) {
        const wins = [
          { label: "近 5 小时", win: data.window5h },
          { label: "近 24 小时", win: data.window24h },
          { label: "近 7 天", win: data.window7d },
        ];
        summaryParts.push(
          '<div class="quota-win-grid">' +
            wins.map((w) => {
              const tok = formatCompactTokens(((w.win && w.win.inputTokens) || 0) + ((w.win && w.win.outputTokens) || 0));
              const turns = (w.win && w.win.turns) || 0;
              return (
                '<div class="quota-win-cell">' +
                  '<div style="font-size:10.5px;color:var(--muted)">' + w.label + '</div>' +
                  '<div style="margin-top:2px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px;font-weight:700;color:var(--fg)">' + tok + '</div>' +
                  '<div style="font-size:10px;color:var(--muted)">' + turns + ' 轮对话</div>' +
                '</div>'
              );
            }).join("") +
          '</div>'
        );
      }

      bodyHtml = summaryParts.join("");
    }

    host.innerHTML =
      '<div class="modal-backdrop" id="quotaModalBackdrop">' +
        '<div class="modal-card" role="dialog" aria-modal="true" style="max-height:80vh;overflow-y:auto">' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px">' +
            '<h2 style="margin:0">模型剩余额度</h2>' +
            '<div style="display:flex;align-items:center;gap:6px">' +
              '<button type="button" id="quotaRefreshBtn" class="compact"' + (q.loading ? " disabled" : "") + '>' + (q.loading ? "刷新中…" : "↻ 刷新") + '</button>' +
              '<button type="button" id="quotaCloseBtn" class="icon-pill" aria-label="关闭额度">✕</button>' +
            '</div>' +
          '</div>' +
          bodyHtml +
        '</div>' +
      '</div>';

    const close = () => {
      state.quotaModalOpen = false;
      host.innerHTML = "";
    };
    document.getElementById("quotaCloseBtn").onclick = close;
    document.getElementById("quotaModalBackdrop").onclick = (ev) => {
      if (ev.target && ev.target.id === "quotaModalBackdrop") close();
    };
    document.getElementById("quotaRefreshBtn").onclick = () => void loadQuota(true, false);
  }

  async function loadDiff(silent = false) {
    const targetSid = state.activeSessionId;
    if (!targetSid || !state.capabilities.diff) return;
    if (!silent) {
      state.diff.loading = true;
      state.diff.error = null;
      if (state.view === "diff") renderDiffView();
    }
    try {
      const res = await api("/api/sessions/" + encodeURIComponent(targetSid) + "/diff");
      if (state.activeSessionId !== targetSid) return;
      state.diff = {
        status: res.status || null,
        entries: res.entries || [],
        projectPath: res.projectPath || null,
        loading: false,
        error: null,
      };
    } catch (err) {
      if (state.activeSessionId !== targetSid) return;
      state.diff.loading = false;
      state.diff.error = err && err.message ? err.message : String(err);
    }
    renderHeaderAndControls();
    if (state.view === "diff") renderDiffView();
  }

  function scheduleReloadTranscript(sid) {
    if (reloadTimer) return;
    reloadTimer = setTimeout(() => {
      reloadTimer = null;
      if (state.activeSessionId === sid) void loadTranscript(sid);
    }, 240);
  }

  async function syncAll() {
    await Promise.all([loadStatus().catch(() => {}), loadSessions(), loadApprovals()]);
    if (state.capabilities.quota) {
      void loadQuota(false, true);
    }
    if (state.activeSessionId) {
      await loadTranscript(state.activeSessionId);
      void loadDiff(true);
    }
  }

  async function connectEvents() {
    if (!state.authed) return;
    const seq = ++connectSeq;
    clearTimeout(reconnectTimer);
    if (eventSource) { eventSource.close(); eventSource = null; }
    state.connState = "connecting";
    updateConnIndicator();

    let ticket = "";
    try {
      const res = await api("/api/events/ticket", { method: "POST" });
      ticket = res.ticket || "";
    } catch {
      if (seq === connectSeq) scheduleReconnect();
      return;
    }
    if (seq !== connectSeq || !state.authed) return;
    if (!ticket) {
      scheduleReconnect();
      return;
    }

    const es = new EventSource(getApiBasePrefix() + "/api/events?ticket=" + encodeURIComponent(ticket));
    eventSource = es;
    es.onopen = () => {
      if (eventSource !== es) return;
      const wasReconnect = reconnectAttempt > 0;
      reconnectAttempt = 0;
      state.connState = "live";
      updateConnIndicator();
      if (wasReconnect) {
        void syncAll();
        if (state.capabilities.computerUse) {
          void refreshComputerStatus();
        }
      }
    };
    es.onerror = () => {
      if (eventSource !== es) return;
      es.close();
      eventSource = null;
      scheduleReconnect();
    };
    es.addEventListener("agy", (ev) => {
      if (eventSource !== es) return;
      try {
        handleAgyEvent(JSON.parse(ev.data));
      } catch {}
    });
  }

  function scheduleReconnect() {
    if (!state.authed) return;
    state.connState = navigator.onLine ? "connecting" : "offline";
    updateConnIndicator();
    const baseDelay = Math.min(15000, 1000 * Math.pow(2, reconnectAttempt));
    const jitter = Math.floor(Math.random() * 400);
    reconnectAttempt = Math.min(reconnectAttempt + 1, 5);
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => { void connectEvents(); }, baseDelay + jitter);
  }

  function handleAgyEvent(ev) {
    if (!ev || typeof ev !== "object") return;
    const sid = ev.sessionId || (ev.request && ev.request.sessionId) || null;

    if (ev.type === "text_delta" && sid === state.activeSessionId) {
      const wasActive = hasActiveLiveOutput();
      if (state.liveStream.turnId && ev.turnId && state.liveStream.turnId !== ev.turnId) {
        state.liveStream = createEmptyLiveStream();
      }
      state.liveStream.active = true;
      state.liveStream.settling = false;
      state.liveStream.turnId = ev.turnId || state.liveStream.turnId;
      state.liveStream.startedAt = state.liveStream.startedAt || Date.now();
      state.liveStream.text += String(ev.delta || "");
      if (!wasActive) renderBlocks();
      scheduleLiveStreamRender();
      return;
    }
    if (ev.type === "thinking_delta" && sid === state.activeSessionId) {
      const wasActive = hasActiveLiveOutput();
      if (state.liveStream.turnId && ev.turnId && state.liveStream.turnId !== ev.turnId) {
        state.liveStream = createEmptyLiveStream();
      }
      state.liveStream.active = true;
      state.liveStream.settling = false;
      state.liveStream.turnId = ev.turnId || state.liveStream.turnId;
      state.liveStream.startedAt = state.liveStream.startedAt || Date.now();
      appendLiveThinking(ev.delta);
      if (!wasActive) renderBlocks();
      scheduleLiveStreamRender();
      return;
    }
    if (ev.type === "tool_call" && sid === state.activeSessionId) {
      const wasActive = hasActiveLiveOutput();
      if (state.liveStream.turnId && ev.turnId && state.liveStream.turnId !== ev.turnId) {
        state.liveStream = createEmptyLiveStream();
      }
      state.liveStream.active = true;
      state.liveStream.settling = false;
      state.liveStream.turnId = ev.turnId || state.liveStream.turnId;
      state.liveStream.startedAt = state.liveStream.startedAt || Date.now();
      upsertLiveTool({
        toolCallId: ev.toolCallId,
        title: ev.title,
        kind: ev.kind,
        status: ev.status,
        rawInput: ev.rawInput,
        output: ev.output,
        changedPaths: ev.changedPaths,
      });
      if (!wasActive) renderBlocks();
      scheduleLiveStreamRender();
      return;
    }
    if (ev.type === "turn_steered") {
      if (sid === state.activeSessionId) {
        state.transcript.isRunning = true;
        state.liveStream = createEmptyLiveStream();
        state.liveStream.active = true;
        state.liveStream.turnId = ev.turnId || null;
        state.liveStream.startedAt = Date.now();
        scheduleLiveStreamRender();
        scheduleReloadTranscript(sid);
      }
      return;
    }
    if (ev.type === "turn_started") {
      if (sid === state.activeSessionId) {
        state.transcript.isRunning = true;
        state.liveStream = createEmptyLiveStream();
        state.liveStream.active = true;
        state.liveStream.turnId = ev.turnId || null;
        state.liveStream.startedAt = Date.now();
        clearTimeout(liveThinkTransTimer);
        liveThinkTransTimer = null;
        liveThinkLastLen = 0;
        liveThinkTranslated = "";
        liveThinkShowOriginal = false;
        updateComposerButton();
        renderBlocks();
        scheduleLiveStreamRender();
      }
      void loadSessions();
      return;
    }
    if (ev.type === "queue_updated") {
      if (sid === state.activeSessionId) {
        if (Array.isArray(ev.queue)) {
          state.queuedPrompts = ev.queue;
          renderQueueBar();
        } else {
          void refreshQueue(sid);
        }
      }
      return;
    }
    if (ev.type === "todos_updated") {
      if (sid === state.activeSessionId) {
        if (Array.isArray(ev.todos)) {
          state.todos = ev.todos;
          renderTodoStrip();
          if (state.todoModalOpen) renderTodoModal();
        } else {
          void refreshTodos(sid);
        }
      }
      return;
    }
    if (ev.type === "turn_completed" || ev.type === "error") {
      if (sid === state.activeSessionId) {
        state.transcript.isRunning = false;
        state.liveStream.active = false;
        state.liveStream.settling = hasActiveLiveOutput();
        updateComposerButton();
        scheduleLiveStreamRender();
        scheduleReloadTranscript(sid);
        void loadDiff(true);
      }
      if (ev.type === "turn_completed" && ev.status !== "cancelled") {
        const sessObj = (state.sessions || []).find((s) => s.id === sid);
        const titleLabel = sessObj && sessObj.title ? sessObj.title : "当前会话";
        maybeFireBrowserNotification(
          "complete",
          "done:" + String(ev.turnId || sid || Date.now()),
          "任务已完成",
          titleLabel + " 已完成本轮回复",
          sid,
        );
      } else if (ev.type === "error") {
        maybeFireBrowserNotification(
          "error",
          "err:" + String(sid || "global") + ":" + String(ev.message || "").slice(0, 60),
          "任务执行异常",
          String(ev.message || "Agent 执行过程中出现错误"),
          sid,
        );
      }
      void loadSessions();
      void loadApprovals();
      return;
    }
    if (
      ev.type === "permission_request" ||
      ev.type === "permission_requested" ||
      ev.type === "ask_question" ||
      ev.type === "ask_requested" ||
      ev.type === "plan_updated"
    ) {
      if (ev.type === "permission_request" || ev.type === "permission_requested") {
        const req = ev.request || ev;
        const reqId = req.requestId || req.id || (sid + ":" + Date.now());
        maybeFireBrowserNotification(
          "approval",
          "perm:" + String(reqId),
          "新的权限审批请求",
          String(req.toolTitle || req.title || "需要你确认工具执行权限"),
          sid,
        );
      } else if (ev.type === "ask_question" || ev.type === "ask_requested") {
        const req = ev.request || ev;
        const reqId = req.requestId || req.id || (sid + ":" + Date.now());
        maybeFireBrowserNotification(
          "approval",
          "ask:" + String(reqId),
          "智能体等待你的回复",
          String(req.title || req.prompt || "有一条交互问题等待确认"),
          sid,
        );
      } else if (ev.type === "plan_updated") {
        void loadApprovals().then(() => {
          const pending = (state.approvals.plans || []).find((p) => p.status === "pending" && (!sid || p.sessionId === sid));
          if (pending) {
            maybeFireBrowserNotification(
              "approval",
              "plan:" + String(pending.id) + ":v" + String(pending.version || 1),
              "新的执行计划待审批",
              String(pending.title || "请审阅并批准执行计划"),
              pending.sessionId || sid,
            );
          }
        });
        if (sid === state.activeSessionId) {
          scheduleReloadTranscript(sid);
        }
        return;
      }
      void loadApprovals();
      if (sid === state.activeSessionId) {
        scheduleReloadTranscript(sid);
      }
      return;
    }
    if (ev.type === "computer_policy_changed") {
      if (ev.policy !== undefined) {
        state.computerPolicy = ev.policy || null;
      }
      if (ev.lastActionLabel !== undefined) {
        state.computerLastAction = ev.lastActionLabel ? String(ev.lastActionLabel) : null;
      }
      if (typeof ev.emergencyShortcut === "string") {
        state.computerEmergencyShortcut = ev.emergencyShortcut;
      }
      if (getActiveComputerGrant()) {
        state.computerGrantPrompt = null;
      }
      renderComputerUseBar();
      renderControlsStrip();
      return;
    }
    if (ev.type === "computer_grant_needed") {
      state.computerGrantPrompt = {
        sessionId: ev.sessionId !== undefined ? ev.sessionId : null,
        toolName: ev.toolName ? String(ev.toolName) : "",
        code: ev.code ? String(ev.code) : "",
        reason: ev.reason ? String(ev.reason) : "",
        timestamp: typeof ev.timestamp === "number" ? ev.timestamp : Date.now(),
      };
      renderComputerUseBar();
      maybeFireBrowserNotification(
        "approval",
        "cu:" + String(state.computerGrantPrompt.timestamp) + ":" + String(state.computerGrantPrompt.sessionId || "global"),
        "AI 请求电脑操控授权",
        state.computerGrantPrompt.reason || state.computerGrantPrompt.toolName || "请在控制条中确认是否授予临时租约",
        state.computerGrantPrompt.sessionId,
      );
      return;
    }
    if (ev.type === "sessions_updated") {
      void loadSessions();
      return;
    }
    if (sid && sid === state.activeSessionId) {
      scheduleReloadTranscript(sid);
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && state.authed) {
      if (!eventSource || eventSource.readyState !== EventSource.OPEN) {
        reconnectAttempt = 0;
        void connectEvents();
      }
      void syncAll();
    }
  });
  window.addEventListener("online", () => {
    if (state.authed) {
      reconnectAttempt = 0;
      void connectEvents();
    }
  });

  async function bootAuthed() {
    await loadStatus();
    state.authed = true;
    mountShell();
    renderComputerUseBar();
    await loadMeta();
    await syncAll();
    if (state.activeSessionId) {
      syncPromptBoxFromDraft(state.activeSessionId);
    }
    void connectEvents();
  }

  function extractAutoCode() {
    const hash = location.hash || "";
    const hashParams = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
    const fromHash = hashParams.get("code");
    if (fromHash) return fromHash;
    const queryParams = new URLSearchParams(location.search || "");
    return queryParams.get("code");
  }

  const autoCode = extractAutoCode();
  if (autoCode) {
    pairWithCode(autoCode, "").catch((e) => renderPair(e && e.message ? e.message : String(e)));
  } else {
    bootAuthed().catch(() => renderPair(""));
  }
})();
</script>
</body>
</html>`;
