import { Image as ImageIcon, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  buildImageGenerationPrompt,
  IMAGE_ASPECT_RATIOS,
  IMAGE_REFERENCE_ROLES,
  IMAGE_STYLE_PRESETS,
  type ImageAspectRatio,
  type ImageReferenceRole,
  type ImageStylePreset,
} from "../../lib/imageControlUtils.ts";
import { useAppStore } from "../../stores/appStore.ts";

const STYLE_LABEL_KEYS: Record<ImageStylePreset, string> = {
  auto: "imgGenStyleAuto",
  photorealistic: "imgGenStylePhoto",
  "ui-design": "imgGenStyleUi",
  "minimal-illustration": "imgGenStyleMinimal",
  "3d-render": "imgGenStyle3d",
  "icon-logo": "imgGenStyleIcon",
};

const REF_ROLE_LABEL_KEYS: Record<ImageReferenceRole, string> = {
  edit: "imgGenRefEdit",
  style: "imgGenRefStyle",
  composition: "imgGenRefComp",
};

export function ImageGenPopover({
  open,
  disabled,
  initialPrompt,
  hasReferenceImages,
  onToggle,
  onClose,
  onSubmitPrompt,
  onFillPrompt,
}: {
  open: boolean;
  disabled?: boolean;
  initialPrompt?: string;
  hasReferenceImages: boolean;
  onToggle: () => void;
  onClose: () => void;
  onSubmitPrompt: (prompt: string) => void;
  onFillPrompt: (prompt: string) => void;
}) {
  const { t } = useTranslation();
  const locale = useAppStore((s) => s.config.locale);
  const [aspectRatio, setAspectRatio] = useState<ImageAspectRatio>("1:1");
  const [style, setStyle] = useState<ImageStylePreset>("auto");
  const [referenceRole, setReferenceRole] = useState<ImageReferenceRole>("edit");
  const [prompt, setPrompt] = useState("");
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const seed = (initialPrompt ?? "").trim();
    if (seed && !seed.startsWith("/")) {
      setPrompt((prev) => (prev.trim() ? prev : seed));
    }
    window.requestAnimationFrame(() => inputRef.current?.focus());
  }, [open, initialPrompt]);

  const buildStructured = (): string =>
    buildImageGenerationPrompt({
      prompt,
      aspectRatio,
      style,
      referenceRole,
      hasReferenceImages,
      locale,
    });

  const handleSubmit = () => {
    const built = buildStructured();
    if (!built) return;
    setPrompt("");
    onClose();
    onSubmitPrompt(built);
  };

  const handleFill = () => {
    const built = buildStructured();
    if (!built) return;
    setPrompt("");
    onClose();
    onFillPrompt(built);
  };

  return (
    <div className="relative shrink-0" data-composer-popover>
      <button
        type="button"
        disabled={disabled}
        onClick={onToggle}
        title={t("imgGenBtnTitle")}
        aria-label={t("imgGenBtnTitle")}
        className={`flex h-7 w-6 items-center justify-center rounded-md transition-colors disabled:opacity-40 ${
          open
            ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
            : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        }`}
      >
        <ImageIcon className="h-3.5 w-3.5" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={t("imgGenTitle")}
          className="absolute bottom-full left-0 z-40 mb-2 w-80 overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-3 shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
        >
          <div className="mb-2.5 flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
              <ImageIcon className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              <span>{t("imgGenTitle")}</span>
            </div>
            <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
              /image
            </span>
          </div>

          {/* Aspect Ratio */}
          <div className="mb-2.5">
            <div className="mb-1 text-[10.5px] font-medium text-[var(--text-muted)]">
              {t("imgGenAspectRatio")}
            </div>
            <div className="grid grid-cols-5 gap-1">
              {IMAGE_ASPECT_RATIOS.map((opt) => {
                const selected = aspectRatio === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setAspectRatio(opt.value)}
                    className={`flex flex-col items-center justify-center gap-1 rounded-lg border py-1.5 text-[10.5px] transition-colors ${
                      selected
                        ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                        : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <span
                      className="block rounded-[2px] border border-current opacity-75"
                      style={{ width: opt.boxW, height: opt.boxH }}
                    />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Style Preset */}
          <div className="mb-2.5">
            <div className="mb-1 text-[10.5px] font-medium text-[var(--text-muted)]">
              {t("imgGenStyle")}
            </div>
            <div className="flex flex-wrap gap-1">
              {IMAGE_STYLE_PRESETS.map((preset) => {
                const selected = style === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setStyle(preset)}
                    className={`rounded-md border px-2 py-1 text-[11px] transition-colors ${
                      selected
                        ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                        : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {t(STYLE_LABEL_KEYS[preset])}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Reference Image Usage (shown when images are attached in Composer) */}
          {hasReferenceImages && (
            <div className="mb-2.5">
              <div className="mb-1 text-[10.5px] font-medium text-[var(--text-muted)]">
                {t("imgGenRefRole")}
              </div>
              <div className="grid grid-cols-3 gap-1">
                {IMAGE_REFERENCE_ROLES.map((role) => {
                  const selected = referenceRole === role;
                  return (
                    <button
                      key={role}
                      type="button"
                      onClick={() => setReferenceRole(role)}
                      className={`rounded-md border px-2 py-1 text-[11px] transition-colors ${
                        selected
                          ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                          : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {t(REF_ROLE_LABEL_KEYS[role])}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Prompt */}
          <textarea
            ref={inputRef}
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSubmit();
              } else if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              }
            }}
            placeholder={t("imgGenPromptPlaceholder")}
            className="mb-2.5 w-full resize-none rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-2 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--border-strong)]"
          />

          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              disabled={!prompt.trim()}
              onClick={handleFill}
              className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
            >
              {t("imgGenFill")}
            </button>
            <button
              type="button"
              disabled={!prompt.trim()}
              onClick={handleSubmit}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-[11.5px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
            >
              <Sparkles className="h-3 w-3" />
              <span>{t("imgGenSubmit")}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
