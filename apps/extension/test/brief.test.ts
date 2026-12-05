import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type * as vscode from "vscode";
import { activate, deactivate } from "../src/extension.js";
import { __mock, commands as mockCommands, resetMock, Uri } from "./vscode-mock.js";

let context: vscode.ExtensionContext | null = null;

async function workspaceRoot(files: Record<string, string> = {}): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "tridot-brief-"));
  await mkdir(join(root, "src"), { recursive: true });
  await writeFile(join(root, "src/a.ts"), "export const a = 1;\n", "utf8");
  for (const [name, content] of Object.entries(files)) {
    await mkdir(join(root, name, ".."), { recursive: true });
    await writeFile(join(root, name), content, "utf8");
  }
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

async function boot(files?: Record<string, string>) {
  const root = await workspaceRoot(files);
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

type BriefState = {
  brief: null | {
    title: string;
    goals: number;
    rules: number;
    revision: number;
    canUndo: boolean;
    constraints: Array<{ pinned: boolean }>;
    history: Array<{ revision: number; summary: string }>;
  };
  briefPlan: null | {
    source: string;
    mode: string;
    counts: { added: number; review: number; blocked: number };
    hasReview: boolean;
    steps: Array<{ id: string }>;
  };
  session: null | { active: boolean };
  goals: Array<{ text: string; witness: string }>;
};

function lastState(): BriefState {
  view().webview.fire({ type: "ready" });
  return view().webview.lastState as BriefState;
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 40));
}

afterEach(() => {
  deactivate();
  resetMock();
  context = null;
});

const description = [
  "Checkout for the storefront.",
  "Goal: a guest can pay with a saved card.",
  "Never log card numbers.",
  "Run pnpm test before calling it done.",
  "Scope: src/checkout/",
].join("\n");

describe("composing a session from a description", () => {
  it("previews first and writes nothing until applied", async () => {
    const root = await boot();
    const panel = view();
    panel.webview.fire({ type: "composeBrief", description, mode: "create" });
    await settle();

    const preview = lastState();
    expect(preview.briefPlan?.source).toBe("offline");
    expect(preview.briefPlan?.mode).toBe("create");
    expect(preview.briefPlan?.counts.added).toBeGreaterThan(0);
    expect(preview.briefPlan?.steps.map((step) => step.id)).toEqual(["read", "goals", "rules", "checks", "scope"]);
    expect(preview.brief).toBeNull();
    await expect(readFile(join(root, ".tridot/state.json"), "utf8")).rejects.toThrow();
  });

  it("applies the preview into the durable document and starts the session", async () => {
    const root = await boot();
    const panel = view();
    panel.webview.fire({ type: "composeBrief", description, mode: "create" });
    await settle();
    panel.webview.fire({ type: "applyBrief", includeReview: false });
    await settle();

    const saved = JSON.parse(await readFile(join(root, ".tridot/state.json"), "utf8"));
    expect(saved.schema).toBe(2);
    expect(saved.session.active).toBe(true);
    expect(saved.doc.brief.title).toBe("Checkout for the storefront");
    expect(saved.doc.brief.goals).toHaveLength(1);
    expect(saved.doc.brief.goals[0].witness).toBe("");
    expect(saved.doc.brief.rules[0].text).toBe("Never log card numbers.");
    expect(saved.doc.brief.checks.correctness).toBe("pnpm test");
    expect(saved.doc.brief.scope).toEqual(["src/checkout/**"]);
    expect(saved.doc.brief.constraints.filter((rule: { pinned: boolean }) => rule.pinned)).toHaveLength(6);
    expect(saved.goals).toHaveLength(1);
    expect(saved.rulePacks.map((pack: { id: string }) => pack.id).sort()).toEqual(["foundation", "session"]);

    const state = lastState();
    expect(state.brief?.title).toBe("Checkout for the storefront");
    expect(state.brief?.revision).toBe(2);
    expect(state.briefPlan).toBeNull();
  });

  it("keeps the existing rules on an update, adds the new one, and can undo", async () => {
    await boot();
    const panel = view();
    panel.webview.fire({ type: "composeBrief", description, mode: "create" });
    await settle();
    panel.webview.fire({ type: "applyBrief", includeReview: false });
    await settle();

    panel.webview.fire({
      type: "composeBrief",
      description: "Never log user ids either.\nGoal: a guest can request a refund.",
      mode: "update",
    });
    await settle();
    const update = lastState();
    expect(update.briefPlan?.mode).toBe("update");
    panel.webview.fire({ type: "applyBrief", includeReview: false });
    await settle();

    const updated = lastState();
    expect(updated.brief?.rules).toBe(2);
    expect(updated.brief?.goals).toBe(2);
    expect(updated.brief?.revision).toBe(3);
    expect(updated.brief?.canUndo).toBe(true);

    panel.webview.fire({ type: "undoBrief" });
    await settle();
    const undone = lastState();
    expect(undone.brief?.rules).toBe(1);
    expect(undone.brief?.goals).toBe(1);
    expect(undone.brief?.revision).toBe(4);
    expect(undone.brief?.history[0]?.summary).toContain("Reverted");
  });

  it("survives a restart: the brief is read back from disk", async () => {
    const root = await boot();
    view().webview.fire({ type: "composeBrief", description, mode: "create" });
    await settle();
    view().webview.fire({ type: "applyBrief", includeReview: false });
    await settle();

    deactivate();
    context = makeContext(root);
    await activate(context);

    const state = lastState();
    expect(state.brief?.title).toBe("Checkout for the storefront");
    expect(state.goals).toHaveLength(1);
  });

  it("refuses an empty description without touching the session", async () => {
    await boot();
    view().webview.fire({ type: "composeBrief", description: "   ", mode: "create" });
    await settle();
    const state = lastState();
    expect(state.briefPlan).toBeNull();
    expect(state.brief).toBeNull();
  });

  it("registers the session-skill commands", async () => {
    await boot();
    for (const id of ["tridot.composeSession", "tridot.updateSession", "tridot.undoSessionChange"]) {
      expect([...__mock.commands.keys()]).toContain(id);
    }
    await mockCommands.executeCommand("tridot.updateSession");
    expect(__mock.executed).toContain("tridot.session.focus");
  });
});

describe("the session view", () => {
  it("shows the composer, the pinned rules and the plan before applying", async () => {
    await boot();
    const panel = view();
    expect(panel.webview.html).toContain('id="brief-input"');
    expect(panel.webview.html).toContain("Session skill");

    panel.webview.fire({ type: "composeBrief", description, mode: "create" });
    await settle();
    panel.webview.fire({ type: "ready" });
    const html = panel.webview.html;
    expect(html).toContain("Will be applied");
    expect(html).toContain('id="apply-brief"');
    expect(html).toContain('id="discard-brief"');
  });

  it("shows the brief card after applying", async () => {
    await boot();
    const panel = view();
    panel.webview.fire({ type: "composeBrief", description, mode: "create" });
    await settle();
    panel.webview.fire({ type: "applyBrief", includeReview: false });
    await settle();
    // The panel HTML carries the renderer; state is asserted through the model.
    const html = panel.webview.html;
    expect(html).toContain("pinned Tridot rules");
    expect(html).toContain("Undo last change");
    expect(html).toContain("#undo-brief");
    expect(lastState().brief?.revision).toBe(2);
  });
});
