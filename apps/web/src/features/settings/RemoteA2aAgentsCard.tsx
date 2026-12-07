import type { A2aInvokeResult, RemoteA2aAgentEntry } from "@agy-desktop/shared";
import { Globe, Loader2, Plus, Send, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

export function RemoteA2aAgentsCard() {
  const { i18n } = useTranslation();
  const isZh = i18n.language.startsWith("zh");
  const agents = useAppStore((s) => s.config.remoteA2aAgents);
  const updateConfig = useAppStore((s) => s.updateConfig);
  const showToast = useAppStore((s) => s.showToast);

  const [discoverUrl, setDiscoverUrl] = useState("");
  const [discovering, setDiscovering] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [promptByAgent, setPromptByAgent] = useState<Record<string, string>>({});
  const [resultByAgent, setResultByAgent] = useState<Record<string, A2aInvokeResult>>({});
  const [expandedTestId, setExpandedTestId] = useState<string | null>(null);

  const agentList: RemoteA2aAgentEntry[] = agents ?? [];

  const handleDiscover = async () => {
    const cleanUrl = discoverUrl.trim();
    if (!cleanUrl) return;
    if (!window.agyDesktop.a2a) {
      showToast(isZh ? "当前宿主未启用 A2A 发现接口" : "A2A discovery API unavailable", "info");
      return;
    }
    setDiscovering(true);
    try {
      const res = await window.agyDesktop.a2a.discover(cleanUrl);
      if (!res.ok || !res.agent) {
        showToast(res.error || (isZh ? "未发现有效的 Agent Card" : "Discovery failed"), "error");
        return;
      }
      const discovered = res.agent;
      const latest = useAppStore.getState().config.remoteA2aAgents ?? [];
      const next = [
        discovered,
        ...latest.filter((a) => a.id !== discovered.id && a.url !== discovered.url),
      ];
      await updateConfig({ remoteA2aAgents: next });
      setDiscoverUrl("");
      showToast(
        isZh ? `已添加远端 Agent：${discovered.name}` : `Added remote agent: ${discovered.name}`,
        "success",
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setDiscovering(false);
    }
  };

  const handleRemove = async (id: string) => {
    const latest = useAppStore.getState().config.remoteA2aAgents ?? [];
    await updateConfig({ remoteA2aAgents: latest.filter((a) => a.id !== id) });
    showToast(isZh ? "已移除远端 Agent" : "Remote agent removed", "info");
  };

  const handleInvoke = async (agent: RemoteA2aAgentEntry) => {
    const msg = (promptByAgent[agent.id] ?? "").trim();
    if (!msg || !window.agyDesktop.a2a) return;
    setTestingId(agent.id);
    try {
      const res = await window.agyDesktop.a2a.invoke({
        url: agent.url,
        agentName: agent.name,
        message: msg,
      });
      setResultByAgent((prev) => ({ ...prev, [agent.id]: res }));
      if (!res.ok && res.error) {
        showToast(res.error, "error");
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      setResultByAgent((prev) => ({
        ...prev,
        [agent.id]: {
          ok: false,
          agentName: agent.name,
          agentUrl: agent.url,
          text: "",
          error: errMsg,
        },
      }));
      showToast(errMsg, "error");
    } finally {
      setTestingId(null);
    }
  };

  return (
    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
      <div className="mb-3">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
          <Globe className="h-3.5 w-3.5 text-[var(--status-info)]" />
          <span>{isZh ? "远端 A2A Agent 发现与委派" : "Remote A2A Agent Discovery"}</span>
        </div>
        <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
          {isZh
            ? "输入远端 Agent 地址自动解析 /.well-known/agent.json，支持保存并在本地一键测试对话。"
            : "Discover remote A2A agents via /.well-known/agent.json and test delegation inline."}
        </p>
      </div>

      <div className="flex items-center gap-2">
        <input
          type="text"
          value={discoverUrl}
          onChange={(e) => setDiscoverUrl(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !discovering) void handleDiscover();
          }}
          placeholder="https://agent.example.com"
          className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
        />
        <button
          type="button"
          disabled={discovering || !discoverUrl.trim()}
          onClick={() => void handleDiscover()}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
        >
          {discovering ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Plus className="h-3.5 w-3.5" />
          )}
          <span>{isZh ? "发现并添加" : "Discover"}</span>
        </button>
      </div>

      {agentList.length === 0 ? (
        <div className="mt-3 rounded-lg border border-dashed border-[var(--border-subtle)] px-3 py-4 text-center text-[11px] text-[var(--text-muted)]">
          {isZh ? "尚未添加远端 A2A Agent" : "No remote A2A agents discovered yet"}
        </div>
      ) : (
        <div className="mt-3 flex flex-col gap-2">
          {agentList.map((agent) => {
            const isTesting = testingId === agent.id;
            const isOpen = expandedTestId === agent.id;
            const invokeRes = resultByAgent[agent.id];
            return (
              <div
                key={agent.id}
                className="flex flex-col gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                        {agent.name}
                      </span>
                      <span className="rounded bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                        A2A v{agent.protocolVersion}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[10.5px] text-[var(--text-muted)]">
                      {agent.url}
                    </div>
                    {agent.description && (
                      <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
                        {agent.description}
                      </p>
                    )}
                    {agent.skills.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {agent.skills.slice(0, 6).map((sk) => (
                          <span
                            key={sk}
                            className="rounded bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)]"
                          >
                            {sk}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedTestId((prev) => (prev === agent.id ? null : agent.id))
                      }
                      className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                    >
                      {isZh ? "测试对话" : "Test"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRemove(agent.id)}
                      aria-label={isZh ? "删除" : "Remove"}
                      className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--status-error-soft)] hover:text-[var(--status-error)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {isOpen && (
                  <div className="flex flex-col gap-2 border-t border-[var(--border-subtle)] pt-2">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={promptByAgent[agent.id] ?? ""}
                        onChange={(e) =>
                          setPromptByAgent((prev) => ({ ...prev, [agent.id]: e.target.value }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !isTesting) void handleInvoke(agent);
                        }}
                        placeholder={
                          isZh ? "输入测试消息发送给该远端 Agent…" : "Send a test prompt…"
                        }
                        className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs text-[var(--text-primary)] outline-none"
                      />
                      <button
                        type="button"
                        disabled={isTesting || !(promptByAgent[agent.id] ?? "").trim()}
                        onClick={() => void handleInvoke(agent)}
                        className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
                      >
                        {isTesting ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Send className="h-3 w-3" />
                        )}
                        <span>{isZh ? "发送" : "Send"}</span>
                      </button>
                    </div>
                    {invokeRes && (
                      <div
                        className={`rounded-lg border px-2.5 py-2 text-[11px] ${
                          invokeRes.ok
                            ? "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-primary)]"
                            : "border-[var(--status-error)]/35 bg-[var(--status-error-soft)] text-[var(--status-error)]"
                        }`}
                      >
                        <pre className="selectable-content max-h-28 overflow-y-auto whitespace-pre-wrap font-sans">
                          {invokeRes.ok ? invokeRes.text || "(empty response)" : invokeRes.error}
                        </pre>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
