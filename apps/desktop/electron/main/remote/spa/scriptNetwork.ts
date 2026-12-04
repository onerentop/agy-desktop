export const REMOTE_SPA_SCRIPT_NETWORK = `  async function api(path, opts = {}) {
    const method = (opts.method || "GET").toUpperCase();
    const headers = Object.assign({}, opts.headers || {});
    if (opts.body !== undefined && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }
    if (method !== "GET" && method !== "HEAD") {
      headers["X-AGY-Remote"] = "1";
    }
    if (state.memToken) {
      headers["Authorization"] = "Bearer " + state.memToken;
    }
    const url = typeof path === "string" && path.startsWith("/api/") ? getApiBasePrefix() + path : path;
    const res = await fetch(url, Object.assign({}, opts, {
      method,
      headers,
      credentials: "same-origin",
    }));
    if (res.status === 401) {
      if (state.authed) {
        handleLoggedOut("会话已失效或已被桌面端吊销，请重新配对。");
      }
      throw new Error("Unauthorized");
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ("HTTP " + res.status));
    return data;
  }

  function handleLoggedOut(errMsg = "") {
    state.authed = false;
    state.memToken = "";
    state.deviceLabel = "";
    state.allowRemoteFullAccess = false;
    state.capabilities = Object.assign({}, DEFAULT_CAPABILITIES);
    state.projects = [];
    state.models = [];
    state.defaultModelId = null;
    state.defaultThoughtLevel = null;
    state.orchestratorSettings = null;
    state.sessionOrchestratorOverrides = {};
    state.cliModelLabels = [];
    state.sessions = [];
    state.activeSessionId = null;
    state.notifiedKeys.clear();
    visualHtmlCache.clear();
    visualHtmlInFlight.clear();
    visualInlineStore.clear();
    visualFrameRegistry.clear();
    closeVisualFullscreen();
    clearTimeout(assistDebounceTimer);
    assistDebounceTimer = null;
    if (computerUseTimer) { clearInterval(computerUseTimer); computerUseTimer = null; }
    state.computerPolicy = null;
    state.computerGrantPrompt = null;
    state.computerLastAction = null;
    state.computerBusy = false;
    state.computerEmergencyShortcut = "";
    closeWorkspaceToolsState();
    if (eventSource) { eventSource.close(); eventSource = null; }
    clearTimeout(reconnectTimer);
    renderPair(errMsg);
  }

  async function logout() {
    try {
      await api("/api/logout", { method: "POST", body: JSON.stringify({ revoke: true }) });
    } catch {}
    handleLoggedOut("");
  }

  async function pairWithCode(code, label) {
    const basePrefix = getApiBasePrefix();
    // Strip pairing code from address bar immediately before network roundtrip
    if (location.hash || location.search) {
      history.replaceState({}, "", (basePrefix || "") + "/");
    }
    const res = await fetch(basePrefix + "/api/pair", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-AGY-Remote": "1" },
      body: JSON.stringify({
        code: String(code || "").trim(),
        label: String(label || "").trim() || (navigator.userAgent.includes("iPhone") ? "iPhone" : navigator.userAgent.includes("Android") ? "Android" : "Mobile Browser"),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "配对码无效或已过期");
    // Probe whether HttpOnly cookie works; fall back to in-memory token only if cookie blocked
    try {
      await fetch(basePrefix + "/api/status", { credentials: "same-origin" }).then((r) => {
        if (!r.ok && data.token) state.memToken = data.token;
      });
    } catch {
      if (data.token) state.memToken = data.token;
    }
    await bootAuthed();
  }

  function renderPair(errMsg = "") {
    root.innerHTML = \`
      <div class="pair-screen">
        <div class="pair-wrap">
          <div class="pair-brand">
            <div class="pair-logo">A</div>
            <h1>AGY Remote · 连接桌面端</h1>
            <p>清新高效掌控你的桌面 AI 编程工作站</p>
          </div>
          <div class="pair-card">
            <div style="font-size:12px;font-weight:600;color:var(--fg-sec);margin-bottom:8px">输入桌面端「设置 → 远程控制」的 6 位配对码</div>
            <input id="codeInput" class="pair-code-input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000" />
            <input id="labelInput" style="margin-top:10px" placeholder="设备名称（如 我的 iPhone，可选）" />
            <button id="pairBtn" class="primary" style="margin-top:14px;width:100%">配对并连接</button>
            <div id="pairErr" class="err">\${escapeHtml(errMsg)}</div>
          </div>
        </div>
      </div>
    \`;
    const btn = document.getElementById("pairBtn");
    const codeInput = document.getElementById("codeInput");
    const labelInput = document.getElementById("labelInput");
    const submit = async () => {
      if (!codeInput.value.trim()) return;
      btn.disabled = true;
      try {
        await pairWithCode(codeInput.value, labelInput.value);
      } catch (e) {
        renderPair(e && e.message ? e.message : String(e));
      }
    };
    btn.onclick = submit;
    codeInput.onkeydown = (ev) => { if (ev.key === "Enter") void submit(); };
  }

  function mountShell() {
    root.innerHTML = \`
      <div class="app-shell">
        <div id="drawerBackdrop" class="drawer-backdrop hidden"></div>
        <aside id="drawer" class="drawer">
          <div class="drawer-head">
            <div class="drawer-brand">
              <div class="drawer-logo">A</div>
              <strong style="font-size:14.5px;letter-spacing:-0.015em">AGY Remote</strong>
            </div>
            <button id="drawerNewBtn" class="compact primary">+ 新建</button>
          </div>
          <div id="drawerBody" class="drawer-body"></div>
          <div class="drawer-foot">
            <div style="display:flex;align-items:center;justify-content:space-between;font-size:12px;color:var(--muted)">
              <span id="deviceLabelEl" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap"></span>
              <button id="refreshAllBtn" class="compact ghost">刷新</button>
            </div>
            <button id="logoutBtn" class="compact danger" style="width:100%">退出配对</button>
          </div>
        </aside>

        <div class="main-col">
          <header class="topbar">
            <div class="topbar-left">
              <button id="menuBtn" class="icon-pill mobile-only-menu" aria-label="会话列表">
                <span>☰</span><span id="menuBadge" class="badge hidden" style="position:absolute;top:-4px;right:-4px">0</span>
              </button>
              <button id="titleBtn" class="title-trigger">
                <span id="sessionTitleEl" class="title-text">AGY Remote</span>
                <span class="title-sub"><span id="connDot" class="dot warn"></span><span id="connText">连接中</span><span id="sessionMetaEl">· Agent</span><span>▾</span></span>
              </button>
            </div>
            <div class="topbar-right">
              <button id="chatSearchToggleBtn" class="icon-pill" aria-label="搜索对话" title="搜索当前会话消息">🔍</button>
              <button id="computerGrantTopBtn" class="icon-pill hidden" aria-label="授予电脑操控租约" title="授予电脑操控租约">🖥</button>
              <button id="workspaceToolsBtn" class="icon-pill" aria-label="工作区工具" title="工作区文件 / 后台日志 / 预览">🧰</button>
              <button id="notifyToggleBtn" class="icon-pill" aria-label="推送通知设置" title="浏览器推送通知设置">🔔</button>
              <button id="quotaToggleBtn" class="compact quota-pill" aria-label="查看模型额度" title="查看模型剩余额度"><span>◔</span><span id="quotaPillText">额度</span></button>
              <button id="themeToggleBtn" class="icon-pill" aria-label="切换深浅主题">\${currentTheme === "dark" ? "☀" : "☾"}</button>
              <button id="diffToggleBtn" class="compact"><span>Diff</span><span id="diffBadge" class="badge muted hidden">0</span></button>
              <button id="topNewBtn" class="icon-pill" aria-label="新建会话" style="color:var(--fg);font-weight:700;font-size:18px">+</button>
            </div>
          </header>

          <div id="controlsStrip" class="controls-strip hidden"></div>
          <div id="globalBanner" class="global-banner hidden"></div>
          <div id="topologyBanner" class="topo-banner hidden"></div>
          <div id="todoStrip" class="todo-strip hidden"></div>
          <div id="chatSearchBar" class="chat-search-bar hidden">
            <input id="chatSearchInput" placeholder="搜索当前会话消息…" autocomplete="off" />
            <span id="chatSearchCount" class="chat-search-count">0/0</span>
            <button type="button" id="chatSearchPrevBtn" class="icon-pill" style="width:30px;min-width:30px;height:30px;min-height:30px" aria-label="上一条">↑</button>
            <button type="button" id="chatSearchNextBtn" class="icon-pill" style="width:30px;min-width:30px;height:30px;min-height:30px" aria-label="下一条">↓</button>
            <button type="button" id="chatSearchCloseBtn" class="icon-pill" style="width:30px;min-width:30px;height:30px;min-height:30px" aria-label="关闭搜索">✕</button>
          </div>

          <div id="computerUseBar" class="computer-use-bar hidden"></div>
          <div id="chatContainer" class="messages-wrap">
            <div id="msgList" class="messages">
              <div id="blocksSlot"></div>
              <div id="liveStreamSlot"></div>
            </div>
            <button id="scrollBottomBtn" class="scroll-bottom-btn hidden">↓ 回到底部</button>
          </div>

          <div id="diffView" class="diff-view hidden"></div>
          <div id="approvalDock" class="approval-dock hidden"></div>

          <div class="composer-outer">
            <div id="queueBar" class="queue-bar hidden"></div>
            <div id="composerAssist" class="composer-assist hidden"></div>
            <div class="composer">
              <div class="composer-tools">
                <button type="button" id="assistAtBtn" class="composer-tool-btn" title="引用文件 (@)" aria-label="引用文件">@</button>
                <button type="button" id="assistSlashBtn" class="composer-tool-btn" title="斜杠命令与技能 (/)" aria-label="斜杠命令">/</button>
                <button type="button" id="snippetsBtn" class="composer-tool-btn" title="快捷指令 (Snippets)" aria-label="快捷指令">⚡</button>
              </div>
              <textarea id="promptBox" rows="1" placeholder="输入指令发送到当前会话…（支持 @文件 /命令）"></textarea>
              <div class="composer-actions">
                <button type="button" id="compactStopBtn" class="danger composer-stop-mini hidden" title="停止当前生成" aria-label="停止当前生成">■</button>
                <button type="button" id="sendOrCancelBtn" class="primary composer-send">发送</button>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div id="modalHost"></div>
    \`;

    document.getElementById("menuBtn").onclick = () => toggleDrawer(true);
    document.getElementById("drawerBackdrop").onclick = () => toggleDrawer(false);
    document.getElementById("chatSearchToggleBtn").onclick = () => toggleChatSearch(!state.chatSearchOpen);
    document.getElementById("computerGrantTopBtn").onclick = () => void grantComputerUseLease();
    document.getElementById("workspaceToolsBtn").onclick = () => openWorkspaceTools();
    document.getElementById("notifyToggleBtn").onclick = () => openNotifyPrefsModal();
    document.getElementById("quotaToggleBtn").onclick = () => {
      openQuotaModal();
      void loadQuota(false);
    };
    document.getElementById("themeToggleBtn").onclick = () => {
      applyTheme(currentTheme === "dark" ? "light" : "dark");
      showToast(currentTheme === "dark" ? "已切换至深夜模式" : "已切换至晨雾瓷白");
    };
    document.getElementById("titleBtn").onclick = () => {
      state.controlsOpen = !state.controlsOpen;
      renderControlsStrip();
    };
    document.getElementById("diffToggleBtn").onclick = () => {
      state.view = state.view === "diff" ? "chat" : "diff";
      renderViewVisibility();
      if (state.view === "diff") void loadDiff();
    };
    document.getElementById("topNewBtn").onclick = () => openNewSessionModal();
    document.getElementById("drawerNewBtn").onclick = () => {
      toggleDrawer(false);
      openNewSessionModal();
    };
    document.getElementById("refreshAllBtn").onclick = () => void syncAll();
    document.getElementById("logoutBtn").onclick = () => void logout();

    const msgList = document.getElementById("msgList");
    const blocksSlot = document.getElementById("blocksSlot");
    const liveStreamSlot = document.getElementById("liveStreamSlot");
    const scrollBtn = document.getElementById("scrollBottomBtn");
    let lastScrollTop = 0;
    let programmaticScrollUntil = 0;
    let userScrolledUp = false;
    let touchStartY = null;

    function scrollToBottomNow() {
      programmaticScrollUntil = performance.now() + 120;
      userScrolledUp = false;
      msgList.scrollTop = msgList.scrollHeight;
      lastScrollTop = msgList.scrollTop;
    }
    msgList.__snapToBottom = scrollToBottomNow;

    msgList.addEventListener("wheel", (ev) => {
      if (ev.deltaY < 0) {
        programmaticScrollUntil = 0;
        userScrolledUp = true;
      }
    }, { passive: true });
    msgList.addEventListener("touchstart", (ev) => {
      touchStartY = ev.touches && ev.touches[0] ? ev.touches[0].clientY : null;
    }, { passive: true });
    msgList.addEventListener("touchmove", (ev) => {
      if (touchStartY !== null && ev.touches && ev.touches[0]) {
        // Swiping finger down scrolls viewport upward toward older history
        if (ev.touches[0].clientY - touchStartY > 4) {
          programmaticScrollUntil = 0;
          userScrolledUp = true;
        }
      }
    }, { passive: true });
    msgList.addEventListener("touchend", () => {
      touchStartY = null;
    }, { passive: true });

    msgList.addEventListener("scroll", () => {
      const now = performance.now();
      const dist = Math.max(0, msgList.scrollHeight - msgList.scrollTop - msgList.clientHeight);
      const movedUp = msgList.scrollTop < lastScrollTop - 2;
      if (now < programmaticScrollUntil && !userScrolledUp) {
        lastScrollTop = msgList.scrollTop;
        scrollBtn.classList.add("hidden");
        return;
      }
      if (dist <= 64 && !userScrolledUp) {
        state.autoScroll = true;
      } else if (userScrolledUp || (movedUp && dist > 72)) {
        if (dist > 72) state.autoScroll = false;
      } else if (state.autoScroll && dist > 0) {
        // Content grew downward while pinned (e.g. expanded details card / streaming block) -> keep pinned
        scrollToBottomNow();
        scrollBtn.classList.add("hidden");
        return;
      }
      lastScrollTop = msgList.scrollTop;
      userScrolledUp = false;
      scrollBtn.classList.toggle("hidden", state.autoScroll);
    });
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(() => {
        if (state.autoScroll) {
          scrollToBottomNow();
          scrollBtn.classList.add("hidden");
        }
      });
      ro.observe(msgList);
      if (blocksSlot) ro.observe(blocksSlot);
      if (liveStreamSlot) ro.observe(liveStreamSlot);
    }
    scrollBtn.onclick = () => {
      state.autoScroll = true;
      scrollToBottomNow();
      scrollBtn.classList.add("hidden");
    };

    const promptBox = document.getElementById("promptBox");
    promptBox.addEventListener("input", () => {
      resizePromptBox(promptBox);
      setSessionDraft(state.activeSessionId, promptBox.value);
      updateComposerButton();
      detectComposerAssist(promptBox);
    });
    promptBox.addEventListener("click", () => {
      detectComposerAssist(promptBox);
    });
    promptBox.addEventListener("keyup", (ev) => {
      if (ev.key === "Escape" && state.assistMode) {
        closeComposerAssist();
        return;
      }
      if (ev.key === "ArrowLeft" || ev.key === "ArrowRight" || ev.key === "Home" || ev.key === "End") {
        detectComposerAssist(promptBox);
      }
    });
    promptBox.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape" && state.assistMode) {
        ev.preventDefault();
        closeComposerAssist();
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && ev.key === "Enter") {
        const hasText = Boolean((promptBox.value || "").trim());
        if (!state.transcript.isRunning || (hasText && state.capabilities.promptQueue)) {
          ev.preventDefault();
          void handleComposerAction();
        }
      }
    });
    document.getElementById("sendOrCancelBtn").onclick = () => void handleComposerAction();
    document.getElementById("compactStopBtn").onclick = () => void cancelActiveTurn();
    document.getElementById("assistAtBtn").onclick = () => triggerAssistPrefix("@");
    document.getElementById("assistSlashBtn").onclick = () => triggerAssistPrefix("/");
    document.getElementById("snippetsBtn").onclick = () => openSnippetsModal();

    const chatSearchInput = document.getElementById("chatSearchInput");
    chatSearchInput.addEventListener("input", () => {
      state.chatSearchQuery = chatSearchInput.value || "";
      state.chatSearchIdx = 0;
      applyChatSearch(true);
    });
    chatSearchInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        stepChatSearch(ev.shiftKey ? -1 : 1);
      } else if (ev.key === "Escape") {
        ev.preventDefault();
        toggleChatSearch(false);
      }
    });
    document.getElementById("chatSearchPrevBtn").onclick = () => stepChatSearch(-1);
    document.getElementById("chatSearchNextBtn").onclick = () => stepChatSearch(1);
    document.getElementById("chatSearchCloseBtn").onclick = () => toggleChatSearch(false);

    if (!globalEscapeBound) {
      globalEscapeBound = true;
      document.addEventListener("keydown", (ev) => {
        if (ev.key !== "Escape") return;
        if (document.getElementById("toolImageLightboxOverlay") || document.querySelector(".visual-fullscreen-overlay")) {
          return;
        }
        const host = document.getElementById("modalHost");
        if (host && host.children.length > 0) {
          ev.preventDefault();
          closeAllModals();
          return;
        }
        if (state.chatSearchOpen) {
          ev.preventDefault();
          toggleChatSearch(false);
          return;
        }
        if (state.drawerOpen) {
          ev.preventDefault();
          toggleDrawer(false);
          return;
        }
        if (state.controlsOpen) {
          state.controlsOpen = false;
          renderControlsStrip();
        }
      });
    }
  }

  function toggleDrawer(open) {
    state.drawerOpen = open;
    document.getElementById("drawer")?.classList.toggle("open", open);
    document.getElementById("drawerBackdrop")?.classList.toggle("hidden", !open);
  }

  function updateConnIndicator() {
    const dot = document.getElementById("connDot");
    const txt = document.getElementById("connText");
    if (!dot || !txt) return;
    if (state.connState === "live") {
      dot.className = "dot ok";
      txt.textContent = "实时";
    } else if (state.connState === "offline") {
      dot.className = "dot err";
      txt.textContent = "离线";
    } else {
      dot.className = "dot warn pulse";
      txt.textContent = "重连中";
    }
  }

  function updateComposerButton() {
    const btn = document.getElementById("sendOrCancelBtn");
    const stopMini = document.getElementById("compactStopBtn");
    const box = document.getElementById("promptBox");
    if (!btn) return;
    const hasText = Boolean(box && (box.value || "").trim());
    if (state.transcript.isRunning) {
      if (hasText && state.capabilities.promptQueue) {
        if (stopMini) stopMini.classList.remove("hidden");
        btn.className = "primary composer-send";
        btn.textContent = "排队";
      } else {
        if (stopMini) stopMini.classList.add("hidden");
        btn.className = "danger composer-send";
        btn.textContent = "停止";
      }
    } else {
      if (stopMini) stopMini.classList.add("hidden");
      btn.className = "primary composer-send";
      btn.textContent = "发送";
    }
  }

  // ---- #1 Prompt Queue & Mid-Turn Steer ----
  async function refreshQueue(sid) {
    const targetSid = sid || state.activeSessionId;
    if (!targetSid || !state.capabilities.promptQueue) return;
    try {
      const res = await api("/api/sessions/" + encodeURIComponent(targetSid) + "/queue");
      if (state.activeSessionId !== targetSid) return;
      state.queuedPrompts = Array.isArray(res.queue) ? res.queue : [];
      renderQueueBar();
    } catch {}
  }

  function renderQueueBar() {
    const bar = document.getElementById("queueBar");
    if (!bar) return;
    const list = state.queuedPrompts || [];
    if (state.view !== "chat" || list.length === 0) {
      bar.innerHTML = "";
      bar.classList.add("hidden");
      return;
    }
    bar.classList.remove("hidden");
    const itemsHtml = list.map((item, idx) => {
      const id = String(item.id || idx);
      const busy = state.queueBusyIds.has(id);
      const rawText = String(item.text || "").replace(/\\s+/g, " ").trim() || "(仅附件)";
      const attCount = Array.isArray(item.attachments) ? item.attachments.length : 0;
      return (
        '<div class="queue-item">' +
          '<div class="queue-item-text">' +
            '<span class="queue-item-idx">#' + (idx + 1) + '</span>' +
            '<span class="queue-item-summary" title="' + escapeHtml(rawText) + '">' + escapeHtml(rawText) + '</span>' +
            (attCount > 0 ? '<span class="badge muted">📎 ' + attCount + '</span>' : "") +
          '</div>' +
          '<div class="queue-item-btns">' +
            '<button type="button" class="primary" data-queue-steer="' + escapeHtml(id) + '"' + (busy ? " disabled" : "") + '>' + (busy ? "处理中…" : "立即引导") + '</button>' +
            '<button type="button" class="danger" data-queue-remove="' + escapeHtml(id) + '"' + (busy ? " disabled" : "") + '>移除</button>' +
          '</div>' +
        '</div>'
      );
    }).join("");
    bar.innerHTML =
      '<div class="queue-bar-head"><span>⏳ 排队中指令（' + list.length + '）</span><span style="font-weight:500;color:var(--muted)">将按顺序自动执行</span></div>' +
      itemsHtml;

    bar.querySelectorAll("[data-queue-steer]").forEach((btn) => {
      btn.onclick = async () => {
        const itemId = btn.getAttribute("data-queue-steer");
        const sid = state.activeSessionId;
        if (!itemId || !sid || state.queueBusyIds.has(itemId)) return;
        state.queueBusyIds.add(itemId);
        renderQueueBar();
        try {
          const res = await api("/api/sessions/" + encodeURIComponent(sid) + "/queue/" + encodeURIComponent(itemId) + "/steer", {
            method: "POST",
          });
          if (!res || res.ok === false) {
            showToast((res && (res.reason || res.error)) || "当前无法引导该排队指令");
            await refreshQueue(sid);
          } else {
            showToast("已立即引导当前对话");
            await refreshQueue(sid);
            scheduleReloadTranscript(sid);
          }
        } catch (err) {
          showToast(err && err.message ? err.message : String(err));
        } finally {
          state.queueBusyIds.delete(itemId);
          renderQueueBar();
        }
      };
    });

    bar.querySelectorAll("[data-queue-remove]").forEach((btn) => {
      btn.onclick = async () => {
        const itemId = btn.getAttribute("data-queue-remove");
        const sid = state.activeSessionId;
        if (!itemId || !sid || state.queueBusyIds.has(itemId)) return;
        state.queueBusyIds.add(itemId);
        renderQueueBar();
        try {
          await api("/api/sessions/" + encodeURIComponent(sid) + "/queue/" + encodeURIComponent(itemId), {
            method: "DELETE",
          });
          state.queuedPrompts = (state.queuedPrompts || []).filter((q) => String(q.id) !== itemId);
          showToast("已移出队列");
        } catch (err) {
          showToast(err && err.message ? err.message : String(err));
        } finally {
          state.queueBusyIds.delete(itemId);
          renderQueueBar();
        }
      };
    });
  }

  // ---- #2 @File Autocomplete, / Commands & Skills, Snippets ----
  function closeComposerAssist() {
    clearTimeout(assistDebounceTimer);
    assistDebounceTimer = null;
    assistFileReqSeq += 1;
    assistSlashReqSeq += 1;
    state.assistMode = null;
    state.assistQuery = "";
    state.assistLoading = false;
    state.assistError = null;
    const panel = document.getElementById("composerAssist");
    if (panel) {
      panel.innerHTML = "";
      panel.classList.add("hidden");
    }
  }

  function triggerAssistPrefix(prefix) {
    const box = document.getElementById("promptBox");
    if (!box) return;
    if (prefix === "/") {
      const val = box.value || "";
      if (!val.startsWith("/")) {
        box.value = "/" + val;
      }
      box.focus();
      box.setSelectionRange(1, 1);
    } else {
      const start = typeof box.selectionStart === "number" ? box.selectionStart : box.value.length;
      const end = typeof box.selectionEnd === "number" ? box.selectionEnd : start;
      const before = box.value.slice(0, start);
      const after = box.value.slice(end);
      const needSpace = before.length > 0 && !/[\\s(]$/.test(before);
      const insert = (needSpace ? " @" : "@");
      box.value = before + insert + after;
      const nextPos = before.length + insert.length;
      box.focus();
      box.setSelectionRange(nextPos, nextPos);
    }
    resizePromptBox(box);
    setSessionDraft(state.activeSessionId, box.value);
    updateComposerButton();
    detectComposerAssist(box);
  }

  function detectComposerAssist(box) {
    if (!box || !state.activeSessionId) {
      closeComposerAssist();
      return;
    }
    const cursor = typeof box.selectionStart === "number" ? box.selectionStart : (box.value || "").length;
    const before = (box.value || "").slice(0, cursor);

    // 1. Check @file query before cursor
    const atMatch = before.match(/(?:^|[\\s(])@([^\\s@]{0,80})$/);
    if (atMatch) {
      const query = atMatch[1] || "";
      state.assistMode = "file";
      state.assistQuery = query;
      if (!state.capabilities.contextPicker) {
        state.assistLoading = false;
        state.assistFiles = [];
        state.assistError = "当前桌面端未启用 @文件 补全接口";
        renderComposerAssist();
        return;
      }
      state.assistLoading = true;
      state.assistError = null;
      renderComposerAssist();
      clearTimeout(assistDebounceTimer);
      const reqSeq = ++assistFileReqSeq;
      const sid = state.activeSessionId;
      assistDebounceTimer = setTimeout(async () => {
        try {
          const res = await api(
            "/api/sessions/" + encodeURIComponent(sid) + "/files/search?q=" + encodeURIComponent(query) + "&limit=20",
          );
          if (reqSeq !== assistFileReqSeq || state.activeSessionId !== sid || state.assistMode !== "file") return;
          state.assistFiles = Array.isArray(res.files) ? res.files : [];
          state.assistFilesProjectPath = res.projectPath || null;
          state.assistLoading = false;
          state.assistError = null;
          renderComposerAssist();
        } catch (err) {
          if (reqSeq !== assistFileReqSeq || state.activeSessionId !== sid || state.assistMode !== "file") return;
          state.assistFiles = [];
          state.assistLoading = false;
          state.assistError = err && err.message ? err.message : "检索文件失败";
          renderComposerAssist();
        }
      }, 250);
      return;
    }

    // 2. Check leading /command or /skill
    const slashMatch = before.match(/^\\/([^\\s/]{0,60})$/);
    if (slashMatch) {
      clearTimeout(assistDebounceTimer);
      assistDebounceTimer = null;
      const query = (slashMatch[1] || "").toLowerCase();
      state.assistMode = "slash";
      state.assistQuery = query;
      state.assistError = null;
      const sid = state.activeSessionId;
      if (state.capabilities.contextPicker && state.skillsCache.sessionId !== sid && !state.skillsCache.loading) {
        state.skillsCache = { sessionId: sid, items: [], loading: true };
        const reqSeq = ++assistSlashReqSeq;
        renderComposerAssist();
        api("/api/sessions/" + encodeURIComponent(sid) + "/skills")
          .then((res) => {
            if (reqSeq !== assistSlashReqSeq || state.activeSessionId !== sid) return;
            state.skillsCache = {
              sessionId: sid,
              items: Array.isArray(res.skills) ? res.skills : [],
              loading: false,
            };
            if (state.assistMode === "slash") renderComposerAssist();
          })
          .catch(() => {
            if (reqSeq !== assistSlashReqSeq || state.activeSessionId !== sid) return;
            state.skillsCache = { sessionId: sid, items: [], loading: false };
            if (state.assistMode === "slash") renderComposerAssist();
          });
      } else {
        renderComposerAssist();
      }
      return;
    }

    if (state.assistMode) {
      closeComposerAssist();
    }
  }

  function applyFileAssistPick(relPath) {
    const box = document.getElementById("promptBox");
    if (!box) return;
    const cursor = typeof box.selectionStart === "number" ? box.selectionStart : box.value.length;
    const before = box.value.slice(0, cursor);
    const after = box.value.slice(cursor);
    const replacedBefore = before.replace(/(^|[\\s(])@[^\\s@]{0,80}$/, "$1@" + relPath + " ");
    box.value = replacedBefore + after;
    const nextPos = replacedBefore.length;
    box.focus();
    box.setSelectionRange(nextPos, nextPos);
    resizePromptBox(box);
    setSessionDraft(state.activeSessionId, box.value);
    updateComposerButton();
    closeComposerAssist();
  }

  async function runSessionCompact() {
    const sid = state.activeSessionId;
    if (!sid) return;
    if (state.transcript.isRunning) {
      showToast("会话运行中暂不可压缩上下文");
      return;
    }
    if (!state.capabilities.compact) {
      showToast("当前桌面端未启用 /compact 接口");
      return;
    }
    const box = document.getElementById("promptBox");
    let focus = "";
    if (box) {
      const raw = (box.value || "").trim();
      const rest = raw.replace(/^\\/compact\\b/i, "").trim();
      if (rest) focus = rest;
      box.value = "";
      resizePromptBox(box);
      setSessionDraft(sid, "");
      updateComposerButton();
    }
    closeComposerAssist();
    showToast("正在压缩对话上下文…");
    try {
      await api("/api/sessions/" + encodeURIComponent(sid) + "/compact", {
        method: "POST",
        body: JSON.stringify(focus ? { focus } : {}),
      });
      showToast("上下文压缩完成");
      await loadTranscript(sid);
    } catch (err) {
      showToast(err && err.message ? err.message : String(err));
    }
  }

  function applySlashSkillPick(slugOrName) {
    const box = document.getElementById("promptBox");
    if (!box) return;
    const cursor = typeof box.selectionStart === "number" ? box.selectionStart : box.value.length;
    const after = box.value.slice(cursor);
    const prefix = "/" + slugOrName + " ";
    box.value = prefix + after.replace(/^\\s*/, "");
    box.focus();
    box.setSelectionRange(prefix.length, prefix.length);
    resizePromptBox(box);
    setSessionDraft(state.activeSessionId, box.value);
    updateComposerButton();
    closeComposerAssist();
  }

  function renderComposerAssist() {
    const panel = document.getElementById("composerAssist");
    if (!panel) return;
    if (!state.assistMode || state.view !== "chat") {
      panel.innerHTML = "";
      panel.classList.add("hidden");
      return;
    }
    panel.classList.remove("hidden");

    if (state.assistMode === "file") {
      let listHtml = "";
      if (state.assistLoading) {
        listHtml = '<div style="padding:12px;text-align:center;font-size:12px;color:var(--muted)">正在检索工作区文件…</div>';
      } else if (state.assistError) {
        listHtml = '<div style="padding:12px;text-align:center;font-size:12px;color:var(--danger-fg)">' + escapeHtml(state.assistError) + '</div>';
      } else if (!state.assistFilesProjectPath && state.assistFiles.length === 0) {
        listHtml = '<div style="padding:12px;text-align:center;font-size:12px;color:var(--muted)">当前会话未绑定项目目录，暂无可引用的工作区文件</div>';
      } else if (state.assistFiles.length === 0) {
        listHtml = '<div style="padding:12px;text-align:center;font-size:12px;color:var(--muted)">未匹配到相关文件</div>';
      } else {
        listHtml = state.assistFiles.map((f) =>
          '<button type="button" class="assist-item" data-pick-file="' + escapeHtml(f) + '">' +
            '<div class="assist-item-main">' +
              '<span class="assist-item-title" style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace">@' + escapeHtml(f) + '</span>' +
            '</div>' +
            '<span style="font-size:11px;color:var(--accent);flex-shrink:0">插入</span>' +
          '</button>'
        ).join("");
      }
      panel.innerHTML =
        '<div class="assist-head"><span>@ 引用工作区文件' + (state.assistQuery ? ' · "' + escapeHtml(state.assistQuery) + '"' : "") + '</span>' +
        '<button type="button" id="assistCloseBtn" class="ghost compact" style="min-height:22px;padding:0 6px;font-size:11px">关闭</button></div>' +
        '<div class="assist-list">' + listHtml + '</div>';
      document.getElementById("assistCloseBtn").onclick = () => closeComposerAssist();
      panel.querySelectorAll("[data-pick-file]").forEach((btn) => {
        btn.onclick = () => {
          const rel = btn.getAttribute("data-pick-file");
          if (rel) applyFileAssistPick(rel);
        };
      });
      return;
    }

    // Slash commands & skills
    const q = (state.assistQuery || "").toLowerCase();
    const items = [];
    if (!q || "compact".includes(q) || "压缩".includes(q)) {
      items.push({
        kind: "compact",
        cmd: "compact",
        title: "/compact",
        desc: state.transcript.isRunning ? "会话运行中暂不可压缩上下文" : "压缩历史对话上下文并释放窗口额度",
        disabled: state.transcript.isRunning || !state.capabilities.compact,
      });
    }
    const skills = state.skillsCache.sessionId === state.activeSessionId ? (state.skillsCache.items || []) : [];
    for (const sk of skills) {
      const slug = String(sk.slug || sk.name || sk.id || "").trim();
      if (!slug) continue;
      const hay = (slug + " " + (sk.name || "") + " " + (sk.description || "")).toLowerCase();
      if (q && !hay.includes(q)) continue;
      items.push({
        kind: "skill",
        cmd: slug,
        title: "/" + slug,
        desc: sk.description || sk.name || "项目技能",
        scope: sk.scope || "",
        disabled: false,
      });
    }
    let listHtml = "";
    if (state.skillsCache.loading && items.length <= 1) {
      listHtml += '<div style="padding:8px 10px;font-size:11.5px;color:var(--muted)">正在加载技能列表…</div>';
    }
    if (items.length === 0) {
      listHtml += '<div style="padding:12px;text-align:center;font-size:12px;color:var(--muted)">未找到匹配的斜杠命令或技能</div>';
    } else {
      listHtml += items.map((it) =>
        '<button type="button" class="assist-item" data-pick-slash-kind="' + escapeHtml(it.kind) + '" data-pick-slash-cmd="' + escapeHtml(it.cmd) + '"' + (it.disabled ? " disabled" : "") + '>' +
          '<div class="assist-item-main">' +
            '<span class="assist-item-title" style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace">' + escapeHtml(it.title) + '</span>' +
            '<span class="assist-item-desc">' + escapeHtml(it.desc) + '</span>' +
          '</div>' +
          '<span class="badge muted" style="flex-shrink:0">' + (it.kind === "compact" ? "命令" : escapeHtml(it.scope || "Skill")) + '</span>' +
        '</button>'
      ).join("");
    }
    panel.innerHTML =
      '<div class="assist-head"><span>/ 斜杠命令与技能</span>' +
      '<button type="button" id="assistCloseBtn" class="ghost compact" style="min-height:22px;padding:0 6px;font-size:11px">关闭</button></div>' +
      '<div class="assist-list">' + listHtml + '</div>';
    document.getElementById("assistCloseBtn").onclick = () => closeComposerAssist();
    panel.querySelectorAll("[data-pick-slash-cmd]").forEach((btn) => {
      btn.onclick = () => {
        const kind = btn.getAttribute("data-pick-slash-kind");
        const cmd = btn.getAttribute("data-pick-slash-cmd");
        if (kind === "compact") {
          void runSessionCompact();
        } else if (cmd) {
          applySlashSkillPick(cmd);
        }
      };
    });
  }

  function openSnippetsModal(editingId = null) {
    closeAllModals();
    state.snippetsModalOpen = true;
    renderSnippetsModal(editingId);
  }

  function renderSnippetsModal(editingId = null) {
    const host = document.getElementById("modalHost");
    if (!host) return;
    if (!state.snippetsModalOpen) {
      host.innerHTML = "";
      return;
    }
    const editing = editingId ? state.snippets.find((s) => s.id === editingId && !s.isBuiltin) : null;
    const cardsHtml = (state.snippets || []).map((s) =>
      '<div class="snippet-card">' +
        '<div class="snippet-card-head">' +
          '<div style="display:flex;align-items:center;gap:6px;min-width:0;flex:1">' +
            '<strong style="font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + escapeHtml(s.title) + '</strong>' +
            (s.isBuiltin ? '<span class="badge muted">内置</span>' : "") +
          '</div>' +
          '<div style="display:inline-flex;gap:4px;flex-shrink:0">' +
            '<button type="button" class="compact primary" style="min-height:26px;padding:2px 9px" data-snippet-use="' + escapeHtml(s.id) + '">填入</button>' +
            (!s.isBuiltin ? '<button type="button" class="compact" style="min-height:26px;padding:2px 8px" data-snippet-edit="' + escapeHtml(s.id) + '">编辑</button>' : "") +
            (!s.isBuiltin ? '<button type="button" class="compact danger" style="min-height:26px;padding:2px 8px" data-snippet-del="' + escapeHtml(s.id) + '">删除</button>' : "") +
          '</div>' +
        '</div>' +
        '<div style="font-size:12px;color:var(--fg-sec);white-space:pre-wrap;max-height:72px;overflow:hidden">' + escapeHtml(s.content) + '</div>' +
      '</div>'
    ).join("");

    host.innerHTML =
      '<div class="modal-backdrop" id="snippetsBackdrop">' +
        '<div class="modal-card" role="dialog" aria-modal="true" style="max-width:480px;max-height:84vh;overflow-y:auto">' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px">' +
            '<h2 style="margin:0">⚡ 快捷指令（Snippets）</h2>' +
            '<button type="button" id="snippetsCloseBtn" class="icon-pill" aria-label="关闭">✕</button>' +
          '</div>' +
          '<div style="display:flex;flex-direction:column;gap:8px">' + cardsHtml + '</div>' +
          '<div style="border-top:1px solid var(--border);padding-top:11px;display:flex;flex-direction:column;gap:8px">' +
            '<div style="font-size:12px;font-weight:700;color:var(--fg)">' + (editing ? "编辑自定义快捷指令" : "新增自定义快捷指令") + '</div>' +
            '<input id="snippetTitleInput" placeholder="标题（如：排查构建报错）" maxlength="60" value="' + escapeHtml(editing ? editing.title : "") + '" />' +
            '<textarea id="snippetContentInput" rows="3" placeholder="输入快捷指令内容…" maxlength="4000">' + escapeHtml(editing ? editing.content : "") + '</textarea>' +
            '<div style="display:flex;gap:8px;justify-content:flex-end">' +
              (editing ? '<button type="button" id="snippetCancelEditBtn" class="compact">取消编辑</button>' : "") +
              '<button type="button" id="snippetSaveBtn" class="compact primary">' + (editing ? "保存修改" : "+ 添加快捷指令") + '</button>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';

    const close = () => {
      state.snippetsModalOpen = false;
      host.innerHTML = "";
    };
    document.getElementById("snippetsCloseBtn").onclick = close;
    document.getElementById("snippetsBackdrop").onclick = (ev) => {
      if (ev.target && ev.target.id === "snippetsBackdrop") close();
    };
    const cancelEditBtn = document.getElementById("snippetCancelEditBtn");
    if (cancelEditBtn) cancelEditBtn.onclick = () => renderSnippetsModal(null);

    document.getElementById("snippetSaveBtn").onclick = () => {
      const title = (document.getElementById("snippetTitleInput").value || "").trim().slice(0, 60);
      const content = (document.getElementById("snippetContentInput").value || "").trim().slice(0, 4000);
      if (!title || !content) {
        showToast("请填写快捷指令标题和内容");
        return;
      }
      if (editing) {
        state.snippets = state.snippets.map((s) => (s.id === editing.id ? Object.assign({}, s, { title, content }) : s));
        showToast("已更新快捷指令");
      } else {
        state.snippets = state.snippets.concat([{
          id: "snip-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
          title,
          content,
          isBuiltin: false,
        }]);
        showToast("已添加快捷指令");
      }
      persistCustomSnippets(state.snippets);
      renderSnippetsModal(null);
    };

    host.querySelectorAll("[data-snippet-use]").forEach((btn) => {
      btn.onclick = () => {
        const id = btn.getAttribute("data-snippet-use");
        const item = state.snippets.find((s) => s.id === id);
        if (!item) return;
        const box = document.getElementById("promptBox");
        if (box) {
          const cur = box.value || "";
          box.value = cur.trim() ? cur.replace(/\\s+$/, "") + "\\n" + item.content : item.content;
          resizePromptBox(box);
          setSessionDraft(state.activeSessionId, box.value);
          updateComposerButton();
          box.focus();
        }
        close();
        showToast("已填入：" + item.title);
      };
    });
    host.querySelectorAll("[data-snippet-edit]").forEach((btn) => {
      btn.onclick = () => renderSnippetsModal(btn.getAttribute("data-snippet-edit"));
    });
    host.querySelectorAll("[data-snippet-del]").forEach((btn) => {
      btn.onclick = () => {
        const id = btn.getAttribute("data-snippet-del");
        state.snippets = state.snippets.filter((s) => s.id !== id || s.isBuiltin);
        persistCustomSnippets(state.snippets);
        showToast("已删除快捷指令");
        renderSnippetsModal(null);
      };
    });
  }

  // ---- #4 Todo Strip / Modal & Browser Lifecycle Notifications ----
  async function refreshTodos(sid) {
    const targetSid = sid || state.activeSessionId;
    if (!targetSid || !state.capabilities.todos) return;
    try {
      const res = await api("/api/sessions/" + encodeURIComponent(targetSid) + "/todos");
      if (state.activeSessionId !== targetSid) return;
      state.todos = Array.isArray(res.todos) ? res.todos : [];
      renderTodoStrip();
      if (state.todoModalOpen) renderTodoModal();
    } catch {}
  }

  function renderTodoStrip() {
    const strip = document.getElementById("todoStrip");
    if (!strip) return;
    const list = state.todos || [];
    if (state.view !== "chat" || list.length === 0) {
      strip.innerHTML = "";
      strip.classList.add("hidden");
      return;
    }
    const total = list.length;
    const doneCount = list.filter((t) => t.status === "completed").length;
    const activeItem = list.find((t) => t.status === "in_progress") || list.find((t) => t.status === "pending") || null;
    const pct = total > 0 ? Math.round((doneCount / total) * 100) : 0;
    const summaryText = activeItem
      ? ((activeItem.status === "in_progress" ? "进行中：" : "待开始：") + String(activeItem.content || ""))
      : "全部任务已完成";
    strip.classList.remove("hidden");
    strip.innerHTML =
      '<div class="todo-strip-main">' +
        '<span class="topo-chip ' + (doneCount === total ? "neutral" : "running") + '">☑ 任务进度 ' + doneCount + '/' + total + '</span>' +
        '<div class="todo-mini-bar"><div class="todo-mini-fill" style="width:' + pct + '%"></div></div>' +
        '<span style="color:var(--fg-sec);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;flex:1">' + escapeHtml(summaryText) + '</span>' +
      '</div>' +
      '<span style="color:var(--muted);font-size:11px;flex-shrink:0">清单 ›</span>';
    strip.onclick = () => openTodoModal();
  }

  function openTodoModal() {
    closeAllModals();
    state.todoModalOpen = true;
    renderTodoModal();
  }

  function renderTodoModal() {
    const host = document.getElementById("modalHost");
    if (!host) return;
    if (!state.todoModalOpen) {
      host.innerHTML = "";
      return;
    }
    const list = state.todos || [];
    const total = list.length;
    const doneCount = list.filter((t) => t.status === "completed").length;
    const pct = total > 0 ? Math.round((doneCount / total) * 100) : 0;
    const rowsHtml = list.length === 0
      ? '<div class="msg system">当前会话暂无 Todo 清单。</div>'
      : list.map((t) => {
          const st = String(t.status || "pending");
          const icon = st === "completed" ? "✓" : st === "in_progress" ? "◐" : st === "cancelled" ? "✕" : "○";
          const iconColor = st === "completed" ? "var(--ok)" : st === "in_progress" ? "var(--accent)" : st === "cancelled" ? "var(--danger)" : "var(--muted)";
          const prio = String(t.priority || "medium");
          return (
            '<div class="todo-modal-row ' + (st === "completed" ? "completed" : "") + '">' +
              '<span style="font-weight:700;color:' + iconColor + ';flex-shrink:0;margin-top:1px">' + icon + '</span>' +
              '<span style="flex:1;min-width:0;line-height:1.5;' + (st === "completed" ? "text-decoration:line-through;color:var(--muted)" : "color:var(--fg)") + '">' + escapeHtml(t.content || "") + '</span>' +
              '<span class="todo-prio ' + escapeHtml(prio) + '">' + escapeHtml(prio) + '</span>' +
            '</div>'
          );
        }).join("");

    host.innerHTML =
      '<div class="modal-backdrop" id="todoBackdrop">' +
        '<div class="modal-card" role="dialog" aria-modal="true" style="max-width:480px;max-height:82vh;overflow-y:auto">' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px">' +
            '<h2 style="margin:0">任务清单（' + doneCount + '/' + total + '）</h2>' +
            '<div style="display:flex;align-items:center;gap:6px">' +
              '<button type="button" id="todoRefreshBtn" class="compact">↻ 刷新</button>' +
              '<button type="button" id="todoCloseBtn" class="icon-pill" aria-label="关闭">✕</button>' +
            '</div>' +
          '</div>' +
          '<div class="quota-bar-track"><div class="quota-bar-fill" style="width:' + pct + '%;background:var(--accent)"></div></div>' +
          '<div style="display:flex;flex-direction:column;gap:7px">' + rowsHtml + '</div>' +
        '</div>' +
      '</div>';

    const close = () => {
      state.todoModalOpen = false;
      host.innerHTML = "";
    };
    document.getElementById("todoCloseBtn").onclick = close;
    document.getElementById("todoBackdrop").onclick = (ev) => {
      if (ev.target && ev.target.id === "todoBackdrop") close();
    };
    document.getElementById("todoRefreshBtn").onclick = () => void refreshTodos(state.activeSessionId);
  }

  function openNotifyPrefsModal() {
    closeAllModals();
    state.notifyModalOpen = true;
    renderNotifyPrefsModal();
  }

  function renderNotifyPrefsModal() {
    const host = document.getElementById("modalHost");
    if (!host) return;
    if (!state.notifyModalOpen) {
      host.innerHTML = "";
      return;
    }
    const supported = typeof Notification !== "undefined";
    const perm = supported ? Notification.permission : "unsupported";
    const permText = perm === "granted"
      ? "已授权（后台/失焦时推送系统通知）"
      : perm === "denied"
        ? "已被浏览器拒绝（请在地址栏权限设置中开启）"
        : perm === "default"
          ? "尚未授权（点击下方按钮一键申请）"
          : "当前浏览器环境不支持桌面通知（仅页内 Toast）";
    const prefs = state.notifyPrefs;

    host.innerHTML =
      '<div class="modal-backdrop" id="notifyBackdrop">' +
        '<div class="modal-card" role="dialog" aria-modal="true">' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px">' +
            '<h2 style="margin:0">🔔 推送通知设置</h2>' +
            '<button type="button" id="notifyCloseBtn" class="icon-pill" aria-label="关闭">✕</button>' +
          '</div>' +
          '<div class="quota-summary-card">' +
            '<div style="min-width:0">' +
              '<div style="font-size:12.5px;font-weight:700;color:var(--fg)">浏览器通知权限</div>' +
              '<div style="font-size:11.5px;color:var(--muted);margin-top:2px">' + escapeHtml(permText) + '</div>' +
            '</div>' +
            (supported && perm === "default"
              ? '<button type="button" id="reqNotifyPermBtn" class="compact primary" style="flex-shrink:0">开启授权</button>'
              : "") +
          '</div>' +
          '<div style="display:flex;flex-direction:column;gap:8px">' +
            '<div class="notify-row">' +
              '<div><div style="font-size:13px;font-weight:650">待审批提醒</div><div style="font-size:11px;color:var(--muted)">权限确认、提问卡片、计划审批</div></div>' +
              '<button type="button" class="toggle-pill ' + (prefs.onApproval ? "on" : "") + '" data-notify-pref="onApproval">' + (prefs.onApproval ? "已开" : "已关") + '</button>' +
            '</div>' +
            '<div class="notify-row">' +
              '<div><div style="font-size:13px;font-weight:650">任务完成提醒</div><div style="font-size:11px;color:var(--muted)">Agent 完成本轮生成后提醒</div></div>' +
              '<button type="button" class="toggle-pill ' + (prefs.onComplete ? "on" : "") + '" data-notify-pref="onComplete">' + (prefs.onComplete ? "已开" : "已关") + '</button>' +
            '</div>' +
            '<div class="notify-row">' +
              '<div><div style="font-size:13px;font-weight:650">异常报错提醒</div><div style="font-size:11px;color:var(--muted)">任务执行出错或中断时提醒</div></div>' +
              '<button type="button" class="toggle-pill ' + (prefs.onError ? "on" : "") + '" data-notify-pref="onError">' + (prefs.onError ? "已开" : "已关") + '</button>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';

    const close = () => {
      state.notifyModalOpen = false;
      host.innerHTML = "";
    };
    document.getElementById("notifyCloseBtn").onclick = close;
    document.getElementById("notifyBackdrop").onclick = (ev) => {
      if (ev.target && ev.target.id === "notifyBackdrop") close();
    };
    const reqBtn = document.getElementById("reqNotifyPermBtn");
    if (reqBtn) {
      reqBtn.onclick = async () => {
        try {
          const result = await Notification.requestPermission();
          showToast(result === "granted" ? "已开启浏览器通知权限" : "通知权限未授予");
        } catch {}
        renderNotifyPrefsModal();
      };
    }
    host.querySelectorAll("[data-notify-pref]").forEach((btn) => {
      btn.onclick = () => {
        const key = btn.getAttribute("data-notify-pref");
        if (!key) return;
        state.notifyPrefs[key] = !state.notifyPrefs[key];
        persistNotifyPrefs(state.notifyPrefs);
        renderNotifyPrefsModal();
      };
    });
  }

  function rememberNotifiedKey(key) {
    if (state.notifiedKeys.has(key)) return false;
    state.notifiedKeys.add(key);
    while (state.notifiedKeys.size > MAX_NOTIFIED_KEYS) {
      const oldest = state.notifiedKeys.values().next().value;
      if (oldest === undefined) break;
      state.notifiedKeys.delete(oldest);
    }
    return true;
  }

  function maybeFireBrowserNotification(kind, dedupKey, title, body, sessionId) {
    const prefKey = kind === "approval" ? "onApproval" : kind === "complete" ? "onComplete" : "onError";
    if (!state.notifyPrefs[prefKey]) return;
    if (!rememberNotifiedKey(dedupKey)) return;

    const isUnfocused = Boolean(document.hidden || (typeof document.hasFocus === "function" && !document.hasFocus()));
    const isOtherSession = Boolean(sessionId && sessionId !== state.activeSessionId);
    if (kind === "approval" || kind === "error" || isOtherSession) {
      showToast(title + (body ? "：" + String(body).slice(0, 48) : ""));
    }
    if (!isUnfocused) return;
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    try {
      const n = new Notification(title, {
        body: String(body || "").slice(0, 140),
        tag: dedupKey,
      });
      n.onclick = () => {
        try { window.focus(); } catch {}
        if (sessionId && sessionId !== state.activeSessionId) {
          state.view = "chat";
          renderViewVisibility();
          void selectSession(sessionId);
        }
        n.close();
      };
    } catch {}
  }

  // ---- #8 Chat In-Session Search & Workspace Tools Entry ----
  function toggleChatSearch(open) {
    state.chatSearchOpen = Boolean(open);
    const bar = document.getElementById("chatSearchBar");
    const input = document.getElementById("chatSearchInput");
    if (!bar) return;
    if (state.chatSearchOpen && state.view !== "chat") {
      state.view = "chat";
      renderViewVisibility();
    }
    bar.classList.toggle("hidden", !state.chatSearchOpen);
    if (state.chatSearchOpen) {
      if (input) {
        input.value = state.chatSearchQuery || "";
        input.focus();
        input.select();
      }
      applyChatSearch(false);
    } else {
      state.chatSearchMatches = [];
      state.chatSearchIdx = 0;
      clearChatSearchHighlights();
    }
  }

  function clearChatSearchHighlights() {
    const slot = document.getElementById("blocksSlot");
    if (!slot) return;
    slot.querySelectorAll(".search-match, .search-match-active").forEach((el) => {
      el.classList.remove("search-match", "search-match-active");
    });
  }

  function applyChatSearch(shouldScroll) {
    clearChatSearchHighlights();
    const countEl = document.getElementById("chatSearchCount");
    const slot = document.getElementById("blocksSlot");
    const q = (state.chatSearchQuery || "").trim().toLowerCase();
    if (!state.chatSearchOpen || !slot || !q) {
      state.chatSearchMatches = [];
      state.chatSearchIdx = 0;
      if (countEl) countEl.textContent = "0/0";
      return;
    }
    const matches = [];
    slot.querySelectorAll("[data-msg-idx]").forEach((el) => {
      const txt = (el.textContent || "").toLowerCase();
      if (txt.includes(q)) {
        el.classList.add("search-match");
        matches.push(el);
      }
    });
    state.chatSearchMatches = matches;
    if (matches.length === 0) {
      state.chatSearchIdx = 0;
      if (countEl) countEl.textContent = "0/0";
      return;
    }
    if (state.chatSearchIdx >= matches.length || state.chatSearchIdx < 0) {
      state.chatSearchIdx = 0;
    }
    highlightActiveSearchMatch(shouldScroll);
  }

  function highlightActiveSearchMatch(shouldScroll) {
    const matches = state.chatSearchMatches || [];
    const countEl = document.getElementById("chatSearchCount");
    matches.forEach((el, idx) => {
      el.classList.toggle("search-match-active", idx === state.chatSearchIdx);
    });
    if (countEl) {
      countEl.textContent = matches.length > 0 ? (state.chatSearchIdx + 1) + "/" + matches.length : "0/0";
    }
    if (shouldScroll && matches[state.chatSearchIdx]) {
      state.autoScroll = false;
      try {
        matches[state.chatSearchIdx].scrollIntoView({ behavior: "smooth", block: "center" });
      } catch {}
    }
  }

  function stepChatSearch(delta) {
    const matches = state.chatSearchMatches || [];
    if (matches.length === 0) return;
    state.chatSearchIdx = (state.chatSearchIdx + delta + matches.length) % matches.length;
    highlightActiveSearchMatch(true);
  }

  // ---- #5 / #6 / #8 Three-in-One Workspace Tools Modal ----`;
