import type { AgyDesktopApi } from "@agy-desktop/shared";

declare global {
  interface Window {
    agyDesktop: AgyDesktopApi;
  }
}
