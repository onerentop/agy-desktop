import fs from "node:fs";
import path from "node:path";
import type { PluginCatalogEntry, PluginManifest } from "@agy-desktop/shared";

interface CatalogBlueprint {
  entry: PluginCatalogEntry;
  manifest: PluginManifest;
  files: Record<string, string>;
}

const BLUEPRINTS: CatalogBlueprint[] = [
  {
    entry: {
      id: "agy-workspace-metrics",
      name: "Workspace Metrics Dashboard",
      version: "1.0.0",
      description:
        "Interactive engineering checklist and turn-velocity dashboard rendered inside the Work Panel.",
      category: "productivity",
      permissions: ["ui.workPanel", "ui.command"],
      highlights: ["Work Panel View", "Command Palette Action"],
    },
    manifest: {
      id: "agy-workspace-metrics",
      name: "Workspace Metrics Dashboard",
      version: "1.0.0",
      description:
        "Interactive engineering checklist and turn-velocity dashboard rendered inside the Work Panel.",
      permissions: ["ui.workPanel", "ui.command"],
      contributes: {
        commands: [
          {
            id: "open-metrics",
            title: "Workspace Metrics: Open Dashboard",
            description: "Open the Workspace Metrics Dashboard view in Work Panel",
            action: "openWorkPanelView",
            payload: "agy-workspace-metrics:dashboard",
          },
        ],
        workPanelViews: [{ id: "dashboard", title: "Metrics", htmlFile: "dashboard.html" }],
        themes: [],
        mcpServers: [],
        floatingWidgets: [],
      },
    },
    files: {
      "dashboard.html": `<!doctype html><html><head><meta charset="utf-8"/><style>
body{margin:0;padding:14px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#16181d;color:#ececec;font-size:12.5px}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px}
.card{background:#21242c;border:1px solid rgba(255,255,255,.1);border-radius:10px;padding:10px}
.num{font-size:18px;font-weight:700;margin-top:4px;color:#7cc4ff;font-variant-numeric:tabular-nums}
.lbl{font-size:11px;color:#9ca3af}
.sub{font-size:11px;color:#9ca3af;margin-bottom:10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
ul{list-style:none;padding:0;margin:0;display:flex;flex-direction:column;gap:6px}
li{display:flex;align-items:center;gap:8px;background:#21242c;padding:7px 10px;border-radius:8px;cursor:pointer}
li.done{opacity:.55;text-decoration:line-through}
</style></head><body>
<div class="sub" id="sess">Session: —</div>
<div class="grid">
  <div class="card"><div class="lbl">Session Turns</div><div class="num" id="turns">0</div></div>
  <div class="card"><div class="lbl">Session Tokens</div><div class="num" id="tokens">0</div></div>
  <div class="card"><div class="lbl">Dirty Git Files</div><div class="num" id="dirty">0</div></div>
  <div class="card"><div class="lbl">Release Gates</div><div class="num" id="score">0 / 4</div></div>
</div>
<ul id="list"></ul>
<script>
const items=["Lint & Typecheck clean","Unit tests green","Diff reviewed","Ready to commit"];
const done=new Set();
const ul=document.getElementById("list");
function applyMetrics(m){
  if(!m)return;
  document.getElementById("sess").textContent=(m.sessionTitle||"Session")+(m.branch?" · "+m.branch:"");
  document.getElementById("turns").textContent=String(m.turnsCount||0);
  document.getElementById("tokens").textContent=Number(m.totalTokens||0).toLocaleString();
  document.getElementById("dirty").textContent=String(m.dirtyFilesCount||0);
}
function render(save){
  ul.innerHTML="";
  items.forEach((t,i)=>{
    const li=document.createElement("li");
    if(done.has(i)) li.className="done";
    li.textContent=(done.has(i)?"✓ ":"○ ")+t;
    li.onclick=()=>{done.has(i)?done.delete(i):done.add(i);render(true);};
    ul.appendChild(li);
  });
  document.getElementById("score").textContent=done.size+" / "+items.length;
  if(save) window.parent.postMessage({type:"agy:plugin:save",data:{done:[...done]}},"*");
}
window.addEventListener("message",(ev)=>{
  const msg=ev.data;
  if(!msg||typeof msg!=="object")return;
  if(msg.type==="agy:plugin:init"){
    if(msg.storage&&Array.isArray(msg.storage.done)){done.clear();msg.storage.done.forEach((x)=>done.add(x));}
    applyMetrics(msg.metrics);
    render(false);
  }else if(msg.type==="agy:plugin:metrics"){
    applyMetrics(msg.metrics);
  }
});
render(false);
window.parent.postMessage({type:"agy:plugin:ready"},"*");
</script></body></html>`,
    },
  },
  {
    entry: {
      id: "agy-pomodoro-timer",
      name: "Pomodoro Focus Timer",
      version: "1.0.0",
      description:
        "Compact floating 25/5 focus timer widget with Start, Pause, Short Break, and Reset controls.",
      category: "focus",
      permissions: ["ui.floatingWidget", "ui.command"],
      highlights: ["Floating Widget", "Command Palette Toggle"],
    },
    manifest: {
      id: "agy-pomodoro-timer",
      name: "Pomodoro Focus Timer",
      version: "1.0.0",
      description:
        "Compact floating 25/5 focus timer widget with Start, Pause, Short Break, and Reset controls.",
      permissions: ["ui.floatingWidget", "ui.command"],
      contributes: {
        commands: [
          {
            id: "toggle-pomodoro",
            title: "Pomodoro: Toggle Focus Timer Widget",
            description: "Show or hide the Pomodoro floating timer widget",
            action: "toggleWidget",
            payload: "agy-pomodoro-timer:timer",
          },
        ],
        workPanelViews: [],
        themes: [],
        mcpServers: [],
        floatingWidgets: [
          { id: "timer", title: "Pomodoro", width: 260, height: 185, htmlFile: "widget.html" },
        ],
      },
    },
    files: {
      "widget.html": `<!doctype html><html><head><meta charset="utf-8"/><style>
body{margin:0;padding:12px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#181a20;color:#ececec;display:flex;flex-direction:column;align-items:center;justify-content:center;height:calc(100vh - 24px)}
.time{font-size:34px;font-weight:700;font-variant-numeric:tabular-nums;margin-bottom:10px}
.row{display:flex;gap:6px}
button{border:1px solid rgba(255,255,255,.15);background:#252833;color:#ececec;border-radius:7px;padding:5px 10px;font-size:11px;cursor:pointer}
button.primary{background:#7cc4ff;color:#0b1220;border-color:transparent;font-weight:600}
</style></head><body>
<div class="time" id="t">25:00</div>
<div class="row">
  <button class="primary" id="run">Start</button>
  <button id="brk">5m</button>
  <button id="rst">25m</button>
</div>
<script>
let s=1500,id=null;
const t=document.getElementById("t"),r=document.getElementById("run");
const draw=()=>{t.textContent=String(Math.floor(s/60)).padStart(2,"0")+":"+String(s%60).padStart(2,"0");};
r.onclick=()=>{if(id){clearInterval(id);id=null;r.textContent="Start";return;}r.textContent="Pause";id=setInterval(()=>{if(s>0){s--;draw();}else{clearInterval(id);id=null;r.textContent="Done";}},1000);};
document.getElementById("brk").onclick=()=>{if(id){clearInterval(id);id=null;r.textContent="Start";}s=300;draw();};
document.getElementById("rst").onclick=()=>{if(id){clearInterval(id);id=null;r.textContent="Start";}s=1500;draw();};
</script></body></html>`,
    },
  },
  {
    entry: {
      id: "agy-tokyo-night-theme",
      name: "Tokyo Night Theme Pack",
      version: "1.0.0",
      description:
        "Deep indigo Tokyo Night & Nord-inspired dark color tokens selectable in Settings → Appearance.",
      category: "theme",
      permissions: ["ui.theme"],
      highlights: ["2 Custom Dark Themes"],
    },
    manifest: {
      id: "agy-tokyo-night-theme",
      name: "Tokyo Night Theme Pack",
      version: "1.0.0",
      description:
        "Deep indigo Tokyo Night & Nord-inspired dark color tokens selectable in Settings → Appearance.",
      permissions: ["ui.theme"],
      contributes: {
        commands: [],
        workPanelViews: [],
        themes: [
          {
            id: "tokyo-night",
            name: "Tokyo Night",
            appearance: "dark",
            tokens: {
              "--bg-canvas": "#1a1b26",
              "--bg-sidebar": "#16161e",
              "--bg-surface": "#1f2335",
              "--bg-elevated": "#24283b",
              "--ds-bg-canvas": "#1a1b26",
              "--ds-bg-sidebar": "#16161e",
              "--ds-bg-surface": "#1f2335",
              "--ds-bg-composer": "#1f2335",
              "--ds-tile": "#24283b",
              "--ds-tile-hover": "#292e42",
              "--ds-tile-deep": "#16161e",
              "--accent-neutral": "#7aa2f7",
              "--accent-contrast": "#15161e",
            },
          },
          {
            id: "nord-frost",
            name: "Nord Frost",
            appearance: "dark",
            tokens: {
              "--bg-canvas": "#2e3440",
              "--bg-sidebar": "#272c36",
              "--bg-surface": "#3b4252",
              "--bg-elevated": "#434c5e",
              "--ds-bg-canvas": "#2e3440",
              "--ds-bg-sidebar": "#272c36",
              "--ds-bg-surface": "#3b4252",
              "--ds-bg-composer": "#3b4252",
              "--ds-tile": "#3b4252",
              "--ds-tile-hover": "#434c5e",
              "--ds-tile-deep": "#272c36",
              "--accent-neutral": "#88c0d0",
              "--accent-contrast": "#2e3440",
            },
          },
        ],
        mcpServers: [],
        floatingWidgets: [],
      },
    },
    files: {},
  },
  {
    entry: {
      id: "agy-quick-notes",
      name: "Quick Notes Scratchpad",
      version: "1.0.0",
      description:
        "Persistent local scratchpad available both as a Work Panel view and a floating sticky note widget.",
      category: "notes",
      permissions: ["ui.workPanel", "ui.floatingWidget"],
      highlights: ["Work Panel View", "Floating Sticky Note"],
    },
    manifest: {
      id: "agy-quick-notes",
      name: "Quick Notes Scratchpad",
      version: "1.0.0",
      description:
        "Persistent local scratchpad available both as a Work Panel view and a floating sticky note widget.",
      permissions: ["ui.workPanel", "ui.floatingWidget"],
      contributes: {
        commands: [],
        workPanelViews: [{ id: "notes", title: "Notes", htmlFile: "notes.html" }],
        themes: [],
        mcpServers: [],
        floatingWidgets: [
          { id: "sticky", title: "Sticky Note", width: 280, height: 210, htmlFile: "notes.html" },
        ],
      },
    },
    files: {
      "notes.html": `<!doctype html><html><head><meta charset="utf-8"/><style>
body{margin:0;padding:12px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#181818;color:#ececec;display:flex;flex-direction:column;height:calc(100vh - 24px)}
textarea{flex:1;width:100%;box-sizing:border-box;border-radius:8px;border:1px solid rgba(255,255,255,.12);background:#222;color:#ececec;padding:8px;font-size:12px;resize:none;outline:none}
.bar{display:flex;justify-content:space-between;align-items:center;margin-top:6px;font-size:11px;color:#9ca3af}
button{background:#2d2d2d;color:#ececec;border:1px solid rgba(255,255,255,.14);border-radius:6px;padding:3px 8px;font-size:11px;cursor:pointer}
</style></head><body>
<textarea id="n" placeholder="Write quick dev notes, snippets, or todos..."></textarea>
<div class="bar"><span id="c">0 chars</span><button id="clr">Clear</button></div>
<script>
const ta=document.getElementById("n"),c=document.getElementById("c");
const sync=(save)=>{
  c.textContent=ta.value.length+" chars";
  if(save) window.parent.postMessage({type:"agy:plugin:save",data:{text:ta.value}},"*");
};
window.addEventListener("message",(ev)=>{
  if(ev.data&&ev.data.type==="agy:plugin:init"&&ev.data.storage&&typeof ev.data.storage.text==="string"){
    ta.value=ev.data.storage.text;
    sync(false);
  }
});
ta.oninput=()=>sync(true);
document.getElementById("clr").onclick=()=>{ta.value="";sync(true);};
window.parent.postMessage({type:"agy:plugin:ready"},"*");
</script></body></html>`,
    },
  },
];

export function listPluginCatalog(): PluginCatalogEntry[] {
  return BLUEPRINTS.map((b) => b.entry);
}

export function materializeCatalogPlugin(
  templateId: string,
  managedPluginsDir: string,
): { pluginDir: string; manifest: PluginManifest } {
  const blueprint = BLUEPRINTS.find((b) => b.entry.id === templateId);
  if (!blueprint) {
    throw new Error(`Unknown plugin catalog template: ${templateId}`);
  }
  const pluginDir = path.join(managedPluginsDir, blueprint.manifest.id);
  fs.mkdirSync(pluginDir, { recursive: true });
  fs.writeFileSync(
    path.join(pluginDir, "manifest.json"),
    `${JSON.stringify(blueprint.manifest, null, 2)}\n`,
    "utf8",
  );
  for (const [relName, content] of Object.entries(blueprint.files)) {
    const outPath = path.join(pluginDir, relName);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, content, "utf8");
  }
  return { pluginDir, manifest: blueprint.manifest };
}
