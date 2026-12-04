import type { AcpDistributionPreference, AgentBackendConfig } from "@agy-desktop/shared";
import type { IpcHandlerContext } from "./context.ts";
import { assertTrustedIpcSender } from "./context.ts";
import { tryLaunchExternalAuthTerminal } from "./helpers.ts";

export function registerBackendHandlers(ctx: IpcHandlerContext): void {
  const { agent, terminalService, authTerminalExitListeners, handleTrusted, recordAudit } = ctx;

  // --- Multi-Agent ACP Backends ---
  handleTrusted("backends:list", (ev) => {
    assertTrustedIpcSender(ev);
    return agent.listBackends();
  });
  handleTrusted("backends:probe", (ev, id?: string) => {
    assertTrustedIpcSender(ev);
    return agent.probeBackends(id);
  });
  handleTrusted("backends:save", async (ev, config: AgentBackendConfig) => {
    assertTrustedIpcSender(ev);
    const saved = await agent.saveBackend(config);
    recordAudit("backends", "backend.save", `Saved ACP backend: ${saved.id}`, {
      backendId: saved.id,
      kind: saved.kind,
      enabled: saved.enabled,
    });
    return saved;
  });
  handleTrusted("backends:remove", async (ev, id: string) => {
    assertTrustedIpcSender(ev);
    const res = await agent.removeBackend(id);
    recordAudit("backends", "backend.remove", `Removed ACP backend: ${id}`, {
      backendId: id,
    });
    return res;
  });
  handleTrusted("backends:setDefault", async (ev, id: string) => {
    assertTrustedIpcSender(ev);
    const cfg = await agent.setDefaultBackend(id);
    recordAudit("backends", "backend.set_default", `Set default ACP backend: ${id}`, {
      backendId: id,
    });
    return cfg;
  });

  handleTrusted("backends:openAuthTerminal", async (ev, backendId: string) => {
    assertTrustedIpcSender(ev);
    try {
      const info = await agent.prepareBackendAuthEnv(backendId);
      const launchedExternal = tryLaunchExternalAuthTerminal(info);
      if (launchedExternal) {
        recordAudit(
          "backends",
          "backend.auth_terminal",
          `Opened external isolated auth terminal for ACP backend: ${backendId}`,
          {
            backendId,
            launchedExternal: true,
            cwd: info.cwd,
            commandHint: info.commandHint,
          },
        );
        return {
          ok: true,
          launchedExternal: true,
          cwd: info.cwd,
          commandHint: info.commandHint,
        };
      }

      const term = terminalService.create({
        cwd: info.cwd,
        title: `Auth: ${info.label}`,
        env: info.envOverrides,
      });
      recordAudit(
        "backends",
        "backend.auth_terminal",
        `Opened isolated auth terminal for ACP backend: ${backendId}`,
        {
          backendId,
          launchedExternal: false,
          terminalId: term.id,
          cwd: term.cwd,
          commandHint: info.commandHint,
        },
      );
      return {
        ok: true,
        launchedExternal: false,
        terminalId: term.id,
        cwd: term.cwd,
        commandHint: info.commandHint,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });
  handleTrusted("backends:installBridge", async (ev, backendId: string) => {
    assertTrustedIpcSender(ev);
    try {
      const result = await agent.installBackendBridge(backendId);
      recordAudit(
        "backends",
        "backend.install_bridge",
        `Installed managed ACP bridge for backend: ${backendId}`,
        {
          backendId,
          resolvedPath: result.status.resolvedPath,
        },
      );
      return {
        ok: true,
        status: result.status,
        installedPath: result.installedPath,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });
  handleTrusted("backends:refreshModels", async (ev, backendId: string) => {
    assertTrustedIpcSender(ev);
    return await agent.refreshBackendModels(backendId);
  });

  // Production terminal auth runs in a real OS TTY window via AgentBridge.launchExternalAuthCommandWindow
  // instead of the non-TTY pipe TerminalService, avoiding Raw Mode TUI crashes and keeping Settings open.
  void authTerminalExitListeners;

  handleTrusted("backends:searchRegistry", async (ev, query?: string) => {
    assertTrustedIpcSender(ev);
    return await agent.searchAcpRegistry(query);
  });
  handleTrusted(
    "backends:installRegistryAgent",
    async (
      ev,
      input: {
        agentId: string;
        distribution?: AcpDistributionPreference;
        customLabel?: string;
        instanceId?: string;
      },
    ) => {
      assertTrustedIpcSender(ev);
      try {
        const result = await agent.installAcpRegistryAgent(input);
        recordAudit(
          "backends",
          "backend.install_registry_agent",
          `Installed ACP Registry agent: ${input.agentId}`,
          { agentId: input.agentId, distribution: input.distribution ?? "auto" },
        );
        return {
          ok: true,
          status: result.status,
          installedPath: result.installedPath,
        };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },
  );
  handleTrusted("backends:uninstallRegistryAgent", async (ev, backendId: string) => {
    assertTrustedIpcSender(ev);
    try {
      const res = await agent.uninstallAcpRegistryAgent(backendId);
      recordAudit(
        "backends",
        "backend.uninstall_registry_agent",
        `Uninstalled ACP Registry agent: ${backendId}`,
        { backendId },
      );
      return res;
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });
  handleTrusted(
    "backends:startAuth",
    async (
      ev,
      input: {
        backendId: string;
        methodId?: string | null;
        discoverOnly?: boolean;
        preferExternalTerminal?: boolean;
      },
    ) => {
      assertTrustedIpcSender(ev);
      return await agent.startBackendAuth(input);
    },
  );
  handleTrusted(
    "backends:respondUrlAuth",
    async (ev, input: { backendId: string; flowId: string; accept: boolean }) => {
      assertTrustedIpcSender(ev);
      return await agent.respondBackendUrlAuth(input);
    },
  );
  handleTrusted(
    "backends:submitAuthCode",
    async (ev, input: { backendId: string; code: string }) => {
      assertTrustedIpcSender(ev);
      return await agent.submitBackendAuthCode(input);
    },
  );
  handleTrusted(
    "backends:saveAuthCredentials",
    async (ev, input: { backendId: string; values: Record<string, string> }) => {
      assertTrustedIpcSender(ev);
      return await agent.saveBackendAuthCredentials(input);
    },
  );
  handleTrusted("backends:verifyAuth", async (ev, backendId: string) => {
    assertTrustedIpcSender(ev);
    return await agent.verifyBackendAuth(backendId);
  });
  handleTrusted("backends:cancelAuth", async (ev, backendId: string) => {
    assertTrustedIpcSender(ev);
    await agent.cancelBackendAuth(backendId);
  });
  handleTrusted("backends:logout", async (ev, backendId: string) => {
    assertTrustedIpcSender(ev);
    const res = await agent.logoutBackend(backendId);
    recordAudit("backends", "backend.logout", `Logged out ACP backend: ${backendId}`, {
      backendId,
      ok: res.ok,
    });
    return res;
  });
  handleTrusted(
    "backends:listExternalSessions",
    async (ev, input: { backendId: string; cwd?: string | null; cursor?: string | null }) => {
      assertTrustedIpcSender(ev);
      return await agent.listExternalBackendSessions(input);
    },
  );
  handleTrusted(
    "backends:importExternalSession",
    async (
      ev,
      input: {
        backendId: string;
        projectId: string | null;
        cwd?: string | null;
        externalSessionId: string;
        title?: string | null;
      },
    ) => {
      assertTrustedIpcSender(ev);
      const res = await agent.importExternalBackendSession(input);
      if (res.ok && res.session && !res.alreadyImported) {
        recordAudit(
          "backends",
          "backend.import_external_session",
          `Imported external ACP session ${input.externalSessionId} (${input.backendId})`,
          { backendId: input.backendId, externalSessionId: input.externalSessionId },
        );
      }
      return res;
    },
  );
  handleTrusted(
    "backends:deleteExternalSession",
    async (ev, input: { backendId: string; cwd?: string | null; externalSessionId: string }) => {
      assertTrustedIpcSender(ev);
      const res = await agent.deleteExternalBackendSession(input);
      if (res.ok) {
        recordAudit(
          "backends",
          "backend.delete_external_session",
          `Deleted external ACP session ${input.externalSessionId} (${input.backendId})`,
          { backendId: input.backendId, externalSessionId: input.externalSessionId },
        );
      }
      return res;
    },
  );
}
