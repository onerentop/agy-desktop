export const REMOTE_SPA_SCRIPT_RENDER = `  function openTopologyModal() {
    closeAllModals();
    state.topologyModalOpen = true;
    renderTopologyModal();
  }

  function renderTopologyModal() {
    const host = document.getElementById("modalHost");
    if (!host) return;
    if (!state.topologyModalOpen) {
      host.innerHTML = "";
      return;
    }
    const family = buildSessionFamilyTree();
    if (!family) {
      state.topologyModalOpen = false;
      host.innerHTML = "";
      return;
    }
    const layout = computeSessionForestLayout(family.root, family.runningSet);
    const zoom = state.topologyZoom || 0.95;
    const edgesSvg = layout.edges.map((ed) => {
      const anim = ed.status === "running";
      const dashed = anim || ed.status === "cancelled";
      return (
        '<path d="' + ed.path + '" fill="none" stroke="' + topoEdgeStroke(ed.status) + '"' +
        ' stroke-width="' + (anim ? "1.85" : "1.45") + '" stroke-opacity="0.78"' +
        (dashed ? ' stroke-dasharray="5 5"' : "") +
        (anim ? ' style="animation:agyTopoFlow 1.1s linear infinite"' : "") +
        ' />'
      );
    }).join("");

    const nodesHtml = layout.placements.map(({ node, x, y, width, height, status }) => {
      const s = node.session;
      const isActive = s.id === state.activeSessionId;
      const isRunning = status === "running";
      const pending = countApprovalsForSession(s.id);
      return (
        '<div class="topo-node clickable status-' + escapeHtml(status) + (isActive ? " active-node" : "") + '"' +
          ' data-forest-jump="' + escapeHtml(s.id) + '"' +
          ' style="left:' + x + 'px;top:' + y + 'px;width:' + width + 'px;height:' + height + 'px">' +
          '<div class="topo-node-row">' +
            topoStatusDotHtml(status) +
            '<span class="topo-node-title" title="' + escapeHtml(s.title) + '">' + escapeHtml(s.title || "Untitled") + '</span>' +
            (isRunning
              ? '<button type="button" class="compact danger" style="min-height:20px;padding:0 6px;font-size:10px" data-forest-stop="' + escapeHtml(s.id) + '">■</button>'
              : isActive
                ? '<span style="padding:1px 6px;border-radius:999px;background:var(--accent);color:#fff;font-size:9.5px;font-weight:700">当前</span>'
                : '<span style="color:var(--muted);font-size:10px">↗</span>') +
          '</div>' +
          '<div class="topo-node-meta" style="padding-left:13px">' +
            '<span class="topo-role-tag">' + escapeHtml(s.workerRole || (node.depth === 0 ? "主会话" : "子会话")) + '</span>' +
            (s.worktreeBranch ? '<span style="color:var(--accent);font-family:monospace;max-width:66px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">⎇ ' + escapeHtml(s.worktreeBranch) + '</span>' : "") +
            (pending > 0
              ? '<span style="margin-left:auto;color:var(--warn-fg);font-weight:700">⚠ ' + pending + '</span>'
              : node.descendantCount > 0
                ? '<span style="margin-left:auto;font-family:monospace">↳ ' + node.descendantCount + '</span>'
                : "") +
          '</div>' +
        '</div>'
      );
    }).join("");

    host.innerHTML =
      '<div class="modal-backdrop" id="topoModalBackdrop">' +
        '<div class="topo-modal-card" role="dialog" aria-modal="true" data-testid="lan-session-forest-modal">' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px">' +
            '<div style="min-width:0">' +
              '<div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">' +
                '<h2 style="margin:0;font-size:15.5px">会话拓扑图</h2>' +
                '<span class="topo-chip neutral">' + family.totalNodes + ' 节点</span>' +
                (family.runningNodes > 0 ? '<span class="topo-chip running">' + family.runningNodes + ' 运行中</span>' : "") +
              '</div>' +
              '<div style="font-size:11.5px;color:var(--muted);margin-top:2px">点击任意节点即可直接切换进入对应会话查看进度</div>' +
            '</div>' +
            '<button type="button" id="topoCloseBtn" class="icon-pill" aria-label="关闭拓扑图">✕</button>' +
          '</div>' +
          '<div class="topo-forest-wrap">' +
            '<div class="topo-zoom-bar">' +
              '<button type="button" id="topoZoomOut" aria-label="缩小">−</button>' +
              '<span style="min-width:38px;text-align:center;font-family:monospace;font-size:10.5px;color:var(--fg-sec)">' + Math.round(zoom * 100) + '%</span>' +
              '<button type="button" id="topoZoomIn" aria-label="放大">+</button>' +
              '<button type="button" id="topoZoomReset" aria-label="重置">⟳</button>' +
            '</div>' +
            '<div class="topo-canvas" style="flex:1;border-top:none">' +
              '<div style="position:relative;width:' + Math.ceil(layout.width * zoom) + 'px;height:' + Math.ceil(layout.height * zoom) + 'px">' +
                '<div style="position:relative;width:' + layout.width + 'px;height:' + layout.height + 'px;transform:scale(' + zoom + ');transform-origin:top left">' +
                  '<svg class="topo-svg" width="' + layout.width + '" height="' + layout.height + '">' + edgesSvg + '</svg>' +
                  nodesHtml +
                '</div>' +
              '</div>' +
            '</div>' +
          '</div>' +
          (family.isViewingChild
            ? '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px">' +
                '<span style="font-size:11.5px;color:var(--muted)">当前正在查看子智能体会话</span>' +
                '<button type="button" id="topoModalReturnBtn" class="compact primary" style="border-radius:999px">← 返回主会话</button>' +
              '</div>'
            : "") +
        '</div>' +
      '</div>';

    const close = () => {
      state.topologyModalOpen = false;
      host.innerHTML = "";
    };
    document.getElementById("topoCloseBtn").onclick = close;
    document.getElementById("topoModalBackdrop").onclick = (ev) => {
      if (ev.target && ev.target.id === "topoModalBackdrop") close();
    };
    document.getElementById("topoZoomOut").onclick = () => {
      state.topologyZoom = Math.max(0.55, Math.round((state.topologyZoom - 0.15) * 100) / 100);
      renderTopologyModal();
    };
    document.getElementById("topoZoomIn").onclick = () => {
      state.topologyZoom = Math.min(1.4, Math.round((state.topologyZoom + 0.15) * 100) / 100);
      renderTopologyModal();
    };
    document.getElementById("topoZoomReset").onclick = () => {
      state.topologyZoom = 0.95;
      renderTopologyModal();
    };
    const retBtn = document.getElementById("topoModalReturnBtn");
    if (retBtn) {
      retBtn.onclick = () => {
        close();
        void selectSession(family.rootSessionId);
      };
    }
    host.querySelectorAll("[data-forest-stop]").forEach((btn) => {
      btn.onclick = (ev) => {
        ev.stopPropagation();
        const sid = btn.getAttribute("data-forest-stop");
        if (!sid) return;
        api("/api/sessions/" + encodeURIComponent(sid) + "/cancel", { method: "POST" })
          .then(() => {
            showToast("已发送停止子智能体信号");
            void loadSessions();
          })
          .catch((e) => showToast(e && e.message ? e.message : String(e)));
      };
    });
    host.querySelectorAll("[data-forest-jump]").forEach((el) => {
      el.onclick = () => {
        const sid = el.getAttribute("data-forest-jump");
        if (!sid) return;
        close();
        state.view = "chat";
        renderViewVisibility();
        void selectSession(sid);
      };
    });
  }

  function renderProcessDisclosureHtml(opts) {
    const { key, entries, isRunning, hasAnswerText, durationMs, isLiveSlot } = opts;
    if (!entries || entries.length === 0) return "";
    const displayEntries = [];
    for (const e of entries) {
      if (e.kind === "tool") {
        if (isSubagentDelegationTool(e.tool)) {
          const prev = displayEntries[displayEntries.length - 1];
          if (prev && prev.kind === "subagent_group") {
            prev.tools.push(e.tool);
          } else {
            displayEntries.push({ kind: "subagent_group", id: key + "-subgrp-" + displayEntries.length, tools: [e.tool] });
          }
          continue;
        }
        if (isSubagentPlumbingTool(e.tool) && e.tool.status !== "failed") {
          if (e.tool.status === "in_progress" || e.tool.status === "pending") {
            const prev = displayEntries[displayEntries.length - 1];
            if (!prev || prev.kind !== "subagent_wait") {
              displayEntries.push({ kind: "subagent_wait", id: key + "-subwait-" + displayEntries.length });
            }
          }
          continue;
        }
      }
      displayEntries.push(e);
    }
    if (displayEntries.length === 0) return "";

    const summary = summarizeProcEntries(entries);
    const defaultOpen = isRunning && !hasAnswerText;
    const isOpen = processOpenOverrides.has(key) ? Boolean(processOpenOverrides.get(key)) : defaultOpen;
    const statusLabel = isRunning ? "正在执行" : summary.failed > 0 ? "执行含异常" : "已完成执行";
    const dotHtml = isRunning
      ? '<span class="dot ok pulse"></span>'
      : summary.failed > 0
        ? '<span class="dot err"></span>'
        : '<span class="dot ok"></span>';
    const durLabel = formatProcDuration(durationMs);

    const subagentGroups = displayEntries.filter((e) => e.kind === "subagent_group");
    const viewedTools = entries.filter((e) => e.kind === "tool" && e.tool).map((e) => e.tool);
    const viewedImages = (state.capabilities.toolImages && state.activeSessionId)
      ? collectToolViewedImages(viewedTools)
      : [];
    let galleryHtml = "";
    if (viewedImages.length > 0 && state.activeSessionId) {
      const sid = state.activeSessionId;
      const lbItems = [];
      const stripEntries = [];
      for (const img of viewedImages) {
        if (img.pending) {
          stripEntries.push({ kind: "pending", label: img.label });
          continue;
        }
        const cacheKey = sid + "|" + img.path;
        const cached = getCachedToolImage(cacheKey);
        if (cached) {
          const lbIdx = lbItems.length;
          lbItems.push({ dataUrl: cached.dataUrl, label: cached.fileName || img.label });
          stripEntries.push({
            kind: "loaded",
            label: img.label,
            dataUrl: cached.dataUrl,
            lbIdx,
          });
        } else if (!toolImageFailed.has(cacheKey)) {
          requestToolImage(sid, img.path, () => {
            if (isLiveSlot) renderLiveStream();
            else renderBlocks();
          });
        }
      }
      if (lbItems.length > 0) {
        toolImageLightboxGroups.set(key, lbItems);
      } else {
        toolImageLightboxGroups.delete(key);
      }
      if (stripEntries.length > 0) {
        const isMulti = stripEntries.length > 1;
        const stripParts = stripEntries.map((entry) => {
          if (entry.kind === "pending") {
            return '<div class="tool-img-pending' + (isMulti ? " multi" : "") + '" title="' + escapeHtml(entry.label) + '"></div>';
          }
          if (isMulti) {
            return (
              '<button type="button" class="tool-img-thumb multi" title="' + escapeHtml(entry.label) + '" data-tool-img-group="' + escapeHtml(key) + '" data-tool-img-idx="' + entry.lbIdx + '">' +
                '<div class="tool-img-stage"><img src="' + escapeHtml(entry.dataUrl) + '" alt="' + escapeHtml(entry.label) + '" loading="lazy" /></div>' +
                '<span class="tool-img-caption">' + escapeHtml(entry.label) + '</span>' +
              '</button>'
            );
          }
          return (
            '<button type="button" class="tool-img-thumb" title="' + escapeHtml(entry.label) + '" data-tool-img-group="' + escapeHtml(key) + '" data-tool-img-idx="' + entry.lbIdx + '">' +
              '<img src="' + escapeHtml(entry.dataUrl) + '" alt="' + escapeHtml(entry.label) + '" loading="lazy" />' +
            '</button>'
          );
        });
        galleryHtml = '<div class="tool-img-gallery' + (isMulti ? " multi" : "") + '">' + stripParts.join("") + '</div>';
      }
    }
    const collapsedSubagentHtml = !isOpen && subagentGroups.length > 0
      ? '<div style="width:100%;margin-top:8px;display:flex;flex-direction:column;gap:8px">' +
          subagentGroups.map((g) => renderSubagentGroupCardHtml(g.id, g.tools)).join("") +
        '</div>'
      : "";

    let railHtml = "";
    if (isOpen) {
      const lastIdx = displayEntries.length - 1;
      const stepsHtml = displayEntries.map((e, idx) => {
        if (e.kind === "subagent_group") {
          return (
            '<div class="process-step">' +
              '<span class="process-dot"></span>' +
              renderSubagentGroupCardHtml(e.id, e.tools) +
            '</div>'
          );
        }
        if (e.kind === "subagent_wait") {
          return (
            '<div class="process-step">' +
              '<span class="process-dot running"></span>' +
              '<div class="process-step-row"><span style="color:var(--muted)">正在等待子智能体返回…</span></div>' +
            '</div>'
          );
        }
        if (e.kind === "thinking") {
          const isStreamingThis = isRunning && idx === lastIdx;
          const bid = String(e.id);
          const translated = thoughtTransCache.get(e.text);
          if (!translated && state.capabilities.translateThought && isLikelyEnglishThought(e.text)) {
            requestThoughtTranslation(e.text, () => {
              if (isLiveSlot) renderLiveStream();
              else renderBlocks();
            });
          }
          const showOrig = thoughtShowOriginal.has(bid);
          const display = translated && !showOrig ? translated : e.text;
          const firstLine = (display.split(/\\r?\\n/).map((l) => l.trim()).find(Boolean) || display).replace(/^[#>*\\x60\\-\\s]+/, "");
          const isStepOpen = isStreamingThis || thinkExpandedIds.has(bid);
          const toggleBtn = translated
            ? '<button type="button" class="compact" style="min-height:20px;padding:1px 7px;font-size:10px;border-radius:999px;border-color:var(--border-accent);color:var(--accent)" data-thought-toggle="' + escapeHtml(bid) + '">' + (showOrig ? "译文" : "原文") + "</button>"
            : "";
          return (
            '<div class="process-step">' +
              '<span class="process-dot ' + (isStreamingThis ? "running" : "thinking") + '"></span>' +
              '<div class="process-step-row">' +
                '<span class="process-think-preview" data-think-expand="' + escapeHtml(bid) + '">💡 ' + escapeHtml(isStreamingThis ? "正在思考…" : firstLine) + '</span>' +
                '<span style="display:inline-flex;align-items:center;gap:5px;flex-shrink:0">' + toggleBtn + '<span style="color:var(--muted);font-size:11px">' + (isStepOpen ? "▾" : "›") + '</span></span>' +
              '</div>' +
              (isStepOpen ? '<div class="process-think-body">' + escapeHtml(display) + '</div>' : "") +
            '</div>'
          );
        }
        if (e.kind === "tool") {
          const t = e.tool;
          const running = t.status !== "completed" && t.status !== "failed";
          const dotCls = t.status === "failed" ? "failed" : running ? "running" : e.category;
          const detailChunks = [];
          if (t.rawInput && Object.keys(t.rawInput).length > 0) detailChunks.push("Input:\\n" + JSON.stringify(t.rawInput, null, 2).slice(0, 1400));
          if (Array.isArray(t.changedPaths) && t.changedPaths.length > 0) detailChunks.push("Files:\\n" + t.changedPaths.join("\\n"));
          if (t.output) detailChunks.push("Output:\\n" + String(t.output).slice(0, 1800));
          const badge = running
            ? '<span style="font-size:10px;padding:1px 6px;border-radius:999px;background:var(--accent-soft);color:var(--accent);font-weight:600">运行中</span>'
            : t.status === "failed"
              ? '<span style="font-size:10px;padding:1px 6px;border-radius:999px;background:var(--danger-soft);color:var(--danger-fg);font-weight:600">失败</span>'
              : "";
          if (detailChunks.length > 0) {
            return (
              '<div class="process-step">' +
                '<span class="process-dot ' + escapeHtml(dotCls) + '"></span>' +
                '<details><summary class="process-step-row" style="list-style:none;cursor:pointer"><span class="process-tool-label">' + escapeHtml(e.label) + '</span><span style="display:inline-flex;align-items:center;gap:6px;flex-shrink:0">' + badge + '<span style="color:var(--muted)">›</span></span></summary>' +
                '<pre class="process-tool-details">' + escapeHtml(detailChunks.join("\\n\\n")) + '</pre></details>' +
              '</div>'
            );
          }
          return (
            '<div class="process-step">' +
              '<span class="process-dot ' + escapeHtml(dotCls) + '"></span>' +
              '<div class="process-step-row"><span class="process-tool-label">' + escapeHtml(e.label) + '</span>' + badge + '</div>' +
            '</div>'
          );
        }
        if (e.kind === "permission") {
          const dec = String(e.decision || "").toLowerCase();
          const decCls = (dec.includes("deny") || dec.includes("reject"))
            ? "danger"
            : (dec.includes("allow") || dec.includes("approve"))
              ? "ok"
              : "";
          const decBadge = e.decision
            ? '<span class="approval-chip ' + decCls + '" style="padding:1px 7px;font-size:10px">' + escapeHtml(e.decision) + '</span>'
            : "";
          return (
            '<div class="process-step">' +
              '<span class="process-dot"></span>' +
              '<div class="process-step-row"><span style="color:var(--muted)">权限确认</span>' + decBadge + '<span class="process-tool-label">' + escapeHtml(e.title) + '</span></div>' +
            '</div>'
          );
        }
        return (
          '<div class="process-step">' +
            '<span class="process-dot"></span>' +
            '<div class="process-step-row"><span style="color:var(--muted)">交互确认:</span><span class="process-tool-label">' + escapeHtml(e.title) + '</span>' + (e.answer ? '<span class="approval-chip mono" style="padding:1px 7px;font-size:10px">' + escapeHtml(e.answer) + '</span>' : "") + '</div>' +
          '</div>'
        );
      }).join("");
      railHtml = '<div class="process-rail">' + stepsHtml + '</div>';
    }

    return (
      '<div class="process-disclosure' + (isOpen ? " open" : "") + '">' +
        '<button type="button" class="process-pill' + (isRunning ? " running" : "") + '" data-proc-toggle="' + escapeHtml(key) + '" data-proc-default="' + (defaultOpen ? "1" : "0") + '">' +
          dotHtml +
          '<span class="process-pill-title">' + escapeHtml(statusLabel) + '</span>' +
          '<span style="color:var(--muted)">·</span>' +
          '<span class="process-pill-summary">' + escapeHtml(summary.headline) + '</span>' +
          (durLabel ? '<span class="process-pill-time">' + escapeHtml(durLabel) + '</span>' : "") +
          '<span class="process-pill-chev">›</span>' +
        '</button>' +
        galleryHtml +
        collapsedSubagentHtml +
        railHtml +
      '</div>'
    );
  }

  function bindProcessInteractions(container, rerender) {
    container.querySelectorAll("[data-tool-img-group]").forEach((btn) => {
      btn.onclick = (ev) => {
        ev.stopPropagation();
        const gid = btn.getAttribute("data-tool-img-group") || "";
        const idx = Number.parseInt(btn.getAttribute("data-tool-img-idx") || "0", 10) || 0;
        const items = toolImageLightboxGroups.get(gid);
        if (items && items.length > 0) {
          openToolImageLightbox(items, idx);
        }
      };
    });
    container.querySelectorAll("[data-retry-tool-img-path]").forEach((btn) => {
      btn.onclick = (ev) => {
        ev.stopPropagation();
        const sid = btn.getAttribute("data-retry-tool-img-sid") || "";
        const rawPath = btn.getAttribute("data-retry-tool-img-path") || "";
        if (!sid || !rawPath) return;
        toolImageFailed.delete(sid + "|" + rawPath);
        requestToolImage(sid, rawPath, rerender);
        rerender();
      };
    });
    container.querySelectorAll("[data-proc-toggle]").forEach((btn) => {
      btn.onclick = () => {
        const key = btn.getAttribute("data-proc-toggle");
        if (!key) return;
        const cur = processOpenOverrides.has(key)
          ? Boolean(processOpenOverrides.get(key))
          : btn.getAttribute("data-proc-default") === "1";
        processOpenOverrides.set(key, !cur);
        rerender();
      };
    });
    container.querySelectorAll("[data-think-expand]").forEach((el) => {
      el.onclick = () => {
        const bid = el.getAttribute("data-think-expand");
        if (!bid) return;
        if (thinkExpandedIds.has(bid)) thinkExpandedIds.delete(bid);
        else thinkExpandedIds.add(bid);
        rerender();
      };
    });
    container.querySelectorAll("[data-thought-toggle]").forEach((btn) => {
      btn.onclick = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const bid = btn.getAttribute("data-thought-toggle");
        if (!bid) return;
        if (thoughtShowOriginal.has(bid)) thoughtShowOriginal.delete(bid);
        else thoughtShowOriginal.add(bid);
        rerender();
      };
    });
    container.querySelectorAll("[data-sub-view]").forEach((btn) => {
      btn.onclick = (ev) => {
        ev.stopPropagation();
        const raw = btn.getAttribute("data-sub-view") || "";
        const sep = raw.lastIndexOf("|");
        if (sep === -1) return;
        const gid = raw.slice(0, sep);
        const mode = raw.slice(sep + 1);
        subagentViewModes.set(gid, mode);
        subagentOpenOverrides.set(gid, true);
        rerender();
      };
    });
    container.querySelectorAll("[data-sub-toggle]").forEach((btn) => {
      btn.onclick = () => {
        const gid = btn.getAttribute("data-sub-toggle");
        if (!gid) return;
        const cur = subagentOpenOverrides.has(gid) ? Boolean(subagentOpenOverrides.get(gid)) : true;
        subagentOpenOverrides.set(gid, !cur);
        rerender();
      };
    });
    container.querySelectorAll("[data-sub-row]").forEach((el) => {
      el.onclick = () => {
        const rk = el.getAttribute("data-sub-row");
        if (!rk) return;
        if (subagentRowExpanded.has(rk)) subagentRowExpanded.delete(rk);
        else subagentRowExpanded.add(rk);
        rerender();
      };
    });
    container.querySelectorAll("[data-jump-session]").forEach((el) => {
      el.onclick = (ev) => {
        ev.stopPropagation();
        const sid = el.getAttribute("data-jump-session");
        if (!sid) return;
        state.view = "chat";
        renderViewVisibility();
        void selectSession(sid);
      };
    });
    container.querySelectorAll("[data-stop-session]").forEach((btn) => {
      btn.onclick = (ev) => {
        ev.stopPropagation();
        const sid = btn.getAttribute("data-stop-session");
        if (!sid) return;
        api("/api/sessions/" + encodeURIComponent(sid) + "/cancel", { method: "POST" })
          .then(() => {
            showToast("已发送停止子智能体信号");
            void loadSessions();
          })
          .catch((e) => showToast(e && e.message ? e.message : String(e)));
      };
    });
  }

  function hasActiveLiveOutput() {
    return Boolean(
      state.liveStream.active ||
      state.liveStream.settling ||
      state.liveStream.text ||
      state.liveStream.thinking ||
      (state.liveStream.timeline && state.liveStream.timeline.length > 0) ||
      state.liveStream.toolCalls.size > 0
    );
  }

  function renderBlocks() {
    const slot = document.getElementById("blocksSlot");
    if (!slot) return;
    const activeTid = resolveActiveTurnId();
    const showLive = hasActiveLiveOutput();
    const mergedLiveCount = showLive
      ? mergePersistedAndLiveEntries(state.transcript.blocks || [], activeTid, state.liveStream.timeline, !state.liveStream.active).length
      : 0;
    const filteredRaw = showLive
      ? filterSupersededBlocks(state.transcript.blocks || [], activeTid, mergedLiveCount > 0, Boolean(state.liveStream.text))
      : (state.transcript.blocks || []);
    const blocks = normalizeLegacyTurnBlocks(filteredRaw);

    if (blocks.length === 0 && !showLive) {
      slot.innerHTML = '<div class="msg system">当前会话暂无消息，在下方输入指令开始交互。</div>';
      return;
    }

    renderedAssistantTexts.clear();
    const completedVisualCallIds = new Set();
    for (const blk of blocks) {
      const vis = extractVisualFromBlock(blk);
      if (vis && vis.toolCallId) completedVisualCallIds.add(vis.toolCallId);
    }
    const emittedVisualIds = new Set();
    let msgIdx = 0;
    const parts = [];
    let i = 0;
    while (i < blocks.length) {
      const b = blocks[i];
      if (!b) break;
      if (isProcBlock(b)) {
        const directVisual = extractVisualFromBlock(b);
        if (directVisual) {
          if (!emittedVisualIds.has(directVisual.reference.visualId)) {
            emittedVisualIds.add(directVisual.reference.visualId);
            let inlineKey = "";
            if (directVisual.reference.inlineHtml) {
              inlineKey = "inl-" + (++visualInlineSeq);
              visualInlineStore.set(inlineKey, directVisual.reference.inlineHtml);
              if (visualInlineStore.size > 120) {
                const oldestKey = visualInlineStore.keys().next().value;
                if (oldestKey) visualInlineStore.delete(oldestKey);
              }
            }
            parts.push(renderVisualPlaceholderHtml({
              visualId: directVisual.reference.visualId,
              inlineKey: inlineKey || undefined,
              title: directVisual.reference.title,
              height: directVisual.reference.height,
            }));
          }
          i += 1;
          continue;
        }
        if (b.kind === "tool_call") {
          const bp = b.payload || {};
          const callId = String(bp.toolCallId || b.id || "");
          if (completedVisualCallIds.has(callId)) {
            i += 1;
            continue;
          }
        }
        const tid = b.turnId || null;
        const group = [];
        while (i < blocks.length && blocks[i] && isProcBlock(blocks[i]) && (blocks[i].turnId || null) === tid) {
          if (extractVisualFromBlock(blocks[i])) break;
          if (blocks[i].kind === "tool_call") {
            const np = blocks[i].payload || {};
            const nCallId = String(np.toolCallId || blocks[i].id || "");
            if (completedVisualCallIds.has(nCallId)) {
              i += 1;
              continue;
            }
          }
          group.push(blocks[i]);
          i += 1;
        }
        let sealedBySteer = false;
        if (tid) {
          for (let k = i; k < blocks.length; k += 1) {
            if (!blocks[k] || blocks[k].turnId !== tid) break;
            if (blocks[k].role === "user") { sealedBySteer = true; break; }
          }
        }
        const procRunning = Boolean(tid && state.transcript.isRunning && activeTid === tid && !sealedBySteer);
        const entries = group.map((g) => blockToProcEntry(g, !procRunning)).filter(Boolean);
        if (entries.length > 0) {
          const t0 = group[0].createdAt || 0;
          const t1 = group[group.length - 1].createdAt || 0;
          parts.push(renderProcessDisclosureHtml({
            key: "proc-" + (group[0].id || i),
            entries,
            isRunning: procRunning,
            hasAnswerText: !procRunning,
            durationMs: t0 > 0 && t1 > t0 ? t1 - t0 : 0,
            isLiveSlot: false,
          }));
        }
        continue;
      }

      i += 1;
      const payload = b.payload || {};
      if (b.kind === "text") {
        const text = String(payload.text || "");
        if (b.role === "user") {
          const rawAtts = Array.isArray(payload.attachments) ? payload.attachments : [];
          const imgAtts = [];
          const fileAtts = [];
          for (const rawAtt of rawAtts) {
            if (!rawAtt || typeof rawAtt !== "object") continue;
            const attPath = typeof rawAtt.path === "string" ? rawAtt.path.trim() : "";
            const attName =
              typeof rawAtt.name === "string" && rawAtt.name.trim()
                ? rawAtt.name.trim()
                : (attPath ? attPath.split(/[\\/]/).pop() || attPath : "");
            if (rawAtt.type === "image" && attPath) {
              imgAtts.push({ path: attPath, label: attName || "图片" });
            } else if (attName || attPath) {
              fileAtts.push(attName || attPath);
            }
          }
          if (!text && imgAtts.length === 0 && fileAtts.length === 0) continue;
          const idxStr = String(msgIdx++);
          let imgGalleryHtml = "";
          if (imgAtts.length > 0 && state.capabilities.toolImages && state.activeSessionId) {
            const sid = state.activeSessionId;
            const lbKey = "user-att:" + (b.id || idxStr);
            const lbItems = [];
            const stripEntries = [];
            for (const img of imgAtts) {
              const cacheKey = sid + "|" + img.path;
              const cached = getCachedToolImage(cacheKey);
              if (cached) {
                const lbIdx = lbItems.length;
                lbItems.push({ dataUrl: cached.dataUrl, label: cached.fileName || img.label });
                stripEntries.push({
                  kind: "loaded",
                  label: img.label,
                  dataUrl: cached.dataUrl,
                  lbIdx,
                });
              } else if (toolImageFailed.has(cacheKey)) {
                stripEntries.push({
                  kind: "failed",
                  label: img.label,
                  path: img.path,
                  sid,
                });
              } else {
                stripEntries.push({ kind: "pending", label: img.label });
                requestToolImage(sid, img.path, () => {
                  renderBlocks();
                });
              }
            }
            if (lbItems.length > 0) {
              toolImageLightboxGroups.set(lbKey, lbItems);
            } else {
              toolImageLightboxGroups.delete(lbKey);
            }
            if (stripEntries.length > 0) {
              const isMulti = stripEntries.length > 1;
              const stripParts = stripEntries.map((entry) => {
                if (entry.kind === "pending") {
                  return '<div class="tool-img-pending' + (isMulti ? " multi" : "") + '" title="' + escapeHtml(entry.label) + '"></div>';
                }
                if (entry.kind === "failed") {
                  return (
                    '<button type="button" class="user-att-chip" style="cursor:pointer" title="' + escapeHtml(entry.label) + '（点击重试）" data-retry-tool-img-sid="' + escapeHtml(entry.sid) + '" data-retry-tool-img-path="' + escapeHtml(entry.path) + '">' +
                      '🖼️ ' + escapeHtml(entry.label) + ' · 重试' +
                    '</button>'
                  );
                }
                if (isMulti) {
                  return (
                    '<button type="button" class="tool-img-thumb multi" title="' + escapeHtml(entry.label) + '" data-tool-img-group="' + escapeHtml(lbKey) + '" data-tool-img-idx="' + entry.lbIdx + '">' +
                      '<div class="tool-img-stage"><img src="' + escapeHtml(entry.dataUrl) + '" alt="' + escapeHtml(entry.label) + '" loading="lazy" /></div>' +
                      '<span class="tool-img-caption">' + escapeHtml(entry.label) + '</span>' +
                    '</button>'
                  );
                }
                return (
                  '<button type="button" class="tool-img-thumb" title="' + escapeHtml(entry.label) + '" data-tool-img-group="' + escapeHtml(lbKey) + '" data-tool-img-idx="' + entry.lbIdx + '">' +
                    '<img src="' + escapeHtml(entry.dataUrl) + '" alt="' + escapeHtml(entry.label) + '" loading="lazy" />' +
                  '</button>'
                );
              });
              imgGalleryHtml = '<div class="tool-img-gallery' + (isMulti ? " multi" : "") + '">' + stripParts.join("") + '</div>';
            }
          } else if (imgAtts.length > 0) {
            imgGalleryHtml = '<div class="user-att-row">' + imgAtts.map((img) => '<span class="user-att-chip">🖼️ ' + escapeHtml(img.label) + '</span>').join("") + '</div>';
          }
          const fileRowHtml = fileAtts.length > 0
            ? '<div class="user-att-row">' + fileAtts.map((fn) => '<span class="user-att-chip">📎 ' + escapeHtml(fn) + '</span>').join("") + '</div>'
            : "";
          const steerTag = payload.steered ? '<span class="steered-badge">引导</span>' : "";
          const textBubbleHtml = text
            ? '<div class="msg user" data-msg-idx="' + idxStr + '">' + steerTag + escapeHtml(text) + '</div>'
            : "";
          parts.push('<div class="user-msg-group">' + imgGalleryHtml + fileRowHtml + textBubbleHtml + '</div>');
        } else {
          if (!text) continue;
          const idxStr = String(msgIdx++);
          const isAssistant = b.role === "assistant";
          if (isAssistant) {
            renderedAssistantTexts.set(idxStr, text);
          }
          const actionsHtml = isAssistant
            ? '<div class="msg-actions">' +
                '<button type="button" class="msg-action-btn" data-copy-msg="' + idxStr + '">复制</button>' +
                '<button type="button" class="msg-action-btn" data-quote-msg="' + idxStr + '">引用</button>' +
              '</div>'
            : "";
          parts.push(
            '<div class="msg ' + escapeHtml(b.role) + '" data-msg-idx="' + idxStr + '">' +
              '<div class="msg-body">' + renderSafeMarkdown(text) + '</div>' +
              actionsHtml +
            '</div>',
          );
        }
      } else if (b.kind === "compaction") {
        parts.push('<div class="msg system">上下文已压缩摘要</div>');
      } else if (b.kind === "error") {
        parts.push('<div class="msg system" style="color:var(--danger-fg);border-color:var(--danger-border);background:var(--danger-soft)">' + escapeHtml(payload.message || payload.text || "Error") + '</div>');
      }
    }

    slot.innerHTML = parts.join("");
    bindProcessInteractions(slot, () => renderBlocks());
    bindCopyButtons(slot);
    hydrateVisualCards(slot);
    slot.querySelectorAll("[data-copy-msg]").forEach((btn) => {
      btn.onclick = () => {
        const raw = renderedAssistantTexts.get(btn.getAttribute("data-copy-msg"));
        if (raw) copyPlainText(raw, "已复制回复");
      };
    });
    slot.querySelectorAll("[data-quote-msg]").forEach((btn) => {
      btn.onclick = () => {
        const raw = renderedAssistantTexts.get(btn.getAttribute("data-quote-msg"));
        if (raw) quoteAssistantText(raw);
      };
    });
    if (state.chatSearchOpen) {
      applyChatSearch(false);
    }
    maybeScrollToBottom();
  }

  function scheduleLiveStreamRender() {
    if (rafStreamPending) return;
    rafStreamPending = true;
    requestAnimationFrame(() => {
      rafStreamPending = false;
      renderLiveStream();
    });
  }

  function renderLiveStream() {
    const slot = document.getElementById("liveStreamSlot");
    if (!slot) return;
    if (!hasActiveLiveOutput()) {
      slot.innerHTML = "";
      pruneDetachedVisualFrames();
      return;
    }
    let procSlot = slot.querySelector(":scope > .live-proc-slot");
    let visualsSlot = slot.querySelector(":scope > .live-visuals-slot");
    let textSlot = slot.querySelector(":scope > .live-text-slot");
    if (!procSlot || !visualsSlot || !textSlot) {
      slot.innerHTML = "";
      procSlot = document.createElement("div");
      procSlot.className = "live-proc-slot";
      visualsSlot = document.createElement("div");
      visualsSlot.className = "live-visuals-slot";
      textSlot = document.createElement("div");
      textSlot.className = "live-text-slot";
      slot.appendChild(procSlot);
      slot.appendChild(visualsSlot);
      slot.appendChild(textSlot);
    }

    const activeTid = resolveActiveTurnId();
    const liveTimeline = state.liveStream.timeline && state.liveStream.timeline.length > 0
      ? state.liveStream.timeline
      : [
          ...(state.liveStream.thinking ? [{ kind: "thinking", id: "live-think-0", text: state.liveStream.thinking }] : []),
          ...Array.from(state.liveStream.toolCalls.values()).map((t) => ({ kind: "tool", id: "live-tool-" + t.toolCallId, tool: t })),
        ];
    const mergedEntries = mergePersistedAndLiveEntries(state.transcript.blocks || [], activeTid, liveTimeline, !state.liveStream.active);
    const partitioned = partitionLiveVisuals(mergedEntries);

    // 1. Live process disclosure slot
    if (partitioned.procEntries.length > 0) {
      const elapsed = state.liveStream.startedAt ? Math.max(0, Date.now() - state.liveStream.startedAt) : 0;
      procSlot.innerHTML = renderProcessDisclosureHtml({
        key: "live-proc-" + (activeTid || "current"),
        entries: partitioned.procEntries,
        isRunning: state.liveStream.active,
        hasAnswerText: Boolean(state.liveStream.text) && !state.liveStream.settling,
        durationMs: elapsed,
        isLiveSlot: true,
      });
      bindProcessInteractions(procSlot, () => renderLiveStream());
      bindCopyButtons(procSlot);
    } else if (procSlot.childNodes.length > 0) {
      procSlot.innerHTML = "";
    }

    // 2. Live visual cards slot: incrementally reuse mounted [data-visual-id] nodes so iframes never flicker on text_delta
    if (partitioned.visuals.length === 0) {
      if (visualsSlot.childNodes.length > 0) {
        visualsSlot.innerHTML = "";
        pruneDetachedVisualFrames();
      }
    } else {
      const activeVisualIds = new Set(partitioned.visuals.map((v) => v.visualId));
      Array.from(visualsSlot.children).forEach((child) => {
        const vid = child.getAttribute("data-visual-id") || "";
        if (!activeVisualIds.has(vid)) {
          child.remove();
        }
      });
      let appended = false;
      for (const visRef of partitioned.visuals) {
        const existing = visualsSlot.querySelector(':scope > [data-visual-id="' + visRef.visualId + '"]');
        if (existing) continue;
        let inlineKey = "";
        if (visRef.inlineHtml) {
          inlineKey = "inl-" + (++visualInlineSeq);
          visualInlineStore.set(inlineKey, visRef.inlineHtml);
          if (visualInlineStore.size > 120) {
            const oldestKey = visualInlineStore.keys().next().value;
            if (oldestKey) visualInlineStore.delete(oldestKey);
          }
        }
        const holder = document.createElement("div");
        holder.innerHTML = renderVisualPlaceholderHtml({
          visualId: visRef.visualId,
          inlineKey: inlineKey || undefined,
          title: visRef.title,
          height: visRef.height,
        });
        const cardEl = holder.firstElementChild;
        if (cardEl) {
          visualsSlot.appendChild(cardEl);
          appended = true;
        }
      }
      if (appended) {
        hydrateVisualCards(visualsSlot);
      }
    }

    // 3. Live text slot
    if (state.liveStream.text) {
      textSlot.innerHTML = '<div class="msg assistant live"><div class="msg-body">' + renderSafeMarkdown(state.liveStream.text) + '</div></div>';
      bindCopyButtons(textSlot);
      hydrateVisualCards(textSlot);
    } else if (state.liveStream.active && partitioned.procEntries.length === 0 && partitioned.visuals.length === 0) {
      textSlot.innerHTML = '<div class="msg system"><span class="dot ok pulse"></span> Agent 正在响应…</div>';
    } else if (textSlot.childNodes.length > 0) {
      textSlot.innerHTML = "";
    }

    maybeScrollToBottom();
  }

  function maybeScrollToBottom() {
    if (!state.autoScroll) return;
    const msgList = document.getElementById("msgList");
    if (!msgList) return;
    if (typeof msgList.__snapToBottom === "function") {
      msgList.__snapToBottom();
    } else {
      msgList.scrollTop = msgList.scrollHeight;
    }
  }

  function parseAskOptionLabel(rawLabel) {
    const trimmed = String(rawLabel || "").trim();
    if (!trimmed) return { text: "", recommended: false };
    const prefixRe = /^(?:\\(recommended\\)|\\[recommended\\]|（推荐）|\\(推荐\\))\\s*/i;
    const suffixRe = /\\s*(?:\\(recommended\\)|\\[recommended\\]|（推荐）|\\(推荐\\))$/i;
    let text = trimmed;
    let recommended = false;
    if (prefixRe.test(text)) {
      recommended = true;
      text = text.replace(prefixRe, "").trim();
    }
    if (suffixRe.test(text)) {
      recommended = true;
      text = text.replace(suffixRe, "").trim();
    }
    return { text: text || trimmed, recommended };
  }

  function renderApprovalDock() {
    const dock = document.getElementById("approvalDock");
    if (!dock) return;
    // Preserve custom ask input drafts across updates
    const prevAskDrafts = {};
    dock.querySelectorAll("[data-ask-input]").forEach((el) => {
      const k = el.getAttribute("data-ask-input");
      if (k) prevAskDrafts[k] = el.value;
    });

    const perms = state.transcript.pendingPermissions || [];
    const asks = state.transcript.pendingAsks || [];
    const plans = (state.transcript.pendingPlans || []).filter((p) => p.status === "pending");

    // Prune stale UI selection maps for already-resolved asks/plans
    const liveAskIds = new Set(asks.map((a) => a.requestId));
    for (const k of Array.from(state.askMultiSelected.keys())) {
      if (!liveAskIds.has(k)) state.askMultiSelected.delete(k);
    }
    for (const k of Array.from(state.askCustomOpen.values())) {
      if (!liveAskIds.has(k)) state.askCustomOpen.delete(k);
    }
    const livePlanIds = new Set(plans.map((p) => p.id));
    for (const k of Array.from(state.planPermSelection.keys())) {
      if (!livePlanIds.has(k)) state.planPermSelection.delete(k);
    }

    if (perms.length === 0 && asks.length === 0 && plans.length === 0) {
      dock.innerHTML = "";
      dock.classList.add("hidden");
      return;
    }

    const permsHtml = perms.map((p) => {
      const opts = p.options || [];
      const optFor = (kinds) => {
        const found = opts.find((o) => kinds.includes(o.kind));
        return found ? found.optionId : "";
      };
      const allowOnceOpt = optFor(["allow_once"]);
      const allowAlwaysOpt = optFor(["allow_always"]);
      const denyOpt = optFor(["reject_once", "reject_always"]);
      const kindLower = String(p.toolKind || "").toLowerCase();
      const riskCls = (kindLower === "execute" || kindLower === "command" || kindLower === "delete")
        ? "danger"
        : (kindLower === "edit" || kindLower === "write" || kindLower === "move")
          ? "warn"
          : "";
      const riskLabel = riskCls === "danger" ? "高风险" : riskCls === "warn" ? "中风险" : "低风险";
      const rawPreview = p.rawInput && Object.keys(p.rawInput).length > 0
        ? '<details class="fold-card"><summary><span>查看工具参数</span></summary><div class="fold-body">' + escapeHtml(JSON.stringify(p.rawInput, null, 2).slice(0, 1500)) + '</div></details>'
        : "";
      return \`
        <div class="approval-card">
          <div class="approval-card-header">
            <div class="approval-card-header-top">
              <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px">
                <span class="approval-eyebrow warn">🔐 需要权限确认</span>
                <span class="approval-chip \${riskCls}">\${riskLabel}</span>
                <span class="approval-chip mono">\${escapeHtml(p.toolKind)}</span>
              </div>
            </div>
            <div class="approval-title">\${escapeHtml(p.toolTitle)}</div>
            \${p.reason ? '<div style="font-size:12px;color:var(--fg-sec)">' + escapeHtml(p.reason) + '</div>' : ""}
          </div>
          \${rawPreview ? '<div class="approval-card-body">' + rawPreview + '</div>' : ""}
          <div class="approval-card-footer">
            <div class="approval-actions" style="width:100%">
              <button type="button" class="danger" data-perm="\${escapeHtml(p.requestId)}" data-dec="deny" data-optid="\${escapeHtml(denyOpt)}">拒绝</button>
              <button type="button" data-perm="\${escapeHtml(p.requestId)}" data-dec="allow_session" data-optid="\${escapeHtml(allowAlwaysOpt)}">本会话允许</button>
              <button type="button" class="primary" data-perm="\${escapeHtml(p.requestId)}" data-dec="allow_once" data-optid="\${escapeHtml(allowOnceOpt)}">允许一次</button>
            </div>
          </div>
        </div>
      \`;
    }).join("");

    const plansHtml = plans.map((pl) => {
      const selectedMode = state.planPermSelection.get(pl.id) || "accept-edits";
      return \`
        <div class="approval-card plan-card">
          <div class="approval-card-header">
            <div class="approval-card-header-top">
              <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px">
                <span class="approval-eyebrow ok">📋 执行计划待批准</span>
                <span class="approval-chip mono">v\${escapeHtml(pl.version)}</span>
              </div>
            </div>
            <div class="approval-title">\${escapeHtml(pl.title)}</div>
          </div>
          <div class="approval-card-body">
            <details class="fold-card" open>
              <summary><span>展开 / 收起执行计划</span></summary>
              <div class="fold-body" style="font-family:inherit;white-space:normal"><div class="msg-body">\${renderSafeMarkdown(pl.planMarkdown)}</div></div>
            </details>
          </div>
          <div class="approval-card-footer">
            <div class="field-label" style="flex:1;min-width:180px">
              <span>批准后执行权限</span>
              <select data-plan-perm="\${escapeHtml(pl.id)}">
                <option value="ask" \${selectedMode === "ask" ? "selected" : ""}>Ask (逐次确认)</option>
                <option value="accept-edits" \${selectedMode === "accept-edits" ? "selected" : ""}>Accept Edits (推荐)</option>
                <option value="auto" \${selectedMode === "auto" ? "selected" : ""}>Auto</option>
                <option value="full-access" \${selectedMode === "full-access" ? "selected" : ""} \${!state.allowRemoteFullAccess ? "disabled" : ""}>Full Access\${!state.allowRemoteFullAccess ? " (受保护)" : ""}</option>
              </select>
            </div>
            <div class="approval-actions">
              <button type="button" class="danger" data-plan-resolve="\${escapeHtml(pl.id)}" data-plan-dec="rejected">拒绝计划</button>
              <button type="button" class="primary" data-plan-resolve="\${escapeHtml(pl.id)}" data-plan-dec="approved">批准并执行</button>
            </div>
          </div>
        </div>
      \`;
    }).join("");

    const asksHtml = asks.map((a) => {
      const multi = Boolean(a.multiSelect);
      const selectedSet = state.askMultiSelected.get(a.requestId) || new Set();
      const opts = a.options || [];
      const isCustomOpen = opts.length === 0 || state.askCustomOpen.has(a.requestId) || Boolean(prevAskDrafts[a.requestId]);
      return \`
        <div class="approval-card ask-card">
          <div class="approval-card-header">
            <div class="approval-card-header-top">
              <span class="approval-eyebrow">💬 \${multi ? "需要你的选择（可多选）" : "需要你的选择"}</span>
              \${multi ? '<span class="approval-chip">可多选</span>' : ""}
            </div>
            <div class="approval-title">\${escapeHtml(a.title || "智能体提问")}</div>
            \${a.prompt && a.prompt !== a.title ? '<div style="font-size:12.5px;color:var(--fg-sec);white-space:pre-wrap">' + escapeHtml(a.prompt) + '</div>' : ""}
          </div>
          <div class="approval-card-body">
            \${opts.length > 0 ? \`
              <div class="ask-option-list">
                \${opts.map((opt, idx) => {
                  const oid = opt.optionId || opt.id || "";
                  const isSel = selectedSet.has(oid);
                  const parsed = parseAskOptionLabel(opt.label);
                  return \`
                    <button type="button" class="ask-option-btn \${parsed.recommended ? "recommended" : ""} \${isSel ? "selected" : ""}" data-ask="\${escapeHtml(a.requestId)}" data-ask-multi="\${multi ? "1" : "0"}" data-opt="\${escapeHtml(oid)}">
                      \${multi
                        ? '<span class="ask-check">' + (isSel ? "✓" : "") + '</span>'
                        : '<span class="ask-keycap">' + (idx < 9 ? (idx + 1) : "•") + '</span>'}
                      <span style="flex:1;min-width:0;display:flex;flex-direction:column;gap:2px">
                        <span style="display:flex;flex-wrap:wrap;align-items:center;gap:6px">
                          <span style="font-size:13px;font-weight:500">\${escapeHtml(parsed.text)}</span>
                          \${parsed.recommended ? '<span class="ask-rec-badge">推荐</span>' : ""}
                        </span>
                        \${opt.description ? '<span style="font-size:11.5px;color:var(--muted)">' + escapeHtml(opt.description) + '</span>' : ""}
                      </span>
                      \${!multi ? '<span style="color:var(--muted);font-size:13px">›</span>' : ""}
                    </button>
                  \`;
                }).join("")}
              </div>
            \` : ""}
            <div class="ask-custom-box \${isCustomOpen ? "open" : ""}">
              <button type="button" class="ask-custom-trigger" data-ask-custom-toggle="\${escapeHtml(a.requestId)}">✎ 自定义回答…</button>
              \${isCustomOpen ? '<input data-ask-input="' + escapeHtml(a.requestId) + '" placeholder="输入自定义回复…" style="width:100%" />' : ""}
            </div>
          </div>
          <div class="approval-card-footer">
            <button type="button" data-ask-decline="\${escapeHtml(a.requestId)}">跳过 / 拒绝</button>
            <div style="display:flex;gap:8px">
              \${multi && opts.length > 0 ? '<button type="button" class="primary" data-ask-multi-submit="' + escapeHtml(a.requestId) + '">提交已选选项</button>' : ""}
              \${isCustomOpen ? '<button type="button" class="primary" data-ask-custom="' + escapeHtml(a.requestId) + '">提交</button>' : ""}
            </div>
          </div>
        </div>
      \`;
    }).join("");

    dock.innerHTML = permsHtml + plansHtml + asksHtml;
    dock.classList.remove("hidden");

    dock.querySelectorAll("[data-ask-input]").forEach((el) => {
      const k = el.getAttribute("data-ask-input");
      if (k && prevAskDrafts[k]) el.value = prevAskDrafts[k];
    });

    const setCardControlsDisabled = (el, disabled) => {
      const card = el.closest(".approval-card");
      if (!card) {
        el.disabled = disabled;
        return;
      }
      card.querySelectorAll("button, select, input").forEach((ctrl) => {
        ctrl.disabled = disabled;
      });
    };

    dock.querySelectorAll("[data-perm]").forEach((el) => {
      el.onclick = async () => {
        setCardControlsDisabled(el, true);
        try {
          const optionId = el.getAttribute("data-optid") || undefined;
          await api("/api/permissions/" + encodeURIComponent(el.getAttribute("data-perm")), {
            method: "POST",
            body: JSON.stringify({ decision: el.getAttribute("data-dec"), optionId }),
          });
          await Promise.all([loadTranscript(state.activeSessionId), loadApprovals()]);
        } catch (err) {
          showToast(err && err.message ? err.message : String(err));
          setCardControlsDisabled(el, false);
        }
      };
    });

    dock.querySelectorAll("[data-plan-perm]").forEach((sel) => {
      sel.onchange = () => {
        state.planPermSelection.set(sel.getAttribute("data-plan-perm"), sel.value);
      };
    });

    dock.querySelectorAll("[data-plan-resolve]").forEach((el) => {
      el.onclick = async () => {
        setCardControlsDisabled(el, true);
        const id = el.getAttribute("data-plan-resolve");
        const dec = el.getAttribute("data-plan-dec");
        const permissionMode = dec === "approved" ? (state.planPermSelection.get(id) || "accept-edits") : undefined;
        try {
          await api("/api/plans/" + encodeURIComponent(id) + "/resolve", {
            method: "POST",
            body: JSON.stringify({ decision: dec, permissionMode }),
          });
          showToast(dec === "approved" ? "计划已批准，开始执行" : "已拒绝计划");
          await Promise.all([loadTranscript(state.activeSessionId), loadApprovals()]);
        } catch (err) {
          showToast(err && err.message ? err.message : String(err));
          setCardControlsDisabled(el, false);
        }
      };
    });

    dock.querySelectorAll("[data-ask]").forEach((el) => {
      el.onclick = async () => {
        const reqId = el.getAttribute("data-ask");
        const optId = el.getAttribute("data-opt");
        const isMulti = el.getAttribute("data-ask-multi") === "1";
        if (!reqId || !optId) return;
        if (isMulti) {
          const set = state.askMultiSelected.get(reqId) || new Set();
          if (set.has(optId)) set.delete(optId); else set.add(optId);
          state.askMultiSelected.set(reqId, set);
          renderApprovalDock();
          return;
        }
        setCardControlsDisabled(el, true);
        try {
          await api("/api/asks/" + encodeURIComponent(reqId), {
            method: "POST",
            body: JSON.stringify({ optionIds: [optId] }),
          });
          await Promise.all([loadTranscript(state.activeSessionId), loadApprovals()]);
        } catch (err) {
          showToast(err && err.message ? err.message : String(err));
          setCardControlsDisabled(el, false);
        }
      };
    });

    dock.querySelectorAll("[data-ask-multi-submit]").forEach((el) => {
      el.onclick = async () => {
        const reqId = el.getAttribute("data-ask-multi-submit");
        const set = state.askMultiSelected.get(reqId);
        if (!set || set.size === 0) { showToast("请至少选择一个选项"); return; }
        setCardControlsDisabled(el, true);
        try {
          await api("/api/asks/" + encodeURIComponent(reqId), {
            method: "POST",
            body: JSON.stringify({ optionIds: Array.from(set) }),
          });
          state.askMultiSelected.delete(reqId);
          await Promise.all([loadTranscript(state.activeSessionId), loadApprovals()]);
        } catch (err) {
          showToast(err && err.message ? err.message : String(err));
          setCardControlsDisabled(el, false);
        }
      };
    });

    dock.querySelectorAll("[data-ask-custom-toggle]").forEach((el) => {
      el.onclick = () => {
        const reqId = el.getAttribute("data-ask-custom-toggle");
        if (!reqId) return;
        if (state.askCustomOpen.has(reqId)) state.askCustomOpen.delete(reqId);
        else state.askCustomOpen.add(reqId);
        renderApprovalDock();
        const inputEl = dock.querySelector('[data-ask-input="' + reqId + '"]');
        if (inputEl && typeof inputEl.focus === "function") inputEl.focus();
      };
    });

    dock.querySelectorAll("[data-ask-decline]").forEach((el) => {
      el.onclick = async () => {
        const reqId = el.getAttribute("data-ask-decline");
        if (!reqId) return;
        setCardControlsDisabled(el, true);
        try {
          await api("/api/asks/" + encodeURIComponent(reqId), {
            method: "POST",
            body: JSON.stringify({ optionIds: [] }),
          });
          state.askMultiSelected.delete(reqId);
          state.askCustomOpen.delete(reqId);
          await Promise.all([loadTranscript(state.activeSessionId), loadApprovals()]);
        } catch (err) {
          showToast(err && err.message ? err.message : String(err));
          setCardControlsDisabled(el, false);
        }
      };
    });

    dock.querySelectorAll("[data-ask-custom]").forEach((el) => {
      el.onclick = async () => {
        const reqId = el.getAttribute("data-ask-custom");
        const card = el.closest(".approval-card");
        const inputEl = card ? card.querySelector("[data-ask-input]") : null;
        const customAnswer = inputEl ? (inputEl.value || "").trim() : "";
        if (!customAnswer) return;
        setCardControlsDisabled(el, true);
        try {
          await api("/api/asks/" + encodeURIComponent(reqId), {
            method: "POST",
            body: JSON.stringify({ optionIds: [], customAnswer }),
          });
          await Promise.all([loadTranscript(state.activeSessionId), loadApprovals()]);
        } catch (err) {
          showToast(err && err.message ? err.message : String(err));
          setCardControlsDisabled(el, false);
        }
      };
    });
  }

  function renderViewVisibility() {
    const chat = document.getElementById("chatContainer");
    const diff = document.getElementById("diffView");
    const btn = document.getElementById("diffToggleBtn");
    const searchBar = document.getElementById("chatSearchBar");
    if (!chat || !diff || !btn) return;
    const isDiff = state.view === "diff";
    chat.classList.toggle("hidden", isDiff);
    diff.classList.toggle("hidden", !isDiff);
    btn.classList.toggle("primary", isDiff);
    if (searchBar) searchBar.classList.toggle("hidden", isDiff || !state.chatSearchOpen);
    renderTopologyBanner();
    renderTodoStrip();
    renderQueueBar();
    renderComposerAssist();
    if (isDiff) renderDiffView();
  }

  function renderDiffLines(diffText, relPath) {
    const lines = String(diffText || "").split("\\n");
    let oldLine = 0;
    let newLine = 0;
    let inHunk = false;
    return lines.map((line) => {
      if (line.startsWith("@@")) {
        const m = line.match(/^@@\\s+-(\\d+)(?:,\\d+)?\\s+\\+(\\d+)(?:,\\d+)?\\s+@@/);
        if (m) {
          oldLine = parseInt(m[1], 10) || 1;
          newLine = parseInt(m[2], 10) || 1;
          inHunk = true;
        }
        return '<div class="diff-line hunk">' + escapeHtml(line) + '</div>';
      }
      if (!inHunk || line.startsWith("+++") || line.startsWith("---") || line.startsWith("diff --git") || line.startsWith("index ")) {
        return '<div class="diff-line">' + escapeHtml(line) + '</div>';
      }
      let cls = "diff-line-row clickable";
      let displayLn = "";
      let annotLine = 0;
      if (line.startsWith("+")) {
        cls += " diff-line add";
        annotLine = newLine;
        displayLn = String(newLine);
        newLine += 1;
      } else if (line.startsWith("-")) {
        cls += " diff-line del";
        annotLine = oldLine;
        displayLn = String(oldLine);
        oldLine += 1;
      } else {
        cls += " diff-line";
        annotLine = newLine;
        displayLn = String(newLine);
        oldLine += 1;
        newLine += 1;
      }
      return (
        '<div class="' + cls + '" style="padding:0" title="点击针对此行批注并回传 Agent"' +
          ' data-diff-annot-file="' + escapeHtml(relPath || "") + '"' +
          ' data-diff-annot-line="' + escapeHtml(String(annotLine)) + '">' +
          '<span class="diff-ln">' + escapeHtml(displayLn) + '</span>' +
          '<span class="diff-line-txt">' + escapeHtml(line) + '</span>' +
        '</div>'
      );
    }).join("");
  }

  function openDiffAnnotModal(relPath, lineNum) {
    const sid = state.activeSessionId;
    if (!sid || !relPath) return;
    closeAllModals();
    const host = document.getElementById("modalHost");
    if (!host) return;
    const targetRef = lineNum ? ("@" + relPath + ":" + lineNum) : ("@" + relPath);
    host.innerHTML =
      '<div class="modal-backdrop" id="diffAnnotBackdrop">' +
        '<div class="modal-card" role="dialog" aria-modal="true">' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px">' +
            '<h2 style="margin:0">💬 批注并回传 Agent</h2>' +
            '<button type="button" id="diffAnnotCloseBtn" class="icon-pill" aria-label="关闭">✕</button>' +
          '</div>' +
          '<div style="font-size:12px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;padding:7px 10px;border-radius:10px;background:var(--accent-soft);color:var(--accent-text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' +
            escapeHtml(targetRef) +
          '</div>' +
          '<label class="field-label">' +
            '<span>修改意见</span>' +
            '<textarea id="diffAnnotInput" rows="4" placeholder="例如：这里需要补上空值保护，并补充对应单测…"></textarea>' +
          '</label>' +
          '<div class="approval-actions">' +
            '<button type="button" id="diffAnnotCancelBtn">取消</button>' +
            '<button type="button" id="diffAnnotSendBtn" class="primary">发送给 Agent</button>' +
          '</div>' +
        '</div>' +
      '</div>';

    const close = () => { host.innerHTML = ""; };
    document.getElementById("diffAnnotCloseBtn").onclick = close;
    document.getElementById("diffAnnotCancelBtn").onclick = close;
    document.getElementById("diffAnnotBackdrop").onclick = (ev) => {
      if (ev.target && ev.target.id === "diffAnnotBackdrop") close();
    };
    const inputEl = document.getElementById("diffAnnotInput");
    if (inputEl) inputEl.focus();

    document.getElementById("diffAnnotSendBtn").onclick = async () => {
      const comment = (inputEl ? inputEl.value : "").trim();
      if (!comment) {
        showToast("请输入批注意见");
        return;
      }
      const btn = document.getElementById("diffAnnotSendBtn");
      btn.disabled = true;
      const promptText = "请针对 " + targetRef + " 修改：" + comment;
      try {
        await api("/api/sessions/" + encodeURIComponent(sid) + "/prompt", {
          method: "POST",
          body: JSON.stringify({ text: promptText }),
        });
        close();
        state.view = "chat";
        renderViewVisibility();
        if (state.transcript.isRunning && state.capabilities.promptQueue) {
          showToast("批注已加入排队指令");
          await refreshQueue(sid);
        } else {
          showToast("批注已发送给 Agent");
          await loadTranscript(sid);
        }
      } catch (err) {
        showToast(err && err.message ? err.message : String(err));
        btn.disabled = false;
      }
    };
  }

  function openSnapshotsModal() {
    const sid = state.activeSessionId;
    if (!sid) return;
    if (!state.capabilities.snapshots) {
      showToast("当前桌面端未启用快照回滚接口");
      return;
    }
    closeAllModals();
    const host = document.getElementById("modalHost");
    if (!host) return;
    const modalState = {
      loading: true,
      error: null,
      groups: [],
      confirmTurnId: null,
      rollingTurnId: null,
    };
    let closed = false;

    const render = () => {
      if (closed) return;
      let bodyHtml = "";
      if (modalState.loading) {
        bodyHtml = '<div class="msg system">正在加载可回滚的轮次快照…</div>';
      } else if (modalState.error) {
        bodyHtml = '<div class="msg system" style="color:var(--danger-fg)">' + escapeHtml(modalState.error) + '</div>';
      } else if (modalState.groups.length === 0) {
        bodyHtml = '<div class="msg system">当前会话暂无可回滚的文件修改快照。</div>';
      } else {
        bodyHtml = modalState.groups.map((g) => {
          const confirming = modalState.confirmTurnId === g.turnId;
          const rolling = modalState.rollingTurnId === g.turnId;
          const filesHtml = g.files.map((f) =>
            '<span style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;padding:2px 7px;border-radius:7px;background:var(--surface);border:1px solid var(--border)">' +
              escapeHtml(f.relPath) + (f.rolledBack ? " (已回滚)" : "") +
            '</span>'
          ).join("");
          return (
            '<div class="snapshot-card">' +
              '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">' +
                '<div style="display:flex;align-items:center;gap:6px">' +
                  '<strong style="font-size:12.5px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace">Turn ' + escapeHtml(String(g.turnId).slice(0, 10)) + '</strong>' +
                  '<span style="font-size:11px;color:var(--muted)">' + escapeHtml(formatRelTime(g.latestAt)) + ' · ' + g.files.length + ' 个文件</span>' +
                  (g.allRolledBack ? '<span class="badge muted">已回滚</span>' : "") +
                '</div>' +
                '<div style="display:inline-flex;gap:5px">' +
                  (confirming
                    ? '<button type="button" class="compact danger" data-snap-confirm="' + escapeHtml(g.turnId) + '"' + (rolling ? " disabled" : "") + '>' + (rolling ? "回滚中…" : "确认回滚") + '</button>' +
                      '<button type="button" class="compact" data-snap-cancel="1"' + (rolling ? " disabled" : "") + '>取消</button>'
                    : '<button type="button" class="compact warn" data-snap-ask="' + escapeHtml(g.turnId) + '"' + (modalState.rollingTurnId ? " disabled" : "") + '>回滚此轮</button>') +
                '</div>' +
              '</div>' +
              '<div style="display:flex;flex-wrap:wrap;gap:5px">' + filesHtml + '</div>' +
            '</div>'
          );
        }).join("");
      }

      host.innerHTML =
        '<div class="modal-backdrop" id="snapBackdrop">' +
          '<div class="modal-card" role="dialog" aria-modal="true" style="max-width:520px;max-height:82vh;overflow-y:auto">' +
            '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px">' +
              '<h2 style="margin:0">⏪ 按轮次快照回滚</h2>' +
              '<button type="button" id="snapCloseBtn" class="icon-pill" aria-label="关闭">✕</button>' +
            '</div>' +
            '<div style="font-size:12px;color:var(--muted)">将工作区文件恢复至指定轮次修改前的快照状态，操作前请确认未保存改动。</div>' +
            '<div style="display:flex;flex-direction:column;gap:8px">' + bodyHtml + '</div>' +
          '</div>' +
        '</div>';

      const close = () => {
        closed = true;
        host.innerHTML = "";
      };
      document.getElementById("snapCloseBtn").onclick = close;
      document.getElementById("snapBackdrop").onclick = (ev) => {
        if (ev.target && ev.target.id === "snapBackdrop" && !modalState.rollingTurnId) close();
      };
      host.querySelectorAll("[data-snap-ask]").forEach((btn) => {
        btn.onclick = () => {
          modalState.confirmTurnId = btn.getAttribute("data-snap-ask");
          render();
        };
      });
      host.querySelectorAll("[data-snap-cancel]").forEach((btn) => {
        btn.onclick = () => {
          modalState.confirmTurnId = null;
          render();
        };
      });
      host.querySelectorAll("[data-snap-confirm]").forEach((btn) => {
        btn.onclick = async () => {
          const turnId = btn.getAttribute("data-snap-confirm");
          if (!turnId || modalState.rollingTurnId) return;
          modalState.rollingTurnId = turnId;
          render();
          try {
            const res = await api(
              "/api/sessions/" + encodeURIComponent(sid) + "/snapshots/" + encodeURIComponent(turnId) + "/rollback",
              { method: "POST" },
            );
            if (!res || res.ok === false) {
              throw new Error((res && (res.reason || res.error)) || "快照回滚失败，可能存在文件冲突");
            }
            const cnt = Array.isArray(res.rolledBackPaths) ? res.rolledBackPaths.length : 0;
            showToast(cnt > 0 ? ("已回滚 " + cnt + " 个文件") : "快照回滚完成");
            close();
            await Promise.all([loadDiff(false), loadTranscript(sid)]);
          } catch (err) {
            showToast(err && err.message ? err.message : "快照回滚失败");
            modalState.rollingTurnId = null;
            modalState.confirmTurnId = null;
            if (!closed && document.getElementById("snapBackdrop") && state.activeSessionId === sid) {
              render();
            }
          }
        };
      });
    };

    render();
    api("/api/sessions/" + encodeURIComponent(sid) + "/snapshots")
      .then((res) => {
        if (closed || !document.getElementById("snapBackdrop") || state.activeSessionId !== sid) return;
        const list = Array.isArray(res.snapshots) ? res.snapshots : [];
        const byTurn = new Map();
        for (const s of list) {
          const tid = String(s.turnId || "unknown");
          if (!byTurn.has(tid)) byTurn.set(tid, { turnId: tid, latestAt: 0, files: [] });
          const grp = byTurn.get(tid);
          grp.files.push(s);
          if ((s.createdAt || 0) > grp.latestAt) grp.latestAt = s.createdAt || 0;
        }
        modalState.groups = Array.from(byTurn.values())
          .map((g) => Object.assign(g, { allRolledBack: g.files.length > 0 && g.files.every((f) => Boolean(f.rolledBack)) }))
          .sort((a, b) => b.latestAt - a.latestAt);
        modalState.loading = false;
        render();
      })
      .catch((err) => {
        if (closed || !document.getElementById("snapBackdrop") || state.activeSessionId !== sid) return;
        modalState.loading = false;
        modalState.error = err && err.message ? err.message : "加载快照失败";
        render();
      });
  }
`;
