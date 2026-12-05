import * as vscode from "vscode";
import { SKILLS, type SkillId, type SkillLevel } from "@tridot/core";
import { TridotController } from "./controller.js";
import { VIEW_ID } from "./protocol.js";
import { InlineSuggester } from "./inline-suggest.js";
import { detectProjectProfile, type ProjectProfile } from "./project-profile.js";
import { featherEvidence } from "./feather-verify.js";

let controller: TridotController | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const instance = new TridotController(context);
  controller = instance;
  await instance.initialize();
  instance.registerEditorHooks();

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(VIEW_ID, instance.viewSurface, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
  );
  context.subscriptions.push(vscode.window.registerFileDecorationProvider(instance.decorationSurface));

  const commands: Array<[string, () => unknown]> = [
    ["tridot.openPanel", () => instance.open("session")],
    ["tridot.startSession", () => instance.startSession()],
    ["tridot.closeSession", () => instance.closeSession()],
    ["tridot.propose", () => instance.propose()],
    ["tridot.acceptProposal", () => instance.accept()],
    ["tridot.rejectProposal", () => instance.reject()],
    ["tridot.revertFile", () => instance.revert()],
    ["tridot.editGoals", () => instance.open("goals")],
    ["tridot.editRules", () => instance.open("rules")],
    ["tridot.composeSession", () => instance.open("session")],
    ["tridot.updateSession", () => instance.open("session")],
    ["tridot.undoSessionChange", () => instance.undoBrief()],
    ["tridot.showTrail", () => instance.open("trail")],
    ["tridot.showSettings", () => instance.showSettings()],
    ["tridot.probeProvider", () => instance.probe()],
    ["tridot.setApiKey", () => instance.setApiKey()],
    [
      "tridot.raiseSkill",
      async () => {
        const skill = await vscode.window.showQuickPick(
          SKILLS.map((s) => ({ label: `${s.id} ${s.name}`, description: `min level ${s.minLevel}`, id: s.id })),
          { title: "Raise which skill?" },
        );
        if (!skill) return;
        const level = await vscode.window.showQuickPick(
          [
            { label: "observe", description: "read only" },
            { label: "suggest", description: "may propose" },
            { label: "apply", description: "may run checks and apply after approval" },
          ],
          { title: `Level for ${skill.id}` },
        );
        if (!level) return;
        await instance.raiseSkill(skill.id as SkillId, level.label as SkillLevel);
      },
    ],
  ];

  for (const [id, handler] of commands) {
    context.subscriptions.push(vscode.commands.registerCommand(id, handler));
  }

  const activity = () => instance.noteActivity();
  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor(() => {
      instance.trackActiveEditor();
      activity();
    }),
    vscode.window.onDidChangeTextEditorSelection(activity),
    vscode.workspace.onDidChangeTextDocument(activity),
  );

  timer = setInterval(() => instance.tick(), 15_000);
  context.subscriptions.push({ dispose: () => timer && clearInterval(timer) });
  context.subscriptions.push({ dispose: () => instance.dispose() });

  // Each window activates its own extension host, so this opens the panel once
  // per window. Users who do not want it can turn it off in Settings.
  const autoOpen = vscode.workspace.getConfiguration("tridot").get<boolean>("view.autoOpen");
  if (autoOpen !== false) {
    await instance.open("session");
  }
}

export function deactivate(): void {
  if (timer) clearInterval(timer);
  timer = null;
  controller?.dispose();
  controller = null;
}
