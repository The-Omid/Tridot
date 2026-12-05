import * as vscode from "vscode";
import { isFromWebview, type FromWebview, type PanelState, type ToWebview, type ViewName } from "./protocol.js";

function nonce(): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  for (let i = 0; i < 32; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

/** One panel, six surfaces: session, results, goals, rules, trail, settings. */
export class PanelManager {
  private panel: vscode.WebviewPanel | null = null;
  private currentView: ViewName = "session";
  private lastState: PanelState | null = null;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly onMessage: (message: FromWebview) => void,
  ) {}

  get view(): ViewName {
    return this.currentView;
  }

  show(view: ViewName = this.currentView): void {
    this.currentView = view;
    if (this.panel) {
      this.panel.reveal();
      this.post();
      return;
    }
    const panel = vscode.window.createWebviewPanel("tridot.panel", "Tridot", vscode.ViewColumn.Beside, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [this.extensionUri],
    });
    const scriptNonce = nonce();
    panel.webview.html = renderPanelHtml(scriptNonce, panel.webview.cspSource);
    panel.webview.onDidReceiveMessage((raw) => {
      if (!isFromWebview(raw)) return;
      if (raw.type === "ready") {
        this.post();
        return;
      }
      if (raw.type === "switchView") this.currentView = raw.view;
      this.onMessage(raw);
    });
    panel.onDidDispose(() => {
      this.panel = null;
      this.lastState = null;
    });
    this.panel = panel;
    if (this.lastState) this.post();
  }

  update(state: PanelState): void {
    this.lastState = { ...state, view: this.currentView };
    this.post();
  }

  dispose(): void {
    this.panel?.dispose();
    this.panel = null;
  }

  private post(): void {
    if (!this.panel || !this.lastState) return;
    const message: ToWebview = { type: "state", state: this.lastState };
    void this.panel.webview.postMessage(message);
  }
}

export function renderPanelHtml(scriptNonce: string, cspSource: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${cspSource} 'unsafe-inline'; script-src 'nonce-${scriptNonce}';" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Tridot</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; font: 13px/1.45 var(--vscode-font-family, system-ui); color: var(--vscode-foreground, #ccc);
         background: var(--vscode-editor-background, #1e1e1e); }
  header { display: flex; gap: 4px; padding: 8px 10px; border-bottom: 1px solid var(--vscode-panel-border, #333);
           position: sticky; top: 0; background: inherit; flex-wrap: wrap; }
  button { font: inherit; color: inherit; background: var(--vscode-button-secondaryBackground, #3a3d41);
           border: 1px solid transparent; border-radius: 4px; padding: 4px 10px; cursor: pointer; white-space: nowrap; }
  button:hover { background: var(--vscode-button-secondaryHoverBackground, #45494e); }
  button.primary { background: var(--vscode-button-background, #0e639c); color: var(--vscode-button-foreground, #fff); }
  button.tab[aria-selected="true"] { border-color: var(--vscode-focusBorder, #007acc); }
  main { padding: 12px; }
  section { display: none; } section.active { display: block; }
  .card { border: 1px solid var(--vscode-panel-border, #333); border-radius: 6px; padding: 10px 12px; margin-bottom: 10px; }
  .dots { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; row-gap: 6px; font-variant-numeric: tabular-nums; }
  .dot { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
  .dot .mark { width: 10px; height: 10px; border-radius: 50%; border: 1px solid currentColor; }
  .dot.pass .mark { background: #3fb950; border-color: #3fb950; }
  .dot.fail .mark { background: #f85149; border-color: #f85149; }
  .dot.stale .mark { background: #d29922; border-color: #d29922; }
  .dot.none .mark { background: transparent; }
  .muted { opacity: .65; }
  .row { display: flex; justify-content: space-between; gap: 12px; padding: 4px 0; flex-wrap: wrap; }
  .pill { font-size: 11px; padding: 1px 7px; border-radius: 999px; border: 1px solid currentColor; opacity: .85; }
  pre { white-space: pre-wrap; word-break: break-word; background: var(--vscode-textCodeBlock-background, #252526);
        border-radius: 6px; padding: 10px; font-family: var(--vscode-editor-font-family, monospace); max-height: 260px; overflow: auto; }
  textarea { width: 100%; min-height: 220px; font-family: var(--vscode-editor-font-family, monospace);
             background: var(--vscode-input-background, #2a2a2a); color: inherit; border: 1px solid var(--vscode-input-border, #444);
             border-radius: 4px; padding: 8px; box-sizing: border-box; }
  .actions { display: flex; gap: 8px; margin-top: 10px; flex-wrap: wrap; }
  .actions button { flex: 0 0 auto; max-width: 100%; }
  @media (max-width: 380px) {
    .actions { flex-direction: column; align-items: stretch; }
    .actions button { width: 100%; }
  }
  .empty { opacity: .7; font-style: italic; }
  h2 { font-size: 13px; text-transform: uppercase; letter-spacing: .06em; opacity: .7; margin: 14px 0 6px; }
  ul { padding-left: 18px; margin: 6px 0; } li { margin: 3px 0; }
</style>
</head>
<body>
<header id="tabs">
  <button class="tab" data-view="session">Session</button>
  <button class="tab" data-view="results">Results</button>
  <button class="tab" data-view="goals">Goals</button>
  <button class="tab" data-view="rules">Rules</button>
  <button class="tab" data-view="trail">Trail</button>
  <button class="tab" data-view="settings">Settings</button>
</header>
<main>
  <section id="session"></section>
  <section id="results"></section>
  <section id="goals"></section>
  <section id="rules"></section>
  <section id="trail"></section>
  <section id="settings"></section>
</main>
<script nonce="${scriptNonce}">
(function () {
  const vscode = acquireVsCodeApi();
  let state = null;

  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function send(message) { vscode.postMessage(message); }
  function cmd(command) { send({ type: "command", command: command }); }

  function dotLine(dots) {
    if (!dots) return '<span class="muted">No element selected</span>';
    const names = ["Correctness", "Context", "Goal"];
    return '<div class="dots">' + dots.map(function (d, i) {
      return '<span class="dot ' + esc(d.state) + '" title="' + esc(d.reason || "") + '">' +
        '<span class="mark"></span>' + names[i] + '</span>';
    }).join("") + '</div>';
  }

  function sessionView() {
    const s = state.session;
    if (!s) {
      return '<div class="card"><p class="empty">No session. Start one to let Tridot propose.</p>' +
        '<div class="actions"><button class="primary" data-cmd="startSession">Start session</button></div></div>';
    }
    const pct = s.budget ? Math.round((s.spent / s.budget) * 100) : 0;
    let html = '<div class="card"><div class="row"><strong>Session</strong><span class="pill">' +
      esc(s.presence) + '</span></div>' +
      '<div class="row"><span class="muted">Budget</span><span>' + s.spent + ' / ' + s.budget + ' steps</span></div>' +
      '<div class="row"><span class="muted">Accepted / rejected</span><span>' + s.accepted + ' / ' + s.rejected + '</span></div>' +
      '<div class="row"><span class="muted">Usage</span><span>' + pct + '%</span></div>' +
      '<div class="actions"><button data-cmd="propose" class="primary">Propose for this file</button>' +
      '<button data-cmd="closeSession">Close out</button></div></div>';
    if (state.blockedReason) html += '<div class="card"><strong>Not proposing</strong><p class="muted">' + esc(state.blockedReason) + '</p></div>';
    html += '<div class="card">' + dotLine(state.dots) + '<p class="muted">' + esc(state.activePath || "Open a file to attach dots.") + '</p></div>';

    const p = state.proposal;
    if (p) {
      html += '<h2>Ghost step</h2><div class="card"><div class="row"><strong>' + esc(p.elementPath) + '</strong>' +
        '<span class="pill">risk ' + esc(p.risk) + '</span></div>' + dotLine(p.dots) +
        '<p>' + esc(p.rationale) + '</p><pre>' + esc(p.files[0] ? p.files[0].next : "") + '</pre>' +
        '<div class="actions"><button class="primary" data-cmd="accept">Accept</button>' +
        '<button data-cmd="reject">Reject</button><button data-cmd="revert">Revert last</button></div></div>';
    }
    return html;
  }

  function resultsView() {
    const p = state.proposal;
    if (!p) return '<p class="empty">No proposal to show. Propose a change first.</p>';
    return '<div class="card"><strong>' + esc(p.elementPath) + '</strong>' +
      p.verifications.map(function (r) {
        return '<div class="row"><span>' + (r.pass ? "PASS" : "FAIL") + ' · ' + esc(r.kind) +
          '</span><span class="muted">' + esc(r.summary) + '</span></div>';
      }).join("") + '</div>';
  }

  function goalsView() {
    const rows = state.goals.length ? state.goals.map(function (g) {
      return '<li><strong>' + esc(g.text) + '</strong><br><span class="muted">witness: ' +
        esc(g.witness || "MISSING") + '</span></li>';
    }).join("") : '<li class="empty">No goals yet.</li>';
    return '<h2>Project goals</h2><ul>' + rows + '</ul>' +
      '<textarea id="goals-json">' + esc(JSON.stringify(state.goals, null, 2)) + '</textarea>' +
      '<div class="actions"><button class="primary" id="save-goals">Save goals</button></div>';
  }

  function rulesView() {
    const packs = state.rulePacks.map(function (p) {
      return '<li><strong>' + esc(p.name) + '</strong> <span class="muted">' + esc(p.scope.join(", ")) +
        ' · priority ' + p.priority + '</span><br><span class="muted">' + p.rules.length + ' rules</span></li>';
    }).join("");
    return '<h2>Rule packs</h2>' + (packs ? '<ul>' + packs + '</ul>' : '<p class="empty">No packs.</p>') +
      '<textarea id="rules-json">' + esc(JSON.stringify(state.rulePacks, null, 2)) + '</textarea>' +
      '<div class="actions"><button class="primary" id="save-rules">Save packs</button></div>';
  }

  function trailView() {
    if (!state.trail.length) return '<p class="empty">The trail is empty.</p>';
    return '<ul>' + state.trail.slice().reverse().map(function (t) {
      return '<li><span class="pill">' + esc(t.kind) + '</span> ' + esc(t.summary) +
        ' <span class="muted">' + esc(t.target) + '</span></li>';
    }).join("") + '</ul>';
  }

  function settingsView() {
    const provider = state.provider;
    const skillRows = Object.keys(state.skills).map(function (id) {
      return '<div class="row"><span>' + esc(id) + '</span><span class="muted">' + esc(state.skills[id]) + '</span></div>';
    }).join("");
    return '<h2>Provider</h2><div class="card">' +
      '<div class="row"><span class="muted">Endpoint</span><span>' + esc(provider.baseUrl) + '</span></div>' +
      '<div class="row"><span class="muted">Model</span><span>' + esc(provider.model) + '</span></div>' +
      '<div class="row"><span class="muted">Reachable</span><span>' + (provider.reachable ? "yes" : "no") + '</span></div>' +
      '<div class="row"><span class="muted">Streaming / tools</span><span>' +
      (provider.streaming ? "yes" : "no") + ' / ' + (provider.tools ? "yes" : "no") + '</span></div>' +
      (provider.notes.length ? '<ul>' + provider.notes.map(function (n) { return '<li>' + esc(n) + '</li>'; }).join("") + '</ul>' : "") +
      '<div class="actions"><button data-cmd="probe">Probe endpoint</button></div></div>' +
      '<h2>Skills</h2><div class="card">' + skillRows + '</div>';
  }

  function render() {
    if (!state) return;
    document.querySelectorAll(".tab").forEach(function (tab) {
      tab.setAttribute("aria-selected", String(tab.dataset.view === state.view));
    });
    document.querySelectorAll("section").forEach(function (section) {
      section.classList.toggle("active", section.id === state.view);
    });
    document.getElementById("session").innerHTML = sessionView();
    document.getElementById("results").innerHTML = resultsView();
    document.getElementById("goals").innerHTML = goalsView();
    document.getElementById("rules").innerHTML = rulesView();
    document.getElementById("trail").innerHTML = trailView();
    document.getElementById("settings").innerHTML = settingsView();

    const saveGoals = document.getElementById("save-goals");
    if (saveGoals) saveGoals.addEventListener("click", function () {
      try { send({ type: "saveGoals", goals: JSON.parse(document.getElementById("goals-json").value) }); }
      catch (err) { send({ type: "command", command: "refresh" }); }
    });
    const saveRules = document.getElementById("save-rules");
    if (saveRules) saveRules.addEventListener("click", function () {
      try { send({ type: "saveRules", packs: JSON.parse(document.getElementById("rules-json").value) }); }
      catch (err) { send({ type: "command", command: "refresh" }); }
    });
  }

  document.addEventListener("click", function (event) {
    const target = event.target.closest("[data-cmd]");
    if (target) { cmd(target.dataset.cmd); return; }
    const tab = event.target.closest(".tab");
    if (tab) { send({ type: "switchView", view: tab.dataset.view }); }
  });

  window.addEventListener("message", function (event) {
    const message = event.data;
    if (!message) return;
    if (message.type === "state") { state = message.state; render(); }
    if (message.type === "error") { console.error(message.message); }
  });

  send({ type: "ready" });
})();
</script>
</body>
</html>`;
}
