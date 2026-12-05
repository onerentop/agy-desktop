import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  type AttachmentInput,
  extractToolCallImagePaths,
  isPreviewableImagePath,
  type ToolImageSource,
  type TranscriptBlock,
} from "@agy-desktop/shared";

const MAX_APPROVED_TOOL_IMAGES = 500;

export class ToolImageApprovalTracker {
  private readonly approvedToolImagePaths = new Set<string>();

  getApprovedToolImagePaths(): ReadonlySet<string> {
    return this.approvedToolImagePaths;
  }

  recordApprovedToolImagePath(rawPath: string, workspacePath?: string | null): void {
    const trimmed = rawPath.trim();
    if (!trimmed || !isPreviewableImagePath(trimmed)) return;
    let decoded = trimmed.replace(/[?#].*$/, "");
    if (/^file:\/\//i.test(decoded)) {
      try {
        decoded = fileURLToPath(decoded);
      } catch {
        decoded = decoded.replace(/^file:\/\/\/?/i, "");
      }
    }
    if (/^\/[a-zA-Z]:[\\/]/.test(decoded)) {
      decoded = decoded.slice(1);
    }
    let resolved: string;
    if (path.isAbsolute(decoded) || /^[a-zA-Z]:[\\/]/.test(decoded)) {
      resolved = path.resolve(decoded);
    } else if (workspacePath?.trim()) {
      resolved = path.resolve(workspacePath.trim(), decoded);
    } else {
      return;
    }
    if (this.approvedToolImagePaths.has(resolved)) {
      this.approvedToolImagePaths.delete(resolved);
    } else if (this.approvedToolImagePaths.size >= MAX_APPROVED_TOOL_IMAGES) {
      const oldest = this.approvedToolImagePaths.values().next().value;
      if (oldest !== undefined) {
        this.approvedToolImagePaths.delete(oldest);
      }
    }
    this.approvedToolImagePaths.add(resolved);
  }

  approveToolImagesFromToolCall(tool: ToolImageSource, workspacePath?: string | null): void {
    const paths = extractToolCallImagePaths(tool);
    for (const p of paths) {
      this.recordApprovedToolImagePath(p, workspacePath);
    }
  }

  approveImageAttachments(
    attachments?: ReadonlyArray<AttachmentInput>,
    workspacePath?: string | null,
  ): void {
    if (!attachments || attachments.length === 0) return;
    for (const att of attachments) {
      if (att.type === "image" && typeof att.path === "string" && att.path.trim()) {
        this.recordApprovedToolImagePath(att.path, workspacePath);
      }
    }
  }

  approveToolImagesFromBlocks(
    blocks: ReadonlyArray<TranscriptBlock>,
    workspacePath?: string | null,
  ): void {
    for (const block of blocks) {
      if (!block.payload || typeof block.payload !== "object") {
        continue;
      }
      const p = block.payload as Record<string, unknown>;
      if (block.role === "user" && block.kind === "text" && Array.isArray(p.attachments)) {
        for (const rawAtt of p.attachments) {
          if (!rawAtt || typeof rawAtt !== "object") continue;
          const att = rawAtt as Record<string, unknown>;
          if (att.type === "image" && typeof att.path === "string" && att.path.trim()) {
            this.recordApprovedToolImagePath(att.path, workspacePath);
          }
        }
        continue;
      }
      if (block.kind !== "tool_call") {
        continue;
      }
      this.approveToolImagesFromToolCall(
        {
          title: typeof p.title === "string" ? p.title : undefined,
          kind: typeof p.kind === "string" ? p.kind : undefined,
          status: typeof p.status === "string" ? p.status : undefined,
          rawInput:
            p.rawInput && typeof p.rawInput === "object" && !Array.isArray(p.rawInput)
              ? (p.rawInput as Record<string, unknown>)
              : undefined,
          output: typeof p.output === "string" ? p.output : undefined,
          changedPaths: Array.isArray(p.changedPaths)
            ? p.changedPaths.filter((x): x is string => typeof x === "string")
            : undefined,
        },
        workspacePath,
      );
    }
  }
}
