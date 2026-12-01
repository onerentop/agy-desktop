import { type RefObject, useEffect, useRef } from "react";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const nodes = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  return nodes.filter((el) => {
    if (el.getAttribute("aria-hidden") === "true") return false;
    if (el.tabIndex < 0) return false;
    return el.offsetParent !== null || el === document.activeElement;
  });
}

/**
 * Accessible modal focus-trap hook:
 * - Moves focus inside `containerRef` when `active` turns true
 * - Traps Tab / Shift+Tab cycling within the container
 * - Invokes `onEscape` on Escape key
 * - Restores focus to the previously focused element on close/unmount
 */
export function useFocusTrap(
  containerRef: RefObject<HTMLElement | null>,
  options: {
    active: boolean;
    onEscape?: () => void;
  },
): void {
  const { active, onEscape } = options;
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;

  useEffect(() => {
    if (!active) return;

    const prevFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const rafId = window.requestAnimationFrame(() => {
      const container = containerRef.current;
      if (!container) return;
      if (container.contains(document.activeElement)) return;
      const focusables = getFocusableElements(container);
      const target = focusables[0] ?? container;
      target.focus();
    });

    const onKeyDown = (ev: KeyboardEvent) => {
      const container = containerRef.current;
      if (!container) return;

      if (ev.key === "Escape") {
        if (ev.defaultPrevented) return;
        if (onEscapeRef.current) {
          ev.preventDefault();
          onEscapeRef.current();
        }
        return;
      }

      if (ev.key !== "Tab") return;

      const focusables = getFocusableElements(container);
      if (focusables.length === 0) {
        ev.preventDefault();
        container.focus();
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (!first || !last) return;

      const current = document.activeElement as HTMLElement | null;
      if (ev.shiftKey) {
        if (!current || current === first || !container.contains(current)) {
          ev.preventDefault();
          last.focus();
        }
      } else {
        if (!current || current === last || !container.contains(current)) {
          ev.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("keydown", onKeyDown);
      if (prevFocused && prevFocused.isConnected) {
        prevFocused.focus();
      }
    };
  }, [active, containerRef]);
}
