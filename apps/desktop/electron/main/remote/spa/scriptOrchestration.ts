export const REMOTE_SPA_SCRIPT_ORCHESTRATION = `  function renderDrawer() {
    const body = document.getElementById("drawerBody");
    const devEl = document.getElementById("deviceLabelEl");
    if (devEl) devEl.textContent = state.deviceLabel || "已配对设备";
    if (!body) return;

    const projectMap = new Map();
    for (const p of state.projects || []) projectMap.set(p.id, p);

    const groups = new Map();
    for (const s of state.sessions || []) {
      const key = s.projectId || "__general__";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(s);
    }

    if (groups.size === 0) {
      body.innerHTML = '<div style="padding:16px;text-align:center;color:var(--muted);font-size:13px">暂无会话，点击上方 + 新建</div>';
      return;
    }

    let html = "";
    for (const [key, list] of groups.entries()) {
      const proj = key === "__general__" ? null : projectMap.get(key);
      const groupTitle = proj ? proj.name : "通用会话";
      html += '<div><div class="proj-group-title"><span>' + escapeHtml(groupTitle) + '</span><span>' + list.length + '</span></div>';
      for (const s of list) {
        const active = s.id === state.activeSessionId;
        const pendingCount = countApprovalsForSession(s.id);
        html += \`
          <button type="button" class="session-btn \${active ? "active" : ""}" data-sid="\${escapeHtml(s.id)}">
            <div class="session-row-top">
              <span class="session-title">\${escapeHtml(s.title || "Untitled")}</span>
              \${pendingCount > 0 ? '<span class="badge">' + pendingCount + '</span>' : ""}
            </div>
            <div class="session-meta">
              <span>\${escapeHtml(s.mode)}</span>
              <span>·</span>
              <span>\${escapeHtml(s.permissionMode)}</span>
              <span>·</span>
              <span>\${escapeHtml(formatRelTime(s.updatedAt))}</span>
            </div>
          </button>
        \`;
      }
      html += "</div>";
    }
    body.innerHTML = html;
    body.querySelectorAll("[data-sid]").forEach((el) => {
      el.onclick = () => {
        toggleDrawer(false);
        void selectSession(el.getAttribute("data-sid"));
      };
    });
  }

  function renderHeaderAndControls() {
    const sess = state.transcript.session || state.sessions.find((s) => s.id === state.activeSessionId) || null;
    const titleEl = document.getElementById("sessionTitleEl");
    if (titleEl) {
      titleEl.textContent = sess ? sess.title : "AGY Remote";
    }
    const metaEl = document.getElementById("sessionMetaEl");
    if (metaEl) {
      metaEl.textContent = sess ? ("· " + String(sess.mode || "agent").toUpperCase()) : "";
    }
    const diffBadge = document.getElementById("diffBadge");
    if (diffBadge) {
      const dirty = state.diff.status ? state.diff.status.dirtyCount : 0;
      diffBadge.textContent = String(dirty);
      diffBadge.classList.toggle("hidden", !dirty);
    }
    renderControlsStrip();
    updateComposerButton();
  }

  const CUSTOM_ORCH_ID = "agy-custom-orchestrator";
  const ORCH_EFFORT_ORDER = ["low", "medium", "high", "xhigh"];
  const ORCH_EFFORT_LABELS = { low: "Low", medium: "Medium", high: "High", xhigh: "XHigh" };

  function isCustomOrchId(id) {
    return id === CUSTOM_ORCH_ID;
  }

  function isCloudOrchModel(m) {
    if (!m || m.id === CUSTOM_ORCH_ID) return false;
    return /orchestrator/i.test(m.id || "") || /^orchestrator\\b/i.test((m.name || "").trim());
  }

  function isAnyOrchModel(m) {
    return Boolean(m && (m.id === CUSTOM_ORCH_ID || isCloudOrchModel(m)));
  }

  function getAllowedEffortsForModel(m) {
    if (!m) return [];
    const labels = Array.isArray(state.cliModelLabels) ? state.cliModelLabels : [];
    if (labels.length > 0) {
      const prefix = String(m.id || "").toLowerCase() + "-";
      const matched = {};
      for (const item of labels) {
        const lid = String((item && item.id) || "").toLowerCase();
        if (!lid.startsWith(prefix)) continue;
        const suffix = lid.slice(prefix.length);
        if (ORCH_EFFORT_ORDER.includes(suffix)) matched[suffix] = true;
      }
      const hits = ORCH_EFFORT_ORDER.filter((e) => matched[e]).map((e) => ({
        value: e,
        label: ORCH_EFFORT_LABELS[e] || e,
      }));
      if (hits.length > 0) return hits;
    }
    const allowsXHigh = /(?:^|-)neon(?:$|-)|(?:^|-)hydrogen(?:$|-)/i.test(String(m.id || ""));
    const seen = {};
    const raw = Array.isArray(m.thoughtLevels) ? m.thoughtLevels : [];
    const out = [];
    for (const lvl of raw) {
      const v = String((lvl && lvl.value) || "").trim().toLowerCase();
      if (!v || seen[v]) continue;
      if (v === "xhigh" && !allowsXHigh) continue;
      seen[v] = true;
      out.push({ value: v, label: ORCH_EFFORT_LABELS[v] || String(lvl.label || v) });
    }
    return out;
  }

  function resolveEffectiveOrchPair(sessionId) {
    const allModels = Array.isArray(state.models) ? state.models : [];
    const standard = allModels.filter((m) => !isAnyOrchModel(m));
    if (standard.length === 0) return null;
    const findPref = (ids) => {
      for (const id of ids) {
        const hit = standard.find((m) => m.id === id);
        if (hit) return hit;
      }
      return standard[0];
    };
    const defPlannerModel = findPref(["gemini-4-neon", "gemini-4-carbon", "claude-opus-5-5"]);
    const defExecutorModel = findPref(["gemini-4-hydrogen", "claude-sonnet-5-5"]);
    const cfg = state.orchestratorSettings || {};
    const ov = sessionId && state.sessionOrchestratorOverrides
      ? state.sessionOrchestratorOverrides[sessionId]
      : null;
    const pickRole = (ovId, ovEff, cfgId, cfgEff, fallbackModel, fallbackEff) => {
      let model = ovId ? standard.find((m) => m.id === ovId) : null;
      let eff = ovEff || null;
      if (!model && cfgId) {
        model = standard.find((m) => m.id === cfgId) || null;
        eff = cfgEff || null;
      }
      if (!model) {
        model = fallbackModel;
        eff = fallbackEff;
      }
      const allowed = getAllowedEffortsForModel(model);
      let finalEff = eff;
      if (allowed.length > 0) {
        if (!finalEff || !allowed.some((a) => a.value === finalEff)) {
          const pref = allowed.find((a) => a.value === fallbackEff)
            || allowed.find((a) => a.value === "high")
            || allowed[0];
          finalEff = pref ? pref.value : null;
        }
      } else {
        finalEff = null;
      }
      const effortLabel = finalEff ? (ORCH_EFFORT_LABELS[finalEff] || finalEff) : "";
      return {
        modelId: model.id,
        thoughtLevel: finalEff,
        modelName: model.name,
        label: effortLabel ? (model.name + " " + effortLabel) : model.name,
      };
    };
    const planner = pickRole(
      ov && ov.plannerModelId,
      ov && ov.plannerThoughtLevel,
      cfg.plannerModelId,
      cfg.plannerThoughtLevel,
      defPlannerModel,
      "high",
    );
    const executor = pickRole(
      null,
      null,
      cfg.executorModelId,
      cfg.executorThoughtLevel,
      defExecutorModel,
      "medium",
    );
    return {
      planner,
      executor,
      isSingleModelDegenerate:
        planner.modelId === executor.modelId
        && (planner.thoughtLevel || null) === (executor.thoughtLevel || null),
    };
  }

  function supportsCustomOrchestratorUi() {
    return Boolean(
      (state.capabilities && state.capabilities.orchestratorSettings) || state.orchestratorSettings,
    );
  }

  function getSelectableModels(sessionId) {
    const base = (Array.isArray(state.models) ? state.models : []).filter((m) => m.id !== CUSTOM_ORCH_ID);
    if (base.length === 0) return [];
    if (!supportsCustomOrchestratorUi()) return base;
    const standard = base.filter((m) => !isCloudOrchModel(m));
    if (standard.length === 0) return base;
    const pair = resolveEffectiveOrchPair(sessionId);
    const customOpt = {
      id: CUSTOM_ORCH_ID,
      name: "Orchestrator",
      description: pair ? (pair.planner.label + " → " + pair.executor.label) : "Plan-and-Execute",
      thoughtLevels: [],
    };
    const idx = base.findIndex((m) => isCloudOrchModel(m));
    if (idx < 0) return [customOpt].concat(base);
    return base.slice(0, idx).concat([customOpt], base.slice(idx));
  }

  function buildOrchComboOptions() {
    const standard = (Array.isArray(state.models) ? state.models : []).filter((m) => !isAnyOrchModel(m));
    const opts = [];
    for (const m of standard) {
      const efforts = getAllowedEffortsForModel(m);
      if (efforts.length === 0) {
        opts.push({ key: m.id + "::", modelId: m.id, thoughtLevel: null, label: m.name });
      } else {
        for (const eff of efforts) {
          opts.push({
            key: m.id + "::" + eff.value,
            modelId: m.id,
            thoughtLevel: eff.value,
            label: m.name + " (" + eff.label + ")",
          });
        }
      }
    }
    return opts;
  }

  async function saveOrchestratorSettings(patch) {
    try {
      const res = await api("/api/models/orchestrator", {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      if (res && res.orchestratorSettings) {
        state.orchestratorSettings = res.orchestratorSettings;
      }
      if (res && res.sessionOrchestratorOverrides && typeof res.sessionOrchestratorOverrides === "object") {
        state.sessionOrchestratorOverrides = res.sessionOrchestratorOverrides;
      }
      renderControlsStrip();
      showToast("Orchestrator 编排配置已更新");
    } catch (err) {
      showToast(err && err.message ? err.message : String(err));
      renderControlsStrip();
    }
  }

  function renderControlsStrip() {
    const strip = document.getElementById("controlsStrip");
    if (!strip) return;
    const sess = state.transcript.session || state.sessions.find((s) => s.id === state.activeSessionId);
    if (!state.controlsOpen || !sess) {
      strip.classList.add("hidden");
      return;
    }
    strip.classList.remove("hidden");
    const selectableModels = getSelectableModels(sess.id);
    const activeModel = selectableModels.find((m) => m.id === (sess.modelId || state.defaultModelId)) || selectableModels[0];
    const isCustomOrch = Boolean(activeModel && isCustomOrchId(activeModel.id));
    const isCloudOrch = Boolean(activeModel && isCloudOrchModel(activeModel));
    const isOrchModel = isCustomOrch || isCloudOrch;
    const thoughtLevels = isOrchModel ? [] : ((activeModel && activeModel.thoughtLevels) || []);
    const fullDisabled = !state.allowRemoteFullAccess && sess.permissionMode !== "full-access";
    const orchPair = isCustomOrch ? resolveEffectiveOrchPair(sess.id) : null;
    const orchComboOpts = isCustomOrch ? buildOrchComboOptions() : [];
    const plannerComboKey = orchPair ? (orchPair.planner.modelId + "::" + (orchPair.planner.thoughtLevel || "")) : "";
    const executorComboKey = orchPair ? (orchPair.executor.modelId + "::" + (orchPair.executor.thoughtLevel || "")) : "";

    strip.innerHTML = \`
      <div class="mode-pills">
        \${["agent", "plan", "goal"].map((m) => \`
          <button type="button" class="mode-pill \${sess.mode === m ? "active" : ""}" data-set-mode="\${m}">\${m.toUpperCase()}</button>
        \`).join("")}
      </div>
      <div class="control-grid">
        <label>
          <span>权限模式</span>
          <select id="ctrlPermSelect">
            <option value="ask" \${sess.permissionMode === "ask" ? "selected" : ""}>Ask (逐次确认)</option>
            <option value="accept-edits" \${sess.permissionMode === "accept-edits" ? "selected" : ""}>Accept Edits</option>
            <option value="auto" \${sess.permissionMode === "auto" ? "selected" : ""}>Auto</option>
            <option value="full-access" \${sess.permissionMode === "full-access" ? "selected" : ""} \${fullDisabled ? "disabled" : ""}>Full Access\${fullDisabled ? " (桌面策略保护)" : ""}</option>
          </select>
        </label>
        <label>
          <span>模型</span>
          <select id="ctrlModelSelect">
            <option value="">默认模型</option>
            \${selectableModels.map((m) => \`<option value="\${escapeHtml(m.id)}" \${sess.modelId === m.id ? "selected" : ""}>\${escapeHtml(m.name)}</option>\`).join("")}
          </select>
        </label>
        \${isCustomOrch && orchPair ? \`
          <label>
            <span>Orchestrator (Planner)</span>
            <select id="ctrlOrchPlannerSelect">
              \${orchComboOpts.map((opt) => \`<option value="\${escapeHtml(opt.key)}" \${opt.key === plannerComboKey ? "selected" : ""}>\${escapeHtml(opt.label)}</option>\`).join("")}
            </select>
          </label>
          <label>
            <span>Executor</span>
            <select id="ctrlOrchExecutorSelect">
              \${orchComboOpts.map((opt) => \`<option value="\${escapeHtml(opt.key)}" \${opt.key === executorComboKey ? "selected" : ""}>\${escapeHtml(opt.label)}</option>\`).join("")}
            </select>
          </label>
          <div style="grid-column:1 / -1;display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11px;color:var(--muted)">
            <span>\${orchPair.isSingleModelDegenerate ? "Planner 与 Executor 相同，将自动退化为单模型直通。" : ("双模型编排：" + escapeHtml(orchPair.planner.label) + " → " + escapeHtml(orchPair.executor.label))}</span>
            <button type="button" class="compact" id="ctrlOrchResetBtn">恢复默认</button>
          </div>
        \` : isCloudOrch ? \`
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11px;color:var(--muted);align-self:end;padding-bottom:6px">
            <span>云端自动编排（自动调度思考深度）</span>
            \${supportsCustomOrchestratorUi() ? \`<button type="button" class="compact" id="ctrlSwitchCustomOrchBtn">切换可配置 Orchestrator</button>\` : ""}
          </div>
        \` : thoughtLevels.length > 0 ? \`
          <label>
            <span>思考深度</span>
            <select id="ctrlThoughtSelect">
              <option value="">默认</option>
              \${thoughtLevels.map((tl) => \`<option value="\${escapeHtml(tl.value)}" \${sess.thoughtLevel === tl.value ? "selected" : ""}>\${escapeHtml(tl.label)}</option>\`).join("")}
            </select>
          </label>
        \` : ""}
      </div>
    \`;

    strip.querySelectorAll("[data-set-mode]").forEach((btn) => {
      btn.onclick = () => void patchActiveSession({ mode: btn.getAttribute("data-set-mode") });
    });
    const permSel = document.getElementById("ctrlPermSelect");
    if (permSel) permSel.onchange = () => void patchActiveSession({ permissionMode: permSel.value });
    const modelSel = document.getElementById("ctrlModelSelect");
    if (modelSel) {
      modelSel.onchange = () => {
        const nextId = modelSel.value || null;
        const effectiveId = nextId || state.defaultModelId;
        const targetModel = selectableModels.find((m) => m.id === effectiveId);
        const targetIsOrch = targetModel
          ? isAnyOrchModel(targetModel)
          : (isCustomOrchId(effectiveId) || /orchestrator/i.test(effectiveId || ""));
        void patchActiveSession(targetIsOrch ? { modelId: nextId, thoughtLevel: null } : { modelId: nextId });
      };
    }
    const orchPlannerSel = document.getElementById("ctrlOrchPlannerSelect");
    if (orchPlannerSel) {
      orchPlannerSel.onchange = () => {
        const hit = orchComboOpts.find((opt) => opt.key === orchPlannerSel.value);
        if (!hit) return;
        void saveOrchestratorSettings({
          orchestratorSettings: {
            plannerModelId: hit.modelId,
            plannerThoughtLevel: hit.thoughtLevel,
          },
          sessionId: sess.id,
          sessionOverride: null,
        });
      };
    }
    const orchExecutorSel = document.getElementById("ctrlOrchExecutorSelect");
    if (orchExecutorSel) {
      orchExecutorSel.onchange = () => {
        const hit = orchComboOpts.find((opt) => opt.key === orchExecutorSel.value);
        if (!hit) return;
        void saveOrchestratorSettings({
          orchestratorSettings: {
            executorModelId: hit.modelId,
            executorThoughtLevel: hit.thoughtLevel,
          },
        });
      };
    }
    const orchResetBtn = document.getElementById("ctrlOrchResetBtn");
    if (orchResetBtn) {
      orchResetBtn.onclick = () => {
        void saveOrchestratorSettings({
          orchestratorSettings: {
            plannerModelId: null,
            plannerThoughtLevel: null,
            executorModelId: null,
            executorThoughtLevel: null,
          },
          sessionId: sess.id,
          sessionOverride: null,
        });
      };
    }
    const switchCustomBtn = document.getElementById("ctrlSwitchCustomOrchBtn");
    if (switchCustomBtn) {
      switchCustomBtn.onclick = () => {
        void patchActiveSession({ modelId: CUSTOM_ORCH_ID, thoughtLevel: null });
      };
    }
    const thoughtSel = document.getElementById("ctrlThoughtSelect");
    if (thoughtSel) thoughtSel.onchange = () => void patchActiveSession({ thoughtLevel: thoughtSel.value || null });

    const paletteRow = el("div", {
      style: "display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:8px;margin-top:8px;border-top:1px solid var(--border);font-size:11px;color:var(--muted)"
    }, [
      el("span", { textContent: "外观色系" }),
      el("div", { style: "display:flex;align-items:center;gap:6px" },
        Object.keys(PALETTE_CANVAS).map((pid) => {
          const item = PALETTE_CANVAS[pid];
          const isAct = currentPalette === pid;
          return el("button", {
            type: "button",
            title: item.label,
            "aria-label": item.label,
            style: "width:20px;height:20px;border-radius:50%;padding:0;cursor:pointer;background:" + item.dot + ";border:" + (isAct ? "2px solid var(--accent)" : "1px solid var(--border-strong)"),
            onclick: () => {
              applyPalette(pid);
              renderControlsStrip();
              showToast("已切换至 " + item.label);
            }
          });
        })
      )
    ]);
    strip.appendChild(paletteRow);

    if (
      state.capabilities.computerUse &&
      !getActiveComputerGrant() &&
      (!state.computerPolicy || state.computerPolicy.enabled !== false)
    ) {
      const { steps, mins } = getComputerGrantDefaults();
      const cuRow = el("div", { className: "controls-cu-row" }, [
        el("span", { className: "controls-cu-hint", textContent: "电脑操控（Computer Use）" }),
        el("button", {
          type: "button",
          className: "compact primary",
          disabled: Boolean(state.computerBusy),
          textContent: state.computerBusy
            ? "授权中…"
            : ("授予电脑操控租约（" + steps + " 步 / " + mins + " 分钟）"),
          onclick: () => void grantComputerUseLease(),
        }),
      ]);
      strip.appendChild(cuRow);
    }
  }

  async function patchActiveSession(patch) {
    if (!state.activeSessionId) return;
    try {
      const updated = await api("/api/sessions/" + encodeURIComponent(state.activeSessionId), {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      state.transcript.session = updated;
      state.sessions = state.sessions.map((s) => (s.id === updated.id ? updated : s));
      renderHeaderAndControls();
      renderDrawer();
      showToast("会话配置已更新");
    } catch (err) {
      showToast(err && err.message ? err.message : String(err));
      renderControlsStrip();
    }
  }

  function shortToolName(title, kind, changedPaths) {
    if (Array.isArray(changedPaths) && changedPaths.length > 0) {
      const segs = String(changedPaths[0]).replace(/\\\\/g, "/").split("/").filter(Boolean);
      if (segs.length > 0) return segs[segs.length - 1];
    }
    const raw = String(title || kind || "工具调用").replace(/^File\\s+/i, "").trim();
    if (raw.includes("/") || raw.includes("\\\\")) {
      const segs = raw.replace(/\\\\/g, "/").split("/").filter(Boolean);
      const tail = segs[segs.length - 1];
      if (tail && tail.includes(".")) return tail;
    }
    return raw;
  }

  function renderStepGroup(items, openByDefault = false) {
    if (!items || items.length === 0) return "";
    const running = items.find((it) => (it.status || "completed") !== "completed" && it.status !== "failed");
    const failedCount = items.filter((it) => it.status === "failed").length;
    const completedCount = items.filter((it) => (it.status || "completed") === "completed").length;
    const last = running || items[items.length - 1];
    const lastLabel = shortToolName(last.title, last.kind, last.changedPaths);
    const headline = running
      ? ("⏳ 正在执行 · " + lastLabel)
      : failedCount > 0
        ? ("⚠ 已完成 " + items.length + " 个步骤（" + failedCount + " 项异常）")
        : items.length === 1
          ? ("✓ 已完成 · " + lastLabel)
          : ("✓ 已完成 " + items.length + " 个操作步骤");
    const rightTag = running ? (completedCount + "/" + items.length) : "详情 ›";

    const listHtml = items.map((it) => {
      const st = it.status || "completed";
      const detailsParts = [];
      if (it.rawInput && Object.keys(it.rawInput).length > 0) {
        detailsParts.push("Input:\\n" + JSON.stringify(it.rawInput, null, 2).slice(0, 1500));
      }
      if (Array.isArray(it.changedPaths) && it.changedPaths.length > 0) {
        detailsParts.push("Files:\\n" + it.changedPaths.join("\\n"));
      }
      if (it.output) {
        detailsParts.push("Output:\\n" + String(it.output).slice(0, 2000));
      }
      const stText = st === "completed" ? "完成" : st === "failed" ? "失败" : "运行中";
      return \`
        <details class="step-item">
          <summary title="\${escapeHtml(it.title || it.kind || "Tool")}">
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">\${escapeHtml(shortToolName(it.title, it.kind, it.changedPaths))}</span>
            <span class="tool-status \${escapeHtml(st)}">\${escapeHtml(stText)}</span>
          </summary>
          \${detailsParts.length > 0 ? '<div class="step-item-body">' + escapeHtml(detailsParts.join("\\n\\n")) + '</div>' : ""}
        </details>
      \`;
    }).join("");

    return \`
      <details class="fold-card" \${openByDefault ? "open" : ""}>
        <summary>
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">\${escapeHtml(headline)}</span>
          <span style="font-size:11.5px;color:var(--muted);flex-shrink:0">\${escapeHtml(rightTag)}</span>
        </summary>
        <div class="step-list">\${listHtml}</div>
      </details>
    \`;
  }

  function normalizeLegacyTurnBlocks(rawBlocks) {
    const out = [];
    const isProc = (b) => b && (b.kind === "thinking" || b.kind === "tool_call" || b.kind === "permission" || b.kind === "ask");
    let i = 0;
    while (i < rawBlocks.length) {
      const start = rawBlocks[i];
      if (!start || !start.turnId || start.role === "user") {
        if (start) out.push(start);
        i += 1;
        continue;
      }
      const tid = start.turnId;
      const slice = [];
      while (i < rawBlocks.length && rawBlocks[i] && rawBlocks[i].turnId === tid && rawBlocks[i].role !== "user") {
        slice.push(rawBlocks[i]);
        i += 1;
      }
      const textIdxs = [];
      for (let j = 0; j < slice.length; j += 1) {
        if (slice[j].role === "assistant" && slice[j].kind === "text") textIdxs.push(j);
      }
      if (textIdxs.length === 1) {
        const tIdx = textIdxs[0];
        if (slice.slice(tIdx + 1).some(isProc)) {
          const procs = [];
          const before = [];
          const after = [];
          for (let j = 0; j < slice.length; j += 1) {
            if (j === tIdx) continue;
            if (isProc(slice[j])) procs.push(slice[j]);
            else if (j < tIdx) before.push(slice[j]);
            else after.push(slice[j]);
          }
          out.push(...before, ...procs, slice[tIdx], ...after);
          continue;
        }
      }
      out.push(...slice);
    }
    return out;
  }

  function isProcBlock(b) {
    return Boolean(b && (b.kind === "thinking" || b.kind === "tool_call" || b.kind === "permission" || b.kind === "ask"));
  }

  function classifyProcToolCategory(kind, title) {
    const k = String(kind || "").toLowerCase();
    const t = String(title || "").toLowerCase();
    if (k === "read" || t.includes("read_file") || t.includes("view_file") || t.includes("list_dir")) return "read";
    if (k === "edit" || k === "delete" || k === "move" || t.includes("edit_file") || t.includes("write_file") || t.includes("apply_patch")) return "edit";
    if (k === "execute" || k === "command" || t.includes("run_command") || t.includes("bash") || t.includes("shell")) return "command";
    if (k === "search" || k === "fetch" || t.includes("grep") || t.includes("glob") || t.includes("search_web")) return "search";
    return "other";
  }

  function formatProcToolTitle(tool) {
    const cat = classifyProcToolCategory(tool.kind, tool.title);
    const input = tool.rawInput && typeof tool.rawInput === "object" ? tool.rawInput : {};
    const rawPath = input.Path || input.path || input.file_path || input.AbsolutePath || (Array.isArray(tool.changedPaths) && tool.changedPaths[0]) || "";
    const baseName = rawPath ? String(rawPath).trim().split(/[\\\\/]/).filter(Boolean).pop() : "";
    const cmd = input.CommandLine || input.command || input.cmd || "";
    const query = input.query || input.Query || input.pattern || "";
    if (cat === "read" && baseName) return { label: "读取 " + baseName, category: cat };
    if (cat === "edit" && baseName) return { label: "编辑 " + baseName, category: cat };
    if (cat === "command" && cmd) {
      const firstLine = String(cmd).trim().split(/\\r?\\n/)[0] || "";
      return { label: "执行 " + firstLine.slice(0, 56) + (firstLine.length > 56 ? "…" : ""), category: cat };
    }
    if (cat === "search" && query) {
      const clean = String(query).trim();
      return { label: "搜索 " + clean.slice(0, 44) + (clean.length > 44 ? "…" : ""), category: cat };
    }
    return { label: String(tool.title || tool.name || "执行步骤"), category: cat };
  }

  function normalizeProcStatus(raw, settled) {
    const v = String(raw || "");
    if (v === "failed" || v === "error") return "failed";
    if (v === "completed" || v === "done" || v === "succeeded") return "completed";
    return settled ? "completed" : "in_progress";
  }

  function blockToProcEntry(b, settled) {
    const payload = b.payload || {};
    if (b.kind === "thinking") {
      const text = String(payload.text || "").trim();
      return text ? { kind: "thinking", id: String(b.id || text.slice(0, 24)), text } : null;
    }
    if (b.kind === "tool_call") {
      const tool = {
        toolCallId: String(payload.toolCallId || b.id || ""),
        title: String(payload.title || payload.name || "工具调用"),
        kind: String(payload.kind || ""),
        status: normalizeProcStatus(payload.status, settled),
        rawInput: payload.rawInput && typeof payload.rawInput === "object" ? payload.rawInput : null,
        output: payload.output !== undefined ? String(payload.output) : "",
        changedPaths: Array.isArray(payload.changedPaths) ? payload.changedPaths.map(String) : [],
      };
      const meta = formatProcToolTitle(tool);
      return { kind: "tool", id: String(b.id || tool.toolCallId), tool, label: meta.label, category: meta.category };
    }
    if (b.kind === "permission") {
      return { kind: "permission", id: String(b.id || "perm"), title: String(payload.toolTitle || payload.title || "权限审批"), decision: payload.decision ? String(payload.decision) : "" };
    }
    if (b.kind === "ask") {
      return { kind: "ask", id: String(b.id || "ask"), title: String(payload.title || payload.prompt || "交互确认"), answer: payload.answer ? String(payload.answer) : "" };
    }
    return null;
  }

  function liveItemToProcEntry(item, settled) {
    if (item.kind === "thinking") {
      return item.text && item.text.trim() ? { kind: "thinking", id: item.id, text: item.text } : null;
    }
    const tool = {
      ...item.tool,
      status: normalizeProcStatus(item.tool.status, settled),
    };
    const meta = formatProcToolTitle(tool);
    return { kind: "tool", id: item.id, tool, label: meta.label, category: meta.category };
  }

  function summarizeProcEntries(entries) {
    let think = 0, read = 0, edit = 0, cmd = 0, search = 0, other = 0, failed = 0;
    for (const e of entries) {
      if (e.kind === "thinking") { think += 1; continue; }
      if (e.kind === "tool") {
        if (e.tool.status === "failed") failed += 1;
        if (e.category === "read") read += 1;
        else if (e.category === "edit") edit += 1;
        else if (e.category === "command") cmd += 1;
        else if (e.category === "search") search += 1;
        else other += 1;
      } else {
        other += 1;
      }
    }
    const parts = [];
    if (read > 0) parts.push("读取 " + read + " 个文件");
    if (edit > 0) parts.push("编辑 " + edit + " 处");
    if (cmd > 0) parts.push(cmd + " 条命令");
    if (search > 0) parts.push(search + " 次检索");
    if (other > 0) parts.push(other + " 项操作");
    if (parts.length === 0 && think > 0) parts.push(think > 1 ? think + " 段思考" : "思考过程");
    return { headline: parts.join(" · ") || (entries.length + " 步操作"), failed };
  }

  function resolveActiveTurnId() {
    if (state.liveStream.turnId) return state.liveStream.turnId;
    if (!state.transcript.isRunning) return null;
    const blocks = state.transcript.blocks || [];
    for (let i = blocks.length - 1; i >= 0; i -= 1) {
      if (blocks[i] && blocks[i].turnId) return blocks[i].turnId;
    }
    return null;
  }

  function findLiveSegStart(blocks, tid) {
    if (!tid) return 0;
    for (let i = blocks.length - 1; i >= 0; i -= 1) {
      if (blocks[i] && blocks[i].turnId === tid && blocks[i].role === "user") return i + 1;
    }
    return 0;
  }

  function filterSupersededBlocks(blocks, tid, hasLiveProc, hasLiveText) {
    if (!tid || (!hasLiveProc && !hasLiveText)) return blocks;
    const segStart = findLiveSegStart(blocks, tid);
    return blocks.filter((b, idx) => {
      if (!b || b.turnId !== tid || b.role === "user" || idx < segStart) return true;
      if (hasLiveProc && isProcBlock(b)) return false;
      if (hasLiveText && b.role === "assistant" && b.kind === "text") return false;
      return true;
    });
  }

  function mergePersistedAndLiveEntries(blocks, tid, liveTimeline, settled) {
    const segStart = findLiveSegStart(blocks, tid);
    const persisted = tid
      ? blocks.slice(segStart).filter((b) => b && b.turnId === tid && isProcBlock(b)).map((b) => blockToProcEntry(b, settled)).filter(Boolean)
      : [];
    const live = (liveTimeline || []).map((item) => liveItemToProcEntry(item, settled)).filter(Boolean);
    if (persisted.length === 0) return live;
    if (live.length === 0) return persisted;
    const merged = persisted.slice();
    const toolIdx = new Map();
    const thinkIdxs = [];
    for (let i = 0; i < merged.length; i += 1) {
      if (merged[i].kind === "tool") toolIdx.set(merged[i].tool.toolCallId, i);
      else if (merged[i].kind === "thinking") thinkIdxs.push(i);
    }
    let thinkCursor = 0;
    for (const item of live) {
      if (item.kind === "tool") {
        const idx = toolIdx.get(item.tool.toolCallId);
        if (idx !== undefined) {
          const prev = merged[idx];
          merged[idx] = {
            ...prev,
            ...item,
            tool: {
              ...prev.tool,
              ...item.tool,
              rawInput: item.tool.rawInput || prev.tool.rawInput,
              output: item.tool.output || prev.tool.output,
              changedPaths: (item.tool.changedPaths && item.tool.changedPaths.length) ? item.tool.changedPaths : prev.tool.changedPaths,
            },
          };
        } else {
          toolIdx.set(item.tool.toolCallId, merged.length);
          merged.push(item);
        }
        continue;
      }
      if (item.kind !== "thinking") continue;
      const liveTrim = item.text.trim();
      if (!liveTrim) continue;
      let matched = -1;
      for (let j = thinkCursor; j < thinkIdxs.length; j += 1) {
        const idx = thinkIdxs[j];
        const exTrim = merged[idx].text.trim();
        if (exTrim === liveTrim || liveTrim.startsWith(exTrim) || exTrim.startsWith(liveTrim)) {
          matched = idx;
          thinkCursor = j + 1;
          break;
        }
      }
      if (matched !== -1) {
        if (item.text.length >= merged[matched].text.length) merged[matched] = { ...merged[matched], text: item.text };
      } else {
        thinkIdxs.push(merged.length);
        thinkCursor = thinkIdxs.length;
        merged.push(item);
      }
    }
    return merged;
  }

  function formatProcDuration(ms) {
    if (!ms || ms < 200) return "";
    const sec = ms / 1000;
    return sec < 60 ? sec.toFixed(1) + "s" : Math.floor(sec / 60) + "m " + Math.round(sec % 60) + "s";
  }

  function tryParseJsonObj(raw) {
    if (!raw || typeof raw !== "string") return null;
    const trimmed = raw.trim();
    if (!trimmed.startsWith("{")) return null;
    try {
      const parsed = JSON.parse(trimmed);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  function isSubagentDelegationTool(tool) {
    const title = String((tool && (tool.rawTitle || tool.title)) || "").toLowerCase();
    if (title.includes("delegate_task") || title.includes("invoke_subagent")) return true;
    const rawIn = tool && tool.rawInput;
    if (rawIn && Array.isArray(rawIn.tasks) && rawIn.tasks.length > 0) return true;
    if (
      rawIn &&
      typeof rawIn.task === "string" &&
      (typeof rawIn.subagent === "string" || typeof rawIn.isolation === "string" || typeof rawIn.role === "string")
    ) {
      return true;
    }
    return false;
  }

  function isSubagentPlumbingTool(tool) {
    const title = String((tool && (tool.rawTitle || tool.title)) || "").toLowerCase();
    return (
      title.includes("session_wait") ||
      title.includes("task_status") ||
      title.includes("session_list") ||
      title.includes("session_read")
    );
  }

  function expandDelegationTools(tools) {
    const expanded = [];
    for (const tool of tools) {
      const rawIn = (tool && tool.rawInput) || {};
      const inputTasks = Array.isArray(rawIn.tasks)
        ? rawIn.tasks.filter((x) => x && typeof x === "object" && !Array.isArray(x))
        : [];
      const outObj = tryParseJsonObj(tool && tool.output);
      const outResults = outObj && outObj.batch === true && Array.isArray(outObj.results)
        ? outObj.results.filter((x) => x && typeof x === "object" && !Array.isArray(x))
        : [];
      const count = Math.max(inputTasks.length, outResults.length);
      if (count === 0) {
        expanded.push(tool);
        continue;
      }
      const inherited = {};
      if (typeof rawIn.permissionMode === "string") inherited.permissionMode = rawIn.permissionMode;
      if (typeof rawIn.isolation === "string") inherited.isolation = rawIn.isolation;
      if (typeof rawIn.mode === "string") inherited.mode = rawIn.mode;
      for (let i = 0; i < count; i += 1) {
        const itemIn = inputTasks[i] || {};
        const itemOut = outResults[i] || null;
        const outSt = itemOut && typeof itemOut.status === "string" ? itemOut.status : null;
        let st = tool.status;
        if (outSt === "failed") st = "failed";
        else if (outSt === "completed" || outSt === "cancelled") st = "completed";
        else if (outSt === "running") st = "in_progress";
        const itemTitle =
          (itemOut && typeof itemOut.title === "string" && itemOut.title) ||
          (typeof itemIn.title === "string" && itemIn.title) ||
          tool.rawTitle ||
          tool.title;
        expanded.push({
          ...tool,
          toolCallId: String(tool.toolCallId || "tc") + "#" + i,
          title: itemTitle,
          rawTitle: itemTitle,
          status: st,
          rawInput: { ...inherited, ...itemIn },
          output: itemOut ? JSON.stringify(itemOut) : undefined,
        });
      }
    }
    return expanded;
  }

  function parseDelegationTool(tool) {
    const rawIn = (tool && tool.rawInput) || {};
    const outObj = tryParseJsonObj(tool && tool.output);
    const plainOut = !outObj && typeof (tool && tool.output) === "string" ? tool.output.trim() : "";
    const role =
      (outObj && typeof outObj.role === "string" && outObj.role) ||
      (typeof rawIn.role === "string" && rawIn.role) ||
      (typeof rawIn.Role === "string" && rawIn.Role) ||
      null;
    const subagentName =
      (outObj && typeof outObj.subagentName === "string" && outObj.subagentName) ||
      (outObj && typeof outObj.subagentSlug === "string" && outObj.subagentSlug) ||
      (typeof rawIn.subagent === "string" && rawIn.subagent) ||
      (typeof rawIn.TypeName === "string" && rawIn.TypeName) ||
      null;
    const task =
      (typeof rawIn.task === "string" && rawIn.task) ||
      (typeof rawIn.Prompt === "string" && rawIn.Prompt) ||
      "";
    const title =
      (outObj && typeof outObj.title === "string" && outObj.title) ||
      (typeof rawIn.title === "string" && rawIn.title) ||
      subagentName ||
      role ||
      "子智能体任务";
    const outStatus = outObj && typeof outObj.status === "string" ? outObj.status : null;
    let status = "running";
    if (tool.status === "failed" || outStatus === "failed") status = "failed";
    else if (outStatus === "cancelled") status = "cancelled";
    else if (outStatus === "completed") status = "completed";
    else if (outStatus === "running" || tool.status === "in_progress" || tool.status === "pending") status = "running";
    else if (tool.status === "completed") status = "completed";
    const startedAt = outObj && typeof outObj.startedAt === "number" ? outObj.startedAt : null;
    const finishedAt = outObj && typeof outObj.finishedAt === "number" ? outObj.finishedAt : null;
    const durationMs =
      outObj && typeof outObj.durationMs === "number"
        ? outObj.durationMs
        : startedAt && finishedAt && finishedAt > startedAt
          ? finishedAt - startedAt
          : null;
    return {
      childSessionId: outObj && typeof outObj.childSessionId === "string" ? outObj.childSessionId : null,
      role: subagentName || role || "Subagent",
      title,
      task,
      status,
      durationMs,
      summary: (outObj && typeof outObj.summary === "string" ? outObj.summary : null) || (status !== "failed" && plainOut ? plainOut : null),
      error: (outObj && typeof outObj.error === "string" ? outObj.error : null) || (status === "failed" && plainOut ? plainOut : null),
    };
  }

  function buildRunningSessionIdSet() {
    const set = new Set();
    if (state.activeSessionId && (state.transcript.isRunning || state.liveStream.active)) {
      set.add(state.activeSessionId);
    }
    for (const s of state.sessions || []) {
      if (s && s.workerStatus === "running") set.add(s.id);
    }
    return set;
  }

  function buildSmoothCubicPath(x1, y1, x2, y2) {
    const dx = Math.max(22, Math.abs(x2 - x1) * 0.5);
    return "M " + x1 + " " + y1 + " C " + (x1 + dx) + " " + y1 + ", " + (x2 - dx) + " " + y2 + ", " + x2 + " " + y2;
  }

  function topoEdgeStroke(status) {
    if (status === "running") return "var(--accent)";
    if (status === "completed") return "var(--ok)";
    if (status === "failed") return "var(--danger)";
    if (status === "waiting") return "var(--border-strong)";
    return "var(--muted)";
  }

  function topoStatusDotHtml(status) {
    if (status === "running") return '<span class="dot pulse" style="background:var(--accent)"></span>';
    if (status === "completed") return '<span class="dot ok"></span>';
    if (status === "failed") return '<span class="dot err"></span>';
    return '<span class="dot" style="background:var(--muted);opacity:0.55"></span>';
  }

  function computeDelegationFlowLayout(workers) {
    const parentWidth = 134;
    const parentHeight = 58;
    const workerWidth = 196;
    const workerHeight = 60;
    const barrierWidth = 148;
    const barrierHeight = 58;
    const colGap = 36;
    const rowGap = 12;
    const padding = 14;

    const leafSpan = (item) => {
      if (!item.children || item.children.length === 0) return 1;
      return item.children.reduce((sum, c) => sum + leafSpan(c), 0);
    };
    let maxDepth = 0;
    const detectDepth = (list, depth) => {
      for (const item of list) {
        if (depth > maxDepth) maxDepth = depth;
        if (item.children && item.children.length > 0) detectDepth(item.children, depth + 1);
      }
    };
    detectDepth(workers, 0);

    const totalSlots = Math.max(1, workers.reduce((sum, w) => sum + leafSpan(w), 0));
    const slotStep = workerHeight + rowGap;
    const contentHeight = totalSlots * workerHeight + Math.max(0, totalSlots - 1) * rowGap;
    const height = Math.max(parentHeight, barrierHeight, contentHeight) + padding * 2;

    const parentX = padding;
    const parentY = Math.round((height - parentHeight) / 2);
    const parentBox = { id: "__parent__", x: parentX, y: parentY, width: parentWidth, height: parentHeight };

    const firstWorkerColX = parentX + parentWidth + colGap;
    const workerColStride = workerWidth + colGap;
    const barrierX = firstWorkerColX + (maxDepth + 1) * workerColStride;
    const barrierY = Math.round((height - barrierHeight) / 2);
    const barrierBox = { id: "__barrier__", x: barrierX, y: barrierY, width: barrierWidth, height: barrierHeight };

    const workerBoxes = [];
    const edges = [];
    const startY = Math.round((height - contentHeight) / 2);
    let cursorSlot = 0;

    const placeSubtree = (item, depth, parentAnchor) => {
      const span = leafSpan(item);
      const topSlot = cursorSlot;
      const x = firstWorkerColX + depth * workerColStride;
      const y = Math.round(startY + topSlot * slotStep + ((span - 1) * slotStep) / 2);
      workerBoxes.push({ id: item.id, x, y, width: workerWidth, height: workerHeight, item, depth });
      edges.push({
        id: parentAnchor.id + "->" + item.id,
        path: buildSmoothCubicPath(parentAnchor.x, parentAnchor.y, x, y + workerHeight / 2),
        status: item.status,
      });
      if (item.children && item.children.length > 0) {
        for (const child of item.children) {
          placeSubtree(child, depth + 1, { id: item.id, x: x + workerWidth, y: y + workerHeight / 2 });
        }
      } else {
        cursorSlot += 1;
        edges.push({
          id: item.id + "->__barrier__",
          path: buildSmoothCubicPath(x + workerWidth, y + workerHeight / 2, barrierX, barrierY + barrierHeight / 2),
          status: item.status === "running" ? "waiting" : item.status,
        });
      }
    };

    for (const w of workers) {
      placeSubtree(w, 0, { id: "__parent__", x: parentX + parentWidth, y: parentY + parentHeight / 2 });
    }
    return { width: barrierX + barrierWidth + padding, height, parentBox, workerBoxes, barrierBox, edges };
  }

  function renderSubagentGroupCardHtml(groupId, tools) {
    const expanded = expandDelegationTools(tools);
    if (expanded.length === 0) return "";
    const runningSet = buildRunningSessionIdSet();
    const byId = new Map();
    const childrenByParent = new Map();
    for (const s of state.sessions || []) {
      byId.set(s.id, s);
      if (s.parentSessionId && !s.isScheduled) {
        if (!childrenByParent.has(s.parentSessionId)) childrenByParent.set(s.parentSessionId, []);
        childrenByParent.get(s.parentSessionId).push(s);
      }
    }
    const directChildren = state.activeSessionId ? (childrenByParent.get(state.activeSessionId) || []) : [];
    const consumed = new Set();

    const buildNested = (pid, visited) => {
      const kids = childrenByParent.get(pid) || [];
      const out = [];
      for (const kid of kids) {
        if (visited.has(kid.id)) continue;
        visited.add(kid.id);
        const st = runningSet.has(kid.id) || kid.workerStatus === "running"
          ? "running"
          : kid.workerStatus === "completed"
            ? "completed"
            : kid.workerStatus === "failed"
              ? "failed"
              : kid.workerStatus === "cancelled"
                ? "cancelled"
                : "idle";
        out.push({
          id: kid.id,
          childSessionId: kid.id,
          title: kid.title || "子智能体",
          role: kid.workerRole || "Worker",
          status: st,
          worktreeBranch: kid.worktreeBranch || null,
          needsApproval: countApprovalsForSession(kid.id) > 0,
          durationLabel: kid.updatedAt > kid.createdAt ? formatProcDuration(kid.updatedAt - kid.createdAt) : "",
          summary: kid.workerSummary || null,
          task: kid.workerTask || null,
          children: buildNested(kid.id, visited),
        });
      }
      return out;
    };

    const parsedList = expanded.map((tool) => ({ tool, parsed: parseDelegationTool(tool) }));
    const workers = [];
    for (const entry of parsedList) {
      let childSession = null;
      if (entry.parsed.childSessionId && byId.has(entry.parsed.childSessionId)) {
        childSession = byId.get(entry.parsed.childSessionId);
        consumed.add(childSession.id);
      }
      entry.childSession = childSession;
    }
    for (const entry of parsedList) {
      if (!entry.childSession) {
        const avail = directChildren.filter((c) => !consumed.has(c.id));
        const normTask = entry.parsed.task.trim();
        const normTitle = entry.parsed.title.trim();
        let hit = null;
        if (normTask) hit = avail.find((c) => String(c.workerTask || "").trim() === normTask) || null;
        if (!hit && normTitle) hit = avail.find((c) => String(c.title || "").trim() === normTitle) || null;
        if (hit) {
          consumed.add(hit.id);
          entry.childSession = hit;
        }
      }
      const childSession = entry.childSession;
      const cid = entry.parsed.childSessionId || (childSession ? childSession.id : null);
      let st = entry.parsed.status;
      if (cid && runningSet.has(cid)) st = "running";
      else if (childSession && childSession.workerStatus === "completed") st = "completed";
      else if (childSession && childSession.workerStatus === "failed") st = "failed";
      else if (childSession && childSession.workerStatus === "cancelled") st = "cancelled";

      workers.push({
        id: String(entry.tool.toolCallId || entry.parsed.title),
        childSessionId: cid,
        title: entry.parsed.title,
        role: entry.parsed.role,
        status: st,
        worktreeBranch: childSession ? childSession.worktreeBranch : null,
        needsApproval: cid ? countApprovalsForSession(cid) > 0 : false,
        durationLabel: entry.parsed.durationMs ? formatProcDuration(entry.parsed.durationMs) : "",
        summary: (childSession && childSession.workerSummary) || entry.parsed.summary || null,
        error: entry.parsed.error || null,
        task: entry.parsed.task || (childSession && childSession.workerTask) || null,
        children: cid ? buildNested(cid, new Set([cid])) : [],
      });
    }

    let totalAll = 0;
    let settledAll = 0;
    let runningAll = 0;
    let failedAll = 0;
    const countAll = (list) => {
      for (const w of list) {
        totalAll += 1;
        if (w.status === "running") runningAll += 1;
        else {
          settledAll += 1;
          if (w.status === "failed") failedAll += 1;
        }
        if (w.children && w.children.length > 0) countAll(w.children);
      }
    };
    countAll(workers);

    const viewMode = subagentViewModes.get(groupId) || "graph";
    const isOpen = subagentOpenOverrides.has(groupId) ? Boolean(subagentOpenOverrides.get(groupId)) : true;
    const activeSess = state.transcript.session || (state.sessions || []).find((s) => s.id === state.activeSessionId);
    const parentTitle = (activeSess && activeSess.title) || "主会话";
    const headerTitle = runningAll > 0
      ? "并行执行中 (" + runningAll + "/" + totalAll + ")"
      : failedAll > 0
        ? "子任务含异常 (" + failedAll + "/" + totalAll + ")"
        : totalAll > 1
          ? "已完成 " + settledAll + "/" + totalAll + " 个子任务"
          : "子智能体 · " + (workers[0] ? workers[0].title : "已完成");

    let bodyHtml = "";
    if (isOpen) {
      if (viewMode === "graph") {
        const layout = computeDelegationFlowLayout(workers);
        const edgesSvg = layout.edges.map((ed) => {
          const anim = ed.status === "running";
          const dashed = anim || ed.status === "waiting" || ed.status === "cancelled";
          return (
            '<path d="' + ed.path + '" fill="none" stroke="' + topoEdgeStroke(ed.status) + '"' +
            ' stroke-width="' + (anim ? "1.85" : "1.45") + '"' +
            ' stroke-opacity="' + (ed.status === "waiting" ? "0.45" : "0.78") + '"' +
            (dashed ? ' stroke-dasharray="5 5"' : "") +
            (anim ? ' style="animation:agyTopoFlow 1.1s linear infinite"' : "") +
            ' />'
          );
        }).join("");

        const workersHtml = layout.workerBoxes.map(({ item, x, y, width, height }) => {
          const clickable = Boolean(item.childSessionId);
          return (
            '<div class="topo-node status-' + escapeHtml(item.status) + (clickable ? " clickable" : "") + '"' +
              (clickable ? ' data-jump-session="' + escapeHtml(item.childSessionId) + '"' : "") +
              ' style="left:' + x + 'px;top:' + y + 'px;width:' + width + 'px;height:' + height + 'px">' +
              '<div class="topo-node-row">' +
                topoStatusDotHtml(item.status) +
                '<span class="topo-node-title" title="' + escapeHtml(item.title) + '">' + escapeHtml(item.title) + '</span>' +
                (item.needsApproval ? '<span style="color:var(--warn);font-size:11px">⚠</span>' : clickable ? '<span style="color:var(--muted);font-size:10px">↗</span>' : "") +
              '</div>' +
              '<div class="topo-node-meta">' +
                '<span class="topo-role-tag">' + escapeHtml(item.role) + '</span>' +
                (item.worktreeBranch ? '<span style="color:var(--accent);font-family:monospace;max-width:60px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">⎇ ' + escapeHtml(item.worktreeBranch) + '</span>' : "") +
                (item.durationLabel ? '<span style="margin-left:auto;font-family:monospace">' + escapeHtml(item.durationLabel) + '</span>' : "") +
              '</div>' +
            '</div>'
          );
        }).join("");

        const allSettled = totalAll > 0 && runningAll === 0;
        const ratio = totalAll > 0 ? settledAll / totalAll : 1;
        const r = 9;
        const circ = (2 * Math.PI * r).toFixed(2);
        const offset = (2 * Math.PI * r * (1 - ratio)).toFixed(2);
        const barrierTitle = allSettled ? (failedAll > 0 ? "已汇合 · 含异常" : "全部就绪 · 已汇总") : "等待子智能体返回";
        const barrierCls = allSettled ? (failedAll > 0 ? " barrier-failed" : " barrier-ready") : "";
        const barrierIcon = allSettled
          ? '<span style="font-size:15px;font-weight:700;color:' + (failedAll > 0 ? "var(--danger)" : "var(--ok)") + '">⇄</span>'
          : '<svg width="24" height="24" style="transform:rotate(-90deg);flex-shrink:0"><circle cx="12" cy="12" r="9" fill="none" stroke="var(--border-strong)" stroke-width="2.2"/><circle cx="12" cy="12" r="9" fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="' + circ + '" stroke-dashoffset="' + offset + '"/></svg>';

        bodyHtml =
          '<div class="topo-canvas" data-testid="lan-delegation-topology-graph">' +
            '<div class="topo-stage" style="width:' + layout.width + 'px;height:' + layout.height + 'px">' +
              '<svg class="topo-svg" width="' + layout.width + '" height="' + layout.height + '">' + edgesSvg + '</svg>' +
              '<div class="topo-node" style="left:' + layout.parentBox.x + 'px;top:' + layout.parentBox.y + 'px;width:' + layout.parentBox.width + 'px;height:' + layout.parentBox.height + 'px">' +
                '<div class="topo-node-row">' + topoStatusDotHtml(runningAll > 0 ? "running" : "completed") + '<span class="topo-node-title">' + escapeHtml(parentTitle) + '</span></div>' +
                '<div class="topo-node-meta" style="padding-left:13px">' + workers.length + ' 条分支</div>' +
              '</div>' +
              workersHtml +
              '<div class="topo-node' + barrierCls + '" style="left:' + layout.barrierBox.x + 'px;top:' + layout.barrierBox.y + 'px;width:' + layout.barrierBox.width + 'px;height:' + layout.barrierBox.height + 'px;flex-direction:row;align-items:center;gap:8px">' +
                barrierIcon +
                '<div style="min-width:0;flex:1">' +
                  '<div class="topo-node-title">' + escapeHtml(barrierTitle) + '</div>' +
                  '<div style="font-size:10px;font-family:monospace;color:var(--muted);margin-top:2px">已返回 ' + settledAll + '/' + totalAll + '</div>' +
                '</div>' +
              '</div>' +
            '</div>' +
          '</div>';
      } else {
        bodyHtml = workers.map((w) => {
          const rowKey = groupId + "::" + w.id;
          const rowOpen = subagentRowExpanded.has(rowKey);
          const hasDetail = Boolean(w.summary || w.error || w.task);
          return (
            '<div class="subagent-list-row">' +
              '<div style="display:flex;align-items:center;gap:7px">' +
                '<div style="display:flex;align-items:center;gap:6px;min-width:0;flex:1;cursor:' + (hasDetail ? "pointer" : "default") + '"' + (hasDetail ? ' data-sub-row="' + escapeHtml(rowKey) + '"' : "") + '>' +
                  topoStatusDotHtml(w.status) +
                  '<span class="topo-role-tag">' + escapeHtml(w.role) + '</span>' +
                  '<span style="font-weight:600;color:var(--fg);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0">' + escapeHtml(w.title) + '</span>' +
                '</div>' +
                (w.durationLabel ? '<span style="font-family:monospace;font-size:10.5px;color:var(--muted)">' + escapeHtml(w.durationLabel) + '</span>' : "") +
                (w.status === "running" && w.childSessionId ? '<button type="button" class="compact danger" style="min-height:24px;padding:1px 7px;font-size:10.5px" data-stop-session="' + escapeHtml(w.childSessionId) + '">停止</button>' : "") +
                (w.childSessionId ? '<button type="button" class="compact" style="min-height:24px;padding:1px 8px;font-size:10.5px" data-jump-session="' + escapeHtml(w.childSessionId) + '">进入 ↗</button>' : "") +
              '</div>' +
              (rowOpen && hasDetail
                ? '<div style="margin-top:6px;padding:7px 9px;border-radius:10px;border:1px solid var(--border);background:var(--bg);font-size:11.5px;white-space:pre-wrap;max-height:150px;overflow:auto;color:' + (w.error ? "var(--danger-fg)" : "var(--fg-sec)") + '">' + escapeHtml(w.error || w.summary || w.task || "") + '</div>'
                : "") +
            '</div>'
          );
        }).join("");
      }
    }

    return (
      '<div class="subagent-card" data-testid="lan-subagent-group-card">' +
        '<div class="subagent-card-head">' +
          '<div class="subagent-card-title" data-sub-toggle="' + escapeHtml(groupId) + '">' +
            topoStatusDotHtml(runningAll > 0 ? "running" : failedAll > 0 ? "failed" : "completed") +
            '<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + escapeHtml(headerTitle) + '</span>' +
          '</div>' +
          '<div style="display:flex;align-items:center;gap:6px;flex-shrink:0">' +
            '<div class="subagent-seg-switch">' +
              '<button type="button" class="subagent-seg-btn' + (viewMode === "graph" ? " active" : "") + '" data-sub-view="' + escapeHtml(groupId) + '|graph">拓扑</button>' +
              '<button type="button" class="subagent-seg-btn' + (viewMode === "list" ? " active" : "") + '" data-sub-view="' + escapeHtml(groupId) + '|list">列表</button>' +
            '</div>' +
            '<button type="button" class="ghost compact" style="min-height:24px;padding:0 5px" data-sub-toggle="' + escapeHtml(groupId) + '">' + (isOpen ? "▾" : "›") + '</button>' +
          '</div>' +
        '</div>' +
        bodyHtml +
      '</div>'
    );
  }

  function buildSessionFamilyTree() {
    const activeId = state.activeSessionId;
    if (!activeId) return null;
    const byId = new Map();
    const childrenMap = new Map();
    for (const s of state.sessions || []) {
      if (!s || s.isScheduled) continue;
      byId.set(s.id, s);
    }
    for (const s of byId.values()) {
      if (s.parentSessionId && s.parentSessionId !== s.id && byId.has(s.parentSessionId)) {
        if (!childrenMap.has(s.parentSessionId)) childrenMap.set(s.parentSessionId, []);
        childrenMap.get(s.parentSessionId).push(s);
      }
    }
    let cur = byId.get(activeId);
    if (!cur) return null;
    const walked = new Set([cur.id]);
    while (cur.parentSessionId && !walked.has(cur.parentSessionId) && byId.has(cur.parentSessionId)) {
      cur = byId.get(cur.parentSessionId);
      walked.add(cur.id);
    }
    const rootSession = cur;
    const runningSet = buildRunningSessionIdSet();
    const buildNode = (sess, depth, pathIds) => {
      const kids = (childrenMap.get(sess.id) || []).slice().sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      const children = [];
      let descendantCount = 0;
      let runningDescendantCount = 0;
      let pendingApprovalDescendantCount = 0;
      for (const kid of kids) {
        if (pathIds.has(kid.id)) continue;
        pathIds.add(kid.id);
        const childNode = buildNode(kid, depth + 1, pathIds);
        pathIds.delete(kid.id);
        children.push(childNode);
        descendantCount += 1 + childNode.descendantCount;
        runningDescendantCount += (runningSet.has(kid.id) ? 1 : 0) + childNode.runningDescendantCount;
        pendingApprovalDescendantCount += countApprovalsForSession(kid.id) + childNode.pendingApprovalDescendantCount;
      }
      return { session: sess, depth, children, descendantCount, runningDescendantCount, pendingApprovalDescendantCount };
    };
    const root = buildNode(rootSession, 0, new Set([rootSession.id]));
    if (root.descendantCount === 0) return null;
    return {
      root,
      rootSessionId: rootSession.id,
      totalNodes: 1 + root.descendantCount,
      runningNodes: (runningSet.has(rootSession.id) ? 1 : 0) + root.runningDescendantCount,
      pendingApprovalNodes: countApprovalsForSession(rootSession.id) + root.pendingApprovalDescendantCount,
      isViewingChild: activeId !== rootSession.id,
      runningSet,
    };
  }

  function computeSessionForestLayout(rootNode, runningSet) {
    const nodeWidth = 200;
    const nodeHeight = 60;
    const colGap = 36;
    const rowGap = 12;
    const padding = 16;
    const placements = [];
    const edges = [];
    const leafSlots = (n) => (n.children.length === 0 ? 1 : n.children.reduce((s, c) => s + leafSlots(c), 0));
    const resolveSt = (n) => {
      const s = n.session;
      if (runningSet.has(s.id) || s.workerStatus === "running") return "running";
      if (s.workerStatus === "completed") return "completed";
      if (s.workerStatus === "failed") return "failed";
      if (s.workerStatus === "cancelled") return "cancelled";
      return "idle";
    };
    const totalLeaf = leafSlots(rootNode);
    const slotStride = nodeHeight + rowGap;
    let cursor = 0;
    let maxX = padding;
    const place = (node, anchor) => {
      const span = leafSlots(node);
      const startSlot = cursor;
      const x = padding + node.depth * (nodeWidth + colGap);
      const y = Math.round(padding + startSlot * slotStride + ((span - 1) * slotStride) / 2);
      placements.push({ node, x, y, width: nodeWidth, height: nodeHeight, status: resolveSt(node) });
      if (x + nodeWidth > maxX) maxX = x + nodeWidth;
      if (anchor) {
        edges.push({
          id: anchor.id + "->" + node.session.id,
          path: buildSmoothCubicPath(anchor.x, anchor.y, x, y + nodeHeight / 2),
          status: resolveSt(node),
        });
      }
      if (node.children.length === 0) {
        cursor += 1;
      } else {
        for (const child of node.children) {
          place(child, { id: node.session.id, x: x + nodeWidth, y: y + nodeHeight / 2 });
        }
      }
    };
    place(rootNode, null);
    const height = Math.max(padding * 2 + nodeHeight, totalLeaf * nodeHeight + Math.max(0, totalLeaf - 1) * rowGap + padding * 2);
    return { width: maxX + padding, height, placements, edges };
  }

  function renderTopologyBanner() {
    const banner = document.getElementById("topologyBanner");
    if (!banner) return;
    const family = buildSessionFamilyTree();
    if (!family || state.view !== "chat") {
      banner.classList.add("hidden");
      return;
    }
    banner.classList.remove("hidden");
    banner.innerHTML =
      '<div class="topo-banner-main">' +
        (family.isViewingChild
          ? '<button type="button" class="compact" id="topoReturnRootBtn" style="min-height:26px;padding:2px 9px;border-radius:999px;font-size:11px">← 主会话</button>'
          : "") +
        '<div id="topoBannerOpenArea" style="display:flex;align-items:center;gap:6px;min-width:0;flex:1;cursor:pointer">' +
          '<span style="color:var(--accent);font-weight:700">☍</span>' +
          '<span style="font-weight:650;color:var(--fg);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">会话拓扑 · ' + family.totalNodes + ' 节点</span>' +
          (family.runningNodes > 0 ? '<span class="topo-chip running"><span class="dot pulse" style="background:var(--accent)"></span>' + family.runningNodes + ' 运行中</span>' : "") +
          (family.pendingApprovalNodes > 0 ? '<span class="topo-chip warn">⚠ ' + family.pendingApprovalNodes + '</span>' : "") +
        '</div>' +
      '</div>' +
      '<button type="button" id="topoOpenBtn" class="compact" style="min-height:28px;padding:2px 10px;border-radius:999px;border-color:var(--border-accent);background:var(--accent-soft);color:var(--accent-text);font-size:11px">拓扑图 ›</button>';

    const retBtn = document.getElementById("topoReturnRootBtn");
    if (retBtn) {
      retBtn.onclick = () => void selectSession(family.rootSessionId);
    }
    const openFn = () => openTopologyModal();
    document.getElementById("topoBannerOpenArea").onclick = openFn;
    document.getElementById("topoOpenBtn").onclick = openFn;
    if (state.topologyModalOpen) renderTopologyModal();
  }
`;
