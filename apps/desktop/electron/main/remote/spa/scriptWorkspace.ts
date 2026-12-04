export const REMOTE_SPA_SCRIPT_WORKSPACE = `  function createEmptyWsTools() {
    return {
      open: false,
      tab: "files", // "files" | "bg" | "preview"
      // #5 Files
      treeLoading: false,
      treeError: null,
      projectPath: null,
      treeEntries: [],
      expandedDirs: new Set(),
      loadingDirs: new Set(),
      fileFilter: "",
      viewingFile: null, // { path, content, truncated, language }
      fileReadLoading: false,
      fileReadError: null,
      // #6 Bg Processes
      bgLoading: false,
      bgError: null,
      bgProcesses: [],
      selectedBgId: null,
      bgOutput: "",
      bgOutputTruncated: false,
      bgOutputLoading: false,
      bgStoppingIds: new Set(),
      // #8 Preview
      previewLoading: false,
      previewError: null,
      previewTargets: [],
      selectedPreviewId: null,
      previewViewport: "mobile", // "mobile" | "desktop"
      previewContentLoading: false,
      previewContentError: null,
      previewHtml: "",
      previewSrcUrl: "",
    };
  }

  let wsTools = createEmptyWsTools();
  let wsTreeSeq = 0;
  let wsFileSeq = 0;
  let wsBgListSeq = 0;
  let wsBgOutSeq = 0;
  let wsPreviewSeq = 0;
  let wsBgPollTimer = null;

  function stopWsBgPoll() {
    if (wsBgPollTimer) {
      clearInterval(wsBgPollTimer);
      wsBgPollTimer = null;
    }
  }

  function closeWorkspaceToolsState() {
    wsTreeSeq += 1;
    wsFileSeq += 1;
    wsBgListSeq += 1;
    wsBgOutSeq += 1;
    wsPreviewSeq += 1;
    stopWsBgPoll();
    wsTools = createEmptyWsTools();
  }

  function insertFileRefIntoComposer(relPath) {
    if (!relPath) return;
    const box = document.getElementById("promptBox");
    closeAllModals();
    if (state.view !== "chat") {
      state.view = "chat";
      renderViewVisibility();
    }
    if (box) {
      const cur = box.value || "";
      const ref = "@" + relPath + " ";
      const needSpace = cur.length > 0 && !/[\\s(]$/.test(cur);
      box.value = cur + (needSpace ? " " : "") + ref;
      resizePromptBox(box);
      setSessionDraft(state.activeSessionId, box.value);
      updateComposerButton();
      box.focus();
      const end = box.value.length;
      box.setSelectionRange(end, end);
    }
    showToast("已引用 @" + relPath);
  }

  function findTreeNodeByPath(nodes, targetPath) {
    for (const n of nodes || []) {
      if (n.relPath === targetPath) return n;
      if (Array.isArray(n.children) && n.children.length > 0) {
        const hit = findTreeNodeByPath(n.children, targetPath);
        if (hit) return hit;
      }
    }
    return null;
  }

  async function loadWsFileTreeRoot() {
    const sid = state.activeSessionId;
    if (!sid) return;
    if (!state.capabilities.files) {
      wsTools.treeLoading = false;
      wsTools.treeError = "当前桌面端未启用只读文件浏览接口";
      renderWorkspaceToolsModal();
      return;
    }
    const seq = ++wsTreeSeq;
    wsTools.treeLoading = true;
    wsTools.treeError = null;
    renderWorkspaceToolsModal();
    try {
      const res = await api("/api/sessions/" + encodeURIComponent(sid) + "/files/tree?dir=&depth=2");
      if (seq !== wsTreeSeq || !wsTools.open || state.activeSessionId !== sid) return;
      wsTools.projectPath = res.projectPath || null;
      wsTools.treeEntries = Array.isArray(res.entries) ? res.entries : [];
      wsTools.treeLoading = false;
      wsTools.treeError = null;
      renderWorkspaceToolsModal();
    } catch (err) {
      if (seq !== wsTreeSeq || !wsTools.open || state.activeSessionId !== sid) return;
      wsTools.treeLoading = false;
      wsTools.treeError = err && err.message ? err.message : "加载目录树失败";
      renderWorkspaceToolsModal();
    }
  }

  async function toggleWsTreeDir(relPath) {
    const sid = state.activeSessionId;
    if (!sid || !relPath) return;
    if (wsTools.expandedDirs.has(relPath)) {
      wsTools.expandedDirs.delete(relPath);
      renderWorkspaceToolsModal();
      return;
    }
    wsTools.expandedDirs.add(relPath);
    const node = findTreeNodeByPath(wsTools.treeEntries, relPath);
    if (node && node.isDir && (!Array.isArray(node.children) || node.children.length === 0) && !wsTools.loadingDirs.has(relPath)) {
      const expectedTreeSeq = wsTreeSeq;
      wsTools.loadingDirs.add(relPath);
      renderWorkspaceToolsModal();
      try {
        const res = await api(
          "/api/sessions/" + encodeURIComponent(sid) + "/files/tree?dir=" + encodeURIComponent(relPath) + "&depth=2",
        );
        if (expectedTreeSeq !== wsTreeSeq || !wsTools.open || state.activeSessionId !== sid) return;
        const target = findTreeNodeByPath(wsTools.treeEntries, relPath);
        if (target) target.children = Array.isArray(res.entries) ? res.entries : [];
      } catch (err) {
        if (expectedTreeSeq !== wsTreeSeq || !wsTools.open || state.activeSessionId !== sid) return;
        showToast(err && err.message ? err.message : "加载子目录失败");
      } finally {
        wsTools.loadingDirs.delete(relPath);
        if (expectedTreeSeq === wsTreeSeq && wsTools.open && state.activeSessionId === sid) renderWorkspaceToolsModal();
      }
      return;
    }
    renderWorkspaceToolsModal();
  }

  async function openWsFilePreview(relPath) {
    const sid = state.activeSessionId;
    if (!sid || !relPath) return;
    const seq = ++wsFileSeq;
    wsTools.fileReadLoading = true;
    wsTools.fileReadError = null;
    wsTools.viewingFile = { path: relPath, content: "", truncated: false, language: "" };
    renderWorkspaceToolsModal();
    try {
      const res = await api(
        "/api/sessions/" + encodeURIComponent(sid) + "/files/read?path=" + encodeURIComponent(relPath),
      );
      if (seq !== wsFileSeq || !wsTools.open || state.activeSessionId !== sid) return;
      wsTools.viewingFile = {
        path: res.path || relPath,
        content: typeof res.content === "string" ? res.content : "",
        truncated: Boolean(res.truncated),
        language: res.language || "",
      };
      wsTools.fileReadLoading = false;
      wsTools.fileReadError = null;
      renderWorkspaceToolsModal();
    } catch (err) {
      if (seq !== wsFileSeq || !wsTools.open || state.activeSessionId !== sid) return;
      wsTools.fileReadLoading = false;
      wsTools.fileReadError = err && err.message ? err.message : "读取文件失败";
      renderWorkspaceToolsModal();
    }
  }

  async function loadWsBgList(silent = false) {
    const sid = state.activeSessionId;
    if (!sid) return;
    if (!state.capabilities.bgProcesses) {
      wsTools.bgLoading = false;
      wsTools.bgError = "当前桌面端未启用后台命令日志接口";
      renderWorkspaceToolsModal();
      return;
    }
    const seq = ++wsBgListSeq;
    if (!silent) {
      wsTools.bgLoading = true;
      wsTools.bgError = null;
      renderWorkspaceToolsModal();
    }
    try {
      const res = await api("/api/sessions/" + encodeURIComponent(sid) + "/bg?all=1");
      if (seq !== wsBgListSeq || !wsTools.open || state.activeSessionId !== sid) return;
      const list = Array.isArray(res.processes) ? res.processes : [];
      wsTools.bgProcesses = list;
      wsTools.bgLoading = false;
      wsTools.bgError = null;
      if (list.length > 0 && (!wsTools.selectedBgId || !list.some((p) => p.id === wsTools.selectedBgId))) {
        wsTools.selectedBgId = list[0].id;
      } else if (list.length === 0) {
        wsTools.selectedBgId = null;
        wsTools.bgOutput = "";
        stopWsBgPoll();
      }
      renderWorkspaceToolsModal();
      if (wsTools.selectedBgId) {
        await loadWsBgOutput(wsTools.selectedBgId, silent);
        syncWsBgPolling();
      }
    } catch (err) {
      if (seq !== wsBgListSeq || !wsTools.open || state.activeSessionId !== sid) return;
      wsTools.bgLoading = false;
      wsTools.bgError = err && err.message ? err.message : "加载后台进程失败";
      renderWorkspaceToolsModal();
    }
  }

  async function loadWsBgOutput(bgId, silent = false) {
    const sid = state.activeSessionId;
    if (!bgId || !wsTools.open) return;
    const seq = ++wsBgOutSeq;
    if (!silent) {
      wsTools.bgOutputLoading = true;
      renderWorkspaceToolsModal();
    }
    try {
      const res = await api("/api/bg/" + encodeURIComponent(bgId) + "/output");
      if (seq !== wsBgOutSeq || !wsTools.open || state.activeSessionId !== sid || wsTools.selectedBgId !== bgId) return;
      wsTools.bgOutput = typeof res.output === "string" ? res.output : "";
      wsTools.bgOutputTruncated = Boolean(res.truncated);
      wsTools.bgOutputLoading = false;
      renderWorkspaceToolsModal();
      const term = document.getElementById("wsBgTerminal");
      if (term) term.scrollTop = term.scrollHeight;
    } catch (err) {
      if (seq !== wsBgOutSeq || !wsTools.open || state.activeSessionId !== sid || wsTools.selectedBgId !== bgId) return;
      wsTools.bgOutputLoading = false;
      if (!silent) showToast(err && err.message ? err.message : "拉取输出失败");
      renderWorkspaceToolsModal();
    }
  }

  function syncWsBgPolling() {
    stopWsBgPoll();
    if (!wsTools.open || wsTools.tab !== "bg" || !wsTools.selectedBgId) return;
    const proc = (wsTools.bgProcesses || []).find((p) => p.id === wsTools.selectedBgId);
    if (!proc || proc.status !== "running") return;
    const targetId = proc.id;
    const targetSid = state.activeSessionId;
    wsBgPollTimer = setInterval(async () => {
      if (!wsTools.open || wsTools.tab !== "bg" || state.activeSessionId !== targetSid || wsTools.selectedBgId !== targetId) {
        stopWsBgPoll();
        return;
      }
      const seq = ++wsBgListSeq;
      try {
        const listRes = await api("/api/sessions/" + encodeURIComponent(targetSid) + "/bg?all=1");
        if (seq !== wsBgListSeq || !wsTools.open || wsTools.tab !== "bg" || state.activeSessionId !== targetSid || wsTools.selectedBgId !== targetId) {
          return;
        }
        wsTools.bgProcesses = Array.isArray(listRes.processes) ? listRes.processes : [];
        const updated = wsTools.bgProcesses.find((p) => p.id === targetId);
        await loadWsBgOutput(targetId, true);
        if (wsTools.selectedBgId === targetId && (!updated || updated.status !== "running")) {
          stopWsBgPoll();
        }
      } catch {}
    }, 3000);
  }

  async function stopWsBgProcess(bgId) {
    if (!bgId || wsTools.bgStoppingIds.has(bgId)) return;
    wsTools.bgStoppingIds.add(bgId);
    renderWorkspaceToolsModal();
    try {
      await api("/api/bg/" + encodeURIComponent(bgId) + "/stop", { method: "POST" });
      showToast("已发送停止后台进程信号");
      await loadWsBgList(true);
    } catch (err) {
      showToast(err && err.message ? err.message : String(err));
    } finally {
      wsTools.bgStoppingIds.delete(bgId);
      if (wsTools.open) renderWorkspaceToolsModal();
    }
  }

  async function loadWsPreviewTargets() {
    const sid = state.activeSessionId;
    if (!sid) return;
    if (!state.capabilities.preview) {
      wsTools.previewLoading = false;
      wsTools.previewError = "当前桌面端未启用本地实时预览接口";
      renderWorkspaceToolsModal();
      return;
    }
    const seq = ++wsPreviewSeq;
    wsTools.previewLoading = true;
    wsTools.previewError = null;
    renderWorkspaceToolsModal();
    try {
      const res = await api("/api/sessions/" + encodeURIComponent(sid) + "/preview/targets");
      if (seq !== wsPreviewSeq || !wsTools.open || state.activeSessionId !== sid) return;
      const list = Array.isArray(res.targets) ? res.targets : [];
      wsTools.previewTargets = list;
      wsTools.previewLoading = false;
      wsTools.previewError = null;
      if (list.length > 0 && (!wsTools.selectedPreviewId || !list.some((t) => t.id === wsTools.selectedPreviewId))) {
        wsTools.selectedPreviewId = list[0].id;
      } else if (list.length === 0) {
        wsTools.selectedPreviewId = null;
        wsTools.previewHtml = "";
        wsTools.previewSrcUrl = "";
      }
      renderWorkspaceToolsModal();
      const sel = list.find((t) => t.id === wsTools.selectedPreviewId);
      if (sel) await loadWsPreviewContent(sel);
    } catch (err) {
      if (seq !== wsPreviewSeq || !wsTools.open || state.activeSessionId !== sid) return;
      wsTools.previewLoading = false;
      wsTools.previewError = err && err.message ? err.message : "发现预览目标失败";
      renderWorkspaceToolsModal();
    }
  }

  async function loadWsPreviewContent(target) {
    const sid = state.activeSessionId;
    if (!target || !wsTools.open) return;
    const seq = ++wsPreviewSeq;
    wsTools.previewContentLoading = true;
    wsTools.previewContentError = null;
    wsTools.previewHtml = "";
    wsTools.previewSrcUrl = "";
    renderWorkspaceToolsModal();
    try {
      const basePrefix = getApiBasePrefix();
      const rawPath = String(target.path || "/");
      const normPath = rawPath.startsWith("/") ? rawPath : "/" + rawPath;
      const proxyPath = basePrefix + "/api/preview/proxy/" + encodeURIComponent(String(target.port)) + normPath;
      const headers = {};
      if (state.memToken) headers["Authorization"] = "Bearer " + state.memToken;
      let res = await fetch(proxyPath, { method: "GET", headers, credentials: "same-origin" });
      if (res.status === 401) {
        const tkt = await api("/api/events/ticket", { method: "POST" });
        const ticket = tkt && tkt.ticket ? tkt.ticket : "";
        if (ticket) {
          const sep = proxyPath.includes("?") ? "&" : "?";
          res = await fetch(proxyPath + sep + "ticket=" + encodeURIComponent(ticket), {
            method: "GET",
            credentials: "same-origin",
          });
        }
      }
      if (seq !== wsPreviewSeq || !wsTools.open || state.activeSessionId !== sid || wsTools.selectedPreviewId !== target.id) return;
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || ("预览加载失败 (HTTP " + res.status + ")"));
      }
      const html = await res.text();
      if (seq !== wsPreviewSeq || !wsTools.open || state.activeSessionId !== sid || wsTools.selectedPreviewId !== target.id) return;
      wsTools.previewHtml = html;
      wsTools.previewContentLoading = false;
      wsTools.previewContentError = null;
      renderWorkspaceToolsModal();
    } catch (err) {
      if (seq !== wsPreviewSeq || !wsTools.open || state.activeSessionId !== sid || wsTools.selectedPreviewId !== target.id) return;
      wsTools.previewContentLoading = false;
      wsTools.previewContentError = err && err.message ? err.message : "预览加载失败";
      renderWorkspaceToolsModal();
    }
  }

  function openWorkspaceTools(initialTab = "files") {
    if (!state.activeSessionId) {
      showToast("请先选择一个会话");
      return;
    }
    closeAllModals();
    wsTools = createEmptyWsTools();
    wsTools.open = true;
    wsTools.tab = initialTab === "bg" || initialTab === "preview" ? initialTab : "files";
    renderWorkspaceToolsModal();
    if (wsTools.tab === "files") void loadWsFileTreeRoot();
    else if (wsTools.tab === "bg") void loadWsBgList(false);
    else void loadWsPreviewTargets();
  }

  function renderWsTreeNodesHtml(nodes, depth, filterLower) {
    let html = "";
    for (const node of nodes || []) {
      const name = String(node.name || "");
      const rel = String(node.relPath || name);
      if (node.isDir) {
        const children = Array.isArray(node.children) ? node.children : [];
        const childHtml = filterLower
          ? renderWsTreeNodesHtml(children, depth + 1, filterLower)
          : (wsTools.expandedDirs.has(rel) ? renderWsTreeNodesHtml(children, depth + 1, "") : "");
        const selfMatch = !filterLower || rel.toLowerCase().includes(filterLower);
        if (filterLower && !selfMatch && !childHtml) continue;
        const isOpen = filterLower ? true : wsTools.expandedDirs.has(rel);
        const isLoadingDir = wsTools.loadingDirs.has(rel);
        html +=
          '<div class="ws-tree-row" data-ws-dir="' + escapeHtml(rel) + '" style="padding-left:' + (8 + depth * 14) + 'px">' +
            '<span class="ws-tree-name"><span>' + (isOpen ? "📂" : "📁") + '</span><span>' + escapeHtml(name) + '</span>' +
            (isLoadingDir ? '<span style="font-size:10.5px;color:var(--muted)">加载中…</span>' : "") + '</span>' +
            '<span style="color:var(--muted);font-size:11px">' + (isOpen ? "▾" : "›") + '</span>' +
          '</div>' + childHtml;
      } else {
        if (filterLower && !rel.toLowerCase().includes(filterLower)) continue;
        html +=
          '<div class="ws-tree-row" data-ws-file="' + escapeHtml(rel) + '" style="padding-left:' + (8 + depth * 14) + 'px">' +
            '<span class="ws-tree-name" title="' + escapeHtml(rel) + '"><span>📄</span><span>' + escapeHtml(name) + '</span></span>' +
            '<button type="button" class="compact" style="min-height:24px;padding:1px 8px;font-size:11px;flex-shrink:0" data-ws-ref="' + escapeHtml(rel) + '">@ 引用</button>' +
          '</div>';
      }
    }
    return html;
  }

  function renderWorkspaceToolsModal() {
    const host = document.getElementById("modalHost");
    if (!host) return;
    if (!wsTools.open) {
      host.innerHTML = "";
      return;
    }
    let tabBodyHtml = "";

    if (wsTools.tab === "files") {
      if (wsTools.viewingFile) {
        const vf = wsTools.viewingFile;
        let codeHtml = "";
        if (wsTools.fileReadLoading) {
          codeHtml = '<div class="msg system" style="margin:12px">正在读取文件内容…</div>';
        } else if (wsTools.fileReadError) {
          codeHtml = '<div class="msg system" style="margin:12px;color:var(--danger-fg)">' + escapeHtml(wsTools.fileReadError) + '</div>';
        } else {
          const lines = String(vf.content || "").split("\\n");
          codeHtml = lines.map((ln, idx) =>
            '<div class="ws-code-line"><span class="ws-code-ln">' + (idx + 1) + '</span><span class="ws-code-txt">' + escapeHtml(ln) + '</span></div>'
          ).join("");
        }
        tabBodyHtml =
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap">' +
            '<div style="display:flex;align-items:center;gap:6px;min-width:0;flex:1">' +
              '<button type="button" id="wsBackToTreeBtn" class="compact">← 返回</button>' +
              '<span style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;font-weight:650;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + escapeHtml(vf.path) + '">' + escapeHtml(vf.path) + '</span>' +
              (vf.language ? '<span class="badge muted">' + escapeHtml(vf.language) + '</span>' : "") +
            '</div>' +
            '<div style="display:flex;align-items:center;gap:6px;flex-shrink:0">' +
              '<button type="button" id="wsFileRefBtn" class="compact primary">@ 引用</button>' +
              '<button type="button" id="wsFileCopyBtn" class="compact">复制代码</button>' +
            '</div>' +
          '</div>' +
          (vf.truncated ? '<div style="padding:6px 10px;border-radius:10px;background:var(--warn-soft);color:var(--warn-fg);font-size:11.5px">⚠ 文件较长，已按只读安全上限截断展示</div>' : "") +
          '<div class="ws-code-wrap">' + codeHtml + '</div>';
      } else {
        let treeHtml = "";
        if (wsTools.treeLoading) {
          treeHtml = '<div class="msg system">正在加载工作区文件树…</div>';
        } else if (wsTools.treeError) {
          treeHtml = '<div class="msg system" style="color:var(--danger-fg)">' + escapeHtml(wsTools.treeError) + '</div>';
        } else if (!wsTools.projectPath && wsTools.treeEntries.length === 0) {
          treeHtml = '<div class="msg system">当前会话未绑定项目目录，暂无可浏览的工作区文件。</div>';
        } else {
          const fLower = (wsTools.fileFilter || "").trim().toLowerCase();
          const rendered = renderWsTreeNodesHtml(wsTools.treeEntries, 0, fLower);
          treeHtml = rendered || '<div class="msg system">未匹配到符合条件的文件</div>';
        }
        tabBodyHtml =
          '<input id="wsFileFilterInput" placeholder="过滤工作区文件名或路径…" value="' + escapeHtml(wsTools.fileFilter || "") + '" style="min-height:34px;padding:6px 10px;font-size:13px" />' +
          '<div class="ws-scroll">' + treeHtml + '</div>';
      }
    } else if (wsTools.tab === "bg") {
      if (wsTools.bgLoading && wsTools.bgProcesses.length === 0) {
        tabBodyHtml = '<div class="msg system">正在加载后台任务列表…</div>';
      } else if (wsTools.bgError) {
        tabBodyHtml = '<div class="msg system" style="color:var(--danger-fg)">' + escapeHtml(wsTools.bgError) + '</div>';
      } else if (wsTools.bgProcesses.length === 0) {
        tabBodyHtml = '<div class="msg system">当前没有记录中的后台命令进程。</div>';
      } else {
        const cardsHtml = wsTools.bgProcesses.map((p) => {
          const sel = p.id === wsTools.selectedBgId;
          const isRunning = p.status === "running";
          const stLabel = isRunning ? "运行中" : p.status === "failed" || (typeof p.exitCode === "number" && p.exitCode !== 0) ? "异常结束" : "已结束";
          const stCls = isRunning ? "in_progress" : (p.status === "failed" || (typeof p.exitCode === "number" && p.exitCode !== 0)) ? "failed" : "completed";
          const durMs = p.startedAt ? Math.max(0, (p.endedAt || Date.now()) - p.startedAt) : 0;
          const stopping = wsTools.bgStoppingIds.has(p.id);
          return (
            '<div class="ws-bg-card' + (sel ? " selected" : "") + '" data-ws-bg-select="' + escapeHtml(p.id) + '">' +
              '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px">' +
                '<span style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;font-weight:650;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1" title="' + escapeHtml(p.command || "") + '">' + escapeHtml(p.command || p.id) + '</span>' +
                '<span class="tool-status ' + stCls + '">' + stLabel + '</span>' +
                (isRunning ? '<button type="button" class="compact danger" style="min-height:24px;padding:1px 8px;font-size:11px" data-ws-bg-stop="' + escapeHtml(p.id) + '"' + (stopping ? " disabled" : "") + '>' + (stopping ? "停止中…" : "停止") + '</button>' : "") +
              '</div>' +
              '<div style="font-size:11px;color:var(--muted);display:flex;gap:10px;flex-wrap:wrap">' +
                (typeof p.exitCode === "number" ? '<span>退出码: ' + escapeHtml(p.exitCode) + '</span>' : "") +
                (durMs > 0 ? '<span>耗时: ' + escapeHtml(formatProcDuration(durMs) || "<1s") + '</span>' : "") +
                (p.cwd ? '<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + escapeHtml(p.cwd) + '</span>' : "") +
              '</div>' +
            '</div>'
          );
        }).join("");
        const termText = wsTools.bgOutputLoading && !wsTools.bgOutput
          ? "正在拉取进程日志…"
          : (wsTools.bgOutput || "(暂无输出日志)");
        tabBodyHtml =
          '<div class="ws-scroll" style="gap:6px">' + cardsHtml + '</div>' +
          (wsTools.bgOutputTruncated ? '<div style="font-size:11px;color:var(--warn-fg)">⚠ 仅展示最新尾部日志（已按安全上限截断）</div>' : "") +
          '<pre id="wsBgTerminal" class="ws-terminal">' + escapeHtml(termText) + '</pre>';
      }
    } else {
      // #8 Preview tab
      const targets = wsTools.previewTargets || [];
      const activeTarget = targets.find((t) => t.id === wsTools.selectedPreviewId) || null;
      if (wsTools.previewLoading && targets.length === 0) {
        tabBodyHtml = '<div class="msg system">正在探测桌面端 Preview 与本地 Dev Server…</div>';
      } else if (wsTools.previewError) {
        tabBodyHtml = '<div class="msg system" style="color:var(--danger-fg)">' + escapeHtml(wsTools.previewError) + '</div>';
      } else if (targets.length === 0) {
        tabBodyHtml = '<div class="msg system">未发现活跃的本地 Dev Server 或桌面预览页，启动开发服务器后点击刷新重试。</div>';
      } else {
        const targetBtns = targets.map((t) =>
          '<button type="button" class="compact ' + (t.id === wsTools.selectedPreviewId ? "primary" : "") + '" style="min-height:28px;padding:2px 10px" data-ws-preview-target="' + escapeHtml(t.id) + '">' +
            escapeHtml((t.title || "Port " + t.port) + " :" + t.port) +
          '</button>'
        ).join("");
        let stageInner = "";
        if (wsTools.previewContentLoading) {
          stageInner = '<div class="msg system" style="margin:auto">正在通过受控代理加载预览页面…</div>';
        } else if (wsTools.previewContentError) {
          stageInner = '<div class="msg system" style="margin:auto;color:var(--danger-fg)">' + escapeHtml(wsTools.previewContentError) + '</div>';
        } else if (activeTarget) {
          stageInner =
            '<iframe id="wsPreviewIframe" class="ws-preview-frame' + (wsTools.previewViewport === "mobile" ? " mobile-vp" : "") + '"' +
            ' title="本地预览" sandbox="allow-scripts allow-forms" referrerpolicy="no-referrer"></iframe>';
        }
        tabBodyHtml =
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">' +
            '<div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;min-width:0">' + targetBtns + '</div>' +
            '<div style="display:inline-flex;align-items:center;gap:4px;flex-shrink:0">' +
              '<button type="button" class="compact ' + (wsTools.previewViewport === "mobile" ? "primary" : "") + '" style="min-height:28px;padding:2px 9px" data-ws-vp="mobile">📱 手机</button>' +
              '<button type="button" class="compact ' + (wsTools.previewViewport === "desktop" ? "primary" : "") + '" style="min-height:28px;padding:2px 9px" data-ws-vp="desktop">🖥 桌面</button>' +
            '</div>' +
          '</div>' +
          '<div class="ws-preview-stage">' + stageInner + '</div>';
      }
    }

    host.innerHTML =
      '<div class="modal-backdrop" id="wsToolsBackdrop">' +
        '<div class="ws-modal-card" role="dialog" aria-modal="true">' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px">' +
            '<h2 style="margin:0;font-size:15.5px">🧰 工作区工具箱</h2>' +
            '<div style="display:flex;align-items:center;gap:6px">' +
              '<button type="button" id="wsRefreshBtn" class="compact">↻ 刷新</button>' +
              '<button type="button" id="wsCloseBtn" class="icon-pill" aria-label="关闭工作区工具箱">✕</button>' +
            '</div>' +
          '</div>' +
          '<div class="ws-tabs">' +
            '<button type="button" class="ws-tab-btn ' + (wsTools.tab === "files" ? "active" : "") + '" data-ws-tab="files">📁 文件</button>' +
            '<button type="button" class="ws-tab-btn ' + (wsTools.tab === "bg" ? "active" : "") + '" data-ws-tab="bg">⚙ 后台</button>' +
            '<button type="button" class="ws-tab-btn ' + (wsTools.tab === "preview" ? "active" : "") + '" data-ws-tab="preview">🌐 预览</button>' +
          '</div>' +
          '<div class="ws-body">' + tabBodyHtml + '</div>' +
        '</div>' +
      '</div>';

    // Set iframe srcdoc safely via DOM property to avoid double-escaping
    const previewFrame = document.getElementById("wsPreviewIframe");
    if (previewFrame && wsTools.previewHtml) {
      previewFrame.srcdoc = wsTools.previewHtml;
    }

    const close = () => {
      closeWorkspaceToolsState();
      host.innerHTML = "";
    };
    document.getElementById("wsCloseBtn").onclick = close;
    document.getElementById("wsToolsBackdrop").onclick = (ev) => {
      if (ev.target && ev.target.id === "wsToolsBackdrop") close();
    };
    document.getElementById("wsRefreshBtn").onclick = () => {
      if (wsTools.tab === "files") {
        if (wsTools.viewingFile) void openWsFilePreview(wsTools.viewingFile.path);
        else void loadWsFileTreeRoot();
      } else if (wsTools.tab === "bg") {
        void loadWsBgList(false);
      } else {
        void loadWsPreviewTargets();
      }
    };

    host.querySelectorAll("[data-ws-tab]").forEach((btn) => {
      btn.onclick = () => {
        const nextTab = btn.getAttribute("data-ws-tab");
        if (!nextTab || nextTab === wsTools.tab) return;
        stopWsBgPoll();
        wsTools.tab = nextTab;
        renderWorkspaceToolsModal();
        if (nextTab === "files" && wsTools.treeEntries.length === 0 && !wsTools.treeLoading) {
          void loadWsFileTreeRoot();
        } else if (nextTab === "bg") {
          void loadWsBgList(false);
        } else if (nextTab === "preview") {
          void loadWsPreviewTargets();
        }
      };
    });

    const filterInput = document.getElementById("wsFileFilterInput");
    if (filterInput) {
      filterInput.oninput = () => {
        const pos = filterInput.selectionStart;
        wsTools.fileFilter = filterInput.value || "";
        renderWorkspaceToolsModal();
        const nextInput = document.getElementById("wsFileFilterInput");
        if (nextInput) {
          nextInput.focus();
          if (typeof pos === "number") nextInput.setSelectionRange(pos, pos);
        }
      };
    }

    const backTreeBtn = document.getElementById("wsBackToTreeBtn");
    if (backTreeBtn) {
      backTreeBtn.onclick = () => {
        wsTools.viewingFile = null;
        wsTools.fileReadError = null;
        renderWorkspaceToolsModal();
      };
    }
    const fileRefBtn = document.getElementById("wsFileRefBtn");
    if (fileRefBtn && wsTools.viewingFile) {
      fileRefBtn.onclick = () => insertFileRefIntoComposer(wsTools.viewingFile.path);
    }
    const fileCopyBtn = document.getElementById("wsFileCopyBtn");
    if (fileCopyBtn && wsTools.viewingFile) {
      fileCopyBtn.onclick = () => copyPlainText(wsTools.viewingFile.content || "", "已复制文件内容");
    }

    host.querySelectorAll("[data-ws-dir]").forEach((row) => {
      row.onclick = () => {
        const rel = row.getAttribute("data-ws-dir");
        if (rel) void toggleWsTreeDir(rel);
      };
    });
    host.querySelectorAll("[data-ws-ref]").forEach((btn) => {
      btn.onclick = (ev) => {
        ev.stopPropagation();
        const rel = btn.getAttribute("data-ws-ref");
        if (rel) insertFileRefIntoComposer(rel);
      };
    });
    host.querySelectorAll("[data-ws-file]").forEach((row) => {
      row.onclick = () => {
        const rel = row.getAttribute("data-ws-file");
        if (rel) void openWsFilePreview(rel);
      };
    });

    host.querySelectorAll("[data-ws-bg-stop]").forEach((btn) => {
      btn.onclick = (ev) => {
        ev.stopPropagation();
        const id = btn.getAttribute("data-ws-bg-stop");
        if (id) void stopWsBgProcess(id);
      };
    });
    host.querySelectorAll("[data-ws-bg-select]").forEach((card) => {
      card.onclick = () => {
        const id = card.getAttribute("data-ws-bg-select");
        if (!id || id === wsTools.selectedBgId) return;
        wsTools.selectedBgId = id;
        wsTools.bgOutput = "";
        renderWorkspaceToolsModal();
        void loadWsBgOutput(id, false).then(() => syncWsBgPolling());
      };
    });

    host.querySelectorAll("[data-ws-preview-target]").forEach((btn) => {
      btn.onclick = () => {
        const tid = btn.getAttribute("data-ws-preview-target");
        const found = (wsTools.previewTargets || []).find((t) => t.id === tid);
        if (!found) return;
        wsTools.selectedPreviewId = found.id;
        void loadWsPreviewContent(found);
      };
    });
    host.querySelectorAll("[data-ws-vp]").forEach((btn) => {
      btn.onclick = () => {
        const vp = btn.getAttribute("data-ws-vp");
        if (vp === "mobile" || vp === "desktop") {
          wsTools.previewViewport = vp;
          renderWorkspaceToolsModal();
        }
      };
    });
  }

  function copyPlainText(text, successMsg) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      navigator.clipboard.writeText(text).then(() => showToast(successMsg)).catch(() => showToast("复制失败"));
      return;
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      showToast(successMsg);
    } catch {
      showToast("复制失败");
    }
  }

  function quoteAssistantText(rawText) {
    const box = document.getElementById("promptBox");
    if (!box) return;
    const cleaned = String(rawText || "")
      .replace(/<!--\\s*FOLLOW_UPS:[\\s\\S]*?-->/g, "")
      .replace(/\\s+/g, " ")
      .trim()
      .slice(0, 160);
    if (!cleaned) return;
    const quoteBlock = "> " + cleaned + (rawText.trim().length > 160 ? "…" : "") + "\\n\\n";
    const cur = box.value || "";
    box.value = cur.trim() ? cur.replace(/\\s+$/, "") + "\\n\\n" + quoteBlock : quoteBlock;
    resizePromptBox(box);
    setSessionDraft(state.activeSessionId, box.value);
    updateComposerButton();
    box.focus();
    const end = box.value.length;
    box.setSelectionRange(end, end);
    showToast("已引用到输入框");
  }

  function formatRelTime(ts) {
    if (!ts) return "";
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 60) return "刚刚";
    if (diffSec < 3600) return Math.floor(diffSec / 60) + "分钟前";
    if (diffSec < 86400) return Math.floor(diffSec / 3600) + "小时前";
    return Math.floor(diffSec / 86400) + "天前";
  }

  function countApprovalsForSession(sid) {
    let n = 0;
    for (const p of state.approvals.permissions || []) if (p.sessionId === sid) n++;
    for (const a of state.approvals.asks || []) if (a.sessionId === sid) n++;
    for (const pl of state.approvals.plans || []) if (pl.sessionId === sid && pl.status === "pending") n++;
    return n;
  }

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs && typeof attrs === "object") {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === "className") node.className = String(v);
        else if (k === "textContent") node.textContent = String(v);
        else if (k === "disabled") node.disabled = Boolean(v);
        else if (k.startsWith("on") && typeof v === "function") node[k] = v;
        else node.setAttribute(k, String(v));
      }
    }
    if (Array.isArray(children)) {
      for (const child of children) {
        if (child === undefined || child === null || child === false) continue;
        if (typeof child === "string" || typeof child === "number") {
          node.appendChild(document.createTextNode(String(child)));
        } else {
          node.appendChild(child);
        }
      }
    }
    return node;
  }

  function getActiveComputerGrant() {
    const policy = state.computerPolicy;
    if (!policy || !policy.enabled) return null;
    const grant = policy.activeGrant;
    if (!grant || grant.revoked) return null;
    const now = Date.now();
    if (!(Number(grant.expiresAt) > now)) return null;
    if (!(Number(grant.stepsUsed || 0) < Number(grant.maxSteps || 0))) return null;
    return grant;
  }

  function formatComputerCountdown(ms) {
    const totalSec = Math.max(0, Math.ceil(ms / 1000));
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return String(mins).padStart(2, "0") + ":" + String(secs).padStart(2, "0");
  }

  function getComputerGrantDefaults() {
    const policy = state.computerPolicy;
    const steps = Math.max(1, Number((policy && policy.defaultMaxSteps) || 20));
    const ttlSec = Math.max(60, Number((policy && policy.defaultTtlSeconds) || 300));
    const mins = Math.max(1, Math.round(ttlSec / 60));
    return { steps, mins };
  }

  function stopComputerUseTimer() {
    if (computerUseTimer) {
      clearInterval(computerUseTimer);
      computerUseTimer = null;
    }
  }

  function syncComputerUseTimer(active) {
    if (!active) {
      stopComputerUseTimer();
      return;
    }
    if (computerUseTimer) return;
    computerUseTimer = setInterval(() => {
      const grant = getActiveComputerGrant();
      if (!grant) {
        stopComputerUseTimer();
        renderComputerUseBar();
        renderControlsStrip();
        return;
      }
      const cd = document.getElementById("computerUseCountdown");
      if (cd) {
        cd.textContent = formatComputerCountdown(Math.max(0, Number(grant.expiresAt) - Date.now()));
      } else {
        renderComputerUseBar();
      }
    }, 1000);
  }

  function updateComputerGrantTopButton() {
    const btn = document.getElementById("computerGrantTopBtn");
    if (!btn) return;
    const canPreGrant = Boolean(
      state.capabilities.computerUse &&
      !getActiveComputerGrant() &&
      (!state.computerPolicy || state.computerPolicy.enabled !== false),
    );
    btn.classList.toggle("hidden", !canPreGrant);
    btn.disabled = Boolean(state.computerBusy);
  }

  function renderComputerUseBar() {
    updateComputerGrantTopButton();
    const bar = document.getElementById("computerUseBar");
    if (!bar) return;
    bar.replaceChildren();
    bar.className = "computer-use-bar";

    if (!state.capabilities.computerUse) {
      stopComputerUseTimer();
      bar.classList.add("hidden");
      return;
    }

    const activeGrant = getActiveComputerGrant();
    if (activeGrant) {
      bar.classList.add("state-active");
      const maxSteps = Math.max(0, Number(activeGrant.maxSteps || 0));
      const stepsUsed = Math.max(0, Number(activeGrant.stepsUsed || 0));
      const remainingSteps = Math.max(0, maxSteps - stepsUsed);
      const remainMs = Math.max(0, Number(activeGrant.expiresAt) - Date.now());

      const mainChildren = [
        el("span", { className: "cu-title-row" }, [
          el("span", { className: "cu-dot", "aria-hidden": "true" }),
          el("span", { textContent: "电脑操控中" }),
        ]),
        el("span", { className: "cu-metrics" }, [
          el("span", { className: "cu-chip", textContent: "剩余 " + remainingSteps + "/" + maxSteps + " 步" }),
          el("span", {
            className: "cu-chip",
            id: "computerUseCountdown",
            textContent: formatComputerCountdown(remainMs),
          }),
        ]),
      ];
      if (state.computerLastAction) {
        const lastText = String(state.computerLastAction);
        mainChildren.push(
          el("span", {
            className: "cu-detail",
            title: lastText,
            textContent: "最近：" + lastText,
          }),
        );
      }

      const actionsEl = el("div", { className: "cu-actions" }, [
        el("button", {
          type: "button",
          className: "compact cu-stop-btn",
          disabled: Boolean(state.computerBusy),
          textContent: state.computerBusy ? "停止中…" : "紧急停止",
          onclick: () => void triggerComputerEmergencyStop(),
        }),
      ]);

      bar.appendChild(el("div", { className: "cu-main" }, mainChildren));
      bar.appendChild(actionsEl);
      syncComputerUseTimer(true);
      return;
    }

    stopComputerUseTimer();

    const prompt = state.computerGrantPrompt;
    const promptMatches = Boolean(
      prompt && (!prompt.sessionId || prompt.sessionId === state.activeSessionId),
    );
    if (promptMatches) {
      bar.classList.add("state-prompt");
      const { steps, mins } = getComputerGrantDefaults();
      const rawReason = String(prompt.reason || "").trim();
      const rawTool = String(prompt.toolName || "").trim();
      const reasonSummary = rawReason
        ? (rawTool && !rawReason.includes(rawTool) ? (rawTool + "：" + rawReason) : rawReason)
        : (rawTool || "请求临时桌面操控权限");

      const mainEl = el("div", { className: "cu-main" }, [
        el("span", { className: "cu-title-row" }, [
          el("span", { textContent: "AI 请求电脑操控授权" }),
        ]),
        el("span", { className: "cu-detail", textContent: reasonSummary }),
      ]);

      const actionsEl = el("div", { className: "cu-actions" }, [
        el("button", {
          type: "button",
          className: "compact primary",
          disabled: Boolean(state.computerBusy),
          textContent: state.computerBusy
            ? "授权中…"
            : ("授予临时租约（" + steps + " 步 / " + mins + " 分钟）"),
          onclick: () => void grantComputerUseLease(),
        }),
        el("button", {
          type: "button",
          className: "compact ghost cu-close-btn",
          "aria-label": "关闭授权提示",
          title: "关闭提示",
          textContent: "✕",
          onclick: () => {
            state.computerGrantPrompt = null;
            renderComputerUseBar();
          },
        }),
      ]);

      bar.appendChild(mainEl);
      bar.appendChild(actionsEl);
      return;
    }

    bar.classList.add("hidden");
  }

  async function refreshComputerStatus() {
    if (!state.capabilities.computerUse) {
      stopComputerUseTimer();
      state.computerPolicy = null;
      state.computerGrantPrompt = null;
      state.computerLastAction = null;
      renderComputerUseBar();
      return;
    }
    try {
      const data = await api("/api/computer/status");
      state.computerPolicy = data && data.policy ? data.policy : null;
      state.computerGrantPrompt = data && data.pendingGrantPrompt ? data.pendingGrantPrompt : null;
      state.computerLastAction = data && data.lastActionLabel ? String(data.lastActionLabel) : null;
      if (data && typeof data.emergencyShortcut === "string") {
        state.computerEmergencyShortcut = data.emergencyShortcut;
      }
      renderComputerUseBar();
      renderControlsStrip();
    } catch {}
  }

  async function grantComputerUseLease() {
    if (state.computerBusy || !state.capabilities.computerUse) return;
    state.computerBusy = true;
    renderComputerUseBar();
    renderControlsStrip();
    try {
      const res = await api("/api/computer/grant", {
        method: "POST",
        body: JSON.stringify({ sessionId: state.activeSessionId || null }),
      });
      if (res && res.policy) {
        state.computerPolicy = res.policy;
      }
      state.computerGrantPrompt = null;
      showToast("已授予电脑操控临时租约");
    } catch (err) {
      showToast(err && err.message ? err.message : String(err));
    } finally {
      state.computerBusy = false;
      renderComputerUseBar();
      renderControlsStrip();
    }
  }

  async function triggerComputerEmergencyStop() {
    if (state.computerBusy) return;
    state.computerBusy = true;
    renderComputerUseBar();
    renderControlsStrip();
    try {
      const res = await api("/api/computer/emergency-stop", {
        method: "POST",
        body: JSON.stringify({}),
      });
      if (res && res.policy) {
        state.computerPolicy = res.policy;
      }
      state.computerGrantPrompt = null;
      showToast("已紧急停止电脑操控");
    } catch (err) {
      showToast(err && err.message ? err.message : String(err));
    } finally {
      state.computerBusy = false;
      renderComputerUseBar();
      renderControlsStrip();
    }
  }

  function renderGlobalApprovalBanner() {
    const banner = document.getElementById("globalBanner");
    const menuBadge = document.getElementById("menuBadge");
    if (!banner || !menuBadge) return;
    const total =
      (state.approvals.permissions || []).length +
      (state.approvals.asks || []).length +
      (state.approvals.plans || []).filter((p) => p.status === "pending").length;
    menuBadge.textContent = String(total);
    menuBadge.classList.toggle("hidden", total === 0);

    const otherList = [];
    for (const p of state.approvals.permissions || []) if (p.sessionId !== state.activeSessionId) otherList.push(p.sessionId);
    for (const a of state.approvals.asks || []) if (a.sessionId !== state.activeSessionId) otherList.push(a.sessionId);
    for (const pl of state.approvals.plans || []) if (pl.sessionId !== state.activeSessionId && pl.status === "pending") otherList.push(pl.sessionId);

    if (otherList.length === 0) {
      banner.classList.add("hidden");
      return;
    }
    const targetSid = otherList[0];
    banner.innerHTML = '<span>⚠ 其他会话有 <strong>' + otherList.length + '</strong> 项待审批</span><span>点击前往 →</span>';
    banner.classList.remove("hidden");
    banner.onclick = () => {
      state.view = "chat";
      renderViewVisibility();
      void selectSession(targetSid);
    };
  }
`;
