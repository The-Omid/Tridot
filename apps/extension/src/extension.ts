import * as vscode from "vscode";
import { SKILLS, type SkillId, type SkillLevel } from "@tridot/core";
import { TridotController } from "./controller.js";

let controller: TridotController | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const instance = new TridotController(context);
  controller = instance;
  await instance.initialize();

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
    ["tridot.showTrail", () => instance.open("trail")],
    ["tridot.probeProvider", () => instance.probe()],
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
    [
      "tridot.setApiKey",
      async () => {
        const value = await vscode.window.showInputBox({
          title: "Tridot API key",
          prompt: "Stored in VS Code SecretStorage, never in settings.",
          password: true,
          ignoreFocusOut: true,
        });
        if (!value) return;
        await context.secrets.store("tridot.apiKey", value);
        void vscode.window.showInformationMessage("Tridot API key saved to SecretStorage.");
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
}

export function deactivate(): void {
  if (timer) clearInterval(timer);
  timer = null;
  controller?.dispose();
  controller = null;
}
