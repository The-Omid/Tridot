import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type * as vscode from "vscode";
import { activate, deactivate } from "../src/extension.js";
import { __mock, commands as mockCommands, resetMock, Uri } from "./vscode-mock.js";

let context: vscode.ExtensionContext | null = null;

async function workspaceRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "tridot-ext-"));
  await mkdir(join(root, "src"), { recursive: true });
  await writeFile(join(root, "src/a.ts"), "export const a = 1;\n", "utf8");
  return root;
}

function makeContext(root: string) {
  return {
    subscriptions: [] as Array<{ dispose: () => void }>,
    extensionUri: Uri.file(root),
    storageUri: Uri.file(join(root, ".vscode-storage")),
    globalStorageUri: Uri.file(join(root, ".global-storage")),
    secrets: {
      async get() {
        return undefined;
      },
      async store() {},
    },
  } as unknown as vscode.ExtensionContext;
}

async function boot() {
  const root = await workspaceRoot();
  __mock.workspaceFolders = [{ uri: Uri.file(root), name: "workspace", index: 0 }];
  __mock.files = [Uri.file(join(root, "src/a.ts"))];
  __mock.activeTextEditor = { document: { uri: Uri.file(join(root, "src/a.ts")) } };
  context = makeContext(root);
  await activate(context);
  return root;
}

function view() {
  return __mock.views[0]!;
}

afterEach(() => {
  deactivate();
  resetMock();
  context = null;
});

describe("extension activation", () => {
  it("registers every contributed command", async () => {
    await boot();
    const ids = [...__mock.commands.keys()];
    for (const expected of [
      "tridot.openPanel",
      "tridot.startSession",
      "tridot.closeSession",
      "tridot.propose",
      "tridot.acceptProposal",
      "tridot.rejectProposal",
      "tridot.revertFile",
      "tridot.editGoals",
      "tridot.editRules",
      "tridot.showSettings",
      "tridot.showTrail",
      "tridot.probeProvider",
      "tridot.setApiKey",
    ]) {
      expect(ids).toContain(expected);
    }
  });

  it("shows a status bar item with the three dots", async () => {
    await boot();
    const item = __mock.statusBarItems[0]!;
    expect(item.shown).toBe(true);
    expect(item.text).toContain("C○ X○ G○");
  });

  it("resolves the sidebar view with a nonce CSP and posts state", async () => {
    await boot();
    expect(__mock.viewProviders.has("tridot.session")).toBe(true);
    const panel = view();
    expect(panel.webview.html).toContain("Content-Security-Policy");
    expect(panel.webview.html).toMatch(/script-src 'nonce-[A-Za-z0-9]{32}'/);
    expect(panel.webview.html).toContain("Ghost step");

    panel.webview.fire({ type: "ready" });
    const state = panel.webview.lastState as { view: string; session: unknown; activePath: string };
    expect(state.view).toBe("session");
    expect(state.session).toBeNull();
    expect(state.activePath).toBe("src/a.ts");
  });

  it("registers a file decoration provider for dots beside files", async () => {
    await boot();
    expect(__mock.decorationProviders).toHaveLength(1);
    expect(
      __mock.decorationProviders[0]!.provideFileDecoration(Uri.file(join(process.cwd(), "src/a.ts"))),
    ).toBeUndefined();
  });

  it("starts and persists a session, then closes it out", async () => {
    const root = await boot();
    await mockCommands.executeCommand("tridot.startSession");
    const saved = JSON.parse(await readFile(join(root, ".tridot/state.json"), "utf8"));
    expect(saved.session.active).toBe(true);
    expect(saved.session.budget).toBe(0);

    await mockCommands.executeCommand("tridot.closeSession");
    const closed = JSON.parse(await readFile(join(root, ".tridot/state.json"), "utf8"));
    expect(closed.session.active).toBe(false);
    expect(closed.session.closeout).toBeTruthy();
  });

  it("reopens a closed session instead of refusing the proposal", async () => {
    await boot();
    await mockCommands.executeCommand("tridot.startSession");
    await mockCommands.executeCommand("tridot.closeSession");
    __mock.inputBoxResult = undefined;
    await mockCommands.executeCommand("tridot.propose");
    view().webview.fire({ type: "ready" });
    const state = view().webview.lastState as { session: { active: boolean } | null; blockedReason: string | null };
    expect(state.session?.active).toBe(true);
    expect(state.blockedReason ?? "").not.toContain("Session is closed");
  });

  it("saves goals from the form and shows them back", async () => {
    const root = await boot();
    const panel = view();
    panel.webview.fire({
      type: "saveGoals",
      goals: [
        { id: "g1", text: "checkout works", witness: "guest buys one item" },
        { id: "g2", text: "", witness: "ignored" },
      ],
    });
    await new Promise((resolve) => setTimeout(resolve, 30));

    const saved = JSON.parse(await readFile(join(root, ".tridot/state.json"), "utf8"));
    expect(saved.goals).toHaveLength(1);
    expect(saved.goals[0].witness).toBe("guest buys one item");

    panel.webview.fire({ type: "ready" });
    const state = panel.webview.lastState as { goals: Array<{ text: string }> };
    expect(state.goals[0]!.text).toBe("checkout works");
  });

  it("writes settings to VS Code configuration and reflects them in state", async () => {
    await boot();
    const panel = view();
    panel.webview.fire({
      type: "saveSettings",
      settings: {
        baseUrl: "http://localhost:11434/v1",
        model: "llama3",
        budget: 8,
        decayMinutes: 30,
        correctnessCommand: "npm test",
        witnessCommand: "npm run witness",
        idleSeconds: 120,
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(__mock.settings["tridot.provider.baseUrl"]).toBe("http://localhost:11434/v1");
    expect(__mock.settings["tridot.provider.model"]).toBe("llama3");
    expect(__mock.settings["tridot.session.budget"]).toBe(8);
    expect(__mock.settings["tridot.checks.correctness"]).toBe("npm test");
    expect(__mock.settings["tridot.presence.idleSeconds"]).toBe(120);

    panel.webview.fire({ type: "ready" });
    const state = panel.webview.lastState as { settings: { model: string; budget: number } };
    expect(state.settings.model).toBe("llama3");
    expect(state.settings.budget).toBe(8);
  });

  it("treats asking for a proposal as recent activity after the idle window", async () => {
    await boot();
    __mock.settings["tridot.presence.idleSeconds"] = 60;
    await mockCommands.executeCommand("tridot.startSession");
    const panel = view();

    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 10 * 60_000);
    __mock.inputBoxResult = undefined;
    await mockCommands.executeCommand("tridot.propose");
    vi.useRealTimers();

    panel.webview.fire({ type: "ready" });
    const state = panel.webview.lastState as { session: { presence: string } | null };
    expect(state.session?.presence).toBe("driving");
  });

  it("refuses to propose when there is no workspace folder", async () => {
    resetMock();
    __mock.workspaceFolders = undefined;
    context = makeContext(await mkdtemp(join(tmpdir(), "tridot-empty-")));
    await activate(context);
    __mock.inputBoxResult = "do something";
    await mockCommands.executeCommand("tridot.propose");
    view().webview.fire({ type: "ready" });
    const state = view().webview.lastState as { blockedReason: string | null };
    expect(state.blockedReason).toContain("Open a folder");
  });

  it("opens the sidebar panel when a window starts", async () => {
    await boot();
    expect(__mock.executed).toContain("tridot.session.focus");
  });

  it("does not open the sidebar panel when view.autoOpen is off", async () => {
    __mock.settings["tridot.view.autoOpen"] = false;
    await boot();
    expect(__mock.executed).not.toContain("tridot.session.focus");
  });

  it("opens a full settings page with every section", async () => {
    await boot();
    await mockCommands.executeCommand("tridot.showSettings");
    expect(__mock.panels).toHaveLength(1);
    const page = __mock.panels[0]!;
    expect(page.title).toBe("Tridot Settings");
    for (const section of ["provider", "models", "session", "checks", "skills", "rules", "about"]) {
      expect(page.webview.html).toContain(`data-section="${section}"`);
    }
    for (const field of ["baseUrl", "model", "extraHeaders", "autoOpen", "contextChars", "budget"]) {
      expect(page.webview.html).toContain(`data-setting="${field}"`);
    }
    expect(page.webview.html).toMatch(/script-src 'nonce-[A-Za-z0-9]{32}'/);
  });

  it("reuses one settings page instead of stacking a new tab per click", async () => {
    await boot();
    await mockCommands.executeCommand("tridot.showSettings");
    await mockCommands.executeCommand("tridot.showSettings");
    expect(__mock.panels).toHaveLength(1);
    expect(__mock.panels[0]!.revealed).toBe(1);
  });

  it("saves tiers, gateway headers and budgets from the settings page", async () => {
    await boot();
    await mockCommands.executeCommand("tridot.showSettings");
    const page = __mock.panels[0]!;
    page.webview.fire({
      type: "saveSettings",
      settings: {
        baseUrl: "https://gateway.local/v1",
        model: "qwen2.5-coder",
        tiers: { fast: "qwen-small", balanced: "qwen2.5-coder", deep: "qwen-large" },
        extraHeaders: '{ "x-team": "tridot", "x-api-version": "2" }',
        budget: 9,
        decayMinutes: 20,
        correctnessCommand: "pnpm test",
        witnessCommand: "pnpm build",
        idleSeconds: 90,
        contextChars: 24_000,
        autoOpen: false,
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(__mock.settings["tridot.provider.tiers"]).toEqual({
      fast: "qwen-small",
      balanced: "qwen2.5-coder",
      deep: "qwen-large",
    });
    expect(__mock.settings["tridot.provider.extraHeaders"]).toEqual({
      "x-api-version": "2",
      "x-team": "tridot",
    });
    expect(__mock.settings["tridot.context.budgetChars"]).toBe(24_000);
    expect(__mock.settings["tridot.view.autoOpen"]).toBe(false);
  });

  it("rejects malformed extra headers without writing settings", async () => {
    await boot();
    const before = __mock.settings["tridot.provider.baseUrl"];
    const panel = view();
    panel.webview.fire({
      type: "saveSettings",
      settings: {
        baseUrl: "https://should-not-be-saved/v1",
        model: "llama3",
        extraHeaders: "{ this is not json",
        budget: 5,
        decayMinutes: 10,
        correctnessCommand: "",
        witnessCommand: "",
        idleSeconds: 60,
        contextChars: 12_000,
        autoOpen: true,
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(__mock.settings["tridot.provider.baseUrl"]).toBe(before);
    panel.webview.fire({ type: "ready" });
    const state = panel.webview.lastState as { blockedReason: string | null };
    expect(state.blockedReason).toContain("Extra headers");
  });

  it("does not rewrite a sidebar section while it is being edited", async () => {
    await boot();
    const html = view().webview.html;
    expect(html).toContain("el.contains(document.activeElement)");
    expect(html).toContain("scheduleGoalSave(");
    expect(html).not.toContain('document.getElementById("goals").innerHTML');
  });
});
