export const REMOTE_SPA_SCRIPT_STATE = `(() => {
  const root = document.getElementById("root");
  const THEME_KEY = "agy.lan.theme.v1";
  const PALETTE_KEY = "agy.lan.palette.v1";
  const PALETTE_CANVAS = {
    "porcelain-air": { light: "#fbfbfd", dark: "#131316", label: "晨雾白瓷", dot: "linear-gradient(135deg,#fbfbfd 50%,#18181b 50%)" },
    "linen-ecru": { light: "#f8f6f2", dark: "#151412", label: "亚麻羊皮", dot: "linear-gradient(135deg,#f8f6f2 50%,#b85d3b 50%)" },
    "celadon-sage": { light: "#f6f8f7", dark: "#111614", label: "汝窑青瓷", dot: "linear-gradient(135deg,#f6f8f7 50%,#2f7a62 50%)" },
    "titanium-slate": { light: "#f7f8fa", dark: "#111318", label: "雾银钛灰", dot: "linear-gradient(135deg,#eef0f4 50%,#4f5bd5 50%)" }
  };
  let currentTheme = "light";
  let currentPalette = "porcelain-air";
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "dark" || saved === "light") currentTheme = saved;
    const savedPalette = localStorage.getItem(PALETTE_KEY);
    if (savedPalette && PALETTE_CANVAS[savedPalette]) currentPalette = savedPalette;
  } catch {}

  function applyPalette(next) {
    currentPalette = PALETTE_CANVAS[next] ? next : "porcelain-air";
    document.documentElement.setAttribute("data-palette", currentPalette);
    try { localStorage.setItem(PALETTE_KEY, currentPalette); } catch {}
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", PALETTE_CANVAS[currentPalette][currentTheme]);
  }

  function applyTheme(next) {
    currentTheme = next === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", currentTheme);
    document.documentElement.setAttribute("data-palette", currentPalette);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", PALETTE_CANVAS[currentPalette][currentTheme]);
    try { localStorage.setItem(THEME_KEY, currentTheme); } catch {}
    const btn = document.getElementById("themeToggleBtn");
    if (btn) {
      btn.textContent = currentTheme === "dark" ? "☀" : "☾";
      btn.title = currentTheme === "dark" ? "切换浅色模式" : "切换深夜模式";
    }
    if (typeof broadcastVisualTheme === "function") {
      broadcastVisualTheme(currentTheme === "dark");
    }
  }
  applyPalette(currentPalette);
  applyTheme(currentTheme);

  function createEmptyLiveStream() {
    return {
      active: false,
      settling: false,
      turnId: null,
      startedAt: null,
      text: "",
      thinking: "",
      toolCalls: new Map(),
      timeline: [],
    };
  }

  function appendLiveThinking(delta) {
    const d = String(delta || "");
    if (!d) return;
    state.liveStream.thinking += d;
    const tl = state.liveStream.timeline;
    const last = tl[tl.length - 1];
    if (last && last.kind === "thinking") {
      last.text += d;
    } else {
      tl.push({ kind: "thinking", id: "live-think-" + tl.length, text: d });
    }
  }

  function upsertLiveTool(toolObj) {
    state.liveStream.toolCalls.set(toolObj.toolCallId, toolObj);
    const tl = state.liveStream.timeline;
    const idx = tl.findIndex((e) => e.kind === "tool" && e.tool.toolCallId === toolObj.toolCallId);
    if (idx === -1) {
      tl.push({ kind: "tool", id: "live-tool-" + toolObj.toolCallId, tool: toolObj });
    } else {
      const prev = tl[idx].tool;
      tl[idx] = {
        kind: "tool",
        id: tl[idx].id,
        tool: {
          ...prev,
          ...toolObj,
          rawInput: toolObj.rawInput || prev.rawInput,
          output: toolObj.output !== undefined ? toolObj.output : prev.output,
          changedPaths: toolObj.changedPaths || prev.changedPaths,
        },
      };
    }
  }

  const processOpenOverrides = new Map();
  const thinkExpandedIds = new Set();
  const subagentViewModes = new Map();
  const subagentOpenOverrides = new Map();
  const subagentRowExpanded = new Set();
  const renderedAssistantTexts = new Map();

  const DRAFTS_STORAGE_KEY = "agy.lan_webui.drafts.v1";
  const SNIPPETS_STORAGE_KEY = "agy.lan_webui.snippets.v1";
  const NOTIFY_PREFS_STORAGE_KEY = "agy.lan_webui.notify_prefs.v1";
  const MAX_PERSISTED_DRAFTS = 40;
  const MAX_DRAFT_CHARS = 8000;
  const MAX_NOTIFIED_KEYS = 200;

  const DEFAULT_CAPABILITIES = {
    projects: false,
    models: false,
    createSession: false,
    updateSession: false,
    diff: false,
    plans: false,
    approvals: false,
    quota: false,
    translateThought: false,
    promptQueue: false,
    contextPicker: false,
    compact: false,
    snapshots: false,
    todos: false,
    files: false,
    bgProcesses: false,
    worktree: false,
    gitCommit: false,
    preview: false,
    visualRenders: false,
    computerUse: false,
    orchestratorSettings: false,
    toolImages: false,
  };

  const BUILTIN_SNIPPETS = [
    {
      id: "builtin-review",
      title: "严格代码审查",
      content: "请对当前工作区未提交的改动进行严格代码审查，按 P0/P1/P2 列出真实缺陷并给出最小修复建议。",
      isBuiltin: true,
    },
    {
      id: "builtin-test",
      title: "运行并修复测试",
      content: "请运行当前项目的类型检查与相关单元测试；如果存在失败项，请定位根因并彻底修复。",
      isBuiltin: true,
    },
    {
      id: "builtin-explain",
      title: "梳理实现与数据流",
      content: "请用简洁的简体中文梳理当前模块的核心数据流、关键文件与边界条件。",
      isBuiltin: true,
    },
    {
      id: "builtin-commit",
      title: "生成提交说明",
      content: "请基于当前 Git Diff 生成一条符合 Conventional Commits 规范的简洁中文提交说明（仅输出建议，不执行 commit）。",
      isBuiltin: true,
    },
  ];

  function loadPersistedDrafts() {
    try {
      const raw = localStorage.getItem(DRAFTS_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
      const out = {};
      const entries = Object.entries(parsed).slice(-MAX_PERSISTED_DRAFTS);
      for (const [k, v] of entries) {
        if (typeof k === "string" && typeof v === "string" && v) {
          out[k] = v.slice(0, MAX_DRAFT_CHARS);
        }
      }
      return out;
    } catch {
      return {};
    }
  }

  function persistDraftsMap(draftsMap) {
    try {
      const entries = Object.entries(draftsMap || {})
        .filter(([k, v]) => typeof k === "string" && typeof v === "string" && v.length > 0)
        .slice(-MAX_PERSISTED_DRAFTS);
      const compact = {};
      for (const [k, v] of entries) {
        compact[k] = v.slice(0, MAX_DRAFT_CHARS);
      }
      localStorage.setItem(DRAFTS_STORAGE_KEY, JSON.stringify(compact));
    } catch {}
  }

  function loadPersistedSnippets() {
    const builtins = BUILTIN_SNIPPETS.map((s) => Object.assign({}, s));
    try {
      const raw = localStorage.getItem(SNIPPETS_STORAGE_KEY);
      if (!raw) return builtins;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return builtins;
      const custom = parsed
        .filter((s) => s && typeof s === "object" && !s.isBuiltin && typeof s.id === "string" && typeof s.title === "string" && typeof s.content === "string")
        .map((s) => ({
          id: s.id,
          title: s.title.trim().slice(0, 60) || "快捷指令",
          content: s.content.slice(0, 4000),
          isBuiltin: false,
        }));
      return builtins.concat(custom);
    } catch {
      return builtins;
    }
  }

  function persistCustomSnippets(list) {
    try {
      const custom = (list || [])
        .filter((s) => s && !s.isBuiltin)
        .map((s) => ({ id: s.id, title: s.title, content: s.content, isBuiltin: false }));
      localStorage.setItem(SNIPPETS_STORAGE_KEY, JSON.stringify(custom));
    } catch {}
  }

  function loadPersistedNotifyPrefs() {
    const def = { onApproval: true, onComplete: true, onError: true };
    try {
      const raw = localStorage.getItem(NOTIFY_PREFS_STORAGE_KEY);
      if (!raw) return def;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return def;
      return {
        onApproval: parsed.onApproval !== false,
        onComplete: parsed.onComplete !== false,
        onError: parsed.onError !== false,
      };
    } catch {
      return def;
    }
  }

  function persistNotifyPrefs(prefs) {
    try {
      localStorage.setItem(NOTIFY_PREFS_STORAGE_KEY, JSON.stringify({
        onApproval: Boolean(prefs.onApproval),
        onComplete: Boolean(prefs.onComplete),
        onError: Boolean(prefs.onError),
      }));
    } catch {}
  }

  const state = {
    authed: false,
    memToken: "",
    deviceLabel: "",
    allowRemoteFullAccess: false,
    capabilities: Object.assign({}, DEFAULT_CAPABILITIES),
    projects: [],
    models: [],
    defaultModelId: null,
    defaultThoughtLevel: null,
    orchestratorSettings: null,
    sessionOrchestratorOverrides: {},
    cliModelLabels: [],
    sessions: [],
    activeSessionId: null,
    transcript: {
      session: null,
      blocks: [],
      pendingPermissions: [],
      pendingAsks: [],
      pendingPlans: [],
      isRunning: false,
    },
    queuedPrompts: [],
    todos: [],
    draftsBySession: loadPersistedDrafts(),
    snippets: loadPersistedSnippets(),
    notifyPrefs: loadPersistedNotifyPrefs(),
    notifiedKeys: new Set(),
    chatSearchOpen: false,
    chatSearchQuery: "",
    chatSearchMatches: [],
    chatSearchIdx: 0,
    assistMode: null, // "file" | "slash" | null
    assistQuery: "",
    assistFiles: [],
    assistFilesProjectPath: null,
    assistLoading: false,
    assistError: null,
    skillsCache: { sessionId: null, items: [], loading: false },
    queueBusyIds: new Set(),
    approvals: { permissions: [], asks: [], plans: [] },
    diff: { status: null, entries: [], projectPath: null, loading: false, error: null },
    quota: { data: null, loading: false, error: null, fetchedAt: null },
    quotaModalOpen: false,
    topologyModalOpen: false,
    todoModalOpen: false,
    snippetsModalOpen: false,
    notifyModalOpen: false,
    topologyZoom: 0.95,
    view: "chat", // "chat" | "diff"
    drawerOpen: false,
    controlsOpen: false,
    newSessionOpen: false,
    connState: "connecting", // "live" | "connecting" | "offline"
    liveStream: createEmptyLiveStream(),
    autoScroll: true,
    expandedDiffFiles: new Set(),
    askMultiSelected: new Map(),
    askCustomOpen: new Set(),
    planPermSelection: new Map(),
    computerPolicy: null,
    computerGrantPrompt: null,
    computerLastAction: null,
    computerBusy: false,
    computerEmergencyShortcut: "",
  };

  let assistDebounceTimer = null;
  let assistFileReqSeq = 0;
  let assistSlashReqSeq = 0;

  function setSessionDraft(sid, text) {
    if (!sid) return;
    const val = String(text || "").slice(0, MAX_DRAFT_CHARS);
    const next = Object.assign({}, state.draftsBySession);
    delete next[sid];
    if (val.length > 0) {
      next[sid] = val;
    }
    const keys = Object.keys(next);
    while (keys.length > MAX_PERSISTED_DRAFTS) {
      const oldest = keys.shift();
      if (oldest) delete next[oldest];
    }
    state.draftsBySession = next;
    persistDraftsMap(next);
  }

  function getSessionDraft(sid) {
    if (!sid) return "";
    return state.draftsBySession[sid] || "";
  }

  function resizePromptBox(box) {
    if (!box) return;
    box.style.height = "auto";
    box.style.height = Math.min(130, Math.max(36, box.scrollHeight)) + "px";
  }

  function syncPromptBoxFromDraft(sid) {
    const box = document.getElementById("promptBox");
    if (!box) return;
    box.value = getSessionDraft(sid);
    resizePromptBox(box);
    updateComposerButton();
  }

  function closeAllModals() {
    state.quotaModalOpen = false;
    state.topologyModalOpen = false;
    state.todoModalOpen = false;
    state.snippetsModalOpen = false;
    state.notifyModalOpen = false;
    state.newSessionOpen = false;
    if (typeof closeWorkspaceToolsState === "function") {
      closeWorkspaceToolsState();
    }
    const imgLb = document.getElementById("toolImageLightboxOverlay");
    if (imgLb) imgLb.remove();
    const host = document.getElementById("modalHost");
    if (host) host.innerHTML = "";
  }

  let eventSource = null;
  let globalEscapeBound = false;
  let connectSeq = 0;
  let reconnectAttempt = 0;
  let reconnectTimer = null;
  let reloadTimer = null;
  let computerUseTimer = null;
  let rafStreamPending = false;
  let toastTimer = null;
  const thoughtTransCache = new Map();
  const thoughtTransInFlight = new Set();
  const thoughtShowOriginal = new Set();

  const TOOL_IMAGE_EXTS = [".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".ico", ".avif", ".svg"];
  const TOOL_IMAGE_INPUT_KEYS = ["path", "Path", "filePath", "file_path", "TargetFile", "relPath", "outputPath", "imagePath", "AbsolutePath"];
  const MAX_TOOL_IMAGE_CACHE = 48;
  const toolImageCache = new Map();
  const toolImageInFlight = new Set();
  const toolImageFailed = new Set();
  const toolImageLightboxGroups = new Map();

  function cleanToolImgPath(rawPath) {
    let cleaned = String(rawPath || "").trim();
    if (
      (cleaned.startsWith("<") && cleaned.endsWith(">")) ||
      (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
      (cleaned.startsWith("'") && cleaned.endsWith("'"))
    ) {
      cleaned = cleaned.slice(1, -1).trim();
    }
    return cleaned;
  }

  function isPreviewableImagePath(rawPath) {
    if (typeof rawPath !== "string") return false;
    const cleaned = cleanToolImgPath(rawPath);
    if (!cleaned || /[\\r\\n\\0\\x00-\\x1f\\x7f]/.test(cleaned)) return false;
    if (/^(?:https?:|data:|blob:|javascript:|vbscript:|about:)/i.test(cleaned)) return false;
    let normalized = cleaned.replace(/[?#].*$/, "");
    if (/^file:\\/\\//i.test(normalized)) {
      normalized = normalized.replace(/^file:\\/\\//i, "");
      try { normalized = decodeURIComponent(normalized); } catch {}
    }
    const lower = normalized.replace(/\\\\/g, "/").toLowerCase();
    const baseName = lower.split("/").pop() || "";
    return TOOL_IMAGE_EXTS.some((ext) => baseName.length > ext.length && baseName.endsWith(ext));
  }

  function normalizeToolImgKey(rawPath) {
    let cleaned = cleanToolImgPath(rawPath).replace(/[?#].*$/, "");
    if (/^file:\\/\\//i.test(cleaned)) {
      cleaned = cleaned.replace(/^file:\\/\\//i, "");
      try { cleaned = decodeURIComponent(cleaned); } catch {}
    }
    cleaned = cleaned.replace(/\\\\/g, "/");
    cleaned = cleaned.replace(/^\\/([a-zA-Z]:\\/)/, "$1");
    cleaned = cleaned.replace(/^\\.\\//, "");
    return cleaned.toLowerCase();
  }

  function extractToolImgBasename(rawPath) {
    const cleaned = cleanToolImgPath(rawPath).replace(/[?#].*$/, "");
    const segs = cleaned.replace(/\\\\/g, "/").split("/").filter(Boolean);
    return segs[segs.length - 1] || (cleaned || "image");
  }

  function extractToolCallImagePaths(tool) {
    if (!tool || typeof tool !== "object") return [];
    const seen = new Set();
    const out = [];
    const pushIfImage = (raw) => {
      if (out.length >= 8 || typeof raw !== "string") return;
      const candidate = cleanToolImgPath(raw);
      if (!isPreviewableImagePath(candidate)) return;
      const key = normalizeToolImgKey(candidate);
      if (!key || seen.has(key)) return;
      seen.add(key);
      out.push(candidate);
    };
    if (Array.isArray(tool.changedPaths)) {
      for (const p of tool.changedPaths) pushIfImage(p);
    }
    if (tool.rawInput && typeof tool.rawInput === "object") {
      for (const k of TOOL_IMAGE_INPUT_KEYS) pushIfImage(tool.rawInput[k]);
    }
    if (typeof tool.output === "string" && tool.output.trim()) {
      const output = tool.output;
      const savedLineRe = /Saved(?:\\s+image)?(?:\\s+file)?\\s*(?:to)?:\\s*([^\\r\\n]+)/gi;
      for (const m of output.matchAll(savedLineRe)) {
        if (m[1]) pushIfImage(m[1]);
      }
      const mdImgRe = /!\\[[^\\]]*\\]\\(([^)\\r\\n]+)\\)/g;
      for (const m of output.matchAll(mdImgRe)) {
        if (m[1]) {
          const rawDest = m[1].trim().replace(/\\s+(?:"[^"]*"|'[^']*')\\s*$/, "");
          pushIfImage(rawDest);
        }
      }
      const jsonPathRe = /"(?:savedPath|filePath|imagePath|outputPath|path)"\\s*:\\s*"((?:[^"\\\\]|\\\\.)+)"/gi;
      for (const m of output.matchAll(jsonPathRe)) {
        if (m[1]) {
          const unescaped = m[1].replace(/\\\\\\\\/g, "\\\\").replace(/\\\\\\//g, "/").replace(/\\\\"/g, '"');
          pushIfImage(unescaped);
        }
      }
    }
    return out;
  }

  function collectToolViewedImages(tools, maxImages = 12) {
    if (!Array.isArray(tools) || tools.length === 0 || maxImages <= 0) return [];
    const entries = new Map();
    for (const tool of tools) {
      if (!tool || tool.status === "failed") continue;
      const isInFlight = tool.status === "pending" || tool.status === "in_progress";
      const paths = extractToolCallImagePaths(tool);
      for (const p of paths) {
        const key = normalizeToolImgKey(p);
        if (!key) continue;
        const existing = entries.get(key);
        if (existing) {
          if (!isInFlight) existing.pending = false;
        } else if (entries.size < maxImages) {
          entries.set(key, { path: p, pending: isInFlight });
        }
      }
    }
    return Array.from(entries.values()).map((it) => ({
      path: it.path,
      label: extractToolImgBasename(it.path),
      pending: it.pending,
    }));
  }

  function getCachedToolImage(cacheKey) {
    const hit = toolImageCache.get(cacheKey);
    if (!hit) return null;
    toolImageCache.delete(cacheKey);
    toolImageCache.set(cacheKey, hit);
    return hit;
  }

  function setCachedToolImage(cacheKey, value) {
    if (toolImageCache.has(cacheKey)) {
      toolImageCache.delete(cacheKey);
    } else if (toolImageCache.size >= MAX_TOOL_IMAGE_CACHE) {
      const oldest = toolImageCache.keys().next().value;
      if (oldest !== undefined) toolImageCache.delete(oldest);
    }
    toolImageCache.set(cacheKey, value);
  }

  function requestToolImage(sessionId, rawPath, onReady) {
    if (!sessionId || !rawPath) return;
    const cacheKey = sessionId + "|" + rawPath;
    if (toolImageCache.has(cacheKey) || toolImageInFlight.has(cacheKey) || toolImageFailed.has(cacheKey)) return;
    toolImageInFlight.add(cacheKey);
    api("/api/sessions/" + encodeURIComponent(sessionId) + "/images/read?path=" + encodeURIComponent(rawPath))
      .then((res) => {
        if (res && res.ok && res.dataUrl) {
          setCachedToolImage(cacheKey, {
            dataUrl: res.dataUrl,
            fileName: res.fileName || extractToolImgBasename(rawPath),
          });
          if (typeof onReady === "function") onReady();
        } else {
          toolImageFailed.add(cacheKey);
          if (typeof onReady === "function") onReady();
        }
      })
      .catch(() => {
        toolImageFailed.add(cacheKey);
        if (typeof onReady === "function") onReady();
      })
      .finally(() => {
        toolImageInFlight.delete(cacheKey);
      });
  }

  function openToolImageLightbox(items, initialIndex) {
    if (!Array.isArray(items) || items.length === 0) return;
    const prev = document.getElementById("toolImageLightboxOverlay");
    if (prev) prev.remove();
    let idx = Math.max(0, Math.min(items.length - 1, Number(initialIndex) || 0));
    const overlay = document.createElement("div");
    overlay.id = "toolImageLightboxOverlay";
    overlay.className = "tool-img-lightbox";

    const close = () => {
      document.removeEventListener("keydown", onKey);
      overlay.remove();
    };
    const onKey = (ev) => {
      if (ev.key === "Escape") close();
      else if (ev.key === "ArrowLeft" && items.length > 1) {
        idx = (idx - 1 + items.length) % items.length;
        renderStage();
      } else if (ev.key === "ArrowRight" && items.length > 1) {
        idx = (idx + 1) % items.length;
        renderStage();
      }
    };
    document.addEventListener("keydown", onKey);

    const renderStage = () => {
      const cur = items[idx];
      const countText = items.length > 1 ? " (" + (idx + 1) + "/" + items.length + ")" : "";
      overlay.innerHTML =
        '<div class="tool-img-lightbox-top">' +
          '<span class="tool-img-lightbox-name">' + escapeHtml((cur.label || "image") + countText) + '</span>' +
          '<button type="button" class="compact" id="toolImgLbClose" style="height:36px;padding:0 14px;border-radius:999px;background:rgba(255,255,255,0.16);color:#f8fafc;border-color:rgba(255,255,255,0.28);font-weight:600">✕ 关闭</button>' +
        '</div>' +
        '<div class="tool-img-lightbox-stage">' +
          (items.length > 1 ? '<button type="button" class="tool-img-lightbox-nav prev" id="toolImgLbPrev">‹</button>' : "") +
          '<img src="' + escapeHtml(cur.dataUrl) + '" alt="' + escapeHtml(cur.label || "image") + '" id="toolImgLbImg" />' +
          (items.length > 1 ? '<button type="button" class="tool-img-lightbox-nav next" id="toolImgLbNext">›</button>' : "") +
        '</div>' +
        '<div class="tool-img-lightbox-bottom">' +
          '<button type="button" class="tool-img-lightbox-close-pill" id="toolImgLbCloseBottom">✕ 关闭预览</button>' +
        '</div>';
      const closeBtn = overlay.querySelector("#toolImgLbClose");
      if (closeBtn) closeBtn.onclick = (e) => { e.stopPropagation(); close(); };
      const closeBottomBtn = overlay.querySelector("#toolImgLbCloseBottom");
      if (closeBottomBtn) closeBottomBtn.onclick = (e) => { e.stopPropagation(); close(); };
      const imgEl = overlay.querySelector("#toolImgLbImg");
      if (imgEl) imgEl.onclick = close;
      const prevBtn = overlay.querySelector("#toolImgLbPrev");
      if (prevBtn) prevBtn.onclick = (e) => { e.stopPropagation(); idx = (idx - 1 + items.length) % items.length; renderStage(); };
      const nextBtn = overlay.querySelector("#toolImgLbNext");
      if (nextBtn) nextBtn.onclick = (e) => { e.stopPropagation(); idx = (idx + 1) % items.length; renderStage(); };
    };

    let touchStartX = 0;
    let touchStartY = 0;
    let touchActive = false;
    overlay.addEventListener("touchstart", (ev) => {
      if (ev.touches && ev.touches.length === 1) {
        touchStartX = ev.touches[0].clientX;
        touchStartY = ev.touches[0].clientY;
        touchActive = true;
      } else {
        touchActive = false;
      }
    }, { passive: true });
    overlay.addEventListener("touchend", (ev) => {
      if (!touchActive || !ev.changedTouches || ev.changedTouches.length === 0) return;
      touchActive = false;
      const dx = ev.changedTouches[0].clientX - touchStartX;
      const dy = ev.changedTouches[0].clientY - touchStartY;
      if (dy > 65 && dy > Math.abs(dx) * 1.15) {
        close();
      } else if (items.length > 1 && Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        idx = dx < 0 ? (idx + 1) % items.length : (idx - 1 + items.length) % items.length;
        renderStage();
      }
    }, { passive: true });

    overlay.onclick = (ev) => {
      if (ev.target === overlay || ev.target === overlay.querySelector(".tool-img-lightbox-stage")) close();
    };
    renderStage();
    document.body.appendChild(overlay);
  }
  let liveThinkTransTimer = null;
  let liveThinkLastLen = 0;
  let liveThinkTranslated = "";
  let liveThinkShowOriginal = false;

  function isLikelyEnglishThought(text) {
    const trimmed = String(text || "").trim();
    if (trimmed.length < 12) return false;
    let latin = 0;
    let cjk = 0;
    for (let i = 0; i < trimmed.length; i += 1) {
      const code = trimmed.charCodeAt(i);
      if ((code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3400 && code <= 0x4dbf)) cjk += 1;
      else if ((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)) latin += 1;
    }
    if (latin < 12) return false;
    return cjk / (latin + cjk) < 0.18;
  }

  function cacheThoughtTrans(orig, zh) {
    if (thoughtTransCache.size >= 200) {
      const oldest = thoughtTransCache.keys().next().value;
      if (oldest !== undefined) thoughtTransCache.delete(oldest);
    }
    thoughtTransCache.set(orig, zh);
  }

  function requestThoughtTranslation(rawText, onDone) {
    if (!state.capabilities.translateThought || !isLikelyEnglishThought(rawText)) return;
    if (thoughtTransCache.has(rawText) || thoughtTransInFlight.has(rawText)) return;
    thoughtTransInFlight.add(rawText);
    api("/api/thoughts/translate", {
      method: "POST",
      body: JSON.stringify({ text: rawText, targetLang: "zh-CN" }),
    })
      .then((res) => {
        if (res && res.translated && res.text) {
          cacheThoughtTrans(rawText, res.text);
          if (typeof onDone === "function") onDone(res.text);
        }
      })
      .catch(() => {})
      .finally(() => {
        thoughtTransInFlight.delete(rawText);
      });
  }

  function scheduleLiveThoughtTranslation(rawText) {
    if (!state.capabilities.translateThought || !isLikelyEnglishThought(rawText)) return;
    const cached = thoughtTransCache.get(rawText);
    if (cached) {
      liveThinkTranslated = cached;
      return;
    }
    const delta = rawText.length - liveThinkLastLen;
    if (liveThinkTransTimer && delta < 160) return;
    clearTimeout(liveThinkTransTimer);
    const delayMs = delta >= 160 ? 500 : 1200;
    liveThinkTransTimer = setTimeout(() => {
      liveThinkTransTimer = null;
      const snapshot = state.liveStream.thinking;
      if (!snapshot || !isLikelyEnglishThought(snapshot)) return;
      liveThinkLastLen = snapshot.length;
      api("/api/thoughts/translate", {
        method: "POST",
        body: JSON.stringify({ text: snapshot, targetLang: "zh-CN" }),
      })
        .then((res) => {
          if (res && res.translated && res.text) {
            cacheThoughtTrans(snapshot, res.text);
            if (state.liveStream.thinking === snapshot || state.liveStream.thinking.startsWith(snapshot)) {
              liveThinkTranslated = res.text;
              scheduleLiveStreamRender();
            }
          }
        })
        .catch(() => {});
    }, delayMs);
  }
`;
