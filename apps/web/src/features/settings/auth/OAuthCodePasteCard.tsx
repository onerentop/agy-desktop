import { ClipboardPaste, ExternalLink, KeyRound } from "lucide-react";
import type { RefObject } from "react";
import { useTranslation } from "react-i18next";

export function OAuthCodePasteCard({
  oauthUrl,
  oauthCode,
  authBusy,
  cardRef,
  inputRef,
  onChangeCode,
  onCancel,
  onPasteAndSubmit,
  onSubmit,
}: {
  oauthUrl: string;
  oauthCode: string;
  authBusy: boolean;
  cardRef: RefObject<HTMLElement | null>;
  inputRef: RefObject<HTMLInputElement | null>;
  onChangeCode: (value: string) => void;
  onCancel: () => Promise<void>;
  onPasteAndSubmit: () => Promise<void>;
  onSubmit: (overrideCode?: string) => Promise<void>;
}) {
  const { t } = useTranslation();

  return (
    <section
      ref={cardRef}
      className="rounded-xl border-2 border-[var(--status-warning)]/70 bg-[var(--status-warning)]/10 p-4 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
          <KeyRound className="h-4 w-4 text-[var(--status-warning)]" />
          <span>{t("oauthStepTitle")}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void window.agyDesktop.preview.openExternal(oauthUrl)}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <ExternalLink className="h-3 w-3" />
            <span>{t("oauthReopenBrowserBtn")}</span>
          </button>
          <button
            type="button"
            disabled={authBusy}
            onClick={() => void onCancel()}
            className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            {t("oauthCancelLogin")}
          </button>
        </div>
      </div>
      <p className="mt-1.5 text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
        {t("oauthPasteHint")}
      </p>
      <div className="mt-2.5 flex flex-wrap gap-2">
        <input
          ref={inputRef}
          type="text"
          value={oauthCode}
          onChange={(e) => onChangeCode(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && oauthCode.trim() && !authBusy) {
              e.preventDefault();
              void onSubmit();
            }
          }}
          placeholder={t("oauthCodePlaceholder")}
          className="min-w-[220px] flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--status-warning)]"
        />
        <button
          type="button"
          disabled={authBusy}
          onClick={() => void onPasteAndSubmit()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
        >
          <ClipboardPaste className="h-3.5 w-3.5" />
          <span>{t("oauthPasteAndSubmitBtn")}</span>
        </button>
        <button
          type="button"
          disabled={authBusy || !oauthCode.trim()}
          onClick={() => void onSubmit()}
          className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
        >
          {t("submitCode")}
        </button>
      </div>
    </section>
  );
}
