import { memo, useDeferredValue } from "react";
import { MarkdownView } from "../../components/MarkdownView.tsx";

export const LiveStreamBubble = memo(function LiveStreamBubble({
  text,
  active,
}: {
  text: string;
  active: boolean;
}) {
  const deferredText = useDeferredValue(text);
  return (
    <div className="min-w-0 py-0.5">
      <MarkdownView text={deferredText} />
      {active ? (
        <div className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-brand-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent-brand)]">
          <span className="animate-agy-breathe h-1.5 w-1.5 rounded-full bg-[var(--accent-brand)]" />
          <span>正在输出…</span>
        </div>
      ) : null}
    </div>
  );
});
