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
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" />
  <meta name="theme-color" content="#0f172a" />
  <link rel="manifest" href="/manifest.webmanifest" />
  <link rel="icon" href="/icon.svg" type="image/svg+xml" />
  <title>AGY Desktop Remote Control Plane</title>
  <style>
    :root { color-scheme: dark light; font-family: system-ui, -apple-system, sans-serif; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px; background: #0f172a; color: #e2e8f0; }
    main { max-width: 560px; width: 100%; padding: 24px; border-radius: 16px; background: #1e293b; border: 1px solid #334155; }
    h1 { margin: 0 0 10px; font-size: 20px; }
    p { margin: 8px 0; line-height: 1.6; color: #cbd5e1; font-size: 14px; }
    code { padding: 2px 6px; border-radius: 6px; background: #0f172a; color: #93c5fd; font-family: ui-monospace, SFMono-Regular, monospace; }
    ul { margin: 12px 0 0; padding-left: 20px; color: #cbd5e1; font-size: 13px; line-height: 1.7; }
    a { color: #60a5fa; text-decoration: none; }
    a:hover { text-decoration: underline; }
  </style>
</head>
<body>
  <main>
    <h1>AGY Desktop Control Plane</h1>
    <p>Mobile Web 客户端尚未构建。请在仓库根目录执行以下命令生成前端产物后刷新：</p>
    <p><code>pnpm --filter @agy-desktop/mobile build</code></p>
    <ul>
      <li>Desktop Thin Client：<a href="/desktop/">/desktop/</a></li>
      <li>配对认证端点：<code>POST /api/pair</code> · 状态：<code>GET /api/status</code></li>
      <li>统一控制面 RPC：<code>POST /api/rpc</code> · 方法列表：<code>GET /api/rpc/methods</code></li>
      <li>实时事件流：<code>POST /api/events/ticket</code> → <code>GET /api/events</code></li>
    </ul>
  </main>
</body>
</html>`;
