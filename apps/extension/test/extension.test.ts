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

  it("opens a webview panel with a nonce-based CSP and renders the session", async () => {
    await boot();
    await mockCommands.executeCommand("tridot.openPanel");
    const panel = __mock.panels[0]!;
    expect(panel.webview.html).toContain("Content-Security-Policy");
    expect(panel.webview.html).toMatch(/script-src 'nonce-[A-Za-z0-9]{32}'/);
    expect(panel.webview.html).toContain("Ghost step");

    panel.webview.fire({ type: "ready" });
    const state = panel.webview.lastState as { view: string; session: unknown };
    expect(state.view).toBe("session");
    expect(state.session).toBeNull();
  });

  it("starts and persists a session, then closes it out", async () => {
    const root = await boot();
    await mockCommands.executeCommand("tridot.startSession");
    const saved = JSON.parse(await readFile(join(root, ".tridot/state.json"), "utf8"));
    expect(saved.session.active).toBe(true);
    expect(saved.session.budget).toBe(5);

    await mockCommands.executeCommand("tridot.closeSession");
    const closed = JSON.parse(await readFile(join(root, ".tridot/state.json"), "utf8"));
    expect(closed.session.active).toBe(false);
    expect(closed.session.closeout).toBeTruthy();
  });

  it("stores goals from the webview and shows them back", async () => {
    const root = await boot();
    await mockCommands.executeCommand("tridot.openPanel");
    const panel = __mock.panels[0]!;
    panel.webview.fire({
      type: "saveGoals",
      goals: [{ id: "g1", text: "checkout works", witness: "guest buys one item" }],
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const saved = JSON.parse(await readFile(join(root, ".tridot/state.json"), "utf8"));
    expect(saved.goals[0].text).toBe("checkout works");

    panel.webview.fire({ type: "ready" });
    const state = panel.webview.lastState as { goals: Array<{ text: string }> };
    expect(state.goals[0]!.text).toBe("checkout works");
  });

  it("treats asking for a proposal as recent activity after the idle window", async () => {
    const root = await boot();
    __mock.settings["tridot.presence.idleSeconds"] = 60;
    await mockCommands.executeCommand("tridot.openPanel");
    await mockCommands.executeCommand("tridot.startSession");
    const panel = __mock.panels[0]!;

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
    const panel = __mock.panels[0];
    if (panel) {
      panel.webview.fire({ type: "ready" });
      const state = panel.webview.lastState as { blockedReason: string | null };
      expect(state.blockedReason).toContain("Open a folder");
    }
  });
});
