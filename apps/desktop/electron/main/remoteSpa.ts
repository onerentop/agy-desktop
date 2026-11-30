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
  button:disabled { opacity: 0.42; cursor: not-allowed; box-shadow: none; transform: none; }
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
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .drawer-foot {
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
  .process-dot.thinking { border-color: #a78bfa; }
  .process-dot.read { border-color: #38bdf8; }
  .process-dot.edit { border-color: #fbbf24; }
  .process-dot.command { border-color: #10b981; }
  .process-dot.search { border-color: #818cf8; }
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
    border: 1px solid var(--border);
    border-left: 3.5px solid var(--warn);
    background: var(--surface);
    border-radius: 16px;
    padding: 13px 14px;
    display: flex;
    flex-direction: column;
    gap: 9px;
    box-shadow: var(--shadow-card);
    max-width: 760px;
    width: 100%;
    margin: 0 auto;
  }
  .approval-card.plan-card { border-left-color: var(--ok); }
  .approval-card.ask-card { border-left-color: var(--accent); }
  .approval-title {
    font-size: 13.5px;
    font-weight: 700;
    color: var(--fg);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .approval-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .approval-actions > button { flex: 1 1 auto; }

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
</style>
</head>
<body>
<div id="root"></div>
<script>
(() => {
  const root = document.getElementById("root");
  const THEME_KEY = "agy.lan.theme.v1";
  let currentTheme = "light";
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "dark" || saved === "light") currentTheme = saved;
  } catch {}

  function applyTheme(next) {
    currentTheme = next === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", currentTheme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", currentTheme === "dark" ? "#0f141c" : "#f6f7f9");
    try { localStorage.setItem(THEME_KEY, currentTheme); } catch {}
    const btn = document.getElementById("themeToggleBtn");
    if (btn) {
      btn.textContent = currentTheme === "dark" ? "☀" : "☾";
      btn.title = currentTheme === "dark" ? "切换晨雾瓷白" : "切换深夜模式";
    }
  }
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

  const state = {
    authed: false,
    memToken: "",
    deviceLabel: "",
    allowRemoteFullAccess: false,
    capabilities: {},
    projects: [],
    models: [],
    defaultModelId: null,
    defaultThoughtLevel: null,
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
    approvals: { permissions: [], asks: [], plans: [] },
    diff: { status: null, entries: [], projectPath: null, loading: false, error: null },
    quota: { data: null, loading: false, error: null, fetchedAt: null },
    quotaModalOpen: false,
    topologyModalOpen: false,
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
    planPermSelection: new Map(),
  };

  let eventSource = null;
  let connectSeq = 0;
  let reconnectAttempt = 0;
  let reconnectTimer = null;
  let reloadTimer = null;
  let rafStreamPending = false;
  let toastTimer = null;
  const thoughtTransCache = new Map();
  const thoughtTransInFlight = new Set();
  const thoughtShowOriginal = new Set();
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

  function renderSafeMarkdown(rawText) {
    const src = String(rawText || "")
      .replace(/\\r\\n?/g, "\\n")
      .replace(/<!--\\s*FOLLOW_UPS:[\\s\\S]*?-->/g, "")
      .replace(/\\u0000/g, "");
    if (!src) return "";
    const codeBlocks = [];
    const inlineCodes = [];
    let withPlaceholders = src.replace(/\`\`\`([a-zA-Z0-9_-]*)\\n([\\s\\S]*?)\`\`\`/g, (_, lang, code) => {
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
    const res = await fetch(path, Object.assign({}, opts, {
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
    // Strip pairing code from address bar immediately before network roundtrip
    if (location.hash || location.search) {
      history.replaceState({}, "", "/");
    }
    const res = await fetch("/api/pair", {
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
      await fetch("/api/status", { credentials: "same-origin" }).then((r) => {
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
              <button id="quotaToggleBtn" class="compact quota-pill" aria-label="查看模型额度" title="查看模型剩余额度"><span>◔</span><span id="quotaPillText">额度</span></button>
              <button id="themeToggleBtn" class="icon-pill" aria-label="切换深浅主题">\${currentTheme === "dark" ? "☀" : "☾"}</button>
              <button id="diffToggleBtn" class="compact"><span>Diff</span><span id="diffBadge" class="badge muted hidden">0</span></button>
              <button id="topNewBtn" class="icon-pill" aria-label="新建会话" style="color:var(--fg);font-weight:700;font-size:18px">+</button>
            </div>
          </header>

          <div id="controlsStrip" class="controls-strip hidden"></div>
          <div id="globalBanner" class="global-banner hidden"></div>
          <div id="topologyBanner" class="topo-banner hidden"></div>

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
            <div class="composer">
              <textarea id="promptBox" rows="1" placeholder="输入指令发送到当前会话…"></textarea>
              <button id="sendOrCancelBtn" class="primary composer-send">发送</button>
            </div>
          </div>
        </div>
      </div>
      <div id="modalHost"></div>
    \`;

    document.getElementById("menuBtn").onclick = () => toggleDrawer(true);
    document.getElementById("drawerBackdrop").onclick = () => toggleDrawer(false);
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
      promptBox.style.height = "auto";
      promptBox.style.height = Math.min(130, Math.max(44, promptBox.scrollHeight)) + "px";
    });
    promptBox.addEventListener("keydown", (ev) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key === "Enter" && !state.transcript.isRunning) {
        ev.preventDefault();
        void handleComposerAction();
      }
    });
    document.getElementById("sendOrCancelBtn").onclick = () => void handleComposerAction();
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
    if (!btn) return;
    if (state.transcript.isRunning) {
      btn.className = "danger composer-send";
      btn.textContent = "停止";
    } else {
      btn.className = "primary composer-send";
      btn.textContent = "发送";
    }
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

  function renderControlsStrip() {
    const strip = document.getElementById("controlsStrip");
    if (!strip) return;
    const sess = state.transcript.session || state.sessions.find((s) => s.id === state.activeSessionId);
    if (!state.controlsOpen || !sess) {
      strip.classList.add("hidden");
      return;
    }
    strip.classList.remove("hidden");
    const activeModel = state.models.find((m) => m.id === (sess.modelId || state.defaultModelId)) || state.models[0];
    const thoughtLevels = (activeModel && activeModel.thoughtLevels) || [];
    const fullDisabled = !state.allowRemoteFullAccess && sess.permissionMode !== "full-access";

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
            \${state.models.map((m) => \`<option value="\${escapeHtml(m.id)}" \${sess.modelId === m.id ? "selected" : ""}>\${escapeHtml(m.name)}</option>\`).join("")}
          </select>
        </label>
        \${thoughtLevels.length > 0 ? \`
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
    if (modelSel) modelSel.onchange = () => void patchActiveSession({ modelId: modelSel.value || null });
    const thoughtSel = document.getElementById("ctrlThoughtSelect");
    if (thoughtSel) thoughtSel.onchange = () => void patchActiveSession({ thoughtLevel: thoughtSel.value || null });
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
    state.quotaModalOpen = false;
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
        '<div class="topo-modal-card" data-testid="lan-session-forest-modal">' +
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
        return (
          '<div class="process-step">' +
            '<span class="process-dot"></span>' +
            '<div class="process-step-row"><span style="color:var(--muted)">' + escapeHtml((e.kind === "permission" ? "权限确认：" : "交互确认：") + e.title) + '</span></div>' +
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
        collapsedSubagentHtml +
        railHtml +
      '</div>'
    );
  }

  function bindProcessInteractions(container, rerender) {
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

    const parts = [];
    let i = 0;
    while (i < blocks.length) {
      const b = blocks[i];
      if (!b) break;
      if (isProcBlock(b)) {
        const tid = b.turnId || null;
        const group = [];
        while (i < blocks.length && blocks[i] && isProcBlock(blocks[i]) && (blocks[i].turnId || null) === tid) {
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
        if (!text) continue;
        if (b.role === "user") {
          const steerTag = payload.steered ? '<span class="steered-badge">引导</span>' : "";
          parts.push('<div class="msg user">' + steerTag + escapeHtml(text) + '</div>');
        } else {
          parts.push('<div class="msg ' + escapeHtml(b.role) + '"><div class="msg-body">' + renderSafeMarkdown(text) + '</div></div>');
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
      return;
    }
    const parts = [];
    const activeTid = resolveActiveTurnId();
    const liveTimeline = state.liveStream.timeline && state.liveStream.timeline.length > 0
      ? state.liveStream.timeline
      : [
          ...(state.liveStream.thinking ? [{ kind: "thinking", id: "live-think-0", text: state.liveStream.thinking }] : []),
          ...Array.from(state.liveStream.toolCalls.values()).map((t) => ({ kind: "tool", id: "live-tool-" + t.toolCallId, tool: t })),
        ];
    const mergedEntries = mergePersistedAndLiveEntries(state.transcript.blocks || [], activeTid, liveTimeline, !state.liveStream.active);
    if (mergedEntries.length > 0) {
      const elapsed = state.liveStream.startedAt ? Math.max(0, Date.now() - state.liveStream.startedAt) : 0;
      parts.push(renderProcessDisclosureHtml({
        key: "live-proc-" + (activeTid || "current"),
        entries: mergedEntries,
        isRunning: state.liveStream.active,
        hasAnswerText: Boolean(state.liveStream.text) && !state.liveStream.settling,
        durationMs: elapsed,
        isLiveSlot: true,
      }));
    }
    if (state.liveStream.text) {
      parts.push('<div class="msg assistant live"><div class="msg-body">' + renderSafeMarkdown(state.liveStream.text) + '</div></div>');
    } else if (state.liveStream.active && mergedEntries.length === 0) {
      parts.push('<div class="msg system"><span class="dot ok pulse"></span> Agent 正在响应…</div>');
    }
    slot.innerHTML = parts.join("");
    bindProcessInteractions(slot, () => renderLiveStream());
    bindCopyButtons(slot);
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
      const rawPreview = p.rawInput && Object.keys(p.rawInput).length > 0
        ? '<details class="fold-card"><summary><span>查看工具参数</span></summary><div class="fold-body">' + escapeHtml(JSON.stringify(p.rawInput, null, 2).slice(0, 1500)) + '</div></details>'
        : "";
      return \`
        <div class="approval-card">
          <div class="approval-title">
            <span>🔐 权限审批：\${escapeHtml(p.toolTitle)}</span>
            <span class="badge muted">\${escapeHtml(p.toolKind)}</span>
          </div>
          \${p.reason ? '<div style="font-size:12.5px;color:var(--muted)">' + escapeHtml(p.reason) + '</div>' : ""}
          \${rawPreview}
          <div class="approval-actions">
            <button type="button" class="primary" data-perm="\${escapeHtml(p.requestId)}" data-dec="allow_once" data-optid="\${escapeHtml(allowOnceOpt)}">允许一次</button>
            <button type="button" data-perm="\${escapeHtml(p.requestId)}" data-dec="allow_session" data-optid="\${escapeHtml(allowAlwaysOpt)}">本会话允许</button>
            <button type="button" class="danger" data-perm="\${escapeHtml(p.requestId)}" data-dec="deny" data-optid="\${escapeHtml(denyOpt)}">拒绝</button>
          </div>
        </div>
      \`;
    }).join("");

    const plansHtml = plans.map((pl) => {
      const selectedMode = state.planPermSelection.get(pl.id) || "accept-edits";
      return \`
        <div class="approval-card plan-card">
          <div class="approval-title">
            <span>📋 计划审批：\${escapeHtml(pl.title)}</span>
            <span class="badge">v\${escapeHtml(pl.version)}</span>
          </div>
          <details class="fold-card" open>
            <summary><span>展开 / 收起执行计划</span></summary>
            <div class="fold-body" style="font-family:inherit;white-space:normal"><div class="msg-body">\${renderSafeMarkdown(pl.planMarkdown)}</div></div>
          </details>
          <div class="field-label">
            <span>批准后执行权限</span>
            <select data-plan-perm="\${escapeHtml(pl.id)}">
              <option value="ask" \${selectedMode === "ask" ? "selected" : ""}>Ask (逐次确认)</option>
              <option value="accept-edits" \${selectedMode === "accept-edits" ? "selected" : ""}>Accept Edits (推荐)</option>
              <option value="auto" \${selectedMode === "auto" ? "selected" : ""}>Auto</option>
              <option value="full-access" \${selectedMode === "full-access" ? "selected" : ""} \${!state.allowRemoteFullAccess ? "disabled" : ""}>Full Access\${!state.allowRemoteFullAccess ? " (受保护)" : ""}</option>
            </select>
          </div>
          <div class="approval-actions">
            <button type="button" class="primary" data-plan-resolve="\${escapeHtml(pl.id)}" data-plan-dec="approved">批准并执行</button>
            <button type="button" class="danger" data-plan-resolve="\${escapeHtml(pl.id)}" data-plan-dec="rejected">拒绝计划</button>
          </div>
        </div>
      \`;
    }).join("");

    const asksHtml = asks.map((a) => {
      const multi = Boolean(a.multiSelect);
      const selectedSet = state.askMultiSelected.get(a.requestId) || new Set();
      return \`
        <div class="approval-card ask-card">
          <div class="approval-title">
            <span>💬 \${escapeHtml(a.title || "智能体提问")}</span>
            \${multi ? '<span class="badge muted">多选</span>' : ""}
          </div>
          \${a.prompt ? '<div style="font-size:13px;color:var(--fg);white-space:pre-wrap">' + escapeHtml(a.prompt) + '</div>' : ""}
          \${(a.options || []).length > 0 ? \`
            <div class="approval-actions">
              \${a.options.map((opt) => {
                const oid = opt.optionId || opt.id || "";
                const isSel = selectedSet.has(oid);
                return \`<button type="button" class="\${isSel ? "primary" : ""}" data-ask="\${escapeHtml(a.requestId)}" data-ask-multi="\${multi ? "1" : "0"}" data-opt="\${escapeHtml(oid)}">\${escapeHtml(opt.label)}</button>\`;
              }).join("")}
            </div>
          \` : ""}
          \${multi && (a.options || []).length > 0 ? \`
            <button type="button" class="primary" data-ask-multi-submit="\${escapeHtml(a.requestId)}">提交已选选项</button>
          \` : ""}
          <div class="approval-actions">
            <input data-ask-input="\${escapeHtml(a.requestId)}" placeholder="输入自定义回复…" style="flex:1;min-width:140px" />
            <button type="button" class="primary" data-ask-custom="\${escapeHtml(a.requestId)}" style="flex:0 0 auto">提交</button>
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
    if (!chat || !diff || !btn) return;
    const isDiff = state.view === "diff";
    chat.classList.toggle("hidden", isDiff);
    diff.classList.toggle("hidden", !isDiff);
    btn.classList.toggle("primary", isDiff);
    renderTopologyBanner();
    if (isDiff) renderDiffView();
  }

  function renderDiffLines(diffText) {
    const lines = String(diffText || "").split("\\n");
    return lines.map((line) => {
      let cls = "diff-line";
      if (line.startsWith("+") && !line.startsWith("+++")) cls += " add";
      else if (line.startsWith("-") && !line.startsWith("---")) cls += " del";
      else if (line.startsWith("@@")) cls += " hunk";
      return '<div class="' + cls + '">' + escapeHtml(line) + '</div>';
    }).join("");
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
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">\${escapeHtml(entry.relPath)}</span>
              <span class="diff-tag \${escapeHtml(entry.status)}">\${escapeHtml(entry.status)}</span>
            </div>
            \${open ? '<div class="diff-code">' + renderDiffLines(entry.diff) + '</div>' : ""}
          </div>
        \`;
      }).join("");
    }

    el.innerHTML = \`
      <div class="diff-header">
        <div class="diff-header-row">
          <span class="badge muted" style="font-family:ui-monospace,monospace;padding:4px 10px;height:auto">🌿 \${escapeHtml(st && st.branch ? st.branch : "未绑定分支")}</span>
          <div style="display:flex;gap:6px">
            <button type="button" id="diffRefreshBtn" class="compact">刷新</button>
            <button type="button" id="diffCloseBtn" class="compact primary">返回对话</button>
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

    document.getElementById("diffRefreshBtn").onclick = () => void loadDiff();
    document.getElementById("diffCloseBtn").onclick = () => {
      state.view = "chat";
      renderViewVisibility();
    };
    el.querySelectorAll("[data-diff-file]").forEach((head) => {
      head.onclick = () => {
        const rel = head.getAttribute("data-diff-file");
        if (state.expandedDiffFiles.has(rel)) state.expandedDiffFiles.delete(rel);
        else state.expandedDiffFiles.add(rel);
        renderDiffView();
      };
    });
  }

  function openNewSessionModal() {
    const host = document.getElementById("modalHost");
    if (!host) return;
    host.innerHTML = \`
      <div class="modal-backdrop" id="newSessBackdrop">
        <div class="modal-card">
          <h2>新建远程会话</h2>
          <label class="field-label">
            <span>所属项目</span>
            <select id="newSessProject">
              <option value="">通用会话（无项目目录）</option>
              \${state.projects.map((p) => \`<option value="\${escapeHtml(p.id)}">\${escapeHtml(p.name)}</option>\`).join("")}
            </select>
          </label>
          <label class="field-label">
            <span>会话标题（可选）</span>
            <input id="newSessTitle" placeholder="例如：排查线上支付回调" />
          </label>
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
    const close = () => { host.innerHTML = ""; };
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
        const created = await api("/api/sessions", {
          method: "POST",
          body: JSON.stringify({ projectId, title, mode, permissionMode }),
        });
        close();
        state.sessions = [created, ...state.sessions.filter((s) => s.id !== created.id)];
        state.view = "chat";
        renderViewVisibility();
        await selectSession(created.id);
        showToast("已创建新会话");
      } catch (err) {
        showToast(err && err.message ? err.message : String(err));
        btn.disabled = false;
      }
    };
  }

  async function handleComposerAction() {
    const targetSid = state.activeSessionId;
    if (!targetSid) {
      showToast("请先选择或新建一个会话");
      return;
    }
    if (state.transcript.isRunning) {
      try {
        await api("/api/sessions/" + encodeURIComponent(targetSid) + "/cancel", { method: "POST" });
        showToast("已发送停止信号");
      } catch (err) {
        showToast(err && err.message ? err.message : String(err));
      }
      return;
    }
    const box = document.getElementById("promptBox");
    const text = (box.value || "").trim();
    if (!text) return;
    const btn = document.getElementById("sendOrCancelBtn");
    btn.disabled = true;
    try {
      await api("/api/sessions/" + encodeURIComponent(targetSid) + "/prompt", {
        method: "POST",
        body: JSON.stringify({ text }),
      });
      box.value = "";
      box.style.height = "44px";
      state.autoScroll = true;
      if (state.activeSessionId === targetSid) {
        await loadTranscript(targetSid);
      }
    } catch (err) {
      showToast(err && err.message ? err.message : String(err));
    } finally {
      btn.disabled = false;
    }
  }

  async function loadStatus() {
    const st = await api("/api/status");
    state.deviceLabel = st.label || "";
    state.allowRemoteFullAccess = Boolean(st.allowRemoteFullAccess);
    state.capabilities = st.capabilities || {};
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
    state.activeSessionId = sid;
    state.topologyModalOpen = false;
    state.liveStream = createEmptyLiveStream();
    clearTimeout(liveThinkTransTimer);
    liveThinkTransTimer = null;
    liveThinkLastLen = 0;
    liveThinkTranslated = "";
    liveThinkShowOriginal = false;
    state.autoScroll = true;
    state.diff = { status: null, entries: [], projectPath: null, loading: false, error: null };
    renderDrawer();
    renderTopologyBanner();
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
    if (!state.transcript.isRunning || state.liveStream.settling) {
      state.liveStream = createEmptyLiveStream();
    }
    renderHeaderAndControls();
    renderTopologyBanner();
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
    if (!Number.isFinite(ts)) return "";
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
    state.topologyModalOpen = false;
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
      const tier = data.tierName || data.profileName || "AGY 账户";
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
          '<div style="padding:9px 11px;border-radius:12px;border:1px solid var(--warn-border);background:var(--warn-soft);color:var(--warn-fg);font-size:12px">⚠ 限流预警：' +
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
          summaryParts.push(
            '<div class="quota-group-card">' +
              '<div style="font-size:11px;font-weight:700;color:var(--muted);letter-spacing:0.02em">' + escapeHtml(g.name || "官方配额组") + '</div>' +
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
        '<div class="modal-card" style="max-height:80vh;overflow-y:auto">' +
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

    const es = new EventSource("/api/events?ticket=" + encodeURIComponent(ticket));
    eventSource = es;
    es.onopen = () => {
      if (eventSource !== es) return;
      const wasReconnect = reconnectAttempt > 0;
      reconnectAttempt = 0;
      state.connState = "live";
      updateConnIndicator();
      if (wasReconnect) void syncAll();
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
      void loadSessions();
      void loadApprovals();
      return;
    }
    if (ev.type === "permission_request" || ev.type === "ask_question" || ev.type === "plan_updated") {
      void loadApprovals();
      if (sid === state.activeSessionId) {
        scheduleReloadTranscript(sid);
      }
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
    await loadMeta();
    await syncAll();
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
