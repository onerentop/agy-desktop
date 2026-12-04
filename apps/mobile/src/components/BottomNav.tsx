import { FileDiff, MessageSquare, Server, ShieldCheck } from "lucide-react";
import type { MobileTabId } from "./TopBar.tsx";

interface BottomNavProps {
  activeTab: MobileTabId;
  pendingApprovalCount: number;
  dirtyFileCount: number;
  onSelectTab: (tab: MobileTabId) => void;
}

export function BottomNav({
  activeTab,
  pendingApprovalCount,
  dirtyFileCount,
  onSelectTab,
}: BottomNavProps) {
  const items: Array<{
    id: MobileTabId;
    label: string;
    icon: typeof MessageSquare;
    badge?: number;
    badgeTone?: "cobalt" | "subtle";
  }> = [
    { id: "chat", label: "对话", icon: MessageSquare },
    {
      id: "approvals",
      label: "审批",
      icon: ShieldCheck,
      badge: pendingApprovalCount,
      badgeTone: "cobalt",
    },
    {
      id: "diff",
      label: "Diff",
      icon: FileDiff,
      badge: dirtyFileCount,
      badgeTone: "subtle",
    },
    { id: "hosts", label: "主机", icon: Server },
  ];

  return (
    <nav aria-label="主导航" className="glass-nav hairline-t safe-pb safe-px shrink-0">
      <div className="grid h-[56px] grid-cols-4 items-stretch px-1.5">
        {items.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          const count = item.badge ?? 0;

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              aria-current={active ? "page" : undefined}
              className={`relative flex flex-col items-center justify-center gap-1 rounded-[10px] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent-brand)] enabled:active:scale-[0.96] ${
                active ? "text-[var(--accent-brand)]" : "text-[var(--text-muted)]"
              }`}
            >
              {active ? (
                <span
                  aria-hidden="true"
                  className="absolute top-0 h-[2.5px] w-7 rounded-full bg-[var(--accent-brand)]"
                />
              ) : null}

              <div className="relative flex items-center justify-center">
                <Icon
                  className={`h-[19px] w-[19px] ${active ? "stroke-[2.2]" : "stroke-[1.75]"}`}
                />
                {count > 0 ? (
                  <span
                    className={`absolute -top-1.5 flex h-[16px] min-w-[16px] items-center justify-center rounded-full px-1 text-[10px] font-bold leading-none ring-2 ring-[var(--bg-surface)] ${
                      count >= 10 ? "-right-3.5" : "-right-2.5"
                    } ${
                      item.badgeTone === "cobalt"
                        ? "bg-[var(--accent-brand)] text-white"
                        : "border border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-primary)]"
                    }`}
                  >
                    {count > 99 ? "99+" : count}
                  </span>
                ) : null}
              </div>

              <span
                className={`text-[10.5px] leading-none tracking-[0.01em] ${
                  active ? "font-semibold text-[var(--accent-brand)]" : "font-medium"
                }`}
              >
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
