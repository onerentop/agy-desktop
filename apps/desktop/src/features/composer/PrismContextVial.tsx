import { useId } from "react";

interface PrismContextVialProps {
  /** 0..100 liquid fill level (remaining % by default, or used % when flipped) */
  fillPct: number;
  /** Remaining context percentage (0..100) used for alert color transitions */
  remainPct: number;
  /** Whether the active session is currently streaming/running */
  isRunning: boolean;
  /** Compact percentage text shown beside the vial */
  label: string;
  /** Whether to show compact-suggestion indicator dot */
  shouldSuggestCompact: boolean;
  compactHintTitle: string;
  /** Optional live throughput string */
  liveSpeedText: string | null;
  title: string;
  onClick: () => void;
}

export function PrismContextVial({
  fillPct,
  remainPct,
  isRunning,
  label,
  shouldSuggestCompact,
  compactHintTitle,
  liveSpeedText,
  title,
  onClick,
}: PrismContextVialProps) {
  const uid = useId().replace(/:/g, "");
  const clipId = `prism-vial-clip-${uid}`;
  const gradId = `prism-vial-grad-${uid}`;

  const clampedFill = Math.max(4, Math.min(100, Number.isFinite(fillPct) ? fillPct : 0));
  // Interior vial chamber spans y=5..21 (16px height)
  const liquidTopY = 21 - (clampedFill / 100) * 15.5;

  const [stopTop, stopBottom] =
    remainPct <= 10
      ? ["var(--status-error)", "var(--status-error)"]
      : remainPct <= 25
        ? ["var(--status-warning)", "var(--status-warning)"]
        : ["var(--prism-2)", "var(--prism-1)"];

  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      data-running={isRunning ? "true" : "false"}
      className="prism-vial-btn prism-spring-btn inline-flex h-7 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-2 text-[11px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
    >
      <svg
        className="h-4.5 w-3.5 shrink-0"
        viewBox="0 0 18 24"
        aria-hidden="true"
        style={{ filter: "drop-shadow(0 0 4px var(--prism-glow))" }}
      >
        <defs>
          <clipPath id={clipId}>
            <rect x="3" y="4.5" width="12" height="17" rx="5" />
          </clipPath>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={stopTop} />
            <stop offset="100%" stopColor={stopBottom} />
          </linearGradient>
        </defs>

        {/* Borosilicate chamber subtle backdrop */}
        <rect x="3" y="4.5" width="12" height="17" rx="5" fill="currentColor" fillOpacity="0.06" />

        {/* Animated liquid body */}
        <g clipPath={`url(#${clipId})`}>
          <g
            className="prism-vial-wave"
            style={{ transform: `translateY(${liquidTopY.toFixed(1)}px)` }}
          >
            <path
              className="prism-vial-wave-active"
              d="M-2 1.5 Q3 -0.8 8 1.5 T18 1.5 T28 1.5 L28 24 L-2 24 Z"
              fill={`url(#${gradId})`}
              fillOpacity="0.92"
            />
          </g>
        </g>

        {/* Vial glass outline + neck */}
        <rect
          x="3"
          y="4.5"
          width="12"
          height="17"
          rx="5"
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.48"
          strokeWidth="1.25"
        />
        <rect
          x="6"
          y="2"
          width="6"
          height="2.5"
          rx="1"
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.48"
          strokeWidth="1.1"
        />
        {/* Borosilicate specular rim highlight */}
        <line
          x1="5.6"
          y1="7.2"
          x2="5.6"
          y2="17.2"
          stroke="currentColor"
          strokeOpacity="0.45"
          strokeWidth="1.15"
          strokeLinecap="round"
        />
      </svg>

      <span className="font-mono">{label}</span>

      {shouldSuggestCompact && (
        <span
          title={compactHintTitle}
          className="h-1.5 w-1.5 rounded-full bg-[var(--status-warning)]"
        />
      )}

      {liveSpeedText && (
        <span className="border-l border-[var(--border-subtle)] pl-1.5 font-mono text-[10.5px] text-[var(--status-running)]">
          {liveSpeedText}
        </span>
      )}
    </button>
  );
}
