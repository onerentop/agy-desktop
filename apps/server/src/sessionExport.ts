import type {
  ContextCheckpoint,
  PlanApproval,
  Project,
  Session,
  TranscriptBlock,
  Turn,
} from "@agy-desktop/shared";

export interface SessionExportBundle {
  session: Session;
  project: Project | null;
  turns: Turn[];
  blocks: TranscriptBlock[];
  planApprovals: PlanApproval[];
  contextCheckpoints: ContextCheckpoint[];
  exportedAt?: number;
}

export function sanitizeExportFilename(title: string, ext: "md" | "json" | "pdf" | "png"): string {
  const cleaned = title
    .trim()
    .replace(/[<>:"/\\|?*\p{Cc}]/gu, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 64);
  return `${cleaned || "agy-session"}.${ext}`;
}

export function formatSessionAsMarkdown(bundle: SessionExportBundle): string {
  const { session, project, turns, blocks } = bundle;
  const exportedIso = new Date(bundle.exportedAt ?? Date.now()).toISOString();
  const createdIso = new Date(session.createdAt).toISOString();
  const updatedIso = new Date(session.updatedAt).toISOString();

  const lines: string[] = [
    `# ${session.title}`,
    "",
    `- **Session ID**: \`${session.id}\``,
    `- **Workspace**: ${project ? `${project.name} (\`${project.rootPath}\`)` : "Temporary Session"}`,
    `- **Mode**: \`${session.mode}\` | **Permission**: \`${session.permissionMode}\``,
    `- **Model**: \`${session.modelId ?? "default"}\`${session.thoughtLevel ? ` (${session.thoughtLevel})` : ""}`,
    `- **Turns**: ${turns.length} | **Created**: ${createdIso} | **Updated**: ${updatedIso}`,
    `- **Exported**: ${exportedIso}`,
    "",
    "---",
    "",
  ];

  for (const block of blocks) {
    const p = block.payload as Record<string, unknown>;
    if (block.role === "user" && block.kind === "text") {
      const text = typeof p.text === "string" ? p.text : "";
      const steered = Boolean(p.steered);
      lines.push(steered ? "## User (Steered)" : "## User", "", text, "");
    } else if (block.kind === "thinking") {
      const text = typeof p.text === "string" ? p.text.trim() : "";
      if (text) {
        lines.push("<details>", "<summary>Thinking</summary>", "", text, "", "</details>", "");
      }
    } else if (block.kind === "tool_call") {
      const title = String(p.title ?? "Tool Call");
      const status = String(p.status ?? "completed");
      const kind = String(p.kind ?? "other");
      lines.push(`### Tool Call: ${title} (\`${kind}\` · \`${status}\`)`, "");
      if (p.rawInput && typeof p.rawInput === "object") {
        lines.push("```json", JSON.stringify(p.rawInput, null, 2), "```", "");
      }
      if (typeof p.output === "string" && p.output.trim()) {
        const trimmed =
          p.output.length > 4000 ? `${p.output.slice(0, 4000)}\n…[truncated]` : p.output;
        lines.push("```text", trimmed, "```", "");
      }
    } else if (block.kind === "compaction") {
      const count = Number(p.compactedBlockCount ?? 0);
      const before = Number(p.estimatedTokensBefore ?? 0);
      const after = Number(p.estimatedTokensAfter ?? 0);
      const summary = typeof p.summary === "string" ? p.summary.trim() : "";
      lines.push(
        `> **Context Compaction Checkpoint** (${count} blocks · ${before} → ${after} est. tokens)`,
        ">",
        ...summary.split("\n").map((l) => `> ${l}`),
        "",
      );
    } else if (block.kind === "permission") {
      lines.push(
        `> **Permission**: \`${String(p.toolTitle ?? "")}\` → \`${String(p.decision ?? "")}\``,
        "",
      );
    } else if (block.kind === "ask") {
      const custom =
        typeof p.customAnswer === "string" && p.customAnswer ? ` (${p.customAnswer})` : "";
      lines.push(`> **Question**: ${String(p.title ?? "")}${custom}`, "");
    } else if (block.kind === "text") {
      const text = typeof p.text === "string" ? p.text : "";
      const heading = block.role === "assistant" ? "## Assistant" : "## System";
      lines.push(heading, "", text, "");
    }
  }

  return `${lines.join("\n").trimEnd()}\n`;
}

export function formatSessionAsJson(bundle: SessionExportBundle): string {
  return JSON.stringify(
    {
      schemaVersion: 1,
      exportedAt: new Date(bundle.exportedAt ?? Date.now()).toISOString(),
      session: bundle.session,
      project: bundle.project,
      turns: bundle.turns,
      blocks: bundle.blocks,
      planApprovals: bundle.planApprovals,
      contextCheckpoints: bundle.contextCheckpoints,
    },
    null,
    2,
  );
}
