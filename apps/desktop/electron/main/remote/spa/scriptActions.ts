export const REMOTE_SPA_SCRIPT_ACTIONS = `  function openGitCommitModal() {
    const sid = state.activeSessionId;
    if (!sid) return;
    if (!state.capabilities.gitCommit) {
      showToast("当前桌面端未启用 Git 提交接口");
      return;
    }
    closeAllModals();
    const host = document.getElementById("modalHost");
    if (!host) return;
    const dirtyCount = state.diff.status ? state.diff.status.dirtyCount : (state.diff.entries || []).length;
    host.innerHTML =
      '<div class="modal-backdrop" id="gitCommitBackdrop">' +
        '<div class="modal-card" role="dialog" aria-modal="true">' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px">' +
            '<h2 style="margin:0">✓ Git 提交变更</h2>' +
            '<button type="button" id="gitCommitCloseBtn" class="icon-pill" aria-label="关闭">✕</button>' +
          '</div>' +
          '<div style="font-size:12px;color:var(--muted)">将暂存并提交当前工作区的 <strong>' + dirtyCount + '</strong> 个改动文件（仅本地 commit，不会自动 push）。</div>' +
          '<div class="chip-row">' +
            '<button type="button" class="prefix-chip" data-commit-prefix="feat: ">feat:</button>' +
            '<button type="button" class="prefix-chip" data-commit-prefix="fix: ">fix:</button>' +
            '<button type="button" class="prefix-chip" data-commit-prefix="refactor: ">refactor:</button>' +
            '<button type="button" class="prefix-chip" data-commit-prefix="chore: ">chore:</button>' +
          '</div>' +
          '<label class="field-label">' +
            '<span>提交说明（必填，最多 500 字）</span>' +
            '<textarea id="gitCommitMsgInput" rows="3" maxlength="500" placeholder="例如：feat: 补齐局域网 WebUI 工作区工具箱"></textarea>' +
          '</label>' +
          '<div class="approval-actions">' +
            '<button type="button" id="gitCommitCancelBtn">取消</button>' +
            '<button type="button" id="gitCommitConfirmBtn" class="primary">确认提交</button>' +
          '</div>' +
        '</div>' +
      '</div>';

    const close = () => { host.innerHTML = ""; };
    const msgInput = document.getElementById("gitCommitMsgInput");
    document.getElementById("gitCommitCloseBtn").onclick = close;
    document.getElementById("gitCommitCancelBtn").onclick = close;
    document.getElementById("gitCommitBackdrop").onclick = (ev) => {
      if (ev.target && ev.target.id === "gitCommitBackdrop") close();
    };
    host.querySelectorAll("[data-commit-prefix]").forEach((chip) => {
      chip.onclick = () => {
        const prefix = chip.getAttribute("data-commit-prefix") || "";
        if (!msgInput) return;
        const cur = (msgInput.value || "").replace(/^(?:feat|fix|refactor|chore):\\s*/i, "");
        msgInput.value = prefix + cur;
        msgInput.focus();
      };
    });
    if (msgInput) msgInput.focus();

    document.getElementById("gitCommitConfirmBtn").onclick = async () => {
      const message = (msgInput ? msgInput.value : "").trim();
      if (!message) {
        showToast("请输入提交说明");
        return;
      }
      const btn = document.getElementById("gitCommitConfirmBtn");
      btn.disabled = true;
      btn.textContent = "提交中…";
      try {
        const res = await api("/api/sessions/" + encodeURIComponent(sid) + "/git/commit", {
          method: "POST",
          body: JSON.stringify({ message }),
        });
        if (!res || res.ok === false) {
          throw new Error((res && (res.error || res.reason)) || "Git 提交失败");
        }
        const hash = res && res.commitHash ? String(res.commitHash).slice(0, 8) : "";
        showToast(hash ? ("提交成功 (" + hash + ")") : "Git 提交成功");
        close();
        await loadDiff(false);
      } catch (err) {
        showToast(err && err.message ? err.message : "Git 提交失败");
        btn.disabled = false;
        btn.textContent = "确认提交";
      }
    };
  }

  function renderDiffView() {
    const el = document.getElementById("diffView");
    if (!el) return;
    const st = state.diff.status;
    const entries = state.diff.entries || [];
    let totalAdd = 0;
    let totalDel = 0;
    for (const entry of entries) {
      for (const line of String(entry.diff || "").split("\\n")) {
        if (line.startsWith("+") && !line.startsWith("+++")) totalAdd++;
        else if (line.startsWith("-") && !line.startsWith("---")) totalDel++;
      }
    }
    let bodyHtml = "";
    if (state.diff.loading) {
      bodyHtml = '<div class="msg system">正在加载工作区代码变更…</div>';
    } else if (state.diff.error) {
      bodyHtml = '<div class="msg system">' + escapeHtml(state.diff.error) + '</div>';
    } else if (!st || !st.isGitRepo) {
      bodyHtml = '<div class="msg system">当前会话未绑定 Git 仓库，无可审阅的代码变更。</div>';
    } else if (entries.length === 0) {
      bodyHtml = '<div class="msg system">工作区干净，暂无未提交改动。</div>';
    } else {
      bodyHtml = entries.map((entry) => {
        const open = state.expandedDiffFiles.has(entry.relPath) || entries.length === 1;
        return \`
          <div class="diff-file-card">
            <div class="diff-file-head" data-diff-file="\${escapeHtml(entry.relPath)}">
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0">\${escapeHtml(entry.relPath)}</span>
              <div style="display:inline-flex;align-items:center;gap:6px;flex-shrink:0">
                <button type="button" class="compact" style="min-height:24px;padding:1px 8px;font-size:11px" data-diff-file-annot="\${escapeHtml(entry.relPath)}">批注</button>
                <span class="diff-tag \${escapeHtml(entry.status)}">\${escapeHtml(entry.status)}</span>
              </div>
            </div>
            \${open ? '<div class="diff-code">' + renderDiffLines(entry.diff, entry.relPath) + '</div>' : ""}
          </div>
        \`;
      }).join("");
    }

    const canCommit = Boolean(state.capabilities.gitCommit && st && st.isGitRepo && entries.length > 0);
    const canRollback = Boolean(state.capabilities.snapshots);

    el.innerHTML = \`
      <div class="diff-header">
        <div class="diff-header-row" style="flex-wrap:wrap">
          <span class="badge muted" style="font-family:ui-monospace,monospace;padding:4px 10px;height:auto">🌿 \${escapeHtml(st && st.branch ? st.branch : "未绑定分支")}</span>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            \${canRollback ? '<button type="button" id="diffRollbackBtn" class="compact warn">⏪ 回滚快照</button>' : ""}
            \${canCommit ? '<button type="button" id="diffCommitBtn" class="compact primary">✓ 提交变更</button>' : ""}
            <button type="button" id="diffRefreshBtn" class="compact">刷新</button>
            <button type="button" id="diffCloseBtn" class="compact">返回对话</button>
          </div>
        </div>
        <div class="diff-bento">
          <div class="diff-stat-card">
            <div class="diff-stat-label">改动文件</div>
            <div class="diff-stat-val">\${st && st.isGitRepo ? st.dirtyCount : 0} <span style="font-size:12px;font-weight:500;color:var(--muted)">个文件</span></div>
          </div>
          <div class="diff-stat-card">
            <div class="diff-stat-label">增删行数</div>
            <div class="diff-stat-val"><span style="color:var(--diff-add-fg)">+\${totalAdd}</span> <span style="color:var(--diff-del-fg);margin-left:6px">-\${totalDel}</span></div>
          </div>
        </div>
      </div>
      <div class="diff-list">\${bodyHtml}</div>
    \`;

    const rbBtn = document.getElementById("diffRollbackBtn");
    if (rbBtn) rbBtn.onclick = () => openSnapshotsModal();
    const cmBtn = document.getElementById("diffCommitBtn");
    if (cmBtn) cmBtn.onclick = () => openGitCommitModal();
    document.getElementById("diffRefreshBtn").onclick = () => void loadDiff();
    document.getElementById("diffCloseBtn").onclick = () => {
      state.view = "chat";
      renderViewVisibility();
    };
    el.querySelectorAll("[data-diff-file-annot]").forEach((btn) => {
      btn.onclick = (ev) => {
        ev.stopPropagation();
        const rel = btn.getAttribute("data-diff-file-annot");
        if (rel) openDiffAnnotModal(rel, null);
      };
    });
    el.querySelectorAll("[data-diff-annot-file]").forEach((row) => {
      row.onclick = () => {
        const rel = row.getAttribute("data-diff-annot-file");
        const ln = row.getAttribute("data-diff-annot-line");
        if (rel) openDiffAnnotModal(rel, ln ? Number(ln) : null);
      };
    });
    el.querySelectorAll("[data-diff-file]").forEach((head) => {
      head.onclick = () => {
        const rel = head.getAttribute("data-diff-file");
        if (state.expandedDiffFiles.has(rel)) state.expandedDiffFiles.delete(rel);
        else state.expandedDiffFiles.add(rel);
        renderDiffView();
      };
    });
  }

  let newSessProbeSeq = 0;

  function openNewSessionModal() {
    closeAllModals();
    state.newSessionOpen = true;
    const host = document.getElementById("modalHost");
    if (!host) return;
    const defaultModel = state.defaultModelId || "";
    const selectableModels = getSelectableModels(null);
    host.innerHTML = \`
      <div class="modal-backdrop" id="newSessBackdrop">
        <div class="modal-card" role="dialog" aria-modal="true" style="max-height:86vh;overflow-y:auto">
          <h2>新建远程会话</h2>
          <label class="field-label">
            <span>所属项目</span>
            <select id="newSessProject">
              <option value="">通用会话（无项目目录）</option>
              \${state.projects.map((p) => \`<option value="\${escapeHtml(p.id)}">\${escapeHtml(p.name)}</option>\`).join("")}
            </select>
          </label>
          <div id="newSessWorktreeWrap" class="hidden" style="padding:10px 12px;border-radius:12px;border:1px solid var(--border);background:var(--subtle);display:flex;flex-direction:column;gap:8px"></div>
          <label class="field-label">
            <span>会话标题（可选）</span>
            <input id="newSessTitle" placeholder="例如：排查线上支付回调" />
          </label>
          \${selectableModels.length > 0 ? \`
            <label class="field-label">
              <span>初始模型</span>
              <select id="newSessModel">
                <option value="">默认模型</option>
                \${selectableModels.map((m) => \`<option value="\${escapeHtml(m.id)}" \${defaultModel === m.id ? "selected" : ""}>\${escapeHtml(m.name)}</option>\`).join("")}
              </select>
            </label>
          \` : ""}
          <div class="control-grid">
            <label class="field-label">
              <span>运行模式</span>
              <select id="newSessMode">
                <option value="agent">Agent</option>
                <option value="plan">Plan</option>
                <option value="goal">Goal</option>
              </select>
            </label>
            <label class="field-label">
              <span>权限模式</span>
              <select id="newSessPerm">
                <option value="ask">Ask</option>
                <option value="accept-edits">Accept Edits</option>
                <option value="auto">Auto</option>
                <option value="full-access" \${!state.allowRemoteFullAccess ? "disabled" : ""}>Full Access\${!state.allowRemoteFullAccess ? " (受保护)" : ""}</option>
              </select>
            </label>
          </div>
          <div class="approval-actions">
            <button type="button" id="cancelNewSess">取消</button>
            <button type="button" id="confirmNewSess" class="primary">创建会话</button>
          </div>
        </div>
      </div>
    \`;

    let wtState = { probed: null, enabled: false, branch: "" };
    const wtWrap = document.getElementById("newSessWorktreeWrap");
    const renderWorktreeSection = (loading = false) => {
      if (!wtWrap) return;
      if (loading) {
        wtWrap.classList.remove("hidden");
        wtWrap.innerHTML = '<div style="font-size:12px;color:var(--muted)">正在探测项目 Git Worktree 能力…</div>';
        return;
      }
      const p = wtState.probed;
      if (!p || !p.isGitRepo) {
        wtWrap.classList.add("hidden");
        wtWrap.innerHTML = "";
        return;
      }
      wtWrap.classList.remove("hidden");
      if (!p.canCreate) {
        wtWrap.innerHTML = '<div style="font-size:12px;color:var(--muted)">⎇ Git Worktree 暂不可用：' + escapeHtml(p.reason || "仓库状态不支持创建独立工作树") + '</div>';
        return;
      }
      wtWrap.innerHTML =
        '<label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:12.5px;font-weight:650;color:var(--fg)">' +
          '<input type="checkbox" id="newSessWtCheck" style="width:16px;height:16px;margin:0"' + (wtState.enabled ? " checked" : "") + ' />' +
          '<span>⎇ Git Worktree 隔离分支</span>' +
          (p.currentBranch ? '<span class="badge muted" style="margin-left:auto">基于 ' + escapeHtml(p.currentBranch) + '</span>' : "") +
        '</label>' +
        (wtState.enabled
          ? '<input id="newSessWtBranch" placeholder="分支名（可选，如 feat/mobile-fix；禁止空格或 ..）" value="' + escapeHtml(wtState.branch) + '" style="min-height:34px;padding:6px 10px;font-size:12.5px" />'
          : '<div style="font-size:11px;color:var(--muted)">勾选后将在独立 Worktree 目录中开发，不污染主工作区</div>');
      const chk = document.getElementById("newSessWtCheck");
      if (chk) {
        chk.onchange = () => {
          wtState.enabled = Boolean(chk.checked);
          renderWorktreeSection(false);
        };
      }
      const brInput = document.getElementById("newSessWtBranch");
      if (brInput) {
        brInput.oninput = () => { wtState.branch = brInput.value || ""; };
      }
    };

    const projSel = document.getElementById("newSessProject");
    if (projSel) {
      projSel.onchange = async () => {
        const pid = projSel.value || "";
        wtState = { probed: null, enabled: false, branch: "" };
        const seq = ++newSessProbeSeq;
        if (!pid || !state.capabilities.worktree) {
          renderWorktreeSection(false);
          return;
        }
        renderWorktreeSection(true);
        try {
          const probe = await api("/api/projects/" + encodeURIComponent(pid) + "/worktree/probe");
          if (seq !== newSessProbeSeq || !state.newSessionOpen) return;
          wtState.probed = probe || null;
          renderWorktreeSection(false);
        } catch {
          if (seq !== newSessProbeSeq || !state.newSessionOpen) return;
          wtState.probed = null;
          renderWorktreeSection(false);
        }
      };
    }

    const close = () => {
      newSessProbeSeq += 1;
      state.newSessionOpen = false;
      host.innerHTML = "";
    };
    document.getElementById("cancelNewSess").onclick = close;
    document.getElementById("newSessBackdrop").onclick = (ev) => {
      if (ev.target && ev.target.id === "newSessBackdrop") close();
    };
    document.getElementById("confirmNewSess").onclick = async () => {
      const btn = document.getElementById("confirmNewSess");
      btn.disabled = true;
      try {
        const projectId = document.getElementById("newSessProject").value || null;
        const title = document.getElementById("newSessTitle").value.trim() || undefined;
        const mode = document.getElementById("newSessMode").value;
        const permissionMode = document.getElementById("newSessPerm").value;
        const modelEl = document.getElementById("newSessModel");
        const modelId = modelEl && modelEl.value ? modelEl.value : undefined;
        const payload = { projectId, title, mode, permissionMode };
        if (modelId) payload.modelId = modelId;
        if (projectId && wtState.enabled && wtState.probed && wtState.probed.canCreate) {
          payload.worktree = true;
          const br = (wtState.branch || "").trim();
          if (br) payload.worktreeBranch = br;
        }
        const created = await api("/api/sessions", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        close();
        state.sessions = [created, ...state.sessions.filter((s) => s.id !== created.id)];
        state.view = "chat";
        renderViewVisibility();
        await selectSession(created.id);
        showToast(payload.worktree ? "已创建 Worktree 隔离会话" : "已创建新会话");
      } catch (err) {
        showToast(err && err.message ? err.message : String(err));
        btn.disabled = false;
      }
    };
  }

  async function cancelActiveTurn() {
    const targetSid = state.activeSessionId;
    if (!targetSid) return;
    try {
      await api("/api/sessions/" + encodeURIComponent(targetSid) + "/cancel", { method: "POST" });
      showToast("已发送停止信号");
    } catch (err) {
      showToast(err && err.message ? err.message : String(err));
    }
  }

  async function handleComposerAction() {
    const targetSid = state.activeSessionId;
    if (!targetSid) {
      showToast("请先选择或新建一个会话");
      return;
    }
    const box = document.getElementById("promptBox");
    const text = (box ? box.value : "").trim();

    if (state.transcript.isRunning) {
      if (!text || !state.capabilities.promptQueue) {
        await cancelActiveTurn();
        return;
      }
      const btn = document.getElementById("sendOrCancelBtn");
      btn.disabled = true;
      try {
        await api("/api/sessions/" + encodeURIComponent(targetSid) + "/prompt", {
          method: "POST",
          body: JSON.stringify({ text }),
        });
        if (box) {
          box.value = "";
          resizePromptBox(box);
        }
        setSessionDraft(targetSid, "");
        closeComposerAssist();
        updateComposerButton();
        showToast("已加入队列，可在上方点击「立即引导」");
        await refreshQueue(targetSid);
      } catch (err) {
        showToast(err && err.message ? err.message : String(err));
      } finally {
        btn.disabled = false;
        updateComposerButton();
      }
      return;
    }

    if (!text) return;
    if (/^\\/compact(?:\\s|$)/i.test(text) && state.capabilities.compact) {
      await runSessionCompact();
      return;
    }
    const btn = document.getElementById("sendOrCancelBtn");
    btn.disabled = true;
    try {
      await api("/api/sessions/" + encodeURIComponent(targetSid) + "/prompt", {
        method: "POST",
        body: JSON.stringify({ text }),
      });
      if (box) {
        box.value = "";
        resizePromptBox(box);
      }
      setSessionDraft(targetSid, "");
      closeComposerAssist();
      state.autoScroll = true;
      if (state.activeSessionId === targetSid) {
        await loadTranscript(targetSid);
      }
    } catch (err) {
      showToast(err && err.message ? err.message : String(err));
    } finally {
      btn.disabled = false;
      updateComposerButton();
    }
  }

  async function loadStatus() {
    const st = await api("/api/status");
    state.deviceLabel = st.label || "";
    state.allowRemoteFullAccess = Boolean(st.allowRemoteFullAccess);
    state.capabilities = Object.assign({}, DEFAULT_CAPABILITIES, st.capabilities || {});
    updateComposerButton();
    if (state.capabilities.computerUse) {
      void refreshComputerStatus();
    } else {
      renderComputerUseBar();
    }
  }

  async function loadMeta() {
    const tasks = [];
    if (state.capabilities.projects) {
      tasks.push(api("/api/projects").then((list) => { state.projects = Array.isArray(list) ? list : []; }).catch(() => {}));
    }
    if (state.capabilities.models) {
      tasks.push(api("/api/models").then((res) => {
        state.models = Array.isArray(res.models) ? res.models : [];
        state.defaultModelId = res.defaultModelId || null;
        state.defaultThoughtLevel = res.defaultThoughtLevel || null;
        state.orchestratorSettings = res.orchestratorSettings || null;
        state.sessionOrchestratorOverrides = (res.sessionOrchestratorOverrides && typeof res.sessionOrchestratorOverrides === "object")
          ? res.sessionOrchestratorOverrides
          : {};
        state.cliModelLabels = Array.isArray(res.cliModelLabels) ? res.cliModelLabels : [];
        renderControlsStrip();
      }).catch(() => {}));
    }
    await Promise.all(tasks);
  }

  async function loadApprovals() {
    if (!state.capabilities.approvals) return;
    try {
      const data = await api("/api/approvals");
      state.approvals = {
        permissions: data.permissions || [],
        asks: data.asks || [],
        plans: data.plans || [],
      };
      renderGlobalApprovalBanner();
      renderTopologyBanner();
      renderDrawer();
    } catch {}
  }

  async function loadSessions() {
    const list = await api("/api/sessions");
    state.sessions = Array.isArray(list) ? list : [];
    if (!state.activeSessionId && state.sessions.length > 0) {
      state.activeSessionId = state.sessions[0].id;
    } else if (state.activeSessionId && !state.sessions.some((s) => s.id === state.activeSessionId)) {
      state.activeSessionId = state.sessions[0] ? state.sessions[0].id : null;
    }
    renderDrawer();
    renderHeaderAndControls();
    renderTopologyBanner();
  }

  async function selectSession(sid) {
    const prevSid = state.activeSessionId;
    const box = document.getElementById("promptBox");
    if (prevSid && box) {
      setSessionDraft(prevSid, box.value);
    }
    state.activeSessionId = sid;
    closeAllModals();
    closeComposerAssist();
    state.queuedPrompts = [];
    state.todos = [];
    state.queueBusyIds.clear();
    state.skillsCache = { sessionId: null, items: [], loading: false };
    state.liveStream = createEmptyLiveStream();
    clearTimeout(liveThinkTransTimer);
    liveThinkTransTimer = null;
    liveThinkLastLen = 0;
    liveThinkTranslated = "";
    liveThinkShowOriginal = false;
    state.autoScroll = true;
    state.diff = { status: null, entries: [], projectPath: null, loading: false, error: null };
    syncPromptBoxFromDraft(sid);
    renderDrawer();
    renderTopologyBanner();
    renderComputerUseBar();
    renderQueueBar();
    renderTodoStrip();
    await loadTranscript(sid);
    void loadDiff(true);
  }

  async function loadTranscript(sid) {
    if (!sid) return;
    const data = await api("/api/sessions/" + encodeURIComponent(sid) + "/transcript");
    if (state.activeSessionId !== sid) return;
    state.transcript = {
      session: data.session || null,
      blocks: data.blocks || [],
      pendingPermissions: data.pendingPermissions || [],
      pendingAsks: data.pendingAsks || [],
      pendingPlans: data.pendingPlans || [],
      isRunning: Boolean(data.isRunning),
    };
    state.queuedPrompts = Array.isArray(data.queuedPrompts) ? data.queuedPrompts : [];
    state.todos = Array.isArray(data.todos) ? data.todos : [];
    if (!state.transcript.isRunning || state.liveStream.settling) {
      state.liveStream = createEmptyLiveStream();
    }
    renderHeaderAndControls();
    renderTopologyBanner();
    renderTodoStrip();
    renderQueueBar();
    if (state.todoModalOpen) renderTodoModal();
    renderBlocks();
    renderLiveStream();
    maybeScrollToBottom();
    renderApprovalDock();
    renderGlobalApprovalBanner();
  }

  function getMinQuotaPercent(data) {
    const groups = data && data.officialQuota && Array.isArray(data.officialQuota.groups)
      ? data.officialQuota.groups
      : [];
    let min = null;
    for (const g of groups) {
      for (const b of (g.buckets || [])) {
        if (typeof b.remainingFraction === "number" && Number.isFinite(b.remainingFraction)) {
          const pct = Math.max(0, Math.min(100, Math.round(b.remainingFraction * 100)));
          if (min === null || pct < min) min = pct;
        }
      }
    }
    return min;
  }

  function formatQuotaCountdown(iso) {
    if (!iso) return "";
    const ts = Date.parse(iso);
    if (!Number.isFinite(ts) || ts <= 0) return "";
    const diffMs = ts - Date.now();
    if (diffMs <= 0) return "即将重置";
    const mins = Math.ceil(diffMs / 60000);
    if (mins < 60) return mins + " 分钟后重置";
    const hrs = Math.floor(mins / 60);
    const rem = mins % 60;
    return rem > 0 ? hrs + " 小时 " + rem + " 分后重置" : hrs + " 小时后重置";
  }

  function formatCompactTokens(n) {
    const v = Number(n || 0);
    if (!Number.isFinite(v) || v <= 0) return "0";
    if (v >= 1000000) return (v / 1000000).toFixed(1) + "M";
    if (v >= 1000) return (v / 1000).toFixed(1) + "K";
    return String(Math.round(v));
  }

  function updateQuotaPill() {
    const btn = document.getElementById("quotaToggleBtn");
    const txt = document.getElementById("quotaPillText");
    if (!btn || !txt) return;
    const minPct = getMinQuotaPercent(state.quota.data);
    txt.textContent = minPct !== null ? minPct + "%" : "额度";
    btn.classList.remove("tone-ok", "tone-warn", "tone-danger");
    if (minPct !== null) {
      if (minPct <= 15) btn.classList.add("tone-danger");
      else if (minPct <= 40) btn.classList.add("tone-warn");
      else btn.classList.add("tone-ok");
    }
  }

  async function loadQuota(force = false, silent = false) {
    if (!state.capabilities.quota) {
      if (!silent) {
        state.quota.error = "当前桌面端尚未启用额度查询接口";
        if (state.quotaModalOpen) renderQuotaModal();
      }
      return;
    }
    if (!silent) {
      state.quota.loading = true;
      state.quota.error = null;
      if (state.quotaModalOpen) renderQuotaModal();
    }
    try {
      const data = await api("/api/quota" + (force ? "?force=1" : ""));
      state.quota = { data, loading: false, error: null, fetchedAt: Date.now() };
    } catch (err) {
      state.quota.loading = false;
      if (!silent) {
        state.quota.error = err && err.message ? err.message : String(err);
      }
    }
    updateQuotaPill();
    if (state.quotaModalOpen) renderQuotaModal();
  }

  function openQuotaModal() {
    closeAllModals();
    state.quotaModalOpen = true;
    renderQuotaModal();
  }

  function renderQuotaModal() {
    const host = document.getElementById("modalHost");
    if (!host) return;
    if (!state.quotaModalOpen) {
      host.innerHTML = "";
      return;
    }
    const q = state.quota;
    const data = q.data;
    const groups = data && data.officialQuota && Array.isArray(data.officialQuota.groups)
      ? data.officialQuota.groups
      : [];

    let bodyHtml = "";
    if (!state.capabilities.quota) {
      bodyHtml = '<div class="msg system">当前桌面端版本未启用额度查询接口，请更新并重启电脑端 AGY Desktop。</div>';
    } else if (q.loading && !data) {
      bodyHtml = '<div class="msg system">正在拉取模型剩余额度…</div>';
    } else if (q.error && !data) {
      bodyHtml = '<div class="msg system" style="color:var(--danger-fg);border-color:var(--danger-border);background:var(--danger-soft)">' + escapeHtml(q.error) + '</div>';
    } else if (!data) {
      bodyHtml = '<div class="msg system">暂无额度数据，点击右上角刷新重试。</div>';
    } else {
      const summaryParts = [];
      const baseTier = data.tierName || data.profileName || "AGY 账户";
      const tier = data.tierMultiple ? baseTier + " · " + data.tierMultiple : baseTier;
      summaryParts.push(
        '<div class="quota-summary-card">' +
          '<div style="min-width:0">' +
            '<div style="font-size:13.5px;font-weight:700;color:var(--fg)">' + escapeHtml(tier) + '</div>' +
            '<div style="font-size:11.5px;color:var(--muted);margin-top:2px">' + escapeHtml(data.summary || "额度状态正常") + '</div>' +
          '</div>' +
          (q.fetchedAt ? '<span style="font-size:10.5px;color:var(--muted);white-space:nowrap">' + escapeHtml(formatRelTime(q.fetchedAt)) + '</span>' : "") +
        '</div>'
      );

      if (data.lastRateLimit && data.lastRateLimit.message) {
        summaryParts.push(
          '<div style="padding:9px 11px;border-radius:12px;border:1px solid var(--warn-border);background:var(--warn-soft);color:var(--warn-fg);font-size:12px;word-break:break-word;line-height:1.45">⚠ 限流预警：' +
            escapeHtml(data.lastRateLimit.message) +
          '</div>'
        );
      }

      if (groups.length > 0) {
        for (const g of groups) {
          const bucketsHtml = (g.buckets || []).map((b) => {
            const pct = typeof b.remainingFraction === "number"
              ? Math.max(0, Math.min(100, Math.round(b.remainingFraction * 100)))
              : null;
            const fillColor = pct === null ? "var(--accent)" : pct <= 15 ? "var(--danger)" : pct <= 40 ? "var(--warn)" : "var(--ok)";
            const cd = formatQuotaCountdown(b.resetTime);
            return (
              '<div style="display:flex;flex-direction:column;gap:4px">' +
                '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px">' +
                  '<span style="font-weight:600;color:var(--fg);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + escapeHtml(b.name || b.id || "模型组") + '</span>' +
                  '<span style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:700;color:' + fillColor + '">' + (pct !== null ? pct + "%" : "--") + '</span>' +
                '</div>' +
                '<div class="quota-bar-track"><div class="quota-bar-fill" style="width:' + (pct !== null ? pct : 0) + '%;background:' + fillColor + '"></div></div>' +
                (cd || b.window
                  ? '<div style="display:flex;justify-content:space-between;font-size:10.5px;color:var(--muted)"><span>' + escapeHtml(b.window || "") + '</span><span>' + escapeHtml(cd) + '</span></div>'
                  : "") +
              '</div>'
            );
          }).join("");
          const modelsLine = Array.isArray(g.models) && g.models.length > 0
            ? '<div class="quota-model-chips">' + g.models.map((m) => '<span class="quota-model-chip">' + escapeHtml(m) + '</span>').join("") + '</div>'
            : (g.description
              ? '<div style="font-size:11px;color:var(--muted);line-height:1.4">' + escapeHtml(g.description) + '</div>'
              : "");
          summaryParts.push(
            '<div class="quota-group-card">' +
              '<div style="display:flex;flex-direction:column;gap:4px">' +
                '<div style="font-size:11.5px;font-weight:700;color:var(--muted);letter-spacing:0.02em">' + escapeHtml(g.name || "官方配额组") + '</div>' +
                modelsLine +
              '</div>' +
              bucketsHtml +
            '</div>'
          );
        }
      }

      if (data.window5h || data.window24h || data.window7d) {
        const wins = [
          { label: "近 5 小时", win: data.window5h },
          { label: "近 24 小时", win: data.window24h },
          { label: "近 7 天", win: data.window7d },
        ];
        summaryParts.push(
          '<div class="quota-win-grid">' +
            wins.map((w) => {
              const tok = formatCompactTokens(((w.win && w.win.inputTokens) || 0) + ((w.win && w.win.outputTokens) || 0));
              const turns = (w.win && w.win.turns) || 0;
              return (
                '<div class="quota-win-cell">' +
                  '<div style="font-size:10.5px;color:var(--muted)">' + w.label + '</div>' +
                  '<div style="margin-top:2px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px;font-weight:700;color:var(--fg)">' + tok + '</div>' +
                  '<div style="font-size:10px;color:var(--muted)">' + turns + ' 轮对话</div>' +
                '</div>'
              );
            }).join("") +
          '</div>'
        );
      }

      bodyHtml = summaryParts.join("");
    }

    host.innerHTML =
      '<div class="modal-backdrop" id="quotaModalBackdrop">' +
        '<div class="modal-card" role="dialog" aria-modal="true" style="max-height:80vh;overflow-y:auto">' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px">' +
            '<h2 style="margin:0">模型剩余额度</h2>' +
            '<div style="display:flex;align-items:center;gap:6px">' +
              '<button type="button" id="quotaRefreshBtn" class="compact"' + (q.loading ? " disabled" : "") + '>' + (q.loading ? "刷新中…" : "↻ 刷新") + '</button>' +
              '<button type="button" id="quotaCloseBtn" class="icon-pill" aria-label="关闭额度">✕</button>' +
            '</div>' +
          '</div>' +
          bodyHtml +
        '</div>' +
      '</div>';

    const close = () => {
      state.quotaModalOpen = false;
      host.innerHTML = "";
    };
    document.getElementById("quotaCloseBtn").onclick = close;
    document.getElementById("quotaModalBackdrop").onclick = (ev) => {
      if (ev.target && ev.target.id === "quotaModalBackdrop") close();
    };
    document.getElementById("quotaRefreshBtn").onclick = () => void loadQuota(true, false);
  }

  async function loadDiff(silent = false) {
    const targetSid = state.activeSessionId;
    if (!targetSid || !state.capabilities.diff) return;
    if (!silent) {
      state.diff.loading = true;
      state.diff.error = null;
      if (state.view === "diff") renderDiffView();
    }
    try {
      const res = await api("/api/sessions/" + encodeURIComponent(targetSid) + "/diff");
      if (state.activeSessionId !== targetSid) return;
      state.diff = {
        status: res.status || null,
        entries: res.entries || [],
        projectPath: res.projectPath || null,
        loading: false,
        error: null,
      };
    } catch (err) {
      if (state.activeSessionId !== targetSid) return;
      state.diff.loading = false;
      state.diff.error = err && err.message ? err.message : String(err);
    }
    renderHeaderAndControls();
    if (state.view === "diff") renderDiffView();
  }

  function scheduleReloadTranscript(sid) {
    if (reloadTimer) return;
    reloadTimer = setTimeout(() => {
      reloadTimer = null;
      if (state.activeSessionId === sid) void loadTranscript(sid);
    }, 240);
  }

  async function syncAll() {
    await Promise.all([loadStatus().catch(() => {}), loadSessions(), loadApprovals()]);
    if (state.capabilities.quota) {
      void loadQuota(false, true);
    }
    if (state.activeSessionId) {
      await loadTranscript(state.activeSessionId);
      void loadDiff(true);
    }
  }

  async function connectEvents() {
    if (!state.authed) return;
    const seq = ++connectSeq;
    clearTimeout(reconnectTimer);
    if (eventSource) { eventSource.close(); eventSource = null; }
    state.connState = "connecting";
    updateConnIndicator();

    let ticket = "";
    try {
      const res = await api("/api/events/ticket", { method: "POST" });
      ticket = res.ticket || "";
    } catch {
      if (seq === connectSeq) scheduleReconnect();
      return;
    }
    if (seq !== connectSeq || !state.authed) return;
    if (!ticket) {
      scheduleReconnect();
      return;
    }

    const es = new EventSource(getApiBasePrefix() + "/api/events?ticket=" + encodeURIComponent(ticket));
    eventSource = es;
    es.onopen = () => {
      if (eventSource !== es) return;
      const wasReconnect = reconnectAttempt > 0;
      reconnectAttempt = 0;
      state.connState = "live";
      updateConnIndicator();
      if (wasReconnect) {
        void syncAll();
        if (state.capabilities.computerUse) {
          void refreshComputerStatus();
        }
      }
    };
    es.onerror = () => {
      if (eventSource !== es) return;
      es.close();
      eventSource = null;
      scheduleReconnect();
    };
    es.addEventListener("agy", (ev) => {
      if (eventSource !== es) return;
      try {
        handleAgyEvent(JSON.parse(ev.data));
      } catch {}
    });
  }

  function scheduleReconnect() {
    if (!state.authed) return;
    state.connState = navigator.onLine ? "connecting" : "offline";
    updateConnIndicator();
    const baseDelay = Math.min(15000, 1000 * Math.pow(2, reconnectAttempt));
    const jitter = Math.floor(Math.random() * 400);
    reconnectAttempt = Math.min(reconnectAttempt + 1, 5);
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => { void connectEvents(); }, baseDelay + jitter);
  }

  function handleAgyEvent(ev) {
    if (!ev || typeof ev !== "object") return;
    const sid = ev.sessionId || (ev.request && ev.request.sessionId) || null;

    if (ev.type === "text_delta" && sid === state.activeSessionId) {
      const wasActive = hasActiveLiveOutput();
      if (state.liveStream.turnId && ev.turnId && state.liveStream.turnId !== ev.turnId) {
        state.liveStream = createEmptyLiveStream();
      }
      state.liveStream.active = true;
      state.liveStream.settling = false;
      state.liveStream.turnId = ev.turnId || state.liveStream.turnId;
      state.liveStream.startedAt = state.liveStream.startedAt || Date.now();
      state.liveStream.text += String(ev.delta || "");
      if (!wasActive) renderBlocks();
      scheduleLiveStreamRender();
      return;
    }
    if (ev.type === "thinking_delta" && sid === state.activeSessionId) {
      const wasActive = hasActiveLiveOutput();
      if (state.liveStream.turnId && ev.turnId && state.liveStream.turnId !== ev.turnId) {
        state.liveStream = createEmptyLiveStream();
      }
      state.liveStream.active = true;
      state.liveStream.settling = false;
      state.liveStream.turnId = ev.turnId || state.liveStream.turnId;
      state.liveStream.startedAt = state.liveStream.startedAt || Date.now();
      appendLiveThinking(ev.delta);
      if (!wasActive) renderBlocks();
      scheduleLiveStreamRender();
      return;
    }
    if (ev.type === "tool_call" && sid === state.activeSessionId) {
      const wasActive = hasActiveLiveOutput();
      if (state.liveStream.turnId && ev.turnId && state.liveStream.turnId !== ev.turnId) {
        state.liveStream = createEmptyLiveStream();
      }
      state.liveStream.active = true;
      state.liveStream.settling = false;
      state.liveStream.turnId = ev.turnId || state.liveStream.turnId;
      state.liveStream.startedAt = state.liveStream.startedAt || Date.now();
      upsertLiveTool({
        toolCallId: ev.toolCallId,
        title: ev.title,
        kind: ev.kind,
        status: ev.status,
        rawInput: ev.rawInput,
        output: ev.output,
        changedPaths: ev.changedPaths,
      });
      if (!wasActive) renderBlocks();
      scheduleLiveStreamRender();
      return;
    }
    if (ev.type === "turn_steered") {
      if (sid === state.activeSessionId) {
        state.transcript.isRunning = true;
        state.liveStream = createEmptyLiveStream();
        state.liveStream.active = true;
        state.liveStream.turnId = ev.turnId || null;
        state.liveStream.startedAt = Date.now();
        scheduleLiveStreamRender();
        scheduleReloadTranscript(sid);
      }
      return;
    }
    if (ev.type === "turn_started") {
      if (sid === state.activeSessionId) {
        state.transcript.isRunning = true;
        state.liveStream = createEmptyLiveStream();
        state.liveStream.active = true;
        state.liveStream.turnId = ev.turnId || null;
        state.liveStream.startedAt = Date.now();
        clearTimeout(liveThinkTransTimer);
        liveThinkTransTimer = null;
        liveThinkLastLen = 0;
        liveThinkTranslated = "";
        liveThinkShowOriginal = false;
        updateComposerButton();
        renderBlocks();
        scheduleLiveStreamRender();
      }
      void loadSessions();
      return;
    }
    if (ev.type === "queue_updated") {
      if (sid === state.activeSessionId) {
        if (Array.isArray(ev.queue)) {
          state.queuedPrompts = ev.queue;
          renderQueueBar();
        } else {
          void refreshQueue(sid);
        }
      }
      return;
    }
    if (ev.type === "todos_updated") {
      if (sid === state.activeSessionId) {
        if (Array.isArray(ev.todos)) {
          state.todos = ev.todos;
          renderTodoStrip();
          if (state.todoModalOpen) renderTodoModal();
        } else {
          void refreshTodos(sid);
        }
      }
      return;
    }
    if (ev.type === "turn_completed" || ev.type === "error") {
      if (sid === state.activeSessionId) {
        state.transcript.isRunning = false;
        state.liveStream.active = false;
        state.liveStream.settling = hasActiveLiveOutput();
        updateComposerButton();
        scheduleLiveStreamRender();
        scheduleReloadTranscript(sid);
        void loadDiff(true);
      }
      if (ev.type === "turn_completed" && ev.status !== "cancelled") {
        const sessObj = (state.sessions || []).find((s) => s.id === sid);
        const titleLabel = sessObj && sessObj.title ? sessObj.title : "当前会话";
        maybeFireBrowserNotification(
          "complete",
          "done:" + String(ev.turnId || sid || Date.now()),
          "任务已完成",
          titleLabel + " 已完成本轮回复",
          sid,
        );
      } else if (ev.type === "error") {
        maybeFireBrowserNotification(
          "error",
          "err:" + String(sid || "global") + ":" + String(ev.message || "").slice(0, 60),
          "任务执行异常",
          String(ev.message || "Agent 执行过程中出现错误"),
          sid,
        );
      }
      void loadSessions();
      void loadApprovals();
      return;
    }
    if (
      ev.type === "permission_request" ||
      ev.type === "permission_requested" ||
      ev.type === "ask_question" ||
      ev.type === "ask_requested" ||
      ev.type === "plan_updated"
    ) {
      if (ev.type === "permission_request" || ev.type === "permission_requested") {
        const req = ev.request || ev;
        const reqId = req.requestId || req.id || (sid + ":" + Date.now());
        maybeFireBrowserNotification(
          "approval",
          "perm:" + String(reqId),
          "新的权限审批请求",
          String(req.toolTitle || req.title || "需要你确认工具执行权限"),
          sid,
        );
      } else if (ev.type === "ask_question" || ev.type === "ask_requested") {
        const req = ev.request || ev;
        const reqId = req.requestId || req.id || (sid + ":" + Date.now());
        maybeFireBrowserNotification(
          "approval",
          "ask:" + String(reqId),
          "智能体等待你的回复",
          String(req.title || req.prompt || "有一条交互问题等待确认"),
          sid,
        );
      } else if (ev.type === "plan_updated") {
        void loadApprovals().then(() => {
          const pending = (state.approvals.plans || []).find((p) => p.status === "pending" && (!sid || p.sessionId === sid));
          if (pending) {
            maybeFireBrowserNotification(
              "approval",
              "plan:" + String(pending.id) + ":v" + String(pending.version || 1),
              "新的执行计划待审批",
              String(pending.title || "请审阅并批准执行计划"),
              pending.sessionId || sid,
            );
          }
        });
        if (sid === state.activeSessionId) {
          scheduleReloadTranscript(sid);
        }
        return;
      }
      void loadApprovals();
      if (sid === state.activeSessionId) {
        scheduleReloadTranscript(sid);
      }
      return;
    }
    if (ev.type === "computer_policy_changed") {
      if (ev.policy !== undefined) {
        state.computerPolicy = ev.policy || null;
      }
      if (ev.lastActionLabel !== undefined) {
        state.computerLastAction = ev.lastActionLabel ? String(ev.lastActionLabel) : null;
      }
      if (typeof ev.emergencyShortcut === "string") {
        state.computerEmergencyShortcut = ev.emergencyShortcut;
      }
      if (getActiveComputerGrant()) {
        state.computerGrantPrompt = null;
      }
      renderComputerUseBar();
      renderControlsStrip();
      return;
    }
    if (ev.type === "computer_grant_needed") {
      state.computerGrantPrompt = {
        sessionId: ev.sessionId !== undefined ? ev.sessionId : null,
        toolName: ev.toolName ? String(ev.toolName) : "",
        code: ev.code ? String(ev.code) : "",
        reason: ev.reason ? String(ev.reason) : "",
        timestamp: typeof ev.timestamp === "number" ? ev.timestamp : Date.now(),
      };
      renderComputerUseBar();
      maybeFireBrowserNotification(
        "approval",
        "cu:" + String(state.computerGrantPrompt.timestamp) + ":" + String(state.computerGrantPrompt.sessionId || "global"),
        "AI 请求电脑操控授权",
        state.computerGrantPrompt.reason || state.computerGrantPrompt.toolName || "请在控制条中确认是否授予临时租约",
        state.computerGrantPrompt.sessionId,
      );
      return;
    }
    if (ev.type === "sessions_updated") {
      void loadSessions();
      return;
    }
    if (sid && sid === state.activeSessionId) {
      scheduleReloadTranscript(sid);
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && state.authed) {
      if (!eventSource || eventSource.readyState !== EventSource.OPEN) {
        reconnectAttempt = 0;
        void connectEvents();
      }
      void syncAll();
    }
  });
  window.addEventListener("online", () => {
    if (state.authed) {
      reconnectAttempt = 0;
      void connectEvents();
    }
  });

  async function bootAuthed() {
    await loadStatus();
    state.authed = true;
    mountShell();
    renderComputerUseBar();
    await loadMeta();
    await syncAll();
    if (state.activeSessionId) {
      syncPromptBoxFromDraft(state.activeSessionId);
    }
    void connectEvents();
  }

  function extractAutoCode() {
    const hash = location.hash || "";
    const hashParams = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
    const fromHash = hashParams.get("code");
    if (fromHash) return fromHash;
    const queryParams = new URLSearchParams(location.search || "");
    return queryParams.get("code");
  }

  const autoCode = extractAutoCode();
  if (autoCode) {
    pairWithCode(autoCode, "").catch((e) => renderPair(e && e.message ? e.message : String(e)));
  } else {
    bootAuthed().catch(() => renderPair(""));
  }
})();`;
