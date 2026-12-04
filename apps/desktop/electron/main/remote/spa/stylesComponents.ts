export const REMOTE_SPA_STYLES_COMPONENTS = `  .approval-chip.mono {
    border-radius: 6px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-weight: 500;
  }
  .approval-chip.ok { border-color: var(--ok-border); background: var(--ok-soft); color: var(--ok-fg); }
  .approval-chip.danger { border-color: var(--danger-border); background: var(--danger-soft); color: var(--danger-fg); }
  .approval-chip.warn { border-color: var(--warn-border); background: var(--warn-soft); color: var(--warn-fg); }
  .approval-card-body {
    padding: 10px 14px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .approval-card-footer {
    padding: 9px 14px;
    border-top: 1px solid var(--border);
    background: var(--subtle);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .approval-title {
    font-size: 14px;
    font-weight: 700;
    line-height: 1.35;
    color: var(--fg);
  }
  .approval-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
  }
  .approval-actions > button { flex: 1 1 auto; }
  .ask-option-list {
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .ask-option-btn {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-height: 40px;
    text-align: left;
    border-radius: 12px;
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--fg);
    padding: 9px 12px;
    cursor: pointer;
    transition: border-color .15s, background .15s;
  }
  .ask-option-btn:hover { background: var(--subtle); border-color: var(--border-strong); }
  .ask-option-btn.recommended { border-color: var(--border-accent); }
  .ask-option-btn.selected { border-color: var(--accent); background: var(--accent-soft); }
  .ask-keycap {
    width: 20px;
    height: 20px;
    flex-shrink: 0;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--subtle);
    color: var(--muted);
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .ask-option-btn.recommended .ask-keycap {
    border-color: var(--border-accent);
    background: var(--accent-soft);
    color: var(--accent);
  }
  .ask-check {
    width: 16px;
    height: 16px;
    flex-shrink: 0;
    border-radius: 5px;
    border: 1.5px solid var(--border-strong);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 10px;
    font-weight: 700;
  }
  .ask-option-btn.selected .ask-check {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--accent-fg);
  }
  .ask-rec-badge {
    border-radius: 999px;
    border: 1px solid var(--ok-border);
    background: var(--ok-soft);
    color: var(--ok-fg);
    padding: 1px 6px;
    font-size: 10px;
    font-weight: 600;
    line-height: 1.2;
    flex-shrink: 0;
  }
  .ask-custom-box {
    border-radius: 12px;
    border: 1px dashed var(--border-strong);
    padding: 8px 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .ask-custom-box.open {
    border-style: solid;
    border-color: var(--accent);
    background: var(--subtle);
  }
  .ask-custom-trigger {
    border: none;
    background: transparent;
    padding: 0;
    width: 100%;
    text-align: left;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--fg-sec);
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .ask-custom-box.open .ask-custom-trigger { color: var(--fg); }

  /* Diff View */
  .diff-view {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--bg);
  }
  .diff-header {
    padding: 12px 14px 8px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    max-width: 790px;
    width: 100%;
    margin: 0 auto;
  }
  .diff-header-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .diff-bento {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 10px;
  }
  .diff-stat-card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 15px;
    padding: 10px 14px;
    box-shadow: var(--shadow-card);
  }
  .diff-stat-label { font-size: 11px; color: var(--muted); font-weight: 600; }
  .diff-stat-val { margin-top: 4px; font-size: 19px; font-weight: 750; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .diff-list {
    flex: 1;
    overflow-y: auto;
    padding: 6px 14px 20px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .diff-list > * {
    max-width: 760px;
    width: 100%;
    margin: 0 auto;
  }
  .diff-file-card {
    border: 1px solid var(--border);
    border-radius: 14px;
    overflow: hidden;
    background: var(--surface);
    box-shadow: var(--shadow-card);
  }
  .diff-file-head {
    padding: 11px 13px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    cursor: pointer;
    font-size: 13px;
    font-weight: 600;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  .diff-tag {
    font-size: 10.5px;
    padding: 2px 8px;
    border-radius: 999px;
    text-transform: uppercase;
    font-weight: 700;
    flex-shrink: 0;
  }
  .diff-tag.added, .diff-tag.untracked { background: var(--diff-add-bg); color: var(--diff-add-fg); }
  .diff-tag.deleted { background: var(--diff-del-bg); color: var(--diff-del-fg); }
  .diff-tag.modified { background: var(--warn-soft); color: var(--warn-fg); }
  .diff-code {
    border-top: 1px solid var(--border);
    overflow-x: auto;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 12px;
    line-height: 1.55;
    background: var(--code-bg);
    padding: 4px 0;
  }
  .diff-line {
    padding: 0 12px;
    white-space: pre;
    min-width: max-content;
    color: var(--fg-sec);
  }
  .diff-line.add { background: var(--diff-add-bg); color: var(--diff-add-fg); }
  .diff-line.del { background: var(--diff-del-bg); color: var(--diff-del-fg); }
  .diff-line.hunk { background: var(--diff-hunk-bg); color: var(--diff-hunk-fg); }

  /* Porcelain Floating Capsule Composer */
  .composer-outer {
    background: var(--bg);
    padding: 8px 12px;
    padding-bottom: max(12px, env(safe-area-inset-bottom));
    flex-shrink: 0;
  }
  .composer {
    max-width: 760px;
    margin: 0 auto;
    background: var(--surface);
    border: 1px solid var(--border-strong);
    border-radius: 24px;
    padding: 6px 6px 6px 14px;
    box-shadow: var(--shadow-float);
    display: flex;
    align-items: flex-end;
    gap: 8px;
  }
  .composer:focus-within { border-color: var(--accent); }
  .composer textarea {
    min-height: 36px;
    max-height: 130px;
    resize: none;
    line-height: 1.45;
    padding: 6px 2px;
    border: none;
    background: transparent;
    border-radius: 0;
  }
  .composer textarea:focus { background: transparent; border: none; }
  .composer-send {
    flex-shrink: 0;
    min-height: 36px;
    min-width: 64px;
    border-radius: 999px;
    padding: 6px 14px;
    font-size: 13px;
  }

  /* Modal */
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: var(--scrim);
    backdrop-filter: blur(3px);
    -webkit-backdrop-filter: blur(3px);
    z-index: 60;
    display: flex;
    align-items: flex-end;
    justify-content: center;
    padding: 12px;
    padding-bottom: max(12px, env(safe-area-inset-bottom));
  }
  @media (min-width: 640px) {
    .modal-backdrop { align-items: center; }
  }
  .modal-card {
    width: 100%;
    max-width: 440px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 22px;
    padding: 20px;
    display: flex;
    flex-direction: column;
    gap: 13px;
    box-shadow: var(--shadow-float);
  }
  .modal-card h2 { margin: 0; font-size: 16.5px; font-weight: 700; }
  .field-label {
    display: flex;
    flex-direction: column;
    gap: 5px;
    font-size: 12px;
    font-weight: 600;
    color: var(--fg-sec);
  }
  .toast {
    position: fixed;
    top: max(16px, env(safe-area-inset-top));
    left: 50%;
    transform: translateX(-50%);
    z-index: 80;
    background: var(--surface);
    border: 1px solid var(--border);
    color: var(--fg);
    padding: 8px 16px;
    border-radius: 999px;
    font-size: 12.5px;
    font-weight: 600;
    box-shadow: var(--shadow-float);
  }

  /* Quota Pill & Modal */
  .quota-pill {
    min-height: 36px;
    height: 36px;
    padding: 0 10px;
    border-radius: 11px;
    font-size: 11.5px;
    font-weight: 650;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    gap: 5px;
  }
  .quota-pill.tone-ok { color: var(--ok-fg); }
  .quota-pill.tone-warn { color: var(--warn-fg); }
  .quota-pill.tone-danger { color: var(--danger-fg); }
  .quota-summary-card {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 11px 13px;
    border-radius: 14px;
    border: 1px solid var(--border);
    background: var(--subtle);
  }
  .quota-group-card {
    padding: 11px 12px;
    border-radius: 14px;
    border: 1px solid var(--border);
    background: var(--surface);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .quota-model-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .quota-model-chip {
    padding: 2px 6px;
    border-radius: 6px;
    background: var(--subtle);
    color: var(--fg-secondary, var(--muted));
    font-size: 10.5px;
    line-height: 1.3;
  }
  .quota-bar-track {
    width: 100%;
    height: 6px;
    border-radius: 999px;
    background: var(--subtle);
    overflow: hidden;
  }
  .quota-bar-fill {
    height: 100%;
    border-radius: 999px;
    transition: width 0.25s ease;
  }
  .quota-win-grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
  }
  .quota-win-cell {
    padding: 8px 6px;
    border-radius: 12px;
    border: 1px solid var(--border);
    background: var(--subtle);
    text-align: center;
  }

  /* Topology Strip, Inline Delegation Flow & Session Forest */
  @keyframes agyTopoFlow {
    from { stroke-dashoffset: 24; }
    to { stroke-dashoffset: 0; }
  }
  .topo-banner {
    background: var(--surface);
    border-bottom: 1px solid var(--border);
    padding: 7px 12px;
    font-size: 12px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-shrink: 0;
  }
  .topo-banner-main {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
    flex: 1;
  }
  .topo-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 10.5px;
    font-weight: 600;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .topo-chip.running { background: var(--accent-soft); color: var(--accent-text); }
  .topo-chip.warn { background: var(--warn-soft); color: var(--warn-fg); }
  .topo-chip.neutral { background: var(--subtle); color: var(--fg-sec); }
  .subagent-card {
    width: 100%;
    margin: 4px 0;
    border-radius: 15px;
    border: 1px solid var(--border);
    background: var(--surface);
    box-shadow: var(--shadow-card);
    overflow: hidden;
  }
  .subagent-card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 11px;
    background: var(--subtle);
    font-size: 12px;
  }
  .subagent-card-title {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    flex: 1;
    font-weight: 600;
    color: var(--fg);
    cursor: pointer;
  }
  .subagent-seg-switch {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 2px;
    border-radius: 9px;
    border: 1px solid var(--border);
    background: var(--surface);
    flex-shrink: 0;
  }
  .subagent-seg-btn {
    min-height: 24px;
    padding: 2px 8px;
    font-size: 10.5px;
    font-weight: 600;
    border-radius: 6px;
    border: none;
    background: transparent;
    color: var(--muted);
    box-shadow: none;
  }
  .subagent-seg-btn.active {
    background: var(--accent-soft);
    color: var(--accent-text);
  }
  .topo-canvas {
    position: relative;
    width: 100%;
    overflow: auto;
    -webkit-overflow-scrolling: touch;
    background-color: var(--bg);
    background-image: radial-gradient(var(--border-strong) 1px, transparent 1px);
    background-size: 15px 15px;
    border-top: 1px solid var(--border);
  }
  .topo-stage {
    position: relative;
    margin: 0 auto;
  }
  .topo-svg {
    position: absolute;
    inset: 0;
    pointer-events: none;
    overflow: visible;
  }
  .topo-node {
    position: absolute;
    display: flex;
    flex-direction: column;
    justify-content: center;
    border-radius: 12px;
    border: 1px solid var(--border-strong);
    background: var(--surface);
    padding: 7px 10px;
    box-shadow: var(--shadow-card);
    text-align: left;
    min-height: 0;
    overflow: hidden;
  }
  .topo-node.clickable { cursor: pointer; }
  .topo-node.clickable:hover { border-color: var(--accent); }
  .topo-node.status-running { border-color: var(--border-accent); }
  .topo-node.status-completed { border-color: var(--ok-border); }
  .topo-node.status-failed { border-color: var(--danger-border); }
  .topo-node.active-node {
    border-color: var(--accent);
    background: var(--accent-soft);
    box-shadow: 0 0 0 2px var(--accent-soft), var(--shadow-card);
  }
  .topo-node.barrier-ready {
    border-color: var(--ok-border);
    background: var(--ok-soft);
  }
  .topo-node.barrier-failed {
    border-color: var(--danger-border);
    background: var(--danger-soft);
  }
  .topo-node-row {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .topo-node-title {
    font-size: 11.5px;
    font-weight: 650;
    color: var(--fg);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    flex: 1;
    min-width: 0;
  }
  .topo-node-meta {
    margin-top: 4px;
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: 10px;
    color: var(--muted);
    overflow: hidden;
  }
  .topo-role-tag {
    max-width: 90px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    padding: 1px 5px;
    border-radius: 5px;
    background: var(--subtle);
    color: var(--fg-sec);
    font-weight: 550;
  }
  .subagent-list-row {
    padding: 8px 11px;
    border-top: 1px solid var(--border);
    font-size: 12px;
  }
  .topo-modal-card {
    width: 100%;
    max-width: 820px;
    height: min(76vh, 620px);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 22px;
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    box-shadow: var(--shadow-float);
  }
  .topo-forest-wrap {
    position: relative;
    flex: 1;
    min-height: 0;
    border-radius: 14px;
    border: 1px solid var(--border);
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }
  .topo-zoom-bar {
    position: absolute;
    right: 10px;
    bottom: 10px;
    z-index: 15;
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 3px;
    border-radius: 10px;
    border: 1px solid var(--border);
    background: var(--surface);
    box-shadow: var(--shadow-card);
  }
  .topo-zoom-bar button {
    min-height: 26px;
    height: 26px;
    min-width: 26px;
    padding: 0 7px;
    border: none;
    box-shadow: none;
    background: transparent;
    font-size: 12px;
    font-weight: 700;
  }

  /* Todo Strip & Chat Search Bar */
  .todo-strip {
    background: var(--surface);
    border-bottom: 1px solid var(--border);
    padding: 7px 12px;
    font-size: 12px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-shrink: 0;
    cursor: pointer;
  }
  .todo-strip:hover { background: var(--subtle); }
  .todo-strip-main {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    flex: 1;
  }
  .todo-mini-bar {
    width: 48px;
    height: 5px;
    border-radius: 999px;
    background: var(--subtle);
    overflow: hidden;
    flex-shrink: 0;
  }
  .todo-mini-fill {
    height: 100%;
    border-radius: 999px;
    background: var(--accent);
    transition: width 0.2s ease;
  }
  .chat-search-bar {
    background: var(--surface);
    border-bottom: 1px solid var(--border);
    padding: 7px 12px;
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }
  .chat-search-bar input {
    flex: 1;
    min-width: 0;
    padding: 6px 10px;
    font-size: 13px;
    min-height: 32px;
    border-radius: 9px;
  }
  .chat-search-count {
    font-size: 11.5px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    color: var(--muted);
    white-space: nowrap;
    flex-shrink: 0;
    min-width: 46px;
    text-align: center;
  }
  .msg.search-match {
    outline: 1.5px solid var(--border-accent);
    outline-offset: 4px;
    border-radius: 12px;
  }
  .msg.search-match-active {
    outline: 2px solid var(--accent);
    outline-offset: 4px;
    border-radius: 12px;
    background: var(--accent-soft);
  }
  .msg.user.search-match-active {
    background: var(--user-bg);
    box-shadow: 0 0 0 3px var(--accent-soft), var(--shadow-user);
  }

  /* Message Actions (Copy & Quote) */
  .msg-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    margin-top: 6px;
    opacity: 0.85;
  }
  .msg-action-btn {
    min-height: 24px;
    padding: 2px 8px;
    font-size: 11px;
    font-weight: 600;
    border-radius: 8px;
    background: transparent;
    border: 1px solid var(--border);
    color: var(--muted);
    box-shadow: none;
  }
  .msg-action-btn:hover {
    background: var(--subtle);
    color: var(--fg);
  }

  /* Prompt Queue Bar & Composer Assist Overlay */
  .queue-bar {
    max-width: 760px;
    margin: 0 auto 7px;
    background: var(--surface);
    border: 1px solid var(--border-accent);
    border-radius: 15px;
    padding: 7px 10px;
    box-shadow: var(--shadow-card);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .queue-bar-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11px;
    font-weight: 700;
    color: var(--accent-text);
  }
  .queue-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 5px 8px;
    border-radius: 10px;
    background: var(--subtle);
    font-size: 12px;
  }
  .queue-item-text {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    flex: 1;
    color: var(--fg);
  }
  .queue-item-idx {
    font-size: 10px;
    font-weight: 700;
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--accent-text);
    flex-shrink: 0;
  }
  .queue-item-summary {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
    flex: 1;
  }
  .queue-item-btns {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }
  .queue-item-btns button {
    min-height: 26px;
    padding: 2px 8px;
    font-size: 11px;
    border-radius: 8px;
  }
  .composer-assist {
    max-width: 760px;
    margin: 0 auto 7px;
    background: var(--surface);
    border: 1px solid var(--border-strong);
    border-radius: 16px;
    box-shadow: var(--shadow-float);
    overflow: hidden;
    display: flex;
    flex-direction: column;
    max-height: 240px;
  }
  .assist-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 6px 11px;
    font-size: 11px;
    font-weight: 700;
    color: var(--muted);
    background: var(--subtle);
    border-bottom: 1px solid var(--border);
  }
  .assist-list {
    overflow-y: auto;
    padding: 4px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .assist-item {
    width: 100%;
    text-align: left;
    justify-content: space-between;
    background: transparent;
    border: 1px solid transparent;
    box-shadow: none;
    min-height: 36px;
    padding: 6px 10px;
    border-radius: 10px;
    font-size: 12.5px;
  }
  .assist-item:hover { background: var(--accent-soft); border-color: var(--border-accent); }
  .assist-item-main {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
    flex: 1;
  }
  .assist-item-title {
    font-weight: 600;
    color: var(--fg);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .assist-item-desc {
    font-size: 11px;
    color: var(--muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .composer-tools {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    flex-shrink: 0;
    padding-bottom: 2px;
  }
  .composer-tool-btn {
    width: 30px;
    min-width: 30px;
    height: 32px;
    min-height: 32px;
    padding: 0;
    border-radius: 9px;
    font-size: 13px;
    font-weight: 700;
    background: transparent;
    border: 1px solid transparent;
    color: var(--fg-sec);
    box-shadow: none;
  }
  .composer-tool-btn:hover {
    background: var(--subtle);
    color: var(--accent);
  }
  .composer-actions {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex-shrink: 0;
  }
  .composer-stop-mini {
    width: 36px;
    min-width: 36px;
    height: 36px;
    min-height: 36px;
    padding: 0;
    border-radius: 999px;
    font-size: 13px;
  }

  /* Todo, Snippets & Notification Prefs Modals */
  .todo-modal-row {
    display: flex;
    align-items: flex-start;
    gap: 9px;
    padding: 9px 11px;
    border-radius: 12px;
    border: 1px solid var(--border);
    background: var(--subtle);
    font-size: 13px;
  }
  .todo-modal-row.completed { opacity: 0.72; }
  .todo-prio {
    font-size: 10px;
    font-weight: 700;
    padding: 1px 6px;
    border-radius: 999px;
    text-transform: uppercase;
    flex-shrink: 0;
  }
  .todo-prio.high { background: var(--danger-soft); color: var(--danger-fg); }
  .todo-prio.medium { background: var(--warn-soft); color: var(--warn-fg); }
  .todo-prio.low { background: var(--surface); color: var(--muted); border: 1px solid var(--border); }
  .snippet-card {
    padding: 10px 11px;
    border-radius: 13px;
    border: 1px solid var(--border);
    background: var(--subtle);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .snippet-card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  .notify-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px 12px;
    border-radius: 13px;
    border: 1px solid var(--border);
    background: var(--subtle);
  }
  .toggle-pill {
    min-width: 48px;
    min-height: 28px;
    padding: 2px 10px;
    border-radius: 999px;
    font-size: 11.5px;
    font-weight: 700;
  }
  .toggle-pill.on {
    background: var(--accent);
    color: #fff;
    border-color: var(--accent);
    box-shadow: none;
  }

  /* Workspace 3-in-1 Tools Modal */
  .ws-modal-card {
    width: 100%;
    max-width: 860px;
    height: min(86vh, 720px);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 22px;
    padding: 15px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    box-shadow: var(--shadow-float);
  }
  .ws-tabs {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 4px;
    background: var(--subtle);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 3px;
    flex-shrink: 0;
  }
  .ws-tab-btn {
    min-height: 32px;
    font-size: 12.5px;
    font-weight: 650;
    background: transparent;
    border: none;
    box-shadow: none;
    color: var(--muted);
    border-radius: 9px;
  }
  .ws-tab-btn.active {
    background: var(--surface);
    color: var(--accent);
    box-shadow: var(--shadow-card);
  }
  .ws-body {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 9px;
    overflow: hidden;
  }
  .ws-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .ws-tree-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 6px 8px;
    border-radius: 9px;
    font-size: 12.5px;
    cursor: pointer;
    user-select: none;
  }
  .ws-tree-row:hover { background: var(--subtle); }
  .ws-tree-name {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    flex: 1;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ws-code-wrap {
    flex: 1;
    min-height: 0;
    overflow: auto;
    border-radius: 12px;
    border: 1px solid var(--border);
    background: var(--code-bg);
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 12px;
    line-height: 1.55;
  }
  .ws-code-line {
    display: flex;
    align-items: flex-start;
    min-width: max-content;
  }
  .ws-code-ln {
    width: 44px;
    padding: 0 8px;
    text-align: right;
    color: var(--muted);
    border-right: 1px solid var(--border);
    user-select: none;
    flex-shrink: 0;
  }
  .ws-code-txt {
    padding: 0 10px;
    white-space: pre;
    color: var(--fg);
  }
  .ws-bg-card {
    padding: 9px 11px;
    border-radius: 12px;
    border: 1px solid var(--border);
    background: var(--subtle);
    display: flex;
    flex-direction: column;
    gap: 5px;
    cursor: pointer;
  }
  .ws-bg-card.selected {
    border-color: var(--accent);
    background: var(--accent-soft);
  }
  .ws-terminal {
    flex: 1;
    min-height: 140px;
    max-height: 46%;
    overflow: auto;
    border-radius: 12px;
    border: 1px solid var(--border);
    background: #0b1018;
    color: #e2e8f0;
    padding: 10px 12px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11.5px;
    line-height: 1.5;
    white-space: pre-wrap;
    word-break: break-all;
  }
  .ws-preview-stage {
    flex: 1;
    min-height: 0;
    border-radius: 14px;
    border: 1px solid var(--border);
    background: var(--subtle);
    display: flex;
    justify-content: center;
    align-items: stretch;
    overflow: auto;
    padding: 6px;
  }
  .ws-preview-frame {
    width: 100%;
    height: 100%;
    min-height: 260px;
    border: 1px solid var(--border-strong);
    border-radius: 10px;
    background: #ffffff;
  }
  .ws-preview-frame.mobile-vp {
    width: 390px;
    max-width: 100%;
    border-radius: 18px;
    box-shadow: var(--shadow-float);
  }

  /* Diff Line Number & Annotation + Snapshots / Git Commit */
  .diff-line-row {
    display: flex;
    align-items: stretch;
    min-width: max-content;
  }
  .diff-line-row.clickable { cursor: pointer; }
  .diff-line-row.clickable:hover { filter: brightness(0.95); }
  .diff-ln {
    width: 42px;
    padding: 0 6px;
    text-align: right;
    color: var(--muted);
    font-size: 11px;
    border-right: 1px solid var(--border);
    user-select: none;
    flex-shrink: 0;
    opacity: 0.78;
  }
  .diff-line-txt {
    padding: 0 10px;
    white-space: pre;
    flex: 1;
  }
  .chip-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .prefix-chip {
    min-height: 26px;
    padding: 2px 9px;
    font-size: 11.5px;
    font-weight: 650;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--accent-text);
    border: 1px solid var(--border-accent);
    box-shadow: none;
  }
  .snapshot-card {
    padding: 10px 12px;
    border-radius: 13px;
    border: 1px solid var(--border);
    background: var(--subtle);
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .visual-card {
    margin: 6px 0;
    border: 1px solid var(--border);
    border-radius: 14px;
    background: var(--surface);
    overflow: hidden;
    box-shadow: var(--shadow-sm);
  }
  .visual-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 36px;
    padding: 6px 10px;
    border-bottom: 1px solid var(--border);
    background: var(--subtle);
  }
  .visual-title {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    font-size: 12px;
    font-weight: 650;
    color: var(--text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .visual-badge {
    flex-shrink: 0;
    padding: 1px 6px;
    border-radius: 999px;
    font-size: 10px;
    font-weight: 650;
    background: var(--accent-soft);
    color: var(--accent-text);
  }
  .visual-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }
  .visual-btn {
    min-height: 24px;
    padding: 2px 8px;
    font-size: 11px;
    font-weight: 600;
    border-radius: 7px;
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--muted);
    box-shadow: none;
  }
  .visual-btn.active {
    background: var(--accent-soft);
    color: var(--accent-text);
    border-color: var(--border-accent);
  }
  .visual-body {
    position: relative;
    background: var(--surface);
  }
  .visual-frame {
    width: 100%;
    border: 0;
    display: block;
    background: transparent;
    transition: height 120ms ease;
  }
  .visual-code {
    margin: 0;
    padding: 12px;
    max-height: 420px;
    overflow: auto;
    font-size: 11.5px;
    line-height: 1.55;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    background: var(--bg);
    color: var(--text);
    white-space: pre;
  }
  .visual-state {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 28px 14px;
    font-size: 12px;
    color: var(--muted);
  }
  .visual-state.err {
    flex-direction: column;
    color: var(--danger-fg);
  }
  .visual-fs-backdrop {
    position: fixed;
    inset: 0;
    z-index: 90;
    background: rgba(15, 23, 42, 0.58);
    backdrop-filter: blur(4px);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: max(12px, env(safe-area-inset-top)) max(12px, env(safe-area-inset-right)) max(12px, env(safe-area-inset-bottom)) max(12px, env(safe-area-inset-left));
  }
  .visual-fs-dialog {
    width: min(1040px, 100%);
    height: min(88vh, 820px);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 16px;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    box-shadow: var(--shadow-lg);
  }
  .visual-fs-frame {
    flex: 1;
    width: 100%;
    border: 0;
    display: block;
    background: transparent;
  }

  /* Computer Use Control Bar */
  .computer-use-bar {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 12px;
    padding: 8px 14px;
    font-size: 12.5px;
    line-height: 1.4;
    border-bottom: 1px solid var(--border);
    background: var(--surface);
    color: var(--fg);
  }
  .computer-use-bar.state-active {
    background: var(--danger-soft);
    border-bottom-color: var(--danger-border);
    color: var(--danger-fg);
  }
  .computer-use-bar.state-prompt {
    background: var(--warn-soft);
    border-bottom-color: var(--warn-border);
    color: var(--warn-fg);
  }
  .cu-main {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 10px;
    min-width: 0;
    flex: 1 1 220px;
  }
  .cu-title-row {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-weight: 700;
    flex-shrink: 0;
  }
  .cu-dot {
    width: 8px;
    height: 8px;
    border-radius: 999px;
    background: var(--danger);
    box-shadow: 0 0 0 3px var(--danger-soft);
    display: inline-block;
    flex-shrink: 0;
    animation: agyPulse 1.2s ease-in-out infinite;
  }
  .cu-metrics {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    font-size: 12px;
  }
  .cu-chip {
    display: inline-flex;
    align-items: center;
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--surface);
    border: 1px solid var(--border);
    color: var(--fg);
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 11.5px;
    font-weight: 600;
  }
  .computer-use-bar.state-active .cu-chip {
    border-color: var(--danger-border);
    color: var(--danger-fg);
  }
  .cu-detail {
    font-size: 12px;
    color: var(--fg-sec);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 100%;
  }
  .computer-use-bar.state-prompt .cu-detail {
    white-space: normal;
    word-break: break-word;
    color: var(--fg);
  }
  .cu-actions {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    flex-shrink: 0;
    margin-left: auto;
  }
  button.cu-stop-btn {
    background: var(--danger);
    color: #ffffff;
    border-color: var(--danger);
    font-weight: 700;
    box-shadow: none;
  }
  button.cu-close-btn {
    min-height: 32px;
    min-width: 32px;
    padding: 4px 8px;
    font-size: 13px;
    color: var(--fg-sec);
  }
  .controls-cu-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--border);
  }
  .controls-cu-hint {
    font-size: 12px;
    color: var(--muted);
  }
  @media (max-width: 520px) {
    .computer-use-bar {
      padding: 8px 12px;
    }
    .cu-actions {
      width: 100%;
      justify-content: flex-end;
      margin-left: 0;
    }
    .cu-detail {
      white-space: normal;
    }
  }`;
