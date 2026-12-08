import { ChevronDown } from "lucide-react";
import { type Ref, useCallback, useEffect, useId, useRef, useState } from "react";

export interface ThemedSelectOption {
  value: string;
  label: string;
}

export function ThemedSelect({
  ref,
  label,
  ariaLabel,
  value,
  options,
  onChange,
  disabled,
  compact,
  triggerClassName,
}: {
  ref?: Ref<HTMLButtonElement>;
  label?: string;
  ariaLabel?: string;
  value: string;
  options: ThemedSelectOption[];
  onChange: (next: string) => void;
  disabled?: boolean;
  compact?: boolean;
  triggerClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const listboxId = useId();
  const labelId = useId();

  const setTriggerRef = useCallback(
    (node: HTMLButtonElement | null) => {
      triggerRef.current = node;
      if (typeof ref === "function") {
        ref(node);
      } else if (ref) {
        ref.current = node;
      }
    },
    [ref],
  );

  useEffect(() => {
    if (optionRefs.current.length > options.length) {
      optionRefs.current.length = options.length;
    }
  }, [options.length]);

  const selectedIndex = options.findIndex((o) => o.value === value);
  const current = options[selectedIndex] ?? options[0];

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (rootRef.current?.contains(ev.target as Node)) return;
      setOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const targetIdx = activeIndex >= 0 ? activeIndex : selectedIndex >= 0 ? selectedIndex : 0;
    const el = optionRefs.current[targetIdx];
    el?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex, selectedIndex]);

  const openMenu = (initialIndex?: number) => {
    if (disabled || options.length === 0) return;
    const fallback = selectedIndex >= 0 ? selectedIndex : 0;
    setActiveIndex(initialIndex ?? fallback);
    setOpen(true);
  };

  const closeMenu = (restoreFocus = false) => {
    setOpen(false);
    setActiveIndex(-1);
    if (restoreFocus) {
      triggerRef.current?.focus();
    }
  };

  const commitIndex = (idx: number) => {
    const opt = options[idx];
    if (!opt) return;
    onChange(opt.value);
    closeMenu(true);
  };

  const handleKeyDown = (ev: React.KeyboardEvent) => {
    if (disabled || options.length === 0) return;

    if (ev.key === "Escape") {
      if (open) {
        ev.preventDefault();
        ev.stopPropagation();
        closeMenu(true);
      }
      return;
    }

    if (ev.key === "ArrowDown") {
      ev.preventDefault();
      if (!open) {
        openMenu(selectedIndex >= 0 ? selectedIndex : 0);
      } else {
        setActiveIndex((prev) => {
          const base = prev >= 0 ? prev : selectedIndex >= 0 ? selectedIndex : -1;
          return (base + 1) % options.length;
        });
      }
      return;
    }

    if (ev.key === "ArrowUp") {
      ev.preventDefault();
      if (!open) {
        openMenu(selectedIndex >= 0 ? selectedIndex : options.length - 1);
      } else {
        setActiveIndex((prev) => {
          const base = prev >= 0 ? prev : selectedIndex >= 0 ? selectedIndex : 0;
          return (base - 1 + options.length) % options.length;
        });
      }
      return;
    }

    if (ev.key === "Enter" || ev.key === " ") {
      if (open) {
        ev.preventDefault();
        const idx = activeIndex >= 0 ? activeIndex : selectedIndex >= 0 ? selectedIndex : 0;
        commitIndex(idx);
      } else if (ev.key === "Enter") {
        ev.preventDefault();
        openMenu();
      }
    }
  };

  const activeOptionId =
    open && activeIndex >= 0 && options[activeIndex]
      ? `${listboxId}-opt-${activeIndex}`
      : undefined;

  // Close when focus leaves the whole control (trigger + listbox). Attached to the interactive
  // trigger and listbox (not the wrapper) so focus moving between them keeps the menu open.
  const handleBlur = (e: React.FocusEvent) => {
    if (open && !rootRef.current?.contains(e.relatedTarget as Node | null)) {
      closeMenu(false);
    }
  };

  return (
    <div ref={rootRef} className="relative flex flex-col gap-1 text-xs">
      {label && (
        <span id={labelId} className="text-[11px] text-[var(--text-secondary)]">
          {label}
        </span>
      )}
      <button
        ref={setTriggerRef}
        type="button"
        role="combobox"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={activeOptionId}
        aria-labelledby={label ? labelId : undefined}
        aria-label={!label ? (ariaLabel ?? current?.label ?? "选择选项") : ariaLabel}
        onKeyDown={handleKeyDown}
        onBlur={handleBlur}
        onClick={() => (open ? closeMenu(false) : openMenu())}
        className={`flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-left text-xs text-[var(--text-primary)] outline-none hover:border-[var(--border-strong)] focus-visible:border-[var(--border-strong)] focus-visible:ring-2 focus-visible:ring-[var(--accent-neutral)]/25 disabled:opacity-50 ${
          compact ? "h-8 max-w-[200px] px-2.5" : "px-3 py-1.5"
        } ${triggerClassName ?? ""}`}
      >
        <span className="truncate">{current?.label ?? "—"}</span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
      </button>
      {open && (
        <div
          id={listboxId}
          role="listbox"
          onKeyDown={handleKeyDown}
          onBlur={handleBlur}
          aria-labelledby={label ? labelId : undefined}
          aria-label={!label ? (ariaLabel ?? "选项列表") : undefined}
          className="absolute top-full left-0 z-40 mt-1 max-h-56 min-w-full w-56 overflow-y-auto rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
        >
          {options.map((opt, idx) => {
            const isSelected = opt.value === value;
            const isActive = idx === activeIndex;
            return (
              <button
                key={opt.value}
                id={`${listboxId}-opt-${idx}`}
                ref={(el) => {
                  optionRefs.current[idx] = el;
                }}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={isSelected}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => commitIndex(idx)}
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                  isSelected
                    ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                    : isActive
                      ? "bg-[var(--bg-hover)] text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                <span className="truncate">{opt.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
