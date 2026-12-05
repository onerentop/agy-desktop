import {
  Download,
  ExternalLink,
  Eye,
  FileCode2,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Presentation,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../stores/appStore.ts";

export interface FileAttachmentMeta {
  name?: string;
  type?: string;
  path?: string;
  mimeType?: string;
}

export type DocumentVisualKind = "excel" | "word" | "pdf" | "ppt" | "code" | "file";

const WINDOWS_DRIVE_PATH_RE = /^[a-zA-Z]:[\\/]/;

const PREVIEWABLE_DOC_EXTS = new Set([
  ".xlsx",
  ".csv",
  ".tsv",
  ".docx",
  ".pptx",
  ".pdf",
  ".html",
  ".htm",
]);

const OFFICE_CARD_EXTS = new Set([
  ".xlsx",
  ".xls",
  ".csv",
  ".tsv",
  ".docx",
  ".doc",
  ".pptx",
  ".ppt",
  ".pdf",
]);

const SYSTEM_OPENABLE_EXTS = new Set([
  ".xlsx",
  ".xls",
  ".csv",
  ".tsv",
  ".docx",
  ".doc",
  ".pptx",
  ".ppt",
  ".pdf",
  ".txt",
  ".md",
  ".rtf",
]);

const CODE_EXTS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".json",
  ".py",
  ".rs",
  ".go",
  ".java",
  ".c",
  ".cpp",
  ".h",
  ".css",
  ".html",
  ".htm",
  ".sql",
  ".yaml",
  ".yml",
  ".toml",
  ".xml",
  ".sh",
  ".md",
]);

export function getFileExt(nameOrPath: string): string {
  const cleaned = nameOrPath.trim().replace(/#.*$/, "");
  const dot = cleaned.lastIndexOf(".");
  const slash = Math.max(cleaned.lastIndexOf("/"), cleaned.lastIndexOf("\\"));
  if (dot <= slash || dot < 0) return "";
  return cleaned.slice(dot).toLowerCase();
}

export function isPreviewableDocumentPath(nameOrPath: string): boolean {
  return PREVIEWABLE_DOC_EXTS.has(getFileExt(nameOrPath));
}

/**
 * Resolves a Markdown link href targeting a local or workspace Office/PDF document into a normalized
 * local path + display basename so AI-generated `.xlsx/.docx/.pptx/.csv/.pdf` links automatically
 * render as rich previewable file cards.
 */
export function resolveMarkdownDocumentLink(
  rawHref: string | undefined,
  workspacePath: string | null,
): { filePath: string; fileName: string } | null {
  const rawTarget = rawHref?.trim() ?? "";
  if (!rawTarget || rawTarget.startsWith("#")) return null;
  if (/^(https?:\/\/|mailto:|javascript:|data:)/i.test(rawTarget)) return null;

  const withoutHash = rawTarget.replace(/#.*$/, "");
  if (!withoutHash) return null;

  let filePath = "";
  if (/^file:\/\//i.test(withoutHash)) {
    filePath = withoutHash;
  } else if (WINDOWS_DRIVE_PATH_RE.test(withoutHash) || withoutHash.startsWith("/")) {
    filePath = withoutHash;
  } else if (workspacePath && !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(withoutHash)) {
    const cleanRel = withoutHash.replace(/^\.\//, "");
    if (!cleanRel || cleanRel.split(/[/\\]/).includes("..")) return null;
    const sep = workspacePath.includes("\\") ? "\\" : "/";
    const base = workspacePath.replace(/[/\\]+$/, "");
    filePath = `${base}${sep}${cleanRel.replace(/[/\\]+/g, sep)}`;
  } else {
    return null;
  }

  let decodedForName = filePath;
  try {
    decodedForName = decodeURIComponent(filePath);
  } catch {
    // keep raw if malformed percent-encoding
  }

  const ext = getFileExt(decodedForName);
  if (!OFFICE_CARD_EXTS.has(ext)) return null;

  const fileName = decodedForName.split(/[/\\]/).pop() || "document";
  return { filePath, fileName };
}

export function classifyFileAttachment(att: FileAttachmentMeta): {
  kind: DocumentVisualKind;
  badge: string;
  canPreview: boolean;
  canOpenSystem: boolean;
} {
  const ext = getFileExt(att.path || "") || getFileExt(att.name || "");
  const mime = (att.mimeType ?? "").toLowerCase();

  if (
    ext === ".xlsx" ||
    ext === ".xls" ||
    ext === ".csv" ||
    ext === ".tsv" ||
    mime.includes("spreadsheet")
  ) {
    return {
      kind: "excel",
      badge: ext ? ext.slice(1).toUpperCase() : "XLSX",
      canPreview: PREVIEWABLE_DOC_EXTS.has(ext),
      canOpenSystem: SYSTEM_OPENABLE_EXTS.has(ext),
    };
  }
  if (
    ext === ".docx" ||
    ext === ".doc" ||
    mime.includes("wordprocessingml") ||
    mime === "application/msword"
  ) {
    return {
      kind: "word",
      badge: ext ? ext.slice(1).toUpperCase() : "DOCX",
      canPreview: PREVIEWABLE_DOC_EXTS.has(ext),
      canOpenSystem: SYSTEM_OPENABLE_EXTS.has(ext),
    };
  }
  if (ext === ".pdf" || mime === "application/pdf") {
    return {
      kind: "pdf",
      badge: "PDF",
      canPreview: true,
      canOpenSystem: true,
    };
  }
  if (
    ext === ".pptx" ||
    ext === ".ppt" ||
    mime.includes("presentationml") ||
    mime === "application/vnd.ms-powerpoint"
  ) {
    return {
      kind: "ppt",
      badge: ext ? ext.slice(1).toUpperCase() : "PPTX",
      canPreview: PREVIEWABLE_DOC_EXTS.has(ext),
      canOpenSystem: SYSTEM_OPENABLE_EXTS.has(ext),
    };
  }
  if (CODE_EXTS.has(ext)) {
    return {
      kind: "code",
      badge: ext ? ext.slice(1).toUpperCase() : "CODE",
      canPreview: PREVIEWABLE_DOC_EXTS.has(ext),
      canOpenSystem: SYSTEM_OPENABLE_EXTS.has(ext),
    };
  }
  return {
    kind: "file",
    badge: ext ? ext.slice(1).toUpperCase().slice(0, 5) : "FILE",
    canPreview: PREVIEWABLE_DOC_EXTS.has(ext),
    canOpenSystem: SYSTEM_OPENABLE_EXTS.has(ext),
  };
}

const KIND_STYLES: Record<
  DocumentVisualKind,
  { iconBg: string; iconText: string; badgeBg: string; badgeText: string }
> = {
  excel: {
    iconBg: "bg-[var(--status-success-soft)]",
    iconText: "text-[var(--status-success)]",
    badgeBg: "bg-[var(--status-success-soft)]",
    badgeText: "text-[var(--status-success)]",
  },
  word: {
    iconBg: "bg-[var(--status-info-soft)]",
    iconText: "text-[var(--status-info)]",
    badgeBg: "bg-[var(--status-info-soft)]",
    badgeText: "text-[var(--status-info)]",
  },
  pdf: {
    iconBg: "bg-[var(--status-error-soft)]",
    iconText: "text-[var(--status-error)]",
    badgeBg: "bg-[var(--status-error-soft)]",
    badgeText: "text-[var(--status-error)]",
  },
  ppt: {
    iconBg: "bg-[var(--status-warning-soft)]",
    iconText: "text-[var(--status-warning)]",
    badgeBg: "bg-[var(--status-warning-soft)]",
    badgeText: "text-[var(--status-warning)]",
  },
  code: {
    iconBg: "bg-[var(--status-approval-soft)]",
    iconText: "text-[var(--status-approval)]",
    badgeBg: "bg-[var(--status-approval-soft)]",
    badgeText: "text-[var(--status-approval)]",
  },
  file: {
    iconBg: "bg-[var(--bg-hover)]",
    iconText: "text-[var(--text-secondary)]",
    badgeBg: "bg-[var(--bg-hover)]",
    badgeText: "text-[var(--text-muted)]",
  },
};

function FileKindIcon({ kind, className }: { kind: DocumentVisualKind; className: string }) {
  if (kind === "excel") return <FileSpreadsheet className={className} />;
  if (kind === "ppt") return <Presentation className={className} />;
  if (kind === "code") return <FileCode2 className={className} />;
  return <FileText className={className} />;
}

export function FileAttachmentCard({
  attachment,
  workspacePath,
  variant,
  onRemove,
}: {
  attachment: FileAttachmentMeta;
  workspacePath?: string | null;
  variant: "bubble" | "composer" | "markdown";
  onRemove?: () => void;
}) {
  const { t } = useTranslation();
  const previewDocumentInWorkPanel = useAppStore((s) => s.previewDocumentInWorkPanel);
  const showToast = useAppStore((s) => s.showToast);

  const filePath = attachment.path?.trim() ?? "";
  const label = attachment.name || filePath.split(/[/\\]/).pop() || "attachment";
  const info = classifyFileAttachment(attachment);
  const style = KIND_STYLES[info.kind];

  const handleOpenSystem = async (ev?: React.MouseEvent) => {
    ev?.stopPropagation();
    if (!filePath) return;
    const res = await window.agyDesktop.files.openWithSystemApp(filePath, workspacePath ?? null);
    if (!res.ok && res.error) {
      showToast(res.error, "error");
    }
  };

  const handleSaveAs = async (ev?: React.MouseEvent) => {
    ev?.stopPropagation();
    if (!filePath) return;
    const res = await window.agyDesktop.files.saveDocumentAs({
      filePath,
      workspacePath: workspacePath ?? null,
      defaultName: label,
    });
    if (res.ok && res.savedPath) {
      showToast(t("docSavedToast", { path: res.savedPath }), "success");
    } else if (!res.canceled && res.error) {
      showToast(res.error, "error");
    }
  };

  const handlePreview = (ev?: React.MouseEvent) => {
    ev?.stopPropagation();
    if (!filePath) return;
    if (info.canPreview) {
      void previewDocumentInWorkPanel({
        filePath,
        workspacePath: workspacePath ?? null,
        title: label,
      });
    } else if (info.canOpenSystem) {
      void handleOpenSystem();
    } else {
      void window.agyDesktop.projects.revealInFolder(filePath);
    }
  };

  if (variant === "composer") {
    return (
      <span
        title={filePath || label}
        className="group inline-flex max-w-[240px] items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] py-1 pl-1.5 pr-1.5 text-[11px] transition-colors hover:border-[var(--border-strong)]"
      >
        <button
          type="button"
          onClick={() => handlePreview()}
          disabled={!filePath}
          title={info.canPreview ? t("docPreviewTooltip") : filePath || label}
          className="flex min-w-0 flex-1 items-center gap-1.5 border-0 bg-transparent p-0 text-left disabled:cursor-default"
        >
          <span
            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded ${style.iconBg} ${style.iconText}`}
          >
            <FileKindIcon kind={info.kind} className="h-3.5 w-3.5" />
          </span>
          <span className="truncate font-medium text-[var(--text-primary)]">{label}</span>
          <span
            className={`shrink-0 rounded px-1 py-0.5 font-mono text-[9.5px] font-semibold ${style.badgeBg} ${style.badgeText}`}
          >
            {info.badge}
          </span>
        </button>
        {onRemove && (
          <button
            type="button"
            onClick={(ev) => {
              ev.stopPropagation();
              onRemove();
            }}
            title={t("remove")}
            className="shrink-0 rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </span>
    );
  }

  const isMarkdown = variant === "markdown";

  // Uses strictly phrasing elements (<span> / <button>) so it stays 100% valid inside <p> and <li>
  return (
    <span
      title={filePath || label}
      className={`group inline-flex max-w-[360px] items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs no-underline transition-colors hover:border-[var(--border-strong)] ${
        isMarkdown ? "my-1 mr-1.5 align-middle shadow-xs" : ""
      }`}
    >
      <button
        type="button"
        onClick={() => handlePreview()}
        disabled={!filePath}
        title={info.canPreview ? t("docPreviewTooltip") : filePath || label}
        className="inline-flex min-w-0 flex-1 cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-left disabled:cursor-default"
      >
        <span
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${style.iconBg} ${style.iconText}`}
        >
          <FileKindIcon kind={info.kind} className="h-4 w-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium text-[var(--text-primary)]">{label}</span>
          <span className="mt-0.5 inline-flex items-center gap-1.5 text-[10px] text-[var(--text-muted)]">
            <span
              className={`rounded px-1 py-px font-mono text-[9.5px] font-semibold ${style.badgeBg} ${style.badgeText}`}
            >
              {info.badge}
            </span>
            {info.canPreview && <span>{t("docClickToPreview")}</span>}
          </span>
        </span>
      </button>

      {filePath && (
        <span className="inline-flex shrink-0 items-center gap-0.5">
          {info.canPreview && (
            <button
              type="button"
              onClick={(ev) => handlePreview(ev)}
              title={t("docPreviewBtn")}
              className="rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <Eye className="h-3.5 w-3.5" />
            </button>
          )}
          {info.canOpenSystem && (
            <button
              type="button"
              onClick={(ev) => void handleSaveAs(ev)}
              title={t("docSaveAs")}
              className="rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <Download className="h-3.5 w-3.5" />
            </button>
          )}
          {info.canOpenSystem && (
            <button
              type="button"
              onClick={(ev) => void handleOpenSystem(ev)}
              title={t("docOpenSystemApp")}
              className="rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={(ev) => {
              ev.stopPropagation();
              void window.agyDesktop.projects.revealInFolder(filePath);
            }}
            title={filePath}
            className="rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <FolderOpen className="h-3.5 w-3.5" />
          </button>
        </span>
      )}
    </span>
  );
}
