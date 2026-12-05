import * as vscode from "vscode";
import { SKILLS, SKILL_LEVEL_ORDER, type SkillLevel } from "@tridot/core";
import {
  isFromWebview,
  type FromWebview,
  type PanelState,
  type ToWebview,
} from "./protocol.js";

function nonce(): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  for (let i = 0; i < 32; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
  return out;
}

/**
 * The full-page settings editor. It is a webview panel in the editor area, not
 * a sidebar tab, so provider, model, check and skill settings have room to be
 * read and edited the way an extension settings page normally is.
 */
export class SettingsPage {
  private panel: vscode.WebviewPanel | null = null;
  private state: PanelState | null = null;
  private readonly disposeListeners: Array<() => void> = [];

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly onMessage: (message: FromWebview) => void | Promise<void>,
  ) {}

  onDidDispose(listener: () => void): void {
    this.disposeListeners.push(listener);
  }

  show(): void {
    if (this.panel) {
      this.panel.reveal(vscode.ViewColumn.Active);
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      "tridot.settingsPage",
      "Tridot Settings",
      vscode.ViewColumn.Active,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [this.extensionUri],
      },
    );
    this.panel = panel;
    panel.webview.html = renderSettingsPage(nonce(), panel.webview.cspSource, this.state ?? null);
    panel.webview.onDidReceiveMessage((raw: unknown) => {
      if (!isFromWebview(raw)) return;
      if (raw.type === "ready") {
        this.update(this.state as PanelState);
        return;
      }
      void this.onMessage(raw);
    });
    panel.onDidDispose(() => {
      this.panel = null;
      for (const listener of this.disposeListeners) listener();
    });
  }

  update(state: PanelState): void {
    this.state = state;
    if (!this.panel) return;
    const message: ToWebview = { type: "state", state };
    void this.panel.webview.postMessage(message);
  }

  toast(message: string, level: "info" | "warn" | "error" = "info"): void {
    if (!this.panel) return;
    void this.panel.webview.postMessage({ type: "toast", message, level } satisfies ToWebview);
  }

  dispose(): void {
    this.panel?.dispose();
    this.panel = null;
  }
}

const LEVELS: SkillLevel[] = ["observe", "suggest", "apply"];

export function renderSettingsPage(scriptNonce: string, cspSource: string, state: PanelState | null): string {
  const skillRows = SKILLS.map((skill) => {
    const current = state?.skills[skill.id] ?? "observe";
    const next = LEVELS[Math.min(LEVELS.indexOf(current) + 1, LEVELS.length - 1)];
    const canRaise = SKILL_LEVEL_ORDER[current] < SKILL_LEVEL_ORDER.apply;
    return `<li class="skill" data-skill="${skill.id}">
      <div class="skill-head">
        <span class="skill-id">${skill.id}</span>
        <span class="skill-name">${escapeHtml(skill.name)}</span>
        <span class="level level-${current}">${current}</span>
      </div>
      <p class="hint">${escapeHtml(skill.description)}</p>
      ${canRaise ? `<button class="secondary raise" data-skill="${skill.id}" data-level="${next}">Raise to ${next}</button>` : `<span class="hint">Fully enabled</span>`}
    </li>`;
  }).join("");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${cspSource} 'unsafe-inline'; script-src 'nonce-${scriptNonce}';" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Tridot Settings</title>
<style>
  :root {
    color-scheme: dark;
    --td-fg: var(--vscode-foreground, #d4d4d4);
    --td-bg: var(--vscode-editor-background, #1e1e1e);
    --td-panel: var(--vscode-sideBar-background, #252526);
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
    --td-desc: var(--vscode-descriptionForeground, #9d9d9d);
    --td-ok: #3fb950; --td-warn: #d29922; --td-bad: #f85149;
  }
  html.td-plain {
    --td-fg: #e6e6e6; --td-bg: #1f1f1f; --td-panel: #252526; --td-border: #3c3c3c;
    --td-input-bg: #2b2b2b; --td-input-border: #4a4a4a; --td-btn-bg: #3a3d41; --td-btn-fg: #e6e6e6;
    --td-btn-hover: #4a4e53; --td-accent: #0e639c; --td-accent-fg: #fff; --td-focus: #007acc;
    --td-code-bg: #252526; --td-desc: #a6a6a6;
  }
  *, *::before, *::after { box-sizing: border-box; }
  html, body { max-width: 100%; overflow-x: hidden; }
  body { margin: 0; font: 13px/1.5 var(--vscode-font-family, system-ui); color: var(--td-fg); background: var(--td-bg); overflow-wrap: anywhere; }
  .page { display: grid; grid-template-columns: 200px minmax(0, 1fr); min-height: 100vh; }
  nav { background: var(--td-panel); border-right: 1px solid var(--td-border); padding: 16px 10px; position: sticky; top: 0; align-self: start; height: 100vh; overflow-y: auto; }
  nav .brand { font-weight: 600; font-size: 13.5px; padding: 0 8px 12px; display: flex; align-items: center; gap: 8px; }
  nav .brand .mark { color: var(--td-ok); letter-spacing: 2px; }
  nav button.nav-item { display: block; width: 100%; text-align: left; background: none; border: 1px solid transparent; color: var(--td-fg); padding: 7px 9px; border-radius: 5px; font: inherit; cursor: pointer; }
  nav button.nav-item:hover { background: var(--td-btn-bg); }
  nav button.nav-item[aria-current="page"] { background: var(--td-btn-bg); border-color: var(--td-border); font-weight: 600; }
  main { padding: 22px 26px 90px; max-width: 820px; }
  h1 { font-size: 18px; margin: 0 0 4px; }
  h2 { font-size: 14px; margin: 26px 0 10px; }
  section[hidden] { display: none; }
  .lede { color: var(--td-desc); margin: 0 0 18px; }
  label { display: block; font-weight: 600; margin: 14px 0 5px; }
  .hint { color: var(--td-desc); font-size: 12px; margin: 4px 0 0; }
  input[type="text"], input[type="password"], input[type="number"], select, textarea {
    width: 100%; max-width: 100%; background: var(--td-input-bg); color: var(--td-fg);
    border: 1px solid var(--td-input-border); border-radius: 4px; padding: 6px 8px; font: inherit;
  }
  textarea { min-height: 90px; font-family: var(--vscode-editor-font-family, monospace); font-size: 12px; resize: vertical; }
  input:focus-visible, select:focus-visible, textarea:focus-visible, button:focus-visible { outline: 1px solid var(--td-focus); outline-offset: 1px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 0 16px; }
  .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 12px; }
  button { font: inherit; border: 1px solid var(--td-border); background: var(--td-btn-bg); color: var(--td-btn-fg); padding: 6px 12px; border-radius: 4px; cursor: pointer; }
  button:hover { background: var(--td-btn-hover); }
  button.primary { background: var(--td-accent); color: var(--td-accent-fg); border-color: transparent; }
  button:disabled { opacity: 0.5; cursor: default; }
  .switch { display: inline-flex; align-items: center; gap: 8px; font-weight: 400; }
  .switch input { width: auto; }
  .card { border: 1px solid var(--td-border); border-radius: 6px; padding: 12px 14px; margin-top: 12px; background: var(--td-panel); }
  .status { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; }
  .status .led { width: 8px; height: 8px; border-radius: 50%; background: var(--td-desc); }
  .status.ok .led { background: var(--td-ok); }
  .status.bad .led { background: var(--td-bad); }
  ul.skills { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 10px; }
  li.skill { border: 1px solid var(--td-border); border-radius: 6px; padding: 10px 12px; background: var(--td-panel); }
  .skill-head { display: flex; flex-wrap: wrap; gap: 6px; align-items: baseline; }
  .skill-id { font-size: 11px; color: var(--td-desc); }
  .skill-name { font-weight: 600; flex: 1 1 120px; }
  .level { font-size: 11px; padding: 1px 6px; border-radius: 999px; border: 1px solid var(--td-border); }
  .level-observe { color: var(--td-desc); }
  .level-suggest { color: var(--td-warn); }
  .level-apply { color: var(--td-ok); }
  .skill button { margin-top: 8px; }
  .dot { display: inline-flex; align-items: center; gap: 5px; }
  .dot .mark { width: 9px; height: 9px; border-radius: 50%; border: 1px solid var(--td-border); }
  .dot.pass .mark { background: var(--td-ok); border-color: var(--td-ok); }
  .bar { height: 6px; border-radius: 3px; background: var(--td-code-bg); overflow: hidden; margin-top: 6px; }
  .bar > i { display: block; height: 100%; background: var(--td-accent); }
  footer.bar-fixed { position: fixed; left: 200px; right: 0; bottom: 0; padding: 10px 26px; border-top: 1px solid var(--td-border); background: var(--td-bg); display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
  #save-status { color: var(--td-desc); font-size: 12px; }
  #toast { position: fixed; right: 16px; bottom: 64px; max-width: min(360px, calc(100vw - 32px)); background: var(--td-panel); color: var(--td-fg); border: 1px solid var(--td-border); border-left: 3px solid var(--td-ok); border-radius: 4px; padding: 8px 12px; opacity: 0; transform: translateY(6px); transition: opacity .15s, transform .15s; pointer-events: none; }
  #toast.show { opacity: 1; transform: none; }
  #toast.warn { border-left-color: var(--td-warn); }
  #toast.error { border-left-color: var(--td-bad); }
  @media (max-width: 720px) {
    .page { grid-template-columns: 1fr; }
    nav { position: static; height: auto; border-right: none; border-bottom: 1px solid var(--td-border); display: flex; flex-wrap: wrap; gap: 4px; padding: 10px; }
    nav .brand { width: 100%; padding-bottom: 6px; }
    nav button.nav-item { width: auto; }
    main { padding: 16px 14px 96px; }
    footer.bar-fixed { left: 0; padding: 10px 14px; }
    footer.bar-fixed button { flex: 1 1 auto; }
  }
</style>
</head>
<body>
<div class="page">
  <nav aria-label="Settings sections">
    <div class="brand"><span class="mark">⋯</span> Tridot</div>
    <button class="nav-item" data-section="provider" aria-current="page">Provider</button>
    <button class="nav-item" data-section="models">Models</button>
    <button class="nav-item" data-section="session">Session &amp; dots</button>
    <button class="nav-item" data-section="checks">Checks</button>
    <button class="nav-item" data-section="skills">Skills</button>
    <button class="nav-item" data-section="rules">Rule packs</button>
    <button class="nav-item" data-section="about">About</button>
  </nav>
  <main>
    <h1>Settings</h1>
    <p class="lede">Everything the agent may do, which model it asks, and what counts as done. Saved to this workspace's <code>.vscode/settings.json</code>.</p>

    <section data-section="provider">
      <h2>Provider</h2>
      <p class="hint">Any OpenAI-compatible endpoint: OpenAI, Azure gateways, Ollama, vLLM, LiteLLM or a corporate proxy.</p>
      <label for="baseUrl">Base URL</label>
      <input id="baseUrl" data-setting="baseUrl" type="text" placeholder="https://api.openai.com/v1" />
      <label for="model">Model</label>
      <input id="model" data-setting="model" type="text" placeholder="gpt-4o-mini" />
      <label for="extraHeaders">Extra headers (JSON object)</label>
      <textarea id="extraHeaders" data-setting="extraHeaders" spellcheck="false" placeholder='{ "x-api-version": "2024-08-01" }'></textarea>
      <label for="apiKey">API key</label>
      <input id="apiKey" type="password" autocomplete="off" placeholder="Stored in SecretStorage, never in settings.json" />
      <div class="row">
        <button id="save-key">Save key</button>
        <button id="probe" class="secondary">Test connection</button>
        <span id="provider-status" class="status"><span class="led"></span><span></span></span>
      </div>
    </section>

    <section data-section="models" hidden>
      <h2>Models by task</h2>
      <p class="hint">Tridot routes by task: quick lookups go to the fast model, proposals to the balanced one, and hard repairs to the deep one.</p>
      <div class="grid">
        <div><label for="tier-fast">Fast</label><input id="tier-fast" data-setting="tierFast" type="text" /></div>
        <div><label for="tier-balanced">Balanced</label><input id="tier-balanced" data-setting="tierBalanced" type="text" /></div>
        <div><label for="tier-deep">Deep</label><input id="tier-deep" data-setting="tierDeep" type="text" /></div>
      </div>
    </section>

    <section data-section="session" hidden>
      <h2>Session &amp; dots</h2>
      <label for="budget">Ghost-step budget per session</label>
      <input id="budget" data-setting="budget" type="number" min="1" max="50" />
      <div class="bar" aria-hidden="true"><i id="budget-bar"></i></div>
      <p class="hint" id="budget-note">No session running.</p>
      <label for="decayMinutes">Evidence goes stale after (minutes)</label>
      <input id="decayMinutes" data-setting="decayMinutes" type="number" min="1" max="1440" />
      <label class="switch"><input id="autoOpen" data-setting="autoOpen" type="checkbox" /> Open the Tridot panel when a window starts</label>
      <p class="hint">Presence gate: after this much idle time the dots stop claiming you are driving. Idle window is set under Checks.</p>
    </section>

    <section data-section="checks" hidden>
      <h2>Checks</h2>
      <label for="correctnessCommand">Correctness command (dot 1)</label>
      <input id="correctnessCommand" data-setting="correctnessCommand" type="text" placeholder="pnpm test" />
      <label for="witnessCommand">Witness command (dot 2)</label>
      <input id="witnessCommand" data-setting="witnessCommand" type="text" placeholder="pnpm build" />
      <label for="idleSeconds">Idle before "not driving" (seconds)</label>
      <input id="idleSeconds" data-setting="idleSeconds" type="number" min="5" max="3600" />
      <label for="contextChars">Context budget (characters)</label>
      <input id="contextChars" data-setting="contextChars" type="number" min="1000" max="200000" step="1000" />
    </section>

    <section data-section="skills" hidden>
      <h2>Skills</h2>
      <p class="hint">Raise a skill only when you are ready for the agent to use it. Each level costs more ghost steps.</p>
      <ul class="skills">${skillRows}</ul>
    </section>

    <section data-section="rules" hidden>
      <h2>Rule packs</h2>
      <p class="hint">Rules are checked before a proposal is offered. Invalid JSON is never saved.</p>
      <textarea id="rules" spellcheck="false" aria-label="Rule packs JSON"></textarea>
      <div class="row"><button id="save-rules">Save rule packs</button><span class="hint" id="rules-note"></span></div>
    </section>

    <section data-section="about" hidden>
      <h2>About Tridot</h2>
      <div class="card">
        <p style="margin:0 0 8px"><strong>Three dots, evidence only.</strong> A dot goes green when a cited check passed — never because the model said so.</p>
        <div class="row" style="margin-top:4px">
          <span class="dot pass"><span class="mark"></span> Correctness</span>
          <span class="dot"><span class="mark"></span> Context</span>
          <span class="dot"><span class="mark"></span> Goal</span>
        </div>
      </div>
      <div class="card">
        <p style="margin:0 0 6px"><strong>Provider</strong></p>
        <div id="about-provider" class="hint">Not probed yet.</div>
      </div>
      <p class="hint">Panel, commands and this page all read the same workspace settings; there is nothing stored anywhere else except the API key (SecretStorage) and <code>.tridot/state.json</code>.</p>
    </section>
  </main>
</div>
<footer class="bar-fixed">
  <button id="save" class="primary">Save settings</button>
  <button id="open-panel">Open panel</button>
  <span id="save-status" role="status" aria-live="polite">All changes saved</span>
</footer>
<div id="toast" role="status" aria-live="polite"></div>
<script nonce="${scriptNonce}">
(function () {
  var vscode = acquireVsCodeApi();
  var state = null;
  var section = "provider";
  var draft = null;
  var rulesDirty = false;
  var toastTimer = null;

  function $(id) { return document.getElementById(id); }
  function post(message) { vscode.postMessage(message); }
  function toast(message, level) {
    var el = $("toast");
    el.textContent = message;
    el.className = "show " + (level || "info");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.className = ""; }, 2600);
  }
  function fail(message) { toast(message, "error"); $("save-status").textContent = "Not saved"; }

  // Hosts sometimes hand the webview unusable theme colours; fall back to a readable palette.
  function readablePalette() {
    function rgb(value) {
      var m = /^#([0-9a-f]{6})$/i.exec((value || "").trim());
      if (!m) return null;
      var n = parseInt(m[1], 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    function luminance(c) {
      return c.map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); })
        .reduce(function (acc, v, i) { return acc + v * [0.2126, 0.7152, 0.0722][i]; }, 0);
    }
    var style = getComputedStyle(document.documentElement);
    var fg = rgb(style.getPropertyValue("--td-fg"));
    var bg = rgb(style.getPropertyValue("--td-bg"));
    if (!fg || !bg || Math.abs(luminance(fg) - luminance(bg)) < 0.3) {
      document.documentElement.classList.add("td-plain");
    }
  }

  function settingsFromDraft() {
    return {
      baseUrl: $("baseUrl").value,
      model: $("model").value,
      tiers: { fast: $("tier-fast").value, balanced: $("tier-balanced").value, deep: $("tier-deep").value },
      extraHeaders: $("extraHeaders").value,
      budget: Number($("budget").value),
      decayMinutes: Number($("decayMinutes").value),
      correctnessCommand: $("correctnessCommand").value,
      witnessCommand: $("witnessCommand").value,
      idleSeconds: Number($("idleSeconds").value),
      contextChars: Number($("contextChars").value),
      autoOpen: $("autoOpen").checked
    };
  }

  function fillSettings(settings) {
    draft = settings;
    $("baseUrl").value = settings.baseUrl;
    $("model").value = settings.model;
    $("tier-fast").value = settings.tiers.fast;
    $("tier-balanced").value = settings.tiers.balanced;
    $("tier-deep").value = settings.tiers.deep;
    $("extraHeaders").value = settings.extraHeaders;
    $("budget").value = settings.budget;
    $("decayMinutes").value = settings.decayMinutes;
    $("correctnessCommand").value = settings.correctnessCommand;
    $("witnessCommand").value = settings.witnessCommand;
    $("idleSeconds").value = settings.idleSeconds;
    $("contextChars").value = settings.contextChars;
    $("autoOpen").checked = !!settings.autoOpen;
  }

  // Never overwrite the field the user is typing in.
  function syncSettings(settings) {
    if (!draft) { fillSettings(settings); return; }
    var active = document.activeElement;
    if (active && active.dataset && active.dataset.setting) return;
    fillSettings(settings);
  }

  function renderNav() {
    document.querySelectorAll(".nav-item").forEach(function (item) {
      item.setAttribute("aria-current", item.dataset.section === section ? "page" : "false");
      if (item.dataset.section !== section) item.removeAttribute("aria-current");
    });
    document.querySelectorAll("main > section").forEach(function (el) {
      el.hidden = el.dataset.section !== section;
    });
    try { location.hash = section; } catch (err) {}
  }

  function render(stateIn) {
    if (stateIn) state = stateIn;
    if (!state) return;
    syncSettings(state.settings);
    var budget = state.budget || { spent: 0, total: 0 };
    var pct = budget.total > 0 ? Math.min(100, Math.round((budget.spent / budget.total) * 100)) : 0;
    $("budget-bar").style.width = pct + "%";
    $("budget-note").textContent = state.session && state.session.active
      ? "This session: " + budget.spent + " of " + budget.total + " ghost steps."
      : "No session running.";
    $("provider-status").className = "status " + (state.provider.reachable ? "ok" : "bad");
    $("provider-status").lastElementChild.textContent = state.provider.reachable
      ? "Connected — " + (state.provider.model || state.settings.model)
      : "Not reachable" + (state.provider.notes && state.provider.notes.length ? " — " + state.provider.notes[0] : "");
    $("about-provider").textContent = state.provider.baseUrl
      ? state.provider.baseUrl + " · " + state.provider.model
        + (state.provider.streaming ? " · streaming" : "") + (state.provider.tools ? " · tools" : "")
      : "Not probed yet.";
    if (!rulesDirty && document.activeElement !== $("rules")) {
      $("rules").value = JSON.stringify(state.rulePacks || [], null, 2);
    }
  }

  document.querySelectorAll(".nav-item").forEach(function (item) {
    item.addEventListener("click", function () {
      section = item.dataset.section;
      renderNav();
    });
  });

  document.querySelectorAll(".raise").forEach(function (button) {
    button.addEventListener("click", function () {
      post({ type: "raiseSkill", skill: button.dataset.skill, level: button.dataset.level });
    });
  });

  $("save").addEventListener("click", function () {
    $("save-status").textContent = "Saving…";
    post({ type: "saveSettings", settings: settingsFromDraft() });
    setTimeout(function () { $("save-status").textContent = "All changes saved"; }, 600);
  });
  $("save-key").addEventListener("click", function () {
    var value = $("apiKey").value;
    if (!value.trim()) { toast("Paste a key first", "warn"); return; }
    post({ type: "apiKey", value: value });
    $("apiKey").value = "";
    toast("Key saved for this workspace");
  });
  $("probe").addEventListener("click", function () { post({ type: "command", command: "probe" }); });
  $("open-panel").addEventListener("click", function () { post({ type: "command", command: "openPanel" }); });
  $("rules").addEventListener("input", function () { rulesDirty = true; });
  $("save-rules").addEventListener("click", function () {
    var packs;
    try {
      packs = JSON.parse($("rules").value || "[]");
    } catch (err) {
      fail("Rule packs are not valid JSON: " + err.message);
      return;
    }
    if (!Array.isArray(packs)) { fail("Rule packs must be a JSON array"); return; }
    rulesDirty = false;
    post({ type: "saveRules", packs: packs });
    toast("Rule packs saved");
  });

  window.addEventListener("message", function (event) {
    var message = event.data;
    if (!message || !message.type) return;
    if (message.type === "state") render(message.state);
    else if (message.type === "toast") toast(message.message, message.level);
    else if (message.type === "error") fail(message.message);
  });

  readablePalette();
  renderNav();
  post({ type: "ready" });
})();
</script>
</body>
</html>`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
