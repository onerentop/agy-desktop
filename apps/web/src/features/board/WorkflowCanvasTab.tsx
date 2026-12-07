import type {
  MemoryBotProfile,
  Session,
  VisualWorkflow,
  WorkflowEdge,
  WorkflowExecutionMode,
  WorkflowNode,
  WorkflowNodeRunState,
  WorkflowRunRecord,
} from "@agy-desktop/shared";
import {
  ArrowDownUp,
  ArrowRightLeft,
  Bot,
  Check,
  CircleDot,
  Link2,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Plus,
  Radio,
  RotateCcw,
  Save,
  Square,
  Trash2,
  Workflow,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";
import {
  autoLayout,
  MIN_H,
  MIN_W,
  NODE_H,
  NODE_W,
  uid,
  WorkflowEdgeInspector,
  WorkflowEdgeLayer,
  WorkflowNodeCard,
  WorkflowRunHistoryBar,
} from "./WorkflowCanvasParts.tsx";

export function WorkflowCanvasTab() {
  const { i18n } = useTranslation();
  const isZh = i18n.language.startsWith("zh");

  const sessions = useAppStore((s) => s.sessions);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const allProjects = useAppStore((s) => s.allProjects);
  const bots = useAppStore((s) => s.config.longTermMemory.bots);
  const showToast = useAppStore((s) => s.showToast);

  const activeProjectId = useMemo(() => {
    if (!activeSessionId) return allProjects[0]?.id ?? null;
    for (const s of sessions) {
      if (s.id === activeSessionId) return s.projectId ?? allProjects[0]?.id ?? null;
    }
    return allProjects[0]?.id ?? null;
  }, [activeSessionId, sessions, allProjects]);

  const [workflows, setWorkflows] = useState<VisualWorkflow[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [saving, setSaving] = useState(false);
  const [runningAction, setRunningAction] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [activeWorkflowId, setActiveWorkflowId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState(isZh ? "未命名工作流" : "Untitled Workflow");
  const [draftDescription, setDraftDescription] = useState("");
  const [draftProjectId, setDraftProjectId] = useState<string | null>(activeProjectId);
  const [draftMode, setDraftMode] = useState<WorkflowExecutionMode>("manual");
  const [nodes, setNodes] = useState<WorkflowNode[]>([]);
  const [edges, setEdges] = useState<WorkflowEdge[]>([]);
  const [dirty, setDirty] = useState(false);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [sessionScope, setSessionScope] = useState<"project" | "all">("project");
  const [connectingFromId, setConnectingFromId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [goalInput, setGoalInput] = useState("");
  const [runs, setRuns] = useState<WorkflowRunRecord[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [panning, setPanning] = useState(false);

  const dragRef = useRef<{
    nodeId: string;
    pointerId: number;
    sx: number;
    sy: number;
    ox: number;
    oy: number;
    moved: boolean;
  } | null>(null);
  const panDragRef = useRef<{
    pointerId: number;
    sx: number;
    sy: number;
    ox: number;
    oy: number;
  } | null>(null);

  const hydrate = useCallback((wf: VisualWorkflow) => {
    setActiveWorkflowId(wf.id);
    setDraftName(wf.name);
    setDraftDescription(wf.description);
    setDraftProjectId(wf.projectId);
    setDraftMode(wf.executionMode);
    setNodes(wf.nodes);
    setEdges(wf.edges);
    setDirty(false);
    setSelectedEdgeId(null);
    setConnectingFromId(null);
    setConfirmDeleteId(null);
  }, []);

  const loadRuns = useCallback(async (wfId: string | null) => {
    if (!wfId) {
      setRuns([]);
      setSelectedRunId(null);
      return;
    }
    try {
      const list = await window.agyDesktop.workflows.listRuns(wfId);
      setRuns(list);
      setSelectedRunId((prev) =>
        prev && list.some((r) => r.id === prev) ? prev : (list[0]?.id ?? null),
      );
    } catch {
      // Ignore transient poll errors
    }
  }, []);

  const initRef = useRef(false);
  useEffect(() => {
    if (initRef.current) return;
    initRef.current = true;
    setLoadingList(true);
    void window.agyDesktop.workflows
      .list(null)
      .then((list) => {
        setWorkflows(list);
        const first = list[0];
        if (first) {
          hydrate(first);
          void loadRuns(first.id);
        } else {
          setDraftProjectId(activeProjectId);
        }
      })
      .catch((err) => showToast(err instanceof Error ? err.message : String(err), "error"))
      .finally(() => setLoadingList(false));
  }, [activeProjectId, hydrate, loadRuns, showToast]);

  useEffect(() => {
    if (!connectingFromId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setConnectingFromId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [connectingFromId]);

  const runningRun = useMemo(() => runs.find((r) => r.status === "running") ?? null, [runs]);
  const displayedRun = useMemo(
    () =>
      selectedRunId
        ? (runs.find((r) => r.id === selectedRunId) ?? runs[0] ?? null)
        : (runs[0] ?? null),
    [runs, selectedRunId],
  );

  useEffect(() => {
    if (!activeWorkflowId || !runningRun) return;
    const timer = window.setInterval(() => void loadRuns(activeWorkflowId), 2000);
    return () => window.clearInterval(timer);
  }, [activeWorkflowId, runningRun, loadRuns]);

  const projectMap = useMemo(() => new Map(allProjects.map((p) => [p.id, p.name])), [allProjects]);
  const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const selectedEdge = useMemo(
    () => (selectedEdgeId ? (edges.find((e) => e.id === selectedEdgeId) ?? null) : null),
    [edges, selectedEdgeId],
  );

  const filteredSessions = useMemo(() => {
    const out: Session[] = [];
    for (const s of sessions) {
      if (s.archived) continue;
      if (sessionScope === "project" && activeProjectId && s.projectId !== activeProjectId)
        continue;
      out.push(s);
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 40);
  }, [sessions, sessionScope, activeProjectId]);

  const canvasSize = useMemo(() => {
    let width = MIN_W;
    let height = MIN_H;
    for (const n of nodes) {
      width = Math.max(width, n.x + NODE_W + 120);
      height = Math.max(height, n.y + NODE_H + 120);
    }
    return { width, height };
  }, [nodes]);

  const handleCreateNew = () => {
    setActiveWorkflowId(null);
    setDraftName(isZh ? `工作流 ${workflows.length + 1}` : `Workflow ${workflows.length + 1}`);
    setDraftDescription("");
    setDraftProjectId(activeProjectId);
    setDraftMode("manual");
    setNodes([]);
    setEdges([]);
    setDirty(true);
    setSelectedEdgeId(null);
    setConnectingFromId(null);
    setConfirmDeleteId(null);
    setRuns([]);
    setSelectedRunId(null);
  };

  const handleSave = useCallback(async (): Promise<VisualWorkflow | null> => {
    const name = draftName.trim();
    if (!name) {
      showToast(isZh ? "请输入工作流名称" : "Please enter a workflow name", "error");
      return null;
    }
    setSaving(true);
    try {
      const saved = await window.agyDesktop.workflows.upsert({
        id: activeWorkflowId ?? undefined,
        name,
        description: draftDescription.trim(),
        projectId: draftProjectId,
        executionMode: draftMode,
        nodes,
        edges,
      });
      setWorkflows((prev) =>
        prev.some((w) => w.id === saved.id)
          ? prev.map((w) => (w.id === saved.id ? saved : w))
          : [saved, ...prev],
      );
      setActiveWorkflowId(saved.id);
      setDirty(false);
      showToast(isZh ? "工作流已保存" : "Workflow saved", "success");
      return saved;
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
      return null;
    } finally {
      setSaving(false);
    }
  }, [
    activeWorkflowId,
    draftDescription,
    draftMode,
    draftName,
    draftProjectId,
    edges,
    isZh,
    nodes,
    showToast,
  ]);

  const handleDelete = async (id: string) => {
    setDeleting(true);
    try {
      await window.agyDesktop.workflows.delete(id);
      const rest = workflows.filter((w) => w.id !== id);
      setWorkflows(rest);
      setConfirmDeleteId(null);
      showToast(isZh ? "工作流已删除" : "Workflow deleted", "success");
      const next = rest[0];
      if (next) {
        hydrate(next);
        void loadRuns(next.id);
      } else {
        handleCreateNew();
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setDeleting(false);
    }
  };

  const handleRun = async () => {
    const goal = goalInput.trim();
    if (!goal) {
      showToast(isZh ? "请输入本次运行的总目标" : "Please enter a goal", "error");
      return;
    }
    if (nodes.length === 0) {
      showToast(isZh ? "请先添加至少一个节点" : "Add at least one node first", "error");
      return;
    }
    setRunningAction(true);
    try {
      let wfId = activeWorkflowId;
      if (!wfId || dirty) {
        const saved = await handleSave();
        if (!saved) return;
        wfId = saved.id;
      }
      const record = await window.agyDesktop.workflows.run({ workflowId: wfId, goal });
      setRuns((prev) => [record, ...prev.filter((r) => r.id !== record.id)]);
      setSelectedRunId(record.id);
      setHistoryOpen(true);
      showToast(isZh ? "工作流已启动执行" : "Workflow started", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setRunningAction(false);
    }
  };

  const handleStop = async () => {
    if (!runningRun) return;
    setRunningAction(true);
    try {
      await window.agyDesktop.workflows.stop(runningRun.id);
      showToast(isZh ? "已发送停止信号" : "Stop requested", "info");
      if (activeWorkflowId) await loadRuns(activeWorkflowId);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setRunningAction(false);
    }
  };

  const addNode = (partial: Omit<WorkflowNode, "id" | "x" | "y">) => {
    if (nodes.length >= 32) {
      showToast(isZh ? "最多支持 32 个节点" : "Maximum 32 nodes", "error");
      return;
    }
    const col = nodes.length % 3;
    const row = Math.floor(nodes.length / 3);
    setNodes((prev) => [
      ...prev,
      { ...partial, id: uid("node"), x: 72 + col * (NODE_W + 88), y: 64 + row * (NODE_H + 56) },
    ]);
    setDirty(true);
  };

  const handleCreateEdge = (sourceId: string, targetId: string) => {
    if (sourceId === targetId) {
      setConnectingFromId(null);
      return;
    }
    const dup = edges.find((e) => e.sourceId === sourceId && e.targetId === targetId);
    if (dup) {
      setSelectedEdgeId(dup.id);
      setConnectingFromId(null);
      showToast(isZh ? "这两个节点之间已存在连线" : "Edge already exists", "info");
      return;
    }
    if (edges.length >= 64) {
      showToast(isZh ? "最多支持 64 条连线" : "Maximum 64 edges", "error");
      setConnectingFromId(null);
      return;
    }
    const edge: WorkflowEdge = {
      id: uid("edge"),
      sourceId,
      targetId,
      relation: "handoff",
      condition: "on_success",
      instruction: "",
      maxRounds: 2,
      maxRetries: 0,
    };
    setEdges((prev) => [...prev, edge]);
    setSelectedEdgeId(edge.id);
    setConnectingFromId(null);
    setDirty(true);
  };

  const onNodePointerDown = (e: ReactPointerEvent<HTMLDivElement>, node: WorkflowNode) => {
    if (
      e.button !== 0 ||
      (e.target as HTMLElement | null)?.closest("button, input, textarea, select")
    )
      return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      nodeId: node.id,
      pointerId: e.pointerId,
      sx: e.clientX,
      sy: e.clientY,
      ox: node.x,
      oy: node.y,
      moved: false,
    };
  };

  const onNodePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const dx = (e.clientX - d.sx) / zoom;
    const dy = (e.clientY - d.sy) / zoom;
    if (!d.moved && Math.abs(e.clientX - d.sx) < 3 && Math.abs(e.clientY - d.sy) < 3) return;
    d.moved = true;
    setNodes((prev) =>
      prev.map((n) =>
        n.id === d.nodeId
          ? { ...n, x: Math.max(16, Math.round(d.ox + dx)), y: Math.max(16, Math.round(d.oy + dy)) }
          : n,
      ),
    );
  };

  const clampZoom = (next: number) => Math.max(0.5, Math.min(1.5, Math.round(next * 100) / 100));

  const onCanvasPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("[data-wf-node], [role='button'], button, input, select, textarea")) {
      return;
    }
    setSelectedEdgeId(null);
    e.currentTarget.setPointerCapture(e.pointerId);
    panDragRef.current = {
      pointerId: e.pointerId,
      sx: e.clientX,
      sy: e.clientY,
      ox: pan.x,
      oy: pan.y,
    };
    setPanning(true);
  };

  const onCanvasPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = panDragRef.current;
    if (!p || p.pointerId !== e.pointerId) return;
    setPan({
      x: Math.round(p.ox + (e.clientX - p.sx)),
      y: Math.round(p.oy + (e.clientY - p.sy)),
    });
  };

  const onCanvasPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = panDragRef.current;
    if (!p || p.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    panDragRef.current = null;
    setPanning(false);
  };

  const onNodePointerUp = (e: ReactPointerEvent<HTMLDivElement>, node: WorkflowNode) => {
    const d = dragRef.current;
    if (d && d.pointerId === e.pointerId) {
      if (e.currentTarget.hasPointerCapture(e.pointerId))
        e.currentTarget.releasePointerCapture(e.pointerId);
      const moved = d.moved;
      dragRef.current = null;
      if (moved) {
        setDirty(true);
        return;
      }
    }
    if (connectingFromId && connectingFromId !== node.id)
      handleCreateEdge(connectingFromId, node.id);
  };

  const nodeStates: Record<string, WorkflowNodeRunState> = displayedRun?.nodeStates ?? {};
  const connectingSource = connectingFromId ? (nodeMap.get(connectingFromId) ?? null) : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <style>{`@keyframes agyWfFlow{to{stroke-dashoffset:-24}}.agy-wf-flowing{animation:agyWfFlow 0.85s linear infinite}`}</style>

      {/* Top Control Bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            title={
              sidebarOpen ? (isZh ? "折叠工具栏" : "Collapse") : isZh ? "展开工具栏" : "Expand"
            }
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            {sidebarOpen ? (
              <PanelLeftClose className="h-4 w-4" />
            ) : (
              <PanelLeftOpen className="h-4 w-4" />
            )}
          </button>

          <div className="flex items-center">
            <input
              type="text"
              value={draftName}
              maxLength={120}
              onChange={(e) => {
                setDraftName(e.target.value);
                setDirty(true);
              }}
              placeholder={isZh ? "工作流名称" : "Workflow name"}
              className="h-8 w-44 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 text-xs font-medium outline-none focus:border-[var(--border-strong)] sm:w-52"
            />
            {dirty && (
              <span
                title={isZh ? "有未保存修改" : "Unsaved"}
                className="ml-1.5 inline-block h-2 w-2 rounded-full bg-[var(--status-warning)]"
              />
            )}
          </div>

          <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5">
            {(
              [
                { id: "manual", icon: Play, zh: "按次执行", en: "Manual" },
                { id: "watch", icon: Radio, zh: "常驻监听", en: "Watch" },
              ] as const
            ).map(({ id, icon: Icon, zh, en }) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setDraftMode(id);
                  setDirty(true);
                }}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium ${
                  draftMode === id
                    ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Icon className="h-3 w-3" />
                <span>{isZh ? zh : en}</span>
              </button>
            ))}
          </div>

          <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5">
            {(
              [
                { id: "horizontal", icon: ArrowRightLeft, zh: "横向流", en: "Horizontal" },
                { id: "vertical", icon: ArrowDownUp, zh: "竖向流", en: "Vertical" },
                { id: "ring", icon: CircleDot, zh: "环形围坐", en: "Ring" },
              ] as const
            ).map(({ id, icon: Icon, zh, en }) => (
              <button
                key={id}
                type="button"
                disabled={nodes.length === 0}
                onClick={() => {
                  setNodes((prev) => autoLayout(prev, edges, id));
                  setDirty(true);
                }}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                <Icon className="h-3 w-3" />
                <span>{isZh ? zh : en}</span>
              </button>
            ))}
          </div>

          <div className="inline-flex items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5">
            <button
              type="button"
              disabled={zoom <= 0.5}
              onClick={() => setZoom((z) => clampZoom(z - 0.1))}
              title={isZh ? "缩小画布" : "Zoom Out"}
              aria-label={isZh ? "缩小画布" : "Zoom Out"}
              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              <ZoomOut className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
              title={isZh ? "重置缩放与视图位置" : "Reset Zoom & Pan"}
              className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 font-mono text-[10.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <span>{Math.round(zoom * 100)}%</span>
              {(zoom !== 1 || pan.x !== 0 || pan.y !== 0) && <RotateCcw className="h-2.5 w-2.5" />}
            </button>
            <button
              type="button"
              disabled={zoom >= 1.5}
              onClick={() => setZoom((z) => clampZoom(z + 0.1))}
              title={isZh ? "放大画布" : "Zoom In"}
              aria-label={isZh ? "放大画布" : "Zoom In"}
              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              <ZoomIn className="h-3 w-3" />
            </button>
          </div>
        </div>

        <div className="flex min-w-0 flex-1 items-center justify-end gap-2">
          <input
            type="text"
            value={goalInput}
            onChange={(e) => setGoalInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !runningRun && !runningAction) void handleRun();
            }}
            placeholder={isZh ? "输入本次工作流的总目标…" : "Enter workflow goal…"}
            className="h-8 min-w-[180px] max-w-md flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 text-xs outline-none focus:border-[var(--border-strong)]"
          />
          {runningRun ? (
            <button
              type="button"
              disabled={runningAction}
              onClick={() => void handleStop()}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-[var(--status-error)] px-3 text-xs font-medium text-[var(--status-contrast)] hover:opacity-90 disabled:opacity-50"
            >
              <Square className="h-3 w-3 fill-current" />
              <span>{isZh ? "停止运行" : "Stop"}</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={runningAction || nodes.length === 0}
              onClick={() => void handleRun()}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
            >
              <Play className="h-3 w-3 fill-current" />
              <span>{isZh ? "运行工作流" : "Run"}</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {sidebarOpen && (
          <aside className="flex w-68 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)]">
            <div className="border-b border-[var(--border-subtle)] p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                  {isZh ? "工作流管理" : "Workflows"}
                </span>
                <button
                  type="button"
                  onClick={handleCreateNew}
                  className="inline-flex h-6 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[11px] hover:bg-[var(--bg-hover)]"
                >
                  <Plus className="h-3 w-3" />
                  <span>{isZh ? "新建" : "New"}</span>
                </button>
              </div>
              <select
                value={activeWorkflowId ?? ""}
                disabled={loadingList || workflows.length === 0}
                onChange={(e) => {
                  const found = workflows.find((w) => w.id === e.target.value);
                  if (found) {
                    hydrate(found);
                    void loadRuns(found.id);
                  }
                }}
                className="h-8 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-xs outline-none focus:border-[var(--border-strong)] disabled:opacity-50"
              >
                {workflows.length === 0 ? (
                  <option value="">
                    {loadingList
                      ? isZh
                        ? "加载中…"
                        : "Loading…"
                      : isZh
                        ? "暂无已保存工作流"
                        : "No workflows"}
                  </option>
                ) : (
                  <>
                    {!activeWorkflowId && (
                      <option value="">{isZh ? "（新建草稿）" : "(New Draft)"}</option>
                    )}
                    {workflows.map((wf) => (
                      <option key={wf.id} value={wf.id}>
                        {wf.name} ({wf.nodes.length})
                      </option>
                    ))}
                  </>
                )}
              </select>
              <div className="mt-2 flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSave()}
                  className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded-md bg-[var(--accent-neutral)] px-2.5 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-50"
                >
                  <Save className="h-3 w-3" />
                  <span>
                    {saving ? (isZh ? "保存中…" : "Saving…") : isZh ? "保存改动" : "Save"}
                  </span>
                </button>
                {activeWorkflowId &&
                  (confirmDeleteId === activeWorkflowId ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={deleting}
                        onClick={() => void handleDelete(activeWorkflowId)}
                        className="inline-flex h-7 items-center gap-1 rounded-md bg-[var(--status-error)] px-2 text-[11px] font-medium text-[var(--status-contrast)] hover:opacity-90 disabled:opacity-50"
                      >
                        <Check className="h-3 w-3" />
                        <span>{isZh ? "确认" : "OK"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="inline-flex h-7 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                      >
                        {isZh ? "取消" : "Cancel"}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(activeWorkflowId)}
                      title={isZh ? "删除当前工作流" : "Delete workflow"}
                      className="inline-flex h-7 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[var(--status-error)] hover:bg-[var(--status-error-soft)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  ))}
              </div>
            </div>

            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3">
              <div className="mb-4">
                <div className="mb-2 flex items-center justify-between gap-1">
                  <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                    <MessageSquare className="h-3 w-3" />
                    <span>{isZh ? "会话节点" : "Sessions"}</span>
                  </span>
                  <div className="inline-flex rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[10px]">
                    {(["project", "all"] as const).map((sc) => (
                      <button
                        key={sc}
                        type="button"
                        onClick={() => setSessionScope(sc)}
                        className={`rounded px-1.5 py-0.5 ${sessionScope === sc ? "bg-[var(--bg-active)] text-[var(--text-primary)]" : "text-[var(--text-muted)]"}`}
                      >
                        {sc === "project" ? (isZh ? "当前项目" : "Project") : isZh ? "全部" : "All"}
                      </button>
                    ))}
                  </div>
                </div>
                {filteredSessions.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-[var(--border-subtle)] px-2.5 py-3 text-center text-[11px] text-[var(--text-muted)]">
                    {isZh ? "暂无可用会话" : "No sessions"}
                  </div>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    {filteredSessions.map((sess) => (
                      <button
                        key={sess.id}
                        type="button"
                        onClick={() =>
                          addNode({
                            kind: "session",
                            label: sess.title || sess.id.slice(0, 8),
                            sessionId: sess.id,
                            botId: null,
                          })
                        }
                        className="group flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-left hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-medium">
                            {sess.title || sess.id.slice(0, 8)}
                          </div>
                          <div className="truncate text-[10.5px] text-[var(--text-muted)]">
                            {(sess.projectId ? projectMap.get(sess.projectId) : null) ??
                              (isZh ? "全局会话" : "Global")}
                          </div>
                        </div>
                        <Plus className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] group-hover:text-[var(--text-primary)]" />
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                  <Bot className="h-3 w-3" />
                  <span>{isZh ? "Bot 节点" : "Bots"}</span>
                </div>
                {bots.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-[var(--border-subtle)] px-2.5 py-3 text-center text-[11px] text-[var(--text-muted)]">
                    {isZh ? "暂未配置 Bot" : "No bots configured"}
                  </div>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    {bots.map((bot: MemoryBotProfile) => (
                      <button
                        key={bot.id}
                        type="button"
                        onClick={() =>
                          addNode({ kind: "bot", label: bot.name, sessionId: null, botId: bot.id })
                        }
                        className="group flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-left hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-medium">{bot.name}</div>
                          {bot.description && (
                            <div className="truncate text-[10.5px] text-[var(--text-muted)]">
                              {bot.description}
                            </div>
                          )}
                        </div>
                        <Plus className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] group-hover:text-[var(--text-primary)]" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </aside>
        )}

        {/* Center Canvas */}
        <div
          className={`relative min-h-0 min-w-0 flex-1 overflow-auto bg-[var(--bg-canvas)] ${
            panning ? "cursor-grabbing select-none" : "cursor-grab"
          }`}
          style={{
            backgroundImage: "radial-gradient(circle, var(--border-strong) 1px, transparent 1px)",
            backgroundSize: `${Math.round(22 * zoom)}px ${Math.round(22 * zoom)}px`,
            backgroundPosition: `${pan.x}px ${pan.y}px`,
          }}
          onPointerDown={onCanvasPointerDown}
          onPointerMove={onCanvasPointerMove}
          onPointerUp={onCanvasPointerUp}
          onPointerCancel={onCanvasPointerUp}
        >
          {connectingSource && (
            <div className="sticky top-3 z-30 mx-auto flex w-fit items-center gap-2.5 rounded-full border border-[var(--status-info-border)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-xs shadow-sm">
              <Link2 className="h-3.5 w-3.5 text-[var(--status-info)]" />
              <span>
                {isZh
                  ? `正在从「${connectingSource.label}」连线，点击目标节点完成`
                  : `Connecting from "${connectingSource.label}" — click target`}
              </span>
              <button
                type="button"
                onClick={() => setConnectingFromId(null)}
                className="rounded px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              >
                {isZh ? "取消" : "Cancel"}
              </button>
            </div>
          )}

          {nodes.length === 0 ? (
            <div className="flex h-full min-h-[400px] items-center justify-center p-6">
              <div className="flex max-w-sm flex-col items-center rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] px-6 py-8 text-center">
                <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
                  <Workflow className="h-5 w-5" />
                </div>
                <h3 className="text-sm font-semibold">
                  {isZh ? "编排你的多会话协作工作流" : "Orchestrate Multi-Session Workflows"}
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-muted)]">
                  {isZh
                    ? "从左侧一键添加会话或 Bot 节点，拖拽定位并用连线定义串联交接、并行分发、汇聚归并或互审回路。"
                    : "Add session or bot nodes from the left, drag to position, and connect them with directed edges."}
                </p>
                {!sidebarOpen && (
                  <button
                    type="button"
                    onClick={() => setSidebarOpen(true)}
                    className="mt-4 inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
                  >
                    <PanelLeftOpen className="h-3.5 w-3.5" />
                    <span>{isZh ? "打开节点工具栏" : "Open Toolbar"}</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div
              className="relative"
              style={{
                width: canvasSize.width,
                height: canvasSize.height,
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                transformOrigin: "0 0",
              }}
            >
              <WorkflowEdgeLayer
                width={canvasSize.width}
                height={canvasSize.height}
                edges={edges}
                nodeMap={nodeMap}
                selectedEdgeId={selectedEdgeId}
                nodeStates={nodeStates}
                isRunning={runningRun !== null}
                isZh={isZh}
                onSelectEdge={setSelectedEdgeId}
              />
              {nodes.map((node) => (
                <WorkflowNodeCard
                  key={node.id}
                  node={node}
                  runState={nodeStates[node.id]}
                  connectingFromId={connectingFromId}
                  isZh={isZh}
                  onPointerDown={onNodePointerDown}
                  onPointerMove={onNodePointerMove}
                  onPointerUp={onNodePointerUp}
                  onRemove={(id) => {
                    setNodes((prev) => prev.filter((n) => n.id !== id));
                    setEdges((prev) => {
                      const next = prev.filter((e) => e.sourceId !== id && e.targetId !== id);
                      if (selectedEdgeId && !next.some((e) => e.id === selectedEdgeId))
                        setSelectedEdgeId(null);
                      return next;
                    });
                    if (connectingFromId === id) setConnectingFromId(null);
                    setDirty(true);
                  }}
                  onStartConnect={(id) => setConnectingFromId((prev) => (prev === id ? null : id))}
                  onFinishConnect={handleCreateEdge}
                />
              ))}
            </div>
          )}
        </div>

        {selectedEdge && (
          <WorkflowEdgeInspector
            edge={selectedEdge}
            nodeMap={nodeMap}
            isZh={isZh}
            onUpdate={(patch) => {
              setEdges((prev) =>
                prev.map((e) => (e.id === selectedEdge.id ? { ...e, ...patch } : e)),
              );
              setDirty(true);
            }}
            onDelete={() => {
              setEdges((prev) => prev.filter((e) => e.id !== selectedEdge.id));
              setSelectedEdgeId(null);
              setDirty(true);
            }}
            onClose={() => setSelectedEdgeId(null)}
          />
        )}
      </div>

      <WorkflowRunHistoryBar
        runs={runs}
        displayedRun={displayedRun}
        open={historyOpen}
        nodeMap={nodeMap}
        isZh={isZh}
        onToggle={() => setHistoryOpen((v) => !v)}
        onSelectRun={setSelectedRunId}
      />
    </div>
  );
}
