import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { BottomNav } from "./components/BottomNav.tsx";
import { NewSessionModal } from "./components/NewSessionModal.tsx";
import { QuotaSheet } from "./components/QuotaSheet.tsx";
import { SessionActionSheet } from "./components/SessionActionSheet.tsx";
import { SessionDrawer } from "./components/SessionDrawer.tsx";
import { ToastHost } from "./components/ToastHost.tsx";
import { type MobileTabId, TopBar } from "./components/TopBar.tsx";
import type { WorkspaceToolTab } from "./components/WorkspaceToolsSheet.tsx";
import { ChatScreen } from "./screens/ChatScreen.tsx";
import { PairingScreen } from "./screens/PairingScreen.tsx";
import { getMobileBridge } from "./services/nativeBridge.ts";
import { parseAppOpenLink, parsePairInput } from "./services/pairLinkParser.ts";
import { hasHostAuth, useMobileStore } from "./stores/mobileStore.ts";

const ApprovalsScreen = lazy(() =>
  import("./screens/ApprovalsScreen.tsx").then((m) => ({ default: m.ApprovalsScreen })),
);
const DiffScreen = lazy(() =>
  import("./screens/DiffScreen.tsx").then((m) => ({ default: m.DiffScreen })),
);
const HostsScreen = lazy(() =>
  import("./screens/HostsScreen.tsx").then((m) => ({ default: m.HostsScreen })),
);
const WorkspaceToolsSheet = lazy(() =>
  import("./components/WorkspaceToolsSheet.tsx").then((m) => ({
    default: m.WorkspaceToolsSheet,
  })),
);

interface PairPresetState {
  baseUrl?: string;
  name?: string;
  code?: string;
  mode?: "cloud" | "direct";
  deepLinkSeq?: number;
}

export function App() {
  const hosts = useMobileStore((s) => s.hosts);
  const activeHostId = useMobileStore((s) => s.activeHostId);
  const connectionStatus = useMobileStore((s) => s.connectionStatus);
  const connectionError = useMobileStore((s) => s.connectionError);
  const pendingApprovalCount = useMobileStore((s) => s.pendingApprovalCount);
  const dirtyCount = useMobileStore((s) => s.diff.status?.dirtyCount ?? 0);
  const sessions = useMobileStore((s) => s.sessions);
  const activeSessionId = useMobileStore((s) => s.activeSessionId);
  const transcriptSession = useMobileStore((s) => s.transcript.session);
  const transcriptRunning = useMobileStore((s) => s.transcript.isRunning);

  const connectActiveHost = useMobileStore((s) => s.connectActiveHost);
  const selectSession = useMobileStore((s) => s.selectSession);
  const loadDiff = useMobileStore((s) => s.loadDiff);
  const setSessionDraft = useMobileStore((s) => s.setSessionDraft);
  const syncAll = useMobileStore((s) => s.syncAll);
  const reconnectSse = useMobileStore((s) => s.reconnectSse);

  const [activeTab, setActiveTab] = useState<MobileTabId>("chat");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [newSessionOpen, setNewSessionOpen] = useState(false);
  const [newSessionProjectId, setNewSessionProjectId] = useState<string | null>(null);
  const [quotaSheetOpen, setQuotaSheetOpen] = useState(false);
  const [activeSessionActionsOpen, setActiveSessionActionsOpen] = useState(false);
  const [workspaceToolsOpen, setWorkspaceToolsOpen] = useState(false);
  const [workspaceToolsTab, setWorkspaceToolsTab] = useState<WorkspaceToolTab>("files");
  const activeSession = transcriptSession ?? sessions.find((s) => s.id === activeSessionId) ?? null;

  const openNewSessionFor = (projectId?: string | null) => {
    setNewSessionProjectId(projectId ?? null);
    setNewSessionOpen(true);
  };
  const [pairOverlay, setPairOverlay] = useState<PairPresetState | null>(null);

  const bootedRef = useRef(false);
  const activeHost = hosts.find((h) => h.id === activeHostId) ?? null;

  useEffect(() => {
    if (bootedRef.current) return;
    bootedRef.current = true;
    const state = useMobileStore.getState();
    const current = state.hosts.find((h) => h.id === state.activeHostId);
    if (hasHostAuth(current) && state.connectionStatus === "disconnected") {
      void connectActiveHost();
    }
  }, [connectActiveHost]);

  useEffect(() => {
    const bridge = getMobileBridge();
    if (!bridge.onAppUrlOpen) return;
    return bridge.onAppUrlOpen((openedUrl) => {
      const openLink = parseAppOpenLink(openedUrl);
      if (openLink) {
        setDrawerOpen(false);
        setActiveSessionActionsOpen(false);
        setQuotaSheetOpen(false);
        setWorkspaceToolsOpen(false);
        setNewSessionOpen(false);
        setControlsOpen(false);
        setActiveTab(openLink.tab);
        if (openLink.sessionId) {
          void selectSession(openLink.sessionId);
        }
        if (openLink.tab === "approvals") {
          void syncAll();
        }
        reconnectSse();
        return;
      }

      const parsed = parsePairInput(openedUrl);
      if (!parsed.baseUrl && !parsed.code) return;
      setDrawerOpen(false);
      setActiveSessionActionsOpen(false);
      setPairOverlay({
        baseUrl: parsed.baseUrl ?? "",
        code: parsed.code ?? "",
        mode: "direct",
        deepLinkSeq: Date.now(),
      });
    });
  }, [selectSession, syncAll, reconnectSse]);

  const handleSelectTab = (tab: MobileTabId) => {
    setActiveTab(tab);
    if (tab !== "chat") {
      setControlsOpen(false);
    }
    if (tab === "diff") {
      const hasCachedDiff = Boolean(useMobileStore.getState().diff.status);
      void loadDiff({ silent: hasCachedDiff });
    }
  };

  const handleSelectSession = (sessionId: string) => {
    setActiveTab("chat");
    void selectSession(sessionId);
  };

  const needsInitialPairing = !hasHostAuth(activeHost) || connectionStatus === "unauthorized";

  if (pairOverlay !== null) {
    return (
      <>
        <PairingScreen
          initialBaseUrl={pairOverlay.baseUrl ?? ""}
          initialHostName={pairOverlay.name ?? ""}
          initialCode={pairOverlay.code ?? ""}
          initialMode={pairOverlay.mode}
          deepLinkSeq={pairOverlay.deepLinkSeq}
          onCancel={() => setPairOverlay(null)}
          onPaired={() => {
            setPairOverlay(null);
            setActiveTab("chat");
          }}
        />
        <ToastHost />
      </>
    );
  }

  if (needsInitialPairing) {
    return (
      <>
        <PairingScreen
          initialBaseUrl={activeHost?.baseUrl ?? ""}
          initialHostName={activeHost?.name ?? ""}
          reasonMessage={connectionStatus === "unauthorized" ? connectionError : null}
          onPaired={() => setActiveTab("chat")}
        />
        <ToastHost />
      </>
    );
  }

  return (
    <div className="porcelain-shell-bg flex h-full w-full overflow-hidden text-[var(--text-primary)]">
      <SessionDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        onSelectSession={handleSelectSession}
        onForkCompleted={() => setActiveTab("chat")}
        onOpenNewSession={(projectId) => openNewSessionFor(projectId)}
      />

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <TopBar
          activeTab={activeTab}
          controlsOpen={controlsOpen}
          onToggleDrawer={() => setDrawerOpen((prev) => !prev)}
          onToggleControls={() => setControlsOpen((prev) => !prev)}
          onOpenNewSession={() => openNewSessionFor(null)}
          onOpenQuota={() => setQuotaSheetOpen(true)}
          onOpenSessionActions={() => setActiveSessionActionsOpen(true)}
        />

        <main className="min-h-0 flex-1 overflow-hidden">
          <div className={activeTab === "chat" ? "h-full" : "hidden"}>
            <ChatScreen
              controlsOpen={controlsOpen}
              onToggleControls={() => setControlsOpen((prev) => !prev)}
              onOpenApprovalsTab={() => handleSelectTab("approvals")}
              onOpenDiffTab={() => handleSelectTab("diff")}
              onOpenWorkspaceTools={(tab) => {
                setWorkspaceToolsTab(tab ?? "files");
                setWorkspaceToolsOpen(true);
              }}
              onJumpToSession={handleSelectSession}
              onOpenNewSession={() => openNewSessionFor(null)}
            />
          </div>
          {activeTab !== "chat" ? (
            <Suspense fallback={null}>
              {activeTab === "approvals" ? (
                <ApprovalsScreen onJumpToSession={handleSelectSession} />
              ) : activeTab === "diff" ? (
                <DiffScreen onJumpToChat={() => setActiveTab("chat")} />
              ) : activeTab === "hosts" ? (
                <HostsScreen onOpenPairNew={(preset) => setPairOverlay(preset ?? {})} />
              ) : null}
            </Suspense>
          ) : null}
        </main>

        <BottomNav
          activeTab={activeTab}
          pendingApprovalCount={pendingApprovalCount}
          dirtyFileCount={dirtyCount}
          onSelectTab={handleSelectTab}
        />
      </div>

      <NewSessionModal
        open={newSessionOpen}
        initialProjectId={newSessionProjectId}
        onClose={() => setNewSessionOpen(false)}
        onCreated={() => setActiveTab("chat")}
      />

      <QuotaSheet open={quotaSheetOpen} onClose={() => setQuotaSheetOpen(false)} />

      {workspaceToolsOpen ? (
        <Suspense fallback={null}>
          <WorkspaceToolsSheet
            open={workspaceToolsOpen}
            initialTab={workspaceToolsTab}
            onClose={() => setWorkspaceToolsOpen(false)}
            onInsertFileRef={(relPath) => {
              const draftKey = useMobileStore.getState().activeSessionId ?? "__none__";
              setSessionDraft(draftKey, (prev) => {
                const needsSpace = prev.length > 0 && !/\s$/.test(prev);
                return `${prev}${needsSpace ? " " : ""}@${relPath} `;
              });
              setActiveTab("chat");
            }}
          />
        </Suspense>
      ) : null}

      <SessionActionSheet
        session={activeSessionActionsOpen ? activeSession : null}
        isRunning={Boolean(transcriptRunning || activeSession?.workerStatus === "running")}
        onClose={() => setActiveSessionActionsOpen(false)}
        onSelectSession={handleSelectSession}
        onForkCompleted={() => setActiveTab("chat")}
      />

      <ToastHost />
    </div>
  );
}
