import type { PreviewBounds, PreviewState } from "@agy-desktop/shared";
import { type BrowserWindow, shell, WebContentsView } from "electron";

const TITLEBAR_HEIGHT = 46;

function sanitizePreviewUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "about:blank";
  const withScheme =
    /^https?:\/\//i.test(trimmed) || trimmed === "about:blank"
      ? trimmed
      : trimmed.startsWith("localhost") || trimmed.startsWith("127.0.0.1")
        ? `http://${trimmed}`
        : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (
      parsed.protocol === "http:" ||
      parsed.protocol === "https:" ||
      parsed.href === "about:blank"
    ) {
      return parsed.href;
    }
  } catch {
    // ignore invalid URL
  }
  return "about:blank";
}

/**
 * Manages the guest WebContentsView for the right-side Preview Tab.
 * Electron's WebContentsView has no `.setVisible()` method and paints in a native layer above DOM
 * z-index, so we mount/unmount it via `addChildView` / `removeChildView` and strictly clamp `y >= 46`
 * to protect the frameless `titleBarOverlay` region.
 */
export class PreviewViewManager {
  private view: WebContentsView | null = null;
  private attached = false;
  private currentUrl = "about:blank";
  private readonly getWindow: () => BrowserWindow | null;
  private readonly onState: (state: PreviewState) => void;

  constructor(getWindow: () => BrowserWindow | null, onState: (state: PreviewState) => void) {
    this.getWindow = getWindow;
    this.onState = onState;
  }

  private ensureView(): WebContentsView {
    if (this.view) return this.view;

    const view = new WebContentsView({
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    view.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) {
        void shell.openExternal(url);
      }
      return { action: "deny" };
    });

    const emitState = () => {
      this.onState(this.getState());
    };

    view.webContents.on("did-start-loading", emitState);
    view.webContents.on("did-stop-loading", emitState);
    view.webContents.on("did-navigate", (_ev, url) => {
      this.currentUrl = url;
      emitState();
    });
    view.webContents.on("did-navigate-in-page", (_ev, url) => {
      this.currentUrl = url;
      emitState();
    });
    view.webContents.on("page-title-updated", emitState);

    this.view = view;
    return view;
  }

  getState(): PreviewState {
    if (!this.view) {
      return {
        url: this.currentUrl,
        title: "Preview",
        canGoBack: false,
        canGoForward: false,
        isLoading: false,
      };
    }
    const wc = this.view.webContents;
    return {
      url: wc.getURL() || this.currentUrl,
      title: wc.getTitle() || "Preview",
      canGoBack: wc.navigationHistory.canGoBack(),
      canGoForward: wc.navigationHistory.canGoForward(),
      isLoading: wc.isLoading(),
    };
  }

  private clampBounds(bounds: PreviewBounds): PreviewBounds {
    const x = Math.max(0, Math.round(bounds.x));
    const y = Math.max(TITLEBAR_HEIGHT, Math.round(bounds.y));
    const width = Math.max(0, Math.round(bounds.width));
    const height = Math.max(0, Math.round(bounds.height));
    return { x, y, width, height };
  }

  async mount(bounds: PreviewBounds, initialUrl?: string): Promise<PreviewState> {
    const win = this.getWindow();
    if (!win) return this.getState();

    const view = this.ensureView();
    if (!this.attached) {
      win.contentView.addChildView(view);
      this.attached = true;
    }
    view.setBounds(this.clampBounds(bounds));

    if (initialUrl?.trim()) {
      const target = sanitizePreviewUrl(initialUrl);
      if (target !== this.currentUrl) {
        this.currentUrl = target;
        await view.webContents.loadURL(target).catch(() => {});
      }
    }

    return this.getState();
  }

  unmount(): void {
    const win = this.getWindow();
    if (win && this.view && this.attached) {
      try {
        win.contentView.removeChildView(this.view);
      } catch {
        // ignore
      }
      this.attached = false;
    }
  }

  setBounds(bounds: PreviewBounds): void {
    if (!this.view || !this.attached) return;
    this.view.setBounds(this.clampBounds(bounds));
  }

  async navigate(url: string): Promise<PreviewState> {
    const view = this.ensureView();
    const target = sanitizePreviewUrl(url);
    this.currentUrl = target;
    await view.webContents.loadURL(target).catch(() => {});
    return this.getState();
  }

  goBack(): void {
    if (this.view?.webContents.navigationHistory.canGoBack()) {
      this.view.webContents.navigationHistory.goBack();
    }
  }

  goForward(): void {
    if (this.view?.webContents.navigationHistory.canGoForward()) {
      this.view.webContents.navigationHistory.goForward();
    }
  }

  reload(): void {
    this.view?.webContents.reload();
  }

  destroy(): void {
    this.unmount();
    if (this.view) {
      try {
        this.view.webContents.close();
      } catch {
        // ignore
      }
      this.view = null;
    }
  }
}
