# Frontend & Electron Shell Code-Spec (`apps/desktop`)

## 1. Architecture & Sandbox Contract
- Renderer (`apps/desktop/src`, React 19 + Vite 8 + Tailwind CSS 4 + Zustand 5) runs with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`.
- All host, file, Git review, secret, and ACP operations go through typed `window.agyDesktop` (`AgyDesktopApi` in `@agy-desktop/shared`).

## 2. Electron Window & Native View Invariants
- **Frameless Chrome + Windows 11 Snap**: Windows/Linux use `titleBarStyle: "hidden"` + `titleBarOverlay: { height: 46, color, symbolColor }` and `Menu.setApplicationMenu(null)` (PI-Desktop ADR 0025). Never use `frame: false` with custom HTML window buttons unless native `WM_NCHITTEST` is implemented.
- **`WebContentsView` Visibility (`previewView.ts`)**: Electron's `WebContentsView` has **no `.setVisible()` method** and paints above DOM `z-index`. Always mount/unmount via `win.contentView.addChildView(view)` / `removeChildView(view)` and clamp `y >= 46` so it never overlaps `titleBarOverlay`. Unmount whenever `commandPaletteOpen` or any modal overlay is open.

## 3. UI & Interaction Contracts
- **Neutral Codex-aligned palette**: Dark canvas `#181818`, sidebar `#141414`, surface `#212121`; Light canvas `#FFFFFF`. Semantic colors reserved strictly for status indicators.
- **Desktop selection contract**: Global `user-select: none`; `.selectable-content`, `input`, `textarea`, `pre`, `code` enable `user-select: text`.
- **Work Panel**: Default closed (`Cmd/Ctrl+J` toggle), docked internally without resizing the native OS window.
- **Approvals**: Queued inline `PermissionCard` (no auto-timeout); background sessions show an amber indicator badge in the sidebar without stealing focus.

## 4. Quality Check Commands
```bash
pnpm typecheck
pnpm lint
pnpm --filter @agy-desktop/desktop test
pnpm --filter @agy-desktop/desktop build
```
