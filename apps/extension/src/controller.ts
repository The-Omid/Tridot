import * as vscode from "vscode";
import { exec } from "node:child_process";
import { promisify } from "node:util";
import { dirname } from "node:path";
import {
  closeSession,
  DEFAULT_BUDGET,
  emptyDots,
  setPresence,
  startSession,
  Trail,
  type ElementDots,
  type Goal,
  type RulePack,
  type SessionState,
  type SkillId,
  type SkillLevel,
} from "@tridot/core";
import { ContextEngine } from "@tridot/context";
import {
  acceptProposal,
  AgentLoop,
  rejectProposal,
  revertFile,
  ThreeDotEngine,
  type Proposal,
} from "@tridot/agent";
import { OpenAICompatClient, probeProvider, type CapabilityReport } from "@tridot/provider";
import { VscodeHost, workspaceRoot } from "./host.js";
import { PanelManager } from "./panel.js";
import { PresenceTracker } from "./presence.js";
import type { FromWebview, PanelState, ProviderInfo, ViewName } from "./protocol.js";
import { emptyPanelState } from "./protocol.js";
import { emptyState, FileStore, loadState, saveState, type KVStore, type PersistedState } from "./storage.js";
import { createVerifier } from "./verifier.js";

const run = promisify(exec);

export class TridotController {
  private readonly engine: ThreeDotEngine;
  private readonly contextEngine = new ContextEngine();
  private readonly trail = new Trail();
  private readonly presence: PresenceTracker;
  private readonly panel: PanelManager;
  private readonly statusBar: vscode.StatusBarItem;
  private store: KVStore;
  private host: VscodeHost | null = null;
  private persisted: PersistedState = emptyState();
  private session: SessionState | null = null;
  private proposal: Proposal | null = null;
  private providerReport: ProviderInfo = { baseUrl: "", model: "", reachable: false, streaming: false, tools: false, notes: [] };
  private blockedReason: string | null = null;
  private activePath: string | null = null;
  private indexed = false;
  private view: ViewName = "session";

  constructor(private readonly context: vscode.ExtensionContext) {
    const decayMs = (vscode.workspace.getConfiguration("tridot").get<number>("dots.decayMinutes") ?? 10) * 60_000;
    this.engine = new ThreeDotEngine({ decayMs, now: Date.now() });
    this.presence = new PresenceTracker(
      (vscode.workspace.getConfiguration("tridot").get<number>("presence.idleSeconds") ?? 60) * 1000,
    );
    this.panel = new PanelManager(context.extensionUri, (message) => void this.handle(message));
    this.statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    this.statusBar.command = "tridot.openPanel";
    this.statusBar.text = "$(circle-outline) Tridot";
    this.statusBar.show();
    this.store = new FileStore(context.storageUri?.fsPath ?? context.globalStorageUri.fsPath);
  }

  async initialize(): Promise<void> {
    const root = await workspaceRoot();
    if (root) {
      this.host = new VscodeHost(root);
      this.store = new FileStore(vscode.Uri.joinPath(root, ".tridot").fsPath);
    }
    this.persisted = await loadState(this.store);
    this.session = this.persisted.session;
    this.trail.load(this.persisted.trail);
    this.engine.load(this.persisted.elements);
    this.trackActiveEditor();
    this.refresh();
  }

  dispose(): void {
    this.statusBar.dispose();
    this.panel.dispose();
  }

  open(view: ViewName = "session"): void {
    this.view = view;
    this.panel.show(view);
    this.refresh();
  }

  noteActivity(): void {
    this.presence.noteActivity();
    if (this.session && this.session.active) {
      this.session = setPresence(this.session, this.presence.presence());
    }
    this.refresh();
  }

  /** Periodic presence re-evaluation so the UI stops claiming you are driving. */
  tick(): void {
    if (this.session && this.session.active) {
      const current = this.presence.presence();
      if (this.session.presence !== current) {
        this.session = setPresence(this.session, current);
      }
    }
    this.refresh();
  }

  trackActiveEditor(): void {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;
    const relative = vscode.workspace.asRelativePath(editor.document.uri, false);
    if (relative !== this.activePath) {
      this.activePath = relative;
      this.engine.upsert({ path: relative });
      this.refresh();
    }
  }

  async startSession(): Promise<void> {
    this.session = setPresence(startSession(Date.now(), this.budget()), this.presence.presence());
    this.blockedReason = null;
    await this.persist();
    this.refresh();
  }

  async closeSession(): Promise<void> {
    if (!this.session) return;
    this.session = closeSession(this.session, this.carryOver());
    await this.persist();
    this.refresh();
  }

  async propose(): Promise<void> {
    this.trackActiveEditor();
    // Asking for a proposal is itself the developer being present.
    this.presence.noteActivity();
    if (!this.host) {
      this.blockedReason = "Open a folder to let Tridot read the project.";
      this.refresh();
      return;
    }
    if (!this.session) this.session = startSession(Date.now(), this.budget());
    this.session = setPresence(this.session, this.presence.presence());

    const intent = await vscode.window.showInputBox({
      title: "What should this change accomplish?",
      prompt: "Tridot will propose; you apply.",
      placeHolder: "e.g. reject duplicate sign-ups",
    });
    if (!intent) {
      this.refresh();
      return;
    }

    const settings = vscode.workspace.getConfiguration("tridot");
    const apiKey = (await this.context.secrets.get("tridot.apiKey")) ?? "";
    const client = new OpenAICompatClient({
      baseUrl: settings.get<string>("provider.baseUrl") ?? "https://api.openai.com/v1",
      apiKey,
      model: settings.get<string>("provider.model") ?? "gpt-4o-mini",
      headers: settings.get<Record<string, string>>("provider.extraHeaders") ?? {},
      timeoutMs: 120_000,
    });

    await this.ensureIndexed();
    const workspace = (await workspaceRoot())!.fsPath;
    const verifier = createVerifier({
      runCheck: async (command) => {
        try {
          const { stdout, stderr } = await run(command, { cwd: workspace, timeout: 180_000, maxBuffer: 2 * 1024 * 1024 });
          return { code: 0, stdout, stderr };
        } catch (err) {
          const failure = err as { code?: number; stdout?: string; stderr?: string };
          return { code: failure.code ?? 1, stdout: failure.stdout ?? "", stderr: failure.stderr ?? String(err) };
        }
      },
      correctnessCommand: () => settings.get<string>("checks.correctness") ?? "",
      witnessCommand: () => settings.get<string>("checks.witness") ?? "",
      priorSource: (path) => this.host!.readFile(path),
      rulesFor: (path) => {
        const packs = this.persisted.rulePacks;
        const dir = dirname(path);
        return packs
          .filter((pack) => pack.scope.some((scope) => matches(scope, path) || (dir !== "." && scope.startsWith(dir))))
          .flatMap((pack) => pack.rules.map((rule) => ({ ...rule, packId: pack.id, packPriority: pack.priority })))
          .filter((rule) => rule.severity === "error");
      },
    });

    this.view = "session";
    this.panel.show("session");
    this.blockedReason = null;
    this.refresh();

    const loop = new AgentLoop({ backend: client, engine: this.engine, context: this.contextEngine });
    const result = await loop.run({
      intent,
      session: this.session,
      goals: this.persisted.goals,
      goal: this.persisted.goals[0] ?? null,
      activePath: this.activePath,
      rulePacks: this.persisted.rulePacks,
      skillLevels: this.persisted.skills,
      host: this.host,
      verify: verifier,
      contextBudgetChars: settings.get<number>("context.budgetChars") ?? 12_000,
    });

    this.session = result.session;
    this.blockedReason = result.status === "blocked" ? result.message : null;
    if (result.proposal) {
      this.proposal = result.proposal;
      this.view = "session";
    }
    if (result.status === "error") this.blockedReason = result.message;
    await this.persist();
    this.refresh();
  }

  async accept(): Promise<void> {
    if (!this.proposal || !this.host) return;
    const proposal = this.proposal;
    try {
      const result = await acceptProposal(proposal, { host: this.host, engine: this.engine, trail: this.trail });
      this.session = this.session && { ...this.session, accepted: this.session.accepted + 1 };
      this.proposal = null;
      this.view = "results";
      await vscode.window.showInformationMessage(`Tridot applied ${result.applied.join(", ")}.`);
    } catch (err) {
      this.blockedReason = `Apply failed: ${(err as Error).message}`;
    }
    await this.persist();
    this.refresh();
  }

  async reject(): Promise<void> {
    if (!this.proposal) return;
    rejectProposal(this.proposal, this.trail);
    this.session = this.session && { ...this.session, rejected: this.session.rejected + 1 };
    this.proposal = null;
    await this.persist();
    this.refresh();
  }

  async revert(): Promise<void> {
    if (!this.host || !this.activePath) return;
    const restored = await revertFile(this.activePath, { host: this.host, engine: this.engine, trail: this.trail });
    await vscode.window.showInformationMessage(restored ? `Restored ${this.activePath}.` : "No snapshot for this file.");
    await this.persist();
    this.refresh();
  }

  async saveGoals(goals: Goal[]): Promise<void> {
    this.persisted.goals = goals.filter((g) => g && typeof g.text === "string");
    await this.persist();
    this.refresh();
  }

  async saveRules(packs: RulePack[]): Promise<void> {
    this.persisted.rulePacks = Array.isArray(packs) ? packs : [];
    await this.persist();
    this.refresh();
  }

  async raiseSkill(skill: SkillId, level: SkillLevel): Promise<void> {
    this.persisted.skills = { ...this.persisted.skills, [skill]: level };
    await this.persist();
    this.refresh();
  }

  async probe(): Promise<void> {
    const settings = vscode.workspace.getConfiguration("tridot");
    const apiKey = (await this.context.secrets.get("tridot.apiKey")) ?? "";
    const client = new OpenAICompatClient({
      baseUrl: settings.get<string>("provider.baseUrl") ?? "https://api.openai.com/v1",
      apiKey,
      model: settings.get<string>("provider.model") ?? "gpt-4o-mini",
      headers: settings.get<Record<string, string>>("provider.extraHeaders") ?? {},
    });
    try {
      const report: CapabilityReport = await probeProvider(client);
      this.providerReport = {
        baseUrl: settings.get<string>("provider.baseUrl") ?? "",
        model: client.model,
        reachable: report.reachable,
        streaming: report.streaming,
        tools: report.tools,
        notes: report.notes,
      };
    } catch (err) {
      this.providerReport = {
        ...this.providerReport,
        reachable: false,
        notes: [(err as Error).message],
      };
    }
    this.view = "settings";
    this.refresh();
  }

  state(): PanelState {
    const element = this.activePath ? this.engine.elementsIn(this.activePath)[0] : undefined;
    const dots: ElementDots = element ? this.engine.dots(element.id) : emptyDots();
    return emptyPanelState({
      view: this.view,
      session: this.session,
      dots,
      activePath: this.activePath,
      proposal: this.proposal,
      goals: this.persisted.goals,
      rulePacks: this.persisted.rulePacks,
      skills: this.persisted.skills,
      trail: this.trail.list(),
      provider: {
        baseUrl: this.providerReport.baseUrl || vscode.workspace.getConfiguration("tridot").get<string>("provider.baseUrl") || "",
        model: this.providerReport.model || vscode.workspace.getConfiguration("tridot").get<string>("provider.model") || "",
        reachable: this.providerReport.reachable,
        streaming: this.providerReport.streaming,
        tools: this.providerReport.tools,
        notes: this.providerReport.notes,
      },
      blockedReason: this.blockedReason,
      budget: { spent: this.session?.spent ?? 0, total: this.session?.budget ?? this.budget() },
      error: null,
    });
  }

  refresh(): void {
    const state = this.state();
    this.panel.update(state);
    this.updateStatusBar(state);
  }

  private updateStatusBar(state: PanelState): void {
    const marks = state.dots
      ? state.dots.map((d, i) => `${["C", "X", "G"][i]}${d.state === "pass" ? "●" : d.state === "fail" ? "×" : "○"}`).join(" ")
      : "C○ X○ G○";
    this.statusBar.text = `$(circle-outline) ${marks} ${state.session ? `${state.budget.spent}/${state.budget.total}` : "idle"}`;
    this.statusBar.tooltip = state.blockedReason ?? "Tridot: three dots, no guessing.";
  }

  private async ensureIndexed(): Promise<void> {
    if (this.indexed || !this.host) return;
    const files = (await this.host.listFiles()).filter((path) => /\.(ts|tsx|js|jsx|mjs|py|go)$/.test(path));
    for (const path of files.slice(0, 300)) {
      const text = await this.host.readFile(path);
      if (text !== null && text.length < 200_000) this.contextEngine.updateFile({ path, text });
    }
    this.indexed = true;
  }

  private carryOver(): string[] {
    const carry: string[] = [];
    for (const goal of this.persisted.goals) {
      if (!goal.witness.trim()) carry.push(`Goal "${goal.text}" has no witness.`);
    }
    if (this.proposal) carry.push(`An unapplied proposal for ${this.proposal.elementPath} was dropped.`);
    return carry;
  }

  private budget(): number {
    return vscode.workspace.getConfiguration("tridot").get<number>("session.budget") ?? DEFAULT_BUDGET;
  }

  private async persist(): Promise<void> {
    this.persisted = {
      ...this.persisted,
      schema: 1,
      session: this.session,
      elements: [...this.engineElements()],
      evidence: this.engine.store.all(),
      trail: this.trail.list(),
    };
    await saveState(this.store, this.persisted);
  }

  private engineElements() {
    const ids = new Set<string>();
    const out = [];
    for (const path of this.contextEngine.paths().concat(this.activePath ? [this.activePath] : [])) {
      for (const element of this.engine.elementsIn(path)) {
        if (!ids.has(element.id)) {
          ids.add(element.id);
          out.push(element);
        }
      }
    }
    return out;
  }

  private async handle(message: FromWebview): Promise<void> {
    switch (message.type) {
      case "switchView":
        this.view = message.view;
        this.refresh();
        return;
      case "saveGoals":
        await this.saveGoals(message.goals);
        return;
      case "saveRules":
        await this.saveRules(message.packs);
        return;
      case "raiseSkill":
        await this.raiseSkill(message.skill, message.level);
        return;
      case "command":
        return this.runCommand(message.command);
      default:
        return;
    }
  }

  private async runCommand(command: string): Promise<void> {
    switch (command) {
      case "startSession":
        return this.startSession();
      case "closeSession":
        return this.closeSession();
      case "propose":
        return this.propose();
      case "accept":
        return this.accept();
      case "reject":
        return this.reject();
      case "revert":
        return this.revert();
      case "probe":
        return this.probe();
      case "refresh":
        return this.refresh();
      default:
        return this.refresh();
    }
  }
}

function matches(glob: string, path: string): boolean {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`^${escaped.replace(/\*\*/g, "\u0000").replace(/\*/g, "[^/]*").replace(/\u0000/g, ".*")}$`);
  return re.test(path);
}
