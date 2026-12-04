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
