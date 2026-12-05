import {
  indexToColumnLetters,
  type ParsedPresentation,
  type ParsedSpreadsheet,
  type ParsedWordDocument,
} from "@agy-desktop/antigravity-acp";

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function baseThemeCss(isDark: boolean): string {
  return isDark
    ? `:root {
        --bg: #181818;
        --surface: #202022;
        --surface-2: #27272a;
        --border: rgba(255,255,255,0.1);
        --border-strong: rgba(255,255,255,0.18);
        --text: #ededef;
        --muted: #9a9aa2;
        --accent: #3b82f6;
        --accent-soft: rgba(59,130,246,0.16);
        --cell-hover: rgba(255,255,255,0.05);
        --cell-active: rgba(59,130,246,0.2);
      }`
    : `:root {
        --bg: #f6f6f7;
        --surface: #ffffff;
        --surface-2: #f1f2f4;
        --border: rgba(0,0,0,0.09);
        --border-strong: rgba(0,0,0,0.18);
        --text: #18181b;
        --muted: #66676f;
        --accent: #2563eb;
        --accent-soft: rgba(37,99,235,0.11);
        --cell-hover: rgba(0,0,0,0.03);
        --cell-active: rgba(37,99,235,0.12);
      }`;
}

/**
 * Generates an interactive, self-contained HTML spreadsheet viewer (multi-sheet tabs, sticky
 * headers, A/B/C column labels, instant search filter, cell inspector & copy) for Excel / CSV.
 */
export function renderSpreadsheetPreviewHtml(
  parsed: ParsedSpreadsheet,
  title: string,
  filePath: string,
  isDark = true,
): string {
  const safeDataJson = JSON.stringify(parsed.sheets).replace(/<\//g, "<\\/");
  const totalSheets = parsed.sheets.length;

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(title)}</title>
<style>
${baseThemeCss(isDark)}
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; background: var(--bg); color: var(--text); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif; font-size: 13px; }
body { display: flex; flex-direction: column; overflow: hidden; }
.topbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 14px; background: var(--surface); border-bottom: 1px solid var(--border); flex-shrink: 0; }
.title-wrap { display: flex; align-items: center; gap: 8px; min-width: 0; }
.badge { display: inline-flex; align-items: center; padding: 2px 7px; border-radius: 6px; font-size: 11px; font-weight: 600; background: rgba(16,185,129,0.16); color: #10b981; }
.title { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 360px; }
.meta { font-size: 11.5px; color: var(--muted); }
.search { width: 220px; padding: 5px 10px; border-radius: 8px; border: 1px solid var(--border); background: var(--bg); color: var(--text); outline: none; font-size: 12px; }
.search:focus { border-color: var(--accent); }
.formula-bar { display: flex; align-items: center; gap: 8px; padding: 6px 14px; background: var(--surface-2); border-bottom: 1px solid var(--border); font-size: 12px; flex-shrink: 0; }
.cell-ref { min-width: 54px; text-align: center; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-weight: 600; color: var(--accent); background: var(--surface); border: 1px solid var(--border); border-radius: 5px; padding: 2px 6px; }
.cell-val { flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--text); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.copy-btn { border: 1px solid var(--border); background: var(--surface); color: var(--text); border-radius: 6px; padding: 3px 9px; font-size: 11.5px; cursor: pointer; }
.copy-btn:hover { border-color: var(--border-strong); }
.sheet-wrap { flex: 1; overflow: auto; position: relative; }
table { border-collapse: separate; border-spacing: 0; width: max-content; min-width: 100%; font-size: 12.5px; }
thead th { position: sticky; top: 0; z-index: 3; background: var(--surface-2); color: var(--muted); font-weight: 600; text-align: left; padding: 6px 10px; border-right: 1px solid var(--border); border-bottom: 1px solid var(--border-strong); user-select: none; }
tbody th { position: sticky; left: 0; z-index: 2; background: var(--surface-2); color: var(--muted); font-weight: 500; text-align: right; padding: 5px 8px; border-right: 1px solid var(--border-strong); border-bottom: 1px solid var(--border); min-width: 44px; font-family: ui-monospace, monospace; font-size: 11px; }
thead th.corner { left: 0; z-index: 4; text-align: center; }
td { padding: 5px 10px; border-right: 1px solid var(--border); border-bottom: 1px solid var(--border); max-width: 340px; white-space: pre-wrap; word-break: break-word; vertical-align: top; cursor: default; }
tbody tr:hover td { background: var(--cell-hover); }
tbody tr.first-row td { font-weight: 600; background: var(--surface); }
td.active { background: var(--cell-active) !important; outline: 1.5px solid var(--accent); outline-offset: -1.5px; }
.tabs { display: flex; align-items: center; gap: 6px; padding: 7px 14px; background: var(--surface); border-top: 1px solid var(--border); overflow-x: auto; flex-shrink: 0; }
.tab { border: 1px solid var(--border); background: transparent; color: var(--muted); border-radius: 7px; padding: 4px 11px; font-size: 12px; cursor: pointer; white-space: nowrap; }
.tab.active { background: var(--accent-soft); border-color: var(--accent); color: var(--text); font-weight: 600; }
.empty { padding: 48px 24px; text-align: center; color: var(--muted); }
.trunc-banner { padding: 7px 14px; font-size: 11.5px; color: var(--muted); background: var(--surface-2); border-bottom: 1px solid var(--border); }
</style>
</head>
<body>
  <div class="topbar">
    <div class="title-wrap">
      <span class="badge">SHEET</span>
      <span class="title" title="${escapeHtml(filePath)}">${escapeHtml(title)}</span>
      <span class="meta" id="sheetMeta">${totalSheets} sheet(s)</span>
    </div>
    <input id="searchInput" class="search" type="search" placeholder="筛选行内容..." />
  </div>
  <div class="formula-bar">
    <span class="cell-ref" id="cellRef">A1</span>
    <span class="cell-val" id="cellVal">点击任意单元格查看完整内容</span>
    <button class="copy-btn" id="copyBtn" type="button">复制单元格</button>
  </div>
  <div id="truncNotice"></div>
  <div class="sheet-wrap" id="sheetWrap"></div>
  <div class="tabs" id="sheetTabs"></div>
<script>
const SHEETS = ${safeDataJson};
const COL_LETTERS = (idx) => {
  let n = idx + 1, out = "";
  while (n > 0) { const rem = (n - 1) % 26; out = String.fromCharCode(65 + rem) + out; n = Math.floor((n - 1) / 26); }
  return out || "A";
};
let activeSheet = 0;
let query = "";
let selectedText = "";
let activeTd = null;

const sheetWrap = document.getElementById("sheetWrap");
const sheetTabs = document.getElementById("sheetTabs");
const sheetMeta = document.getElementById("sheetMeta");
const truncNotice = document.getElementById("truncNotice");
const cellRef = document.getElementById("cellRef");
const cellVal = document.getElementById("cellVal");
const searchInput = document.getElementById("searchInput");
const copyBtn = document.getElementById("copyBtn");

function renderTabs() {
  sheetTabs.innerHTML = "";
  SHEETS.forEach((s, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "tab" + (idx === activeSheet ? " active" : "");
    btn.textContent = s.name + " (" + s.totalRows + ")";
    btn.onclick = () => { activeSheet = idx; render(); };
    sheetTabs.appendChild(btn);
  });
}

function render() {
  renderTabs();
  const sheet = SHEETS[activeSheet];
  if (!sheet || sheet.rows.length === 0) {
    sheetMeta.textContent = "空工作表";
    truncNotice.innerHTML = "";
    sheetWrap.innerHTML = '<div class="empty">该工作表暂无数据</div>';
    return;
  }
  const q = query.trim().toLowerCase();
  const filtered = [];
  sheet.rows.forEach((row, idx) => {
    if (!q || idx === 0 || row.some((c) => String(c || "").toLowerCase().includes(q))) {
      filtered.push({ row, rowIndex: idx });
    }
  });
  sheetMeta.textContent = sheet.totalRows + " 行 × " + sheet.totalCols + " 列" + (q ? " · 匹配 " + filtered.length + " 行" : "");
  truncNotice.innerHTML = sheet.truncated
    ? '<div class="trunc-banner">预览显示前 ' + sheet.rows.length + ' 行（共 ' + sheet.totalRows + ' 行），完整数据可通过本机 Excel 打开或由 AI 脚本处理。</div>'
    : "";

  const table = document.createElement("table");
  const thead = document.createElement("thead");
  const headTr = document.createElement("tr");
  const corner = document.createElement("th");
  corner.className = "corner";
  corner.textContent = "#";
  headTr.appendChild(corner);
  const cols = Math.max(1, sheet.totalCols);
  for (let c = 0; c < cols; c += 1) {
    const th = document.createElement("th");
    th.textContent = COL_LETTERS(c);
    headTr.appendChild(th);
  }
  thead.appendChild(headTr);
  table.appendChild(thead);

  const tbody = document.createElement("tbody");
  filtered.forEach(({ row, rowIndex }) => {
    const tr = document.createElement("tr");
    if (rowIndex === 0) tr.className = "first-row";
    const rowTh = document.createElement("th");
    rowTh.textContent = String(rowIndex + 1);
    tr.appendChild(rowTh);
    for (let c = 0; c < cols; c += 1) {
      const td = document.createElement("td");
      const val = row[c] ?? "";
      td.textContent = val;
      const addr = COL_LETTERS(c) + String(rowIndex + 1);
      td.onclick = () => {
        if (activeTd) activeTd.classList.remove("active");
        activeTd = td;
        td.classList.add("active");
        selectedText = val;
        cellRef.textContent = addr;
        cellVal.textContent = val || "(空)";
      };
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  sheetWrap.innerHTML = "";
  sheetWrap.appendChild(table);
}

searchInput.addEventListener("input", () => { query = searchInput.value; render(); });
copyBtn.addEventListener("click", () => {
  if (!navigator.clipboard) return;
  navigator.clipboard.writeText(selectedText).then(() => {
    copyBtn.textContent = "已复制";
    setTimeout(() => { copyBtn.textContent = "复制单元格"; }, 1200);
  }).catch(() => {});
});
render();
</script>
</body>
</html>`;
}

/**
 * Generates a clean, editorial document reader HTML preview for Word (`.docx`) files.
 */
export function renderWordPreviewHtml(
  parsed: ParsedWordDocument,
  title: string,
  filePath: string,
  isDark = true,
): string {
  const headings: Array<{ id: string; level: number; text: string }> = [];
  const bodyChunks: string[] = [];

  for (const block of parsed.blocks) {
    if (block.kind === "heading") {
      const id = `sec-${headings.length + 1}`;
      headings.push({ id, level: block.level, text: block.text });
      const tag = `h${Math.min(6, Math.max(1, block.level))}`;
      bodyChunks.push(`<${tag} id="${id}">${escapeHtml(block.text)}</${tag}>`);
    } else if (block.kind === "paragraph") {
      const htmlText = escapeHtml(block.text).replace(/\n/g, "<br />");
      if (block.listItem) {
        bodyChunks.push(
          `<p class="list-item"><span class="bullet">•</span><span>${htmlText}</span></p>`,
        );
      } else {
        bodyChunks.push(`<p>${htmlText}</p>`);
      }
    } else if (block.kind === "table" && block.rows.length > 0) {
      const cols = block.rows.reduce((m, r) => Math.max(m, r.length), 0);
      const rowsHtml = block.rows
        .map((row, rIdx) => {
          const tag = rIdx === 0 ? "th" : "td";
          const cells = Array.from({ length: cols }, (_v, cIdx) => {
            const val = escapeHtml(row[cIdx] ?? "").replace(/\n/g, "<br />");
            return `<${tag}>${val}</${tag}>`;
          }).join("");
          return `<tr>${cells}</tr>`;
        })
        .join("");
      bodyChunks.push(`<div class="tbl-wrap"><table>${rowsHtml}</table></div>`);
    }
  }

  const tocHtml =
    headings.length >= 2
      ? `<nav class="toc"><div class="toc-title">目录大纲</div>${headings
          .map(
            (h) =>
              `<a href="#${h.id}" style="padding-left:${(h.level - 1) * 12 + 8}px">${escapeHtml(h.text)}</a>`,
          )
          .join("")}</nav>`
      : "";

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(title)}</title>
<style>
${baseThemeCss(isDark)}
* { box-sizing: border-box; }
html, body { margin: 0; min-height: 100%; background: var(--bg); color: var(--text); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif; }
.header { position: sticky; top: 0; z-index: 10; display: flex; align-items: center; gap: 10px; padding: 10px 18px; background: var(--surface); border-bottom: 1px solid var(--border); }
.badge { padding: 2px 7px; border-radius: 6px; font-size: 11px; font-weight: 600; background: rgba(59,130,246,0.16); color: #3b82f6; }
.doc-title { font-size: 13px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.layout { display: flex; max-width: 1080px; margin: 0 auto; padding: 24px 20px 64px; gap: 24px; }
.toc { width: 210px; flex-shrink: 0; position: sticky; top: 58px; align-self: flex-start; max-height: calc(100vh - 80px); overflow-y: auto; border-right: 1px solid var(--border); padding-right: 12px; }
.toc-title { font-size: 11px; font-weight: 600; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; margin-bottom: 8px; padding-left: 8px; }
.toc a { display: block; font-size: 12px; color: var(--muted); text-decoration: none; padding: 4px 8px; border-radius: 6px; line-height: 1.4; }
.toc a:hover { background: var(--surface-2); color: var(--text); }
.paper { flex: 1; min-width: 0; background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 32px 36px; line-height: 1.75; font-size: 14px; }
.paper h1 { font-size: 1.55em; margin: 0.6em 0 0.45em; border-bottom: 1px solid var(--border); padding-bottom: 0.25em; }
.paper h2 { font-size: 1.3em; margin: 1.1em 0 0.4em; }
.paper h3 { font-size: 1.12em; margin: 0.95em 0 0.35em; }
.paper p { margin: 0.55em 0; }
.paper p.list-item { display: flex; gap: 8px; padding-left: 8px; }
.paper .bullet { color: var(--accent); font-weight: 700; }
.tbl-wrap { overflow-x: auto; margin: 14px 0; }
table { width: 100%; border-collapse: collapse; font-size: 13px; }
th, td { border: 1px solid var(--border); padding: 7px 10px; text-align: left; vertical-align: top; }
th { background: var(--surface-2); font-weight: 600; }
.empty { text-align: center; color: var(--muted); padding: 48px 0; }
@media (max-width: 760px) { .toc { display: none; } .paper { padding: 20px; } }
</style>
</head>
<body>
  <header class="header">
    <span class="badge">DOCX</span>
    <span class="doc-title" title="${escapeHtml(filePath)}">${escapeHtml(title)}</span>
  </header>
  <main class="layout">
    ${tocHtml}
    <article class="paper">
      ${bodyChunks.length > 0 ? bodyChunks.join("\n") : '<div class="empty">文档中暂无可提取的文字或表格内容</div>'}
    </article>
  </main>
</body>
</html>`;
}

/**
 * Generates a clean slide-deck card stream HTML preview for PowerPoint (`.pptx`) files.
 */
export function renderPresentationPreviewHtml(
  parsed: ParsedPresentation,
  title: string,
  filePath: string,
  isDark = true,
): string {
  const slidesHtml = parsed.slides
    .map((slide) => {
      const [first, ...rest] = slide.paragraphs;
      const bodyParts: string[] = [];
      if (first) bodyParts.push(`<h2 class="slide-heading">${escapeHtml(first)}</h2>`);
      if (rest.length > 0) {
        bodyParts.push(
          `<ul class="slide-list">${rest.map((p) => `<li>${escapeHtml(p)}</li>`).join("")}</ul>`,
        );
      }
      for (const tbl of slide.tables) {
        const rowsHtml = tbl
          .map(
            (r, ri) =>
              `<tr>${r
                .map((c) => (ri === 0 ? `<th>${escapeHtml(c)}</th>` : `<td>${escapeHtml(c)}</td>`))
                .join("")}</tr>`,
          )
          .join("");
        bodyParts.push(`<div class="tbl-wrap"><table>${rowsHtml}</table></div>`);
      }
      if (bodyParts.length === 0) {
        bodyParts.push('<div class="empty-slide">（本页无文本内容）</div>');
      }
      return `<section class="slide" id="slide-${slide.index}"><div class="slide-num">Slide ${slide.index}</div>${bodyParts.join("")}</section>`;
    })
    .join("\n");

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(title)}</title>
<style>
${baseThemeCss(isDark)}
* { box-sizing: border-box; }
html, body { margin: 0; min-height: 100%; background: var(--bg); color: var(--text); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif; }
.header { position: sticky; top: 0; z-index: 10; display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 18px; background: var(--surface); border-bottom: 1px solid var(--border); }
.header-left { display: flex; align-items: center; gap: 10px; min-width: 0; }
.badge { padding: 2px 7px; border-radius: 6px; font-size: 11px; font-weight: 600; background: rgba(245,158,11,0.16); color: #f59e0b; }
.doc-title { font-size: 13px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.meta { font-size: 12px; color: var(--muted); white-space: nowrap; }
.deck { max-width: 880px; margin: 0 auto; padding: 24px 20px 64px; display: flex; flex-direction: column; gap: 20px; }
.slide { position: relative; min-height: 280px; background: var(--surface); border: 1px solid var(--border); border-radius: 16px; padding: 28px 32px; box-shadow: 0 4px 16px rgba(0,0,0,0.08); }
.slide-num { position: absolute; right: 16px; top: 14px; font-size: 11px; font-weight: 600; color: var(--muted); background: var(--surface-2); padding: 2px 8px; border-radius: 999px; }
.slide-heading { margin: 0 70px 14px 0; font-size: 19px; line-height: 1.4; }
.slide-list { margin: 0; padding-left: 20px; line-height: 1.75; font-size: 14px; }
.slide-list li { margin: 4px 0; }
.tbl-wrap { overflow-x: auto; margin-top: 14px; }
table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
th, td { border: 1px solid var(--border); padding: 6px 10px; text-align: left; }
th { background: var(--surface-2); font-weight: 600; }
.empty-slide { color: var(--muted); padding: 60px 0; text-align: center; }
</style>
</head>
<body>
  <header class="header">
    <div class="header-left">
      <span class="badge">PPTX</span>
      <span class="doc-title" title="${escapeHtml(filePath)}">${escapeHtml(title)}</span>
    </div>
    <span class="meta">${parsed.slides.length} 页</span>
  </header>
  <main class="deck">
    ${slidesHtml || '<div class="empty-slide">未提取到幻灯片内容</div>'}
  </main>
</body>
</html>`;
}

// Re-export helper so callers/tests can reference column letters consistently
export { indexToColumnLetters };
