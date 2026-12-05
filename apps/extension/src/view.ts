import * as vscode from "vscode";
import { isFromWebview, type FromWebview, type PanelState, type ToWebview, type ViewName } from "./protocol.js";

function nonce(): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  for (let i = 0; i < 32; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

/**
 * Sidebar view. It lives in the Tridot activity-bar container, so it sits beside
 * the file tree in every window instead of floating over the editor.
 */
export class SessionViewProvider implements vscode.WebviewViewProvider {
  private view: vscode.WebviewView | null = null;
  private state: PanelState | null = null;
  private currentView: ViewName = "session";

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly onMessage: (message: FromWebview) => void,
  ) {}

  get resolved(): boolean {
    return this.view !== null;
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: [this.extensionUri] };
    const scriptNonce = nonce();
    view.webview.html = renderHtml(scriptNonce, view.webview.cspSource);
    view.webview.onDidReceiveMessage((raw: unknown) => {
      if (!isFromWebview(raw)) return;
      if (raw.type === "switchView") this.currentView = raw.view;
      if (raw.type === "ready") {
        this.post();
        return;
      }
      this.onMessage(raw);
    });
    view.onDidDispose?.(() => {
      this.view = null;
    });
    this.post();
  }

  update(state: PanelState): void {
    this.state = { ...state, view: this.currentView };
    this.post();
  }

  private post(): void {
    if (!this.view || !this.state) return;
    const message: ToWebview = { type: "state", state: this.state };
    void this.view.webview.postMessage(message);
  }
}

export function renderHtml(scriptNonce: string, cspSource: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${cspSource} 'unsafe-inline'; script-src 'nonce-${scriptNonce}';" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Tridot</title>
<style>
  :root {
    color-scheme: dark;
    --td-fg: var(--vscode-sideBar-foreground, var(--vscode-foreground, #d4d4d4));
    --td-bg: var(--vscode-sideBar-background, #1e1e1e);
    --td-border: var(--vscode-panel-border, #3c3c3c);
    --td-input-bg: var(--vscode-input-background, #2a2a2a);
    --td-input-border: var(--vscode-input-border, #444);
    --td-btn-bg: var(--vscode-button-secondaryBackground, #3a3d41);
    --td-btn-fg: var(--vscode-button-secondaryForeground, #e6e6e6);
    --td-btn-hover: var(--vscode-button-secondaryHoverBackground, #45494e);
    --td-accent: var(--vscode-button-background, #0e639c);
    --td-accent-fg: var(--vscode-button-foreground, #fff);
    --td-focus: var(--vscode-focusBorder, #007acc);
    --td-code-bg: var(--vscode-textCodeBlock-background, #252526);
  }
  /* Hosts that hand the webview unusable theme values get a plain readable palette. */
  html.td-plain {
    --td-fg: #e6e6e6; --td-bg: #1f1f1f; --td-border: #3c3c3c; --td-input-bg: #2b2b2b;
    --td-input-border: #4a4a4a; --td-btn-bg: #3a3d41; --td-btn-fg: #e6e6e6; --td-btn-hover: #4a4e53;
    --td-accent: #0e639c; --td-accent-fg: #ffffff; --td-focus: #007acc; --td-code-bg: #252526;
  }
  *, *::before, *::after { box-sizing: border-box; }
  html, body { max-width: 100%; overflow-x: hidden; }
  body { margin: 0; font: 12.5px/1.45 var(--vscode-font-family, system-ui); color: var(--td-fg);
         background: var(--td-bg); overflow-wrap: anywhere; }
  header { display: flex; gap: 4px; padding: 6px; border-bottom: 1px solid var(--td-border);
           flex-wrap: wrap; position: sticky; top: 0; background: var(--td-bg); z-index: 2; }
  header button.tab { flex: 1 1 auto; padding: 3px 8px; font-size: 11.5px; }
  button { font: inherit; color: var(--td-btn-fg); background: var(--td-btn-bg);
           border: 1px solid transparent; border-radius: 4px; padding: 4px 9px; cursor: pointer;
           white-space: nowrap; max-width: 100%; }
  button:hover { background: var(--td-btn-hover); }
  button.primary { background: var(--td-accent); color: var(--td-accent-fg); }
  button.small { padding: 2px 6px; font-size: 11px; }
  button.tab[aria-selected="true"] { border-color: var(--td-focus); }
  button[data-cmd="propose"] { white-space: normal; }
  main { padding: 8px; max-width: 100%; }
  section { display: none; } section.active { display: block; }
  .card { border: 1px solid var(--td-border); border-radius: 6px; padding: 9px 10px; margin-bottom: 10px; }
  .dots { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; row-gap: 6px; }
  .dot { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; }
  .dot .mark { width: 9px; height: 9px; border-radius: 50%; border: 1px solid currentColor; flex: 0 0 auto; }
  .dot.pass .mark { background: #3fb950; border-color: #3fb950; }
  .dot.fail .mark { background: #f85149; border-color: #f85149; }
  .dot.stale .mark { background: #d29922; border-color: #d29922; }
  .muted { opacity: .72; }
  .row { display: flex; justify-content: space-between; gap: 8px; padding: 3px 0; flex-wrap: wrap; }
  .pill { font-size: 11px; padding: 1px 7px; border-radius: 999px; border: 1px solid currentColor; opacity: .85; }
  pre { white-space: pre-wrap; word-break: break-word; background: var(--td-code-bg); color: var(--td-fg);
        border: 1px solid var(--td-border); border-radius: 6px; padding: 8px; max-width: 100%;
        font-family: var(--vscode-editor-font-family, monospace); max-height: 220px; overflow: auto; }
  textarea, input { width: 100%; max-width: 100%; font: inherit; color: var(--td-fg);
             background: var(--td-input-bg); border: 1px solid var(--td-input-border); border-radius: 4px; padding: 5px 7px; }
  textarea:focus, input:focus { outline: 1px solid var(--td-focus); outline-offset: 0; }
  textarea { min-height: 120px; font-family: var(--vscode-editor-font-family, monospace); }
  label { display: block; margin: 8px 0 3px; font-size: 11px; text-transform: uppercase; letter-spacing: .05em; opacity: .8; }
  .actions { display: flex; gap: 6px; margin-top: 9px; flex-wrap: wrap; }
  .actions button { flex: 1 1 auto; white-space: normal; text-align: center; }
  .goal { border: 1px solid var(--td-border); border-radius: 6px; padding: 8px; margin-bottom: 8px; }
  .goal.bad { border-color: #d29922; }
  .goal .actions { margin-top: 6px; }
  .goal .actions button { flex: 0 0 auto; }
  textarea.brief { min-height: 96px; font-family: var(--vscode-font-family, system-ui); }
  ul.steps, ul.changes, ul.history, ul.constraints { list-style: none; padding-left: 0; }
  ul.steps li { opacity: .9; margin: 3px 0; }
  .chg { border-left: 2px solid var(--td-border); padding-left: 7px; margin: 5px 0; }
  .chg.apply { border-color: #3fb950; }
  .chg.review { border-color: #d29922; }
  .chg.blocked { border-color: #f85149; }
  .warn-note { color: #e0b341; }
  details { margin-top: 6px; } summary { cursor: pointer; }
  button[disabled] { opacity: .5; cursor: default; }
  .empty { opacity: .75; font-style: italic; }
  h2 { font-size: 11px; text-transform: uppercase; letter-spacing: .07em; opacity: .8; margin: 14px 0 6px; }
  ul { padding-left: 16px; margin: 5px 0; } li { margin: 2px 0; }
  #toast { position: sticky; bottom: 0; margin: 0 8px 8px; padding: 6px 8px; border-radius: 4px; display: none;
           background: #063b49; color: #e6f4f8; }
  #toast.show { display: block; }
  #toast.warn { background: #352a05; color: #ffe9b0; }
  #toast.error { background: #5a1d1d; color: #ffd7d7; }
</style>
</head>
<body>
<header id="tabs">
  <button class="tab" data-view="session">Session</button>
  <button class="tab" data-view="goals">Goals</button>
  <button class="tab" data-view="rules">Rules</button>
  <button class="tab" data-view="trail">Trail</button>
  <button class="tab" data-view="settings">Settings</button>
</header>
<main>
  <section id="session"></section>
  <section id="goals"></section>
  <section id="rules"></section>
  <section id="trail"></section>
  <section id="settings"></section>
</main>
<div id="toast"></div>
<script nonce="${scriptNonce}">
(function () {
  const vscode = acquireVsCodeApi();
  // Some hosts hand the webview theme variables whose foreground and background
  // are the same colour. Detect that and use a fixed, readable palette instead.
  (function readablePalette() {
    function rgb(value) {
      const parts = String(value || "").match(/[\d.]+/g);
      return parts && parts.length >= 3 ? parts.slice(0, 3).map(Number) : null;
    }
    function luminance(c) { return (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255; }
    const style = getComputedStyle(document.documentElement);
    const fg = rgb(style.getPropertyValue("--td-fg"));
    const bg = rgb(style.getPropertyValue("--td-bg"));
    if (!fg || !bg || Math.abs(luminance(fg) - luminance(bg)) < 0.3) {
      document.documentElement.classList.add("td-plain");
    }
  })();
  let state = null;
  let view = "session";
  let goals = [];
  let goalsDirty = false;
  // The composer's text is kept here so a state push never eats a draft.
  let briefDraft = "";

  function field(key, label, value, type) {
    return '<label>' + esc(label) + '</label><input data-setting="' + key + '" type="' + (type || "text") +
      '" value="' + esc(value) + '" />';
  }

  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function send(message) { vscode.postMessage(message); }
  function cmd(command) { send({ type: "command", command: command }); }
  function toast(message, level) {
    const el = document.getElementById("toast");
    el.textContent = message;
    el.className = "show " + (level || "info");
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.className = ""; }, 4000);
  }

  function dotLine(dots) {
    if (!dots) return '<span class="muted">Open a file to see its dots.</span>';
    const names = ["Correctness", "Context", "Goal"];
    return '<div class="dots">' + dots.map(function (d, i) {
      return '<span class="dot ' + esc(d.state) + '" title="' + esc(d.reason || "") + '">' +
        '<span class="mark"></span>' + names[i] + '</span>';
    }).join("") + '</div>';
  }

  function changeList(items) {
    if (!items.length) return "";
    const shown = items.slice(0, 12);
    const html = shown.map(function (c) {
      return '<li class="chg ' + esc(c.status) + '"><span class="pill">' + esc(c.section) + '</span> ' + esc(c.text) +
        (c.reason ? '<div class="muted">' + esc(c.reason) + '</div>' : '') + '</li>';
    }).join("");
    const rest = items.length > shown.length
      ? '<li class="muted">and ' + (items.length - shown.length) + ' more</li>'
      : "";
    return '<ul class="changes">' + html + rest + '</ul>';
  }

  function briefCard() {
    const b = state.brief;
    if (!b) return "";
    const pinned = b.constraints.filter(function (c) { return c.pinned; });
    const custom = b.constraints.filter(function (c) { return !c.pinned; });
    let html = '<div class="card"><div class="row"><strong>' + esc(b.title) + '</strong>' +
      '<span class="pill">revision ' + b.revision + '</span></div>';
    if (b.summary) html += '<p>' + esc(b.summary) + '</p>';
    html += '<div class="row"><span class="muted">Goals</span><span>' + b.goals + '</span></div>' +
      '<div class="row"><span class="muted">Session rules</span><span>' + b.rules + '</span></div>' +
      '<div class="row"><span class="muted">Scope</span><span>' + esc(b.scope.join(", ")) + '</span></div>' +
      (b.checks.correctness ? '<div class="row"><span class="muted">Checks</span><span>' + esc(b.checks.correctness) + '</span></div>' : "") +
      (b.checks.witness ? '<div class="row"><span class="muted">Witness</span><span>' + esc(b.checks.witness) + '</span></div>' : "");
    html += '<details><summary class="muted">' + pinned.length + ' pinned Tridot rules · ' +
      custom.length + ' of yours</summary><ul class="constraints">';
    html += pinned.map(function (c) {
      return '<li><span class="pill">pinned</span> ' + esc(c.text) + '</li>';
    }).join("");
    html += custom.map(function (c) {
      return '<li><span class="pill">' + esc(c.kind) + '</span> ' + esc(c.text) + '</li>';
    }).join("");
    html += '</ul></details>';
    html += '<div class="row"><span class="muted">Updated</span><span>' +
      esc(new Date(b.updatedAt).toLocaleString()) + '</span></div>';
    html += '<div class="actions"><button id="undo-brief"' + (b.canUndo ? "" : " disabled") +
      '>Undo last change</button></div>';
    if (b.history.length) {
      html += '<details><summary class="muted">Story · ' + b.history.length + ' revision(s)</summary>' +
        '<ul class="history">' + b.history.map(function (h) {
          return '<li><span class="pill">r' + h.revision + '</span> ' + esc(h.summary) +
            ' <span class="muted">' + esc(new Date(h.at).toLocaleDateString()) + '</span></li>';
        }).join("") + '</ul></details>';
    }
    return html + '</div>';
  }

  function briefPlanCard() {
    const p = state.briefPlan;
    if (!p) return "";
    const apply = p.changes.filter(function (c) { return c.status === "apply"; });
    const review = p.changes.filter(function (c) { return c.status === "review"; });
    const blocked = p.changes.filter(function (c) { return c.status === "blocked"; });
    const source = p.source === "model" ? "read by the model"
      : p.source === "offline" ? "read offline" : "offline reading (model unavailable)";
    let html = '<div class="card plan"><div class="row"><strong>' +
      (p.mode === "create" ? "New session from your words" : "Session update from your words") +
      '</strong><span class="pill">' + esc(source) + '</span></div>' +
      '<ul class="steps">' + p.steps.map(function (s) {
        return '<li><strong>' + esc(s.name) + '</strong> <span class="muted">' + esc(s.detail) + '</span></li>';
      }).join("") + '</ul>';
    if (apply.length) html += '<h2>Will be applied</h2>' + changeList(apply);
    else html += '<p class="muted">Nothing new to apply.</p>';
    if (review.length) {
      html += '<h2>Kept for your yes</h2><p class="muted">These change what the session already agreed to. ' +
        'They stay as written unless you apply them.</p>' + changeList(review);
    }
    if (blocked.length) html += '<h2>Blocked</h2>' + changeList(blocked);
    p.notes.forEach(function (note) { html += '<p class="warn-note">' + esc(note) + '</p>'; });
    html += '<div class="actions"><button class="primary" id="apply-brief">' +
      (p.mode === "create" ? "Apply and start session" : "Apply") + '</button>';
    if (review.length) html += '<button id="apply-brief-review">Apply + ' + review.length + ' review</button>';
    html += '<button id="discard-brief">Discard</button></div></div>';
    return html;
  }

  function briefComposer() {
    const b = state.brief;
    const label = b ? "Update the session in your own words" : "Describe the project; Tridot builds the session";
    const placeholder = b
      ? "e.g. add a rule: never log access tokens; the export lives under src/export/"
      : "e.g. We are building a checkout for a storefront. A guest can pay with a saved card " +
        "(witness: POST /checkout returns 201). Never log card numbers. Run pnpm test.";
    return '<h2>Session skill</h2><div class="card">' +
      '<p class="muted">Goals, rules, checks and scope come out of what you write. Nothing changes until you apply.</p>' +
      '<label>' + esc(label) + '</label>' +
      '<textarea id="brief-input" class="brief" placeholder="' + esc(placeholder) + '">' + esc(briefDraft) + '</textarea>' +
      '<div class="actions"><button class="primary" id="compose-brief"' + (state.briefBusy ? " disabled" : "") + '>' +
      (state.briefBusy ? "Reading…" : b ? "Read and preview" : "Compose session") + '</button></div>' +
      '<p class="muted">Ctrl+Enter sends it. Rules already in force are kept; changing or removing one waits for your yes.</p>' +
      '</div>';
  }

  function sessionView() {
    const s = state.session;
    const profile = state.profile;
    let html = "";
    if (profile) {
      html += '<div class="card"><div class="row"><strong>Project</strong><span class="pill">auto</span></div>' +
        '<div class="row"><span class="muted">Detected</span><span>' + esc(profile.name) + '</span></div>' +
        (profile.correctnessCommand ? '<div class="row"><span class="muted">Checks</span><span>' + esc(profile.correctnessCommand) + '</span></div>' : "") +
        (profile.witnessCommand ? '<div class="row"><span class="muted">Witness</span><span>' + esc(profile.witnessCommand) + '</span></div>' : "") +
        '<div class="actions"><button data-cmd="showSettings">Adjust in Settings</button></div></div>';
    }
    html += briefCard();
    html += briefPlanCard();
    if (!state.briefPlan) html += briefComposer();
    if (!s) {
      html += '<div class="card"><p class="empty">' +
        (state.brief ? "The brief is ready. Start the session and Tridot works from it." : "No session. Start one to let Tridot propose.") +
        '</p><div class="actions"><button class="primary" data-cmd="startSession">Start session</button></div></div>' +
        '<div class="card">' + dotLine(state.dots) + '<p class="muted">' + esc(state.activePath || "No file selected") + '</p></div>';
      return html;
    }
    html += '<div class="card"><div class="row"><strong>Session</strong><span class="pill">' +
      esc(s.presence) + '</span></div>' +
      '<div class="row"><span class="muted">Budget</span><span>' + (s.budget > 0 ? s.spent + ' / ' + s.budget : s.spent + ' · unlimited') + '</span></div>' +
      '<div class="row"><span class="muted">Accepted / rejected</span><span>' + s.accepted + ' / ' + s.rejected + '</span></div>' +
      '<div class="actions"><button class="primary" data-cmd="propose">Propose for this file</button>' +
      '<button data-cmd="closeSession">Close out</button></div></div>';
    if (state.blockedReason) html += '<div class="card"><strong>Not proposing</strong><p class="muted">' + esc(state.blockedReason) + '</p></div>';
    html += '<div class="card">' + dotLine(state.dots) + '<p class="muted">' + esc(state.activePath || "No file selected") + '</p></div>';

    const p = state.proposal;
    if (p) {
      html += '<h2>Ghost step</h2><div class="card"><div class="row"><strong>' + esc(p.elementPath) + '</strong>' +
        '<span class="pill">risk ' + esc(p.risk) + '</span></div>' + dotLine(p.dots) +
        '<p>' + esc(p.rationale) + '</p><pre>' + esc(p.files[0] ? p.files[0].next : "") + '</pre>' +
        '<div class="actions"><button class="primary" data-cmd="accept">Accept</button>' +
        '<button data-cmd="reject">Reject</button><button data-cmd="revert">Revert last</button></div>';
      if (p.verifications.length) {
        html += '<h2>Checks</h2>' + p.verifications.map(function (r) {
          return '<div class="row"><span>' + (r.pass ? "PASS" : "FAIL") + ' · ' + esc(r.kind) +
            '</span></div><p class="muted">' + esc(r.summary) + '</p>';
        }).join("");
      }
      html += '</div>';
    }
    return html;
  }

  function goalsView() {
    let html = '<h2>Project goals</h2>' +
      '<p class="muted">Each goal needs a witness: the concrete example that proves it.</p>';
    if (!goals.length) html += '<p class="empty">No goals yet. Add one below.</p>';
    goals.forEach(function (goal, index) {
      const bad = !goal.witness || !goal.witness.trim();
      html += '<div class="goal' + (bad ? " bad" : "") + '" data-index="' + index + '">' +
        '<label>Goal ' + (index + 1) + '</label>' +
        '<input data-field="text" value="' + esc(goal.text) + '" placeholder="e.g. Guests can check out" />' +
        '<label>Witness example</label>' +
        '<input data-field="witness" value="' + esc(goal.witness) + '" placeholder="e.g. guest buys one item" />' +
        '<div class="actions"><button class="small" data-remove="' + index + '">Remove</button></div>' +
        (bad ? '<p class="muted">No witness: the Goal dot stays unproven.</p>' : '') +
        '</div>';
    });
    html += '<div class="actions"><button id="add-goal">Add goal</button>' +
      '<button class="primary" id="save-goals">Save goals</button></div>';
    return html;
  }

  function rulesView() {
    const packs = state.rulePacks.map(function (p) {
      return '<li><strong>' + esc(p.name) + '</strong> <span class="muted">' + esc(p.scope.join(", ")) +
        ' · priority ' + p.priority + '</span></li>';
    }).join("");
    return '<h2>Rule packs</h2>' + (packs ? '<ul>' + packs + '</ul>' : '<p class="empty">No packs.</p>') +
      '<p class="muted">JSON: id, name, scope globs, priority, rules.</p>' +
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
    const s = state.settings;
    // Provider and check commands live in one place: the full Settings page
    // (data-cmd="showSettings"). The sidebar stays a status surface.
    const provider = state.provider;
    return '<h2>Connection</h2><div class="card">' +
      '<div class="row"><span class="muted">Endpoint</span><span>' + esc(provider.baseUrl || s.baseUrl || "Not set") + '</span></div>' +
      '<div class="row"><span class="muted">Model</span><span>' + esc(s.model || "Not set") + '</span></div>' +
      '<div class="row"><span class="muted">Status</span><span>' + (provider.reachable ? "Connected" : "Not verified") + '</span></div>' +
      '<div class="actions"><button data-cmd="showSettings">Open Settings</button></div></div>' +
      '<h2>Session</h2><div class="card">' +
      field("budget", "Ghost steps per session (0 = unlimited)", s.budget, "number") +
      field("decayMinutes", "Dot decay (minutes)", s.decayMinutes, "number") +
      field("idleSeconds", "Resting after (seconds)", s.idleSeconds, "number") +
      '</div>' +
      '<div class="actions"><button class="primary" id="save-settings">Save settings</button></div>' +
      '<h2>Skills</h2><div class="card">' + Object.keys(state.skills).map(function (id) {
        return '<div class="row"><span>' + esc(id) + '</span><span class="muted">' + esc(state.skills[id]) + '</span></div>';
      }).join("") + '</div>';
  }

  function render(force) {
    if (!state) return;
    document.querySelectorAll(".tab").forEach(function (tab) {
      tab.setAttribute("aria-selected", String(tab.dataset.view === view));
    });
    document.querySelectorAll("section").forEach(function (section) {
      section.classList.toggle("active", section.id === view);
    });
    paint("session", sessionView(), force);
    paint("goals", goalsView(), force);
    paint("rules", rulesView(), force);
    paint("trail", trailView(), force);
    paint("settings", settingsView(), force);
  }

  // The host pushes state on every editor change and every tick. Rewriting a
  // section the user is typing in wipes the caret and drops the row they just
  // added, so hold the edit and repaint when focus leaves.
  function paint(id, html, force) {
    const el = document.getElementById(id);
    if (!el || el.innerHTML === html) return;
    if (!force && el.contains(document.activeElement)) {
      el.dataset.stale = "1";
      return;
    }
    el.innerHTML = html;
    delete el.dataset.stale;
  }

  function repaintIfStale(event) {
    const section = event.target && event.target.closest ? event.target.closest("section") : null;
    if (section && section.dataset.stale) setTimeout(function () { render(); }, 0);
  }

  let goalTimer = null;
  function scheduleGoalSave() {
    if (goalTimer) clearTimeout(goalTimer);
    goalTimer = setTimeout(function () {
      send({ type: "saveGoals", goals: validGoals() });
    }, 700);
  }

  function validGoals() {
    return goals
      .filter(function (g) { return g.text && g.text.trim(); })
      .map(function (g, i) { return { id: g.id || "g" + (i + 1), text: g.text.trim(), witness: (g.witness || "").trim() }; });
  }

  // Delegated once: re-adding listeners on every repaint used to double-fire
  // "Add goal" and register the same handler several times.
  document.addEventListener("input", function (event) {
    const input = event.target;
    if (input && input.id === "brief-input") {
      briefDraft = input.value;
      return;
    }
    if (!input || !input.dataset || !input.dataset.field) return;
    const row = input.closest(".goal");
    if (!row) return;
    const index = Number(row.dataset.index);
    if (!goals[index]) return;
    goals[index][input.dataset.field] = input.value;
    goalsDirty = true;
    const bad = !goals[index].witness || !goals[index].witness.trim();
    row.classList.toggle("bad", bad);
    scheduleGoalSave();
  });

  document.addEventListener("focusout", repaintIfStale);

  document.addEventListener("keydown", function (event) {
    if (!event.target || event.target.id !== "brief-input") return;
    if (!(event.ctrlKey || event.metaKey) || event.key !== "Enter") return;
    event.preventDefault();
    const text = event.target.value;
    if (!text.trim()) return;
    briefDraft = text;
    send({ type: "composeBrief", description: text, mode: state && state.brief ? "update" : "create" });
  });

  document.addEventListener("click", function (event) {
    const tab = event.target.closest(".tab");
    if (tab) { view = tab.dataset.view; send({ type: "switchView", view: view }); render(true); return; }
    const remove = event.target.closest("[data-remove]");
    if (remove) {
      goals.splice(Number(remove.dataset.remove), 1);
      goalsDirty = true;
      send({ type: "saveGoals", goals: validGoals() });
      render(true);
      return;
    }
    if (event.target.closest("#add-goal")) {
      goals.push({ id: "g" + Date.now(), text: "", witness: "" });
      goalsDirty = true;
      render(true);
      const inputs = document.querySelectorAll("#goals .goal:last-of-type input[data-field]");
      if (inputs.length) inputs[0].focus();
      return;
    }
    if (event.target.closest("#save-goals")) {
      goalsDirty = false;
      send({ type: "saveGoals", goals: validGoals() });
      toast("Goals saved.");
      return;
    }
    if (event.target.closest("#save-settings")) {
      const draft = {};
      document.querySelectorAll("#settings [data-setting]").forEach(function (input) {
        draft[input.dataset.setting] = input.type === "number" ? Number(input.value) : input.value;
      });
      send({ type: "saveSettings", settings: draft });
      toast("Settings saved.");
      return;
    }
    if (event.target.closest("#save-rules")) {
      try {
        send({ type: "saveRules", packs: JSON.parse(document.getElementById("rules-json").value) });
        toast("Rule packs saved.");
      } catch (err) {
        toast("Rule packs are not valid JSON: " + err.message, "error");
      }
      return;
    }
    if (event.target.closest("#compose-brief")) {
      const input = document.getElementById("brief-input");
      const text = input ? input.value : briefDraft;
      briefDraft = text;
      if (text.trim()) send({ type: "composeBrief", description: text, mode: state && state.brief ? "update" : "create" });
      else toast("Write a sentence or two first.", "warn");
      return;
    }
    if (event.target.closest("#apply-brief")) {
      send({ type: "applyBrief", includeReview: false });
      briefDraft = "";
      return;
    }
    if (event.target.closest("#apply-brief-review")) {
      send({ type: "applyBrief", includeReview: true });
      briefDraft = "";
      return;
    }
    if (event.target.closest("#discard-brief")) {
      send({ type: "discardBrief" });
      return;
    }
    if (event.target.closest("#undo-brief")) {
      send({ type: "undoBrief" });
      return;
    }
    const action = event.target.closest("[data-cmd]");
    if (action) cmd(action.dataset.cmd);
  });

  window.addEventListener("message", function (event) {
    const message = event.data;
    if (!message) return;
    if (message.type === "state") {
      state = message.state;
      if (message.state.view && message.state.view !== view) view = message.state.view;
      if (!goalsDirty) goals = (state.goals || []).slice();
      render();
    }
    if (message.type === "toast") toast(message.message, message.level);
  });

  send({ type: "ready" });
})();
</script>
</body>
</html>`;
}
