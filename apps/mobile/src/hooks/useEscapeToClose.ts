import { useEffect } from "react";

/**
 * Listens for the Escape key while a modal/sheet/drawer is open and triggers `onClose`.
 */
export function useEscapeToClose(open: boolean, onClose: () => void, enabled = true): void {
  useEffect(() => {
    if (!open || !enabled) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, enabled, onClose]);
}
