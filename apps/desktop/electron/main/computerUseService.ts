import type {
  ComputerActionInput,
  ComputerActionResult,
  ComputerCaptureSource,
  ComputerUseGrant,
  ComputerUsePolicyState,
} from "@agy-desktop/shared";
import { desktopCapturer, shell } from "electron";
import type { RustHostClient } from "./hostClient.ts";

export class ComputerUseService {
  private readonly host: RustHostClient;

  constructor(deps: { host: RustHostClient }) {
    this.host = deps.host;
  }

  getPolicyState(): Promise<ComputerUsePolicyState> {
    return this.host.call("computer.getPolicyState", {});
  }

  async updateSettings(input: {
    enabled?: boolean;
    defaultMaxSteps?: number;
    defaultTtlSeconds?: number;
    customBlockedProcesses?: string[];
  }): Promise<ComputerUsePolicyState> {
    const state = await this.host.call("computer.updateSettings", input);
    await this.host
      .call("audit.record", {
        category: "computer_use",
        action: "computer.update_settings",
        summary: `Updated Computer Use settings (enabled=${state.enabled}, maxSteps=${state.defaultMaxSteps}, ttl=${state.defaultTtlSeconds}s)`,
        detail: {
          enabled: state.enabled,
          defaultMaxSteps: state.defaultMaxSteps,
          defaultTtlSeconds: state.defaultTtlSeconds,
          customBlockedCount: state.customBlockedProcesses.length,
        },
        severity: state.enabled ? "warn" : "info",
      })
      .catch(() => {});
    return state;
  }

  async requestGrant(input?: {
    sessionId?: string | null;
    maxSteps?: number;
    ttlSeconds?: number;
  }): Promise<ComputerUseGrant> {
    const grant = await this.host.call("computer.requestGrant", {
      sessionId: input?.sessionId ?? null,
      maxSteps: input?.maxSteps,
      ttlSeconds: input?.ttlSeconds,
    });
    await this.host
      .call("audit.record", {
        category: "computer_use",
        action: "computer.request_grant",
        sessionId: grant.sessionId,
        summary: `Granted Computer Use lease (${grant.maxSteps} steps)`,
        detail: {
          grantId: grant.id,
          maxSteps: grant.maxSteps,
          expiresAt: grant.expiresAt,
        },
        severity: "warn",
      })
      .catch(() => {});
    return grant;
  }

  emergencyStop(): Promise<ComputerUsePolicyState> {
    // Rust host-core revokes all leases, records the "computer_use" audit entry, and returns latest policy state.
    return this.host.call("computer.emergencyStop", {});
  }

  async listCaptureSources(): Promise<ComputerCaptureSource[]> {
    const sources = await desktopCapturer.getSources({
      types: ["screen", "window"],
      thumbnailSize: { width: 320, height: 180 },
      fetchWindowIcons: false,
    });
    return sources.map((src) => ({
      id: src.id,
      name: src.name,
      kind: src.id.startsWith("screen:") ? "screen" : "window",
      thumbnailDataUrl: src.thumbnail.toDataURL(),
    }));
  }

  async executeAction(input: ComputerActionInput): Promise<ComputerActionResult> {
    const check = await this.host.call("computer.checkAction", {
      actionKind: input.kind,
      targetProcess: input.targetProcess ?? "",
      targetWindowTitle: input.windowTitle ?? "",
      targetPid: input.targetPid ?? null,
      selfPid: process.pid,
    });

    if (!check.allowed) {
      await this.host
        .call("audit.record", {
          category: "computer_use",
          action: "computer.action_blocked",
          sessionId: input.sessionId ?? null,
          summary: `Blocked Computer Use action "${input.kind}": ${check.code}`,
          detail: {
            kind: input.kind,
            code: check.code,
            reason: check.reason,
            targetProcess: input.targetProcess ?? "",
            windowTitle: input.windowTitle ?? "",
          },
          severity: "warn",
        })
        .catch(() => {});
      return {
        ok: false,
        check,
        message: check.reason,
      };
    }

    if (input.kind === "list_sources") {
      const sources = await this.listCaptureSources();
      await this.recordAllowedAudit(
        input,
        check.remainingSteps,
        `Listed ${sources.length} sources`,
      );
      return {
        ok: true,
        check,
        message: `Enumerated ${sources.length} capture sources`,
        sources,
      };
    }

    if (input.kind === "screenshot") {
      const sources = await desktopCapturer.getSources({
        types: ["screen", "window"],
        thumbnailSize: { width: 1280, height: 720 },
        fetchWindowIcons: false,
      });
      const wantedTitle = (input.windowTitle ?? "").trim().toLowerCase();
      const matched =
        (wantedTitle
          ? sources.find((s) => s.name.toLowerCase().includes(wantedTitle))
          : undefined) ??
        sources.find((s) => s.id.startsWith("screen:")) ??
        sources[0];
      if (!matched) {
        return {
          ok: false,
          check,
          message: "No capture source available",
        };
      }
      const capturedDataUrl = matched.thumbnail.toDataURL();
      await this.recordAllowedAudit(
        input,
        check.remainingSteps,
        `Captured screenshot from ${matched.name}`,
      );
      return {
        ok: true,
        check,
        message: `Captured "${matched.name}"`,
        capturedDataUrl,
      };
    }

    if (input.kind === "open_url") {
      const rawUrl = (input.url ?? "").trim();
      let parsed: URL;
      try {
        parsed = new URL(rawUrl);
      } catch {
        return { ok: false, check, message: "Invalid URL for open_url action" };
      }
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        return { ok: false, check, message: "Only http(s) URLs are allowed" };
      }
      await shell.openExternal(parsed.toString());
      await this.recordAllowedAudit(input, check.remainingSteps, `Opened ${parsed.origin}`);
      return {
        ok: true,
        check,
        message: `Opened ${parsed.toString()}`,
      };
    }

    await this.recordAllowedAudit(input, check.remainingSteps, `Executed ${input.kind}`);
    return {
      ok: true,
      check,
      message: `Executed guarded action "${input.kind}"`,
    };
  }

  private async recordAllowedAudit(
    input: ComputerActionInput,
    remainingSteps: number,
    summary: string,
  ): Promise<void> {
    await this.host
      .call("audit.record", {
        category: "computer_use",
        action: `computer.${input.kind}`,
        sessionId: input.sessionId ?? null,
        summary,
        detail: {
          kind: input.kind,
          targetProcess: input.targetProcess ?? "",
          remainingSteps,
        },
        severity: "info",
      })
      .catch(() => {});
  }
}
