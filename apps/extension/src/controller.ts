import * as vscode from "vscode";
import { exec } from "node:child_process";
import { promisify } from "node:util";
import { dirname } from "node:path";
import {
  closeSession,
  createSessionDoc,
  SESSION_PACK_ID,
  DEFAULT_BUDGET,
  emptyDots,
  planBriefMerge,
  reviseSessionDoc,
  setPresence,
  startSession,
  Trail,
  undoSessionDoc,
  withBriefPacks,
  type BriefMode,
  type BriefPlan,
  type ElementDots,
  type Goal,
  type RulePack,
  type SessionDoc,
  type SessionState,
  type SkillId,
  type SkillLevel,
} from "@tridot/core";
import { ContextEngine } from "@tridot/context";
import {
  acceptProposal,
  AgentLoop,
  compileBrief,
  rejectProposal,
  revertFile,
  ThreeDotEngine,
  type BriefComplete,
  type BriefSkillStep,
  type BriefSource,
  type Proposal,
} from "@tridot/agent";
import { OpenAICompatClient, probeProvider, type CapabilityReport } from "@tridot/provider";
import { VscodeHost, workspaceRoot } from "./host.js";
import { InlineSuggester } from "./inline-suggest.js";
import { detectProjectProfile, type ProjectProfile } from "./project-profile.js";
import { featherEvidence } from "./feather-verify.js";
import { DotDecorationProvider } from "./decorations.js";
import { PresenceTracker } from "./presence.js";
import {
  DEFAULT_SETTINGS,
  emptyPanelState,
  normalizeHeaders,
  normalizeSettings,
  type FromWebview,
  type ModelTiers,
  type BriefPlanView,
  type BriefView,
  type PanelState,
  type ProviderInfo,
  type SettingsDraft,
  type ViewName,
} from "./protocol.js";
import { SettingsPage } from "./settings-panel.js";
import { SessionViewProvider } from "./view.js";
import { emptyState, FileStore, loadState, saveState, type KVStore, type PersistedState } from "./storage.js";
import { createVerifier } from "./verifier.js";

const run = promisify(exec);
const CONFIG = "tridot";

export class TridotController {
  private readonly engine: ThreeDotEngine;
  private readonly contextEngine = new ContextEngine();
  private readonly trail = new Trail();
  private readonly presence: PresenceTracker;
  private readonly viewProvider: SessionViewProvider;
  private readonly decorations: DotDecorationProvider;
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
  private page: SettingsPage | undefined;
  private profile: ProjectProfile | null = null;
  private suggester: InlineSuggester;
  /** A composed brief change waiting for the developer's apply. */
  private pendingBrief: {
    plan: BriefPlan;
    description: string;
    mode: BriefMode;
    source: BriefSource;
    steps: BriefSkillStep[];
    notes: string[];
  } | null = null;
  private briefBusy = false;

  constructor(private readonly context: vscode.ExtensionContext) {
    const decayMs = this.setting<number>("dots.decayMinutes", 10) * 60_000;
    this.engine = new ThreeDotEngine({ decayMs, now: Date.now() });
    this.presence = new PresenceTracker(this.setting<number>("presence.idleSeconds", 60) * 1000);
    this.viewProvider = new SessionViewProvider(context.extensionUri, (message) => void this.handle(message));
    this.decorations = new DotDecorationProvider((path) => this.dotsForPath(path));
    this.statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    this.statusBar.command = "tridot.openPanel";
    this.statusBar.text = "$(circle-outline) Tridot";
    this.statusBar.show();
    this.store = new FileStore(context.storageUri?.fsPath ?? context.globalStorageUri.fsPath);
    this.suggester = new InlineSuggester(
      () => this.currentClient(),
      () => this.contextEngine,
      () => this.persisted.goals,
    );
  }

  /** A client for light calls (inline ghosts); null when unconfigured. */
  private currentClient(): OpenAICompatClient | null {
    const baseUrl = this.setting<string>("provider.baseUrl", "");
    if (!baseUrl) return null;
    return new OpenAICompatClient({
      baseUrl,
      apiKey: "",
      model: this.setting<string>("provider.model", DEFAULT_SETTINGS.model),
      headers: this.setting<Record<string, string>>("provider.extraHeaders", {}),
      timeoutMs: 30_000,
    });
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
    this.engine.loadEvidence(this.persisted.evidence);
    // The brief owns the Goals tab and the session rule pack; re-project it so
    // a hand-edited rules file can never silently drop the session's rules.
    if (this.persisted.doc) this.syncBriefToTabs();
    await this.detectProfile();
    this.trackActiveEditor();
    this.refresh();
  }

  /**
   * One settings surface, one detection pass: the project's own manifest files
   * decide the check/witness commands unless the developer overrode them in
   * Settings. Runs on activate and whenever a manifest file is saved.
   */
  async detectProfile(): Promise<void> {
    const root = vscode.workspace.workspaceFolders?.[0]?.uri;
    if (!root) return;
    this.profile = await detectProjectProfile({
      read: async (name) => {
        try {
          return await vscode.workspace.fs.readFile(vscode.Uri.joinPath(root, name)).then((bytes) =>
            Buffer.from(bytes).toString("utf8"),
          );
        } catch {
          return null;
        }
      },
    });
    const overriddenCorrectness = this.setting<string>("checks.correctness", "");
    const overriddenWitness = this.setting<string>("checks.witness", "");
    this.profileCommands = {
      correctness: overriddenCorrectness || this.profile?.correctnessCommand || "",
      witness: overriddenWitness || this.profile?.witnessCommand || "",
    };
    if (this.profile) {
      this.persisted.profile = {
        name: this.profile.name,
        packageManager: this.profile.packageManager,
        correctnessCommand: this.profileCommands.correctness || null,
        witnessCommand: this.profileCommands.witness || null,
      };
      // A brief composed offline before detection existed gets its commands now.
      const brief = this.persisted.doc?.brief;
      if (brief && (!brief.checks.correctness || !brief.checks.witness)) {
        const plan = planBriefMerge(
          brief,
          {
            checks: {
              correctness: brief.checks.correctness || this.profileCommands.correctness,
              witness: brief.checks.witness || this.profileCommands.witness,
            },
          },
          { mode: "update", now: Date.now() },
        );
        if (plan.changes.some((change) => change.status === "apply")) {
          this.persisted.doc = reviseSessionDoc(this.persisted.doc!, plan.brief, {
            mode: "update",
            description: "project profile detected",
            summary: "Filled the check commands from the project profile",
            changes: plan.changes.filter((change) => change.status === "apply").map((change) => change.text),
            kept: plan.counts.kept,
          });
        }
      }
    }
  }

  /** Commands the verifier uses; falls back to the detected profile. */
  private profileCommands: { correctness: string; witness: string } = { correctness: "", witness: "" };

  get viewSurface(): SessionViewProvider {
    return this.viewProvider;
  }

  get decorationSurface(): DotDecorationProvider {
    return this.decorations;
  }

  dispose(): void {
    this.page?.dispose();
    this.statusBar.dispose();
    this.decorations.dispose();
    this.suggester.dispose();
  }

  /**
   * Wire the editor-facing surfaces: ghost-text suggestions and the feather
   * verifier that records evidence on every save. Both are automatic — the
   * developer never opens the sidebar to make a file's dots honest.
   */
  registerEditorHooks(): void {
    this.context.subscriptions.push(
      vscode.languages.registerInlineCompletionItemProvider(
        { pattern: "**" },
        this.suggester,
      ),
      vscode.workspace.onDidSaveTextDocument((doc) => void this.onSaved(doc)),
      vscode.workspace.onDidOpenTextDocument((doc) => void this.onSaved(doc, true)),
    );
  }

  /** Featherweight re-verification of one file; silent unless something failed. */
  private async onSaved(doc: vscode.TextDocument, openOnly = false): Promise<void> {
    if (doc.uri.scheme !== "file" || doc.languageId === "plaintext") return;
    const relative = vscode.workspace.asRelativePath(doc.uri, false);
    const element = this.engine.elementsIn(relative)[0];
    if (!element) return;
    const records = featherEvidence({
      path: relative,
      content: doc.getText(),
      elementId: element.id,
      version: openOnly ? 0 : (doc.version ?? 0),
      goal: this.persisted.goals[0] ?? null,
      rules: this.rulesFor(relative),
    });
    for (const record of records) {
      this.engine.record(element.id, {
        kind: record.kind,
        dot: record.dot,
        pass: record.pass,
        summary: record.summary,
        artifact: record.artifact,
        producer: record.producer,
        key: record.key,
      });
    }
    this.refresh();
  }

  /** Error-level rules that apply to one path (same semantics as the verifier). */
  private rulesFor(path: string) {
    const dir = dirname(path);
    return this.persisted.rulePacks
      .filter((pack) => pack.scope.some((scope) => matches(scope, path) || (dir !== "." && scope.startsWith(dir))))
      .flatMap((pack) => pack.rules.map((rule) => ({ ...rule, packId: pack.id, packPriority: pack.priority })))
      .filter((rule) => rule.severity === "error");
  }

  /** The full-page settings editor tab, opened by the command or the sidebar. */
  async showSettings(): Promise<void> {
    this.view = "settings";
    this.refresh();
    if (!this.page) {
      this.page = new SettingsPage(this.context.extensionUri, (message) => this.handle(message));
      this.page.onDidDispose(() => {
        this.page = undefined;
      });
    }
    this.page.show();
    this.page.update(this.state());
  }

  /** Focus the sidebar view; it lives beside the file tree in every window. */
  async open(view: ViewName = "session"): Promise<void> {
    this.view = view;
    this.refresh();
    try {
      await vscode.commands.executeCommand("tridot.session.focus");
    } catch {
      // The view container may be collapsed; the command above is best effort.
    }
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
    const now = Date.now();
    this.session = setPresence(startSession(now, this.budget()), this.presence.presence());
    // Opening a session never resets the brief: it only records that the story
    // was continued, so goals and rules survive every close/open.
    if (this.persisted.doc) this.persisted.doc = { ...this.persisted.doc, openedAt: now };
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
      this.view = "session";
      this.refresh();
      return;
    }
    if (!this.session || !this.session.active) this.session = startSession(Date.now(), this.budget());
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

    const apiKey = (await this.context.secrets.get("tridot.apiKey")) ?? "";
    const client = new OpenAICompatClient({
      baseUrl: this.setting<string>("provider.baseUrl", DEFAULT_SETTINGS.baseUrl),
      apiKey,
      model: this.setting<string>("provider.model", DEFAULT_SETTINGS.model),
      headers: this.setting<Record<string, string>>("provider.extraHeaders", {}),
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
      correctnessCommand: () => this.profileCommands.correctness || this.setting<string>("checks.correctness", ""),
      witnessCommand: () => this.profileCommands.witness || this.setting<string>("checks.witness", ""),
      priorSource: (path) => this.host!.readFile(path),
      rulesFor: (path) => this.rulesFor(path),
    });

    this.view = "session";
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
      contextBudgetChars: this.setting<number>("context.budgetChars", 12_000),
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
      this.view = "session";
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

  /**
   * The session skill. A description is read into a preview — goals, rules,
   * constraints, checks and scope — and nothing is written until the developer
   * applies it. A model answers when a provider is configured; the offline
   * extractor is the floor so this works with no key at all.
   */
  async composeBrief(description: string, mode?: BriefMode): Promise<void> {
    const text = (description ?? "").trim();
    if (!text) {
      this.blockedReason = "Describe the session in a sentence or two first.";
      this.refresh();
      return;
    }
    const resolvedMode: BriefMode = mode ?? (this.persisted.doc ? "update" : "create");
    this.briefBusy = true;
    this.blockedReason = null;
    this.refresh();
    try {
      const compiled = await compileBrief(
        {
          description: text,
          mode: resolvedMode,
          current: this.persisted.doc?.brief ?? null,
          profile: this.persisted.profile,
          context: [
            ...(this.activePath ? [`active file: ${this.activePath}`] : []),
            ...(this.profile?.evidence?.length ? [`detected from: ${this.profile.evidence.join(", ")}`] : []),
          ],
        },
        { complete: await this.briefComplete() },
      );
      this.pendingBrief = {
        plan: planBriefMerge(this.persisted.doc?.brief ?? null, compiled.draft, {
          mode: resolvedMode,
          now: Date.now(),
        }),
        description: text,
        mode: resolvedMode,
        source: compiled.source,
        steps: compiled.steps,
        notes: compiled.notes,
      };
      this.view = "session";
    } catch (error) {
      this.blockedReason = `Could not compose the session: ${(error as Error).message}`;
    } finally {
      this.briefBusy = false;
      this.refresh();
    }
  }

  private async apiKey(): Promise<string> {
    return (await this.context.secrets.get("tridot.apiKey")) ?? "";
  }

  /** A completion function for the compiler, or undefined when offline. */
  private async briefComplete(): Promise<BriefComplete | undefined> {
    const baseUrl = this.setting<string>("provider.baseUrl", DEFAULT_SETTINGS.baseUrl);
    if (!baseUrl) return undefined;
    // No key and no local endpoint means there is nothing to call: the offline
    // reading is the honest answer, not a 401 after a timeout.
    const apiKey = await this.apiKey();
    const local = /^https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?(?:\/|$)/i.test(baseUrl);
    if (!apiKey && !local) return undefined;
    const model = this.setting<string>("provider.model", DEFAULT_SETTINGS.model);
    const headers = parseHeaders(this.setting<Record<string, string>>("provider.extraHeaders", {}));
    return async (request) => {
      const client = new OpenAICompatClient({ baseUrl, apiKey, model, headers, timeoutMs: 45_000 });
      const result = await client.complete({
        messages: request.messages,
        temperature: request.temperature,
        maxTokens: request.maxTokens,
        responseFormat: request.responseFormat,
      });
      return { text: result.text, usage: result.usage };
    };
  }

  /** Apply the pending preview. Review items only land when `includeReview`. */
  async applyBrief(includeReview = false): Promise<void> {
    const pending = this.pendingBrief;
    if (!pending) return;
    const plan = includeReview
      ? planBriefMerge(this.persisted.doc?.brief ?? null, pending.plan.draft, {
          mode: pending.mode,
          acceptReview: true,
          now: Date.now(),
        })
      : pending.plan;
    const applied = plan.changes.filter((change) => change.status === "apply");
    if (!applied.length && this.persisted.doc) {
      this.pendingBrief = null;
      this.blockedReason = "Nothing to change: the description matched the session as it stands.";
      this.refresh();
      return;
    }
    const now = Date.now();
    this.persisted.doc = this.persisted.doc
      ? reviseSessionDoc(this.persisted.doc, plan.brief, {
          mode: pending.mode,
          description: pending.description,
          summary: summarizePlan(plan),
          changes: applied.map((change) => change.text),
          kept: plan.counts.kept,
        }, now)
      : createSessionDoc(plan.brief, now, pending.description);
    this.pendingBrief = null;
    this.syncBriefToTabs();
    if (!this.session || !this.session.active) this.session = setPresence(startSession(now, this.budget()), this.presence.presence());
    this.trail.push({
      kind: "note",
      target: "session",
      summary: `Session brief r${this.persisted.doc.brief.revision}: ${summarizePlan(plan)}`,
    });
    await this.persist();
    this.refresh();
  }

  async undoBrief(): Promise<void> {
    if (!this.persisted.doc) return;
    const undone = undoSessionDoc(this.persisted.doc, Date.now());
    if (!undone) {
      this.blockedReason = "There is nothing to undo yet.";
      this.refresh();
      return;
    }
    this.persisted.doc = undone;
    this.pendingBrief = null;
    this.syncBriefToTabs();
    await this.persist();
    this.refresh();
  }

  /** The brief owns goals and the session rule pack; the tabs show its state. */
  private syncBriefToTabs(): void {
    const doc = this.persisted.doc;
    if (!doc) return;
    this.persisted.goals = doc.brief.goals.map((goal) => ({ ...goal }));
    this.persisted.rulePacks = withBriefPacks(this.persisted.rulePacks, doc.brief);
  }

  private briefView(): BriefView | null {
    const doc = this.persisted.doc;
    if (!doc) return null;
    return {
      title: doc.brief.title,
      summary: doc.brief.summary,
      goals: doc.brief.goals.length,
      rules: doc.brief.rules.length,
      constraints: doc.brief.constraints.map((rule) => ({
        id: rule.id,
        text: rule.text,
        kind: rule.kind,
        pinned: rule.pinned,
      })),
      scope: [...doc.brief.scope],
      checks: { ...doc.brief.checks },
      revision: doc.brief.revision,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
      history: doc.history
        .slice(-6)
        .reverse()
        .map((entry) => ({ revision: entry.revision, at: entry.at, mode: entry.mode, summary: entry.summary })),
      canUndo: doc.snapshots.length > 0,
    };
  }

  private briefPlanView(): BriefPlanView | null {
    const pending = this.pendingBrief;
    if (!pending) return null;
    const plan = pending.plan;
    return {
      mode: pending.mode,
      source: pending.source,
      steps: pending.steps,
      changes: plan.changes.map((change) => ({
        section: change.section,
        action: change.action,
        status: change.status,
        text: change.text,
        ...(change.reason ? { reason: change.reason } : {}),
      })),
      counts: plan.counts,
      notes: pending.notes,
      description: pending.description,
      hasReview: plan.changes.some((change) => change.status === "review"),
    };
  }

  /** Goals are saved exactly what the form shows: text plus witness. */
  async saveGoals(goals: Goal[]): Promise<void> {
    this.persisted.goals = (Array.isArray(goals) ? goals : [])
      .filter((goal) => goal && typeof goal.text === "string" && goal.text.trim().length > 0)
      .map((goal, index) => ({
        id: typeof goal.id === "string" && goal.id ? goal.id : `g${index + 1}`,
        text: goal.text.trim(),
        witness: typeof goal.witness === "string" ? goal.witness.trim() : "",
      }));
    // Editing the goals in the sidebar is an explicit change: the brief follows
    // it, and the previous version stays in the undo stack.
    const doc = this.persisted.doc;
    if (doc) {
      this.persisted.doc = reviseSessionDoc(
        doc,
        { ...doc.brief, goals: this.persisted.goals.map((goal) => ({ ...goal })), revision: doc.brief.revision + 1 },
        {
          mode: "update",
          description: "goals edited in the sidebar",
          summary: `${this.persisted.goals.length} goal(s) saved from the Goals tab`,
          changes: this.persisted.goals.map((goal) => `goal: ${goal.text}`),
          kept: 0,
        },
      );
    }
    await this.persist();
    this.refresh();
  }

  async saveRules(packs: RulePack[]): Promise<void> {
    this.persisted.rulePacks = Array.isArray(packs) ? packs : [];
    // Only the session's own pack is mirrored into the brief; packs the
    // developer added by hand stay theirs alone.
    const doc = this.persisted.doc;
    const session = this.persisted.rulePacks.find((pack) => pack.id === SESSION_PACK_ID);
    if (doc && session) {
      this.persisted.doc = reviseSessionDoc(
        doc,
        {
          ...doc.brief,
          rules: session.rules.filter((rule) => rule.severity !== "off").map((rule) => ({ ...rule })),
          revision: doc.brief.revision + 1,
        },
        {
          mode: "update",
          description: "rules edited in the sidebar",
          summary: `${session.rules.length} rule(s) saved from the Rules tab`,
          changes: session.rules.map((rule) => `rule [${rule.severity}]: ${rule.text}`),
          kept: 0,
        },
      );
    }
    await this.persist();
    this.refresh();
  }

  async saveSettings(input: Partial<SettingsDraft>): Promise<void> {
    const current = this.settings();
    const next = normalizeSettings(input, current);
    if (input.extraHeaders !== undefined && normalizeHeaders(input.extraHeaders) === null) {
      this.blockedReason = "Extra headers must be a JSON object of string values; nothing was saved.";
      this.refresh();
      return;
    }
    const target = vscode.ConfigurationTarget.Workspace;
    const configuration = vscode.workspace.getConfiguration(CONFIG);
    const pairs: Array<[string, unknown]> = [
      ["provider.baseUrl", next.baseUrl],
      ["provider.model", next.model],
      ["provider.tiers", next.tiers],
      ["provider.extraHeaders", JSON.parse(next.extraHeaders) as Record<string, string>],
      ["session.budget", next.budget],
      ["dots.decayMinutes", next.decayMinutes],
      ["checks.correctness", next.correctnessCommand],
      ["checks.witness", next.witnessCommand],
      ["presence.idleSeconds", next.idleSeconds],
      ["context.budgetChars", next.contextChars],
      ["view.autoOpen", next.autoOpen],
    ];
    for (const [key, value] of pairs) {
      await configuration.update(key, value, target);
    }
    this.blockedReason = null;
    this.presence.setIdleMs(next.idleSeconds * 1000);
    this.engine.setPolicy({
      decayMs: next.decayMinutes * 60_000,
      now: Date.now(),
    });
    await this.persist();
    this.refresh();
  }

  async raiseSkill(skill: SkillId, level: SkillLevel): Promise<void> {
    this.persisted.skills = { ...this.persisted.skills, [skill]: level };
    await this.persist();
    this.refresh();
  }

  async setApiKey(): Promise<void> {
    const value = await vscode.window.showInputBox({
      title: "Tridot API key",
      prompt: "Stored in VS Code SecretStorage, never in settings.",
      password: true,
      ignoreFocusOut: true,
    });
    if (!value) return;
    await this.storeApiKey(value);
  }

  async storeApiKey(value: string): Promise<void> {
    if (!value.trim()) return;
    await this.context.secrets.store("tridot.apiKey", value.trim());
    vscode.window.showInformationMessage("Tridot API key saved to SecretStorage.");
    this.refresh();
  }

  async probe(): Promise<void> {
    const apiKey = (await this.context.secrets.get("tridot.apiKey")) ?? "";
    const client = new OpenAICompatClient({
      baseUrl: this.setting<string>("provider.baseUrl", DEFAULT_SETTINGS.baseUrl),
      apiKey,
      model: this.setting<string>("provider.model", DEFAULT_SETTINGS.model),
      headers: this.setting<Record<string, string>>("provider.extraHeaders", {}),
    });
    try {
      const report: CapabilityReport = await probeProvider(client);
      this.providerReport = {
        baseUrl: client.baseUrl,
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
    const dots = this.activePath ? this.dotsForPath(this.activePath) : emptyDots();
    return emptyPanelState({
      view: this.view,
      session: this.session,
      dots: dots ?? emptyDots(),
      activePath: this.activePath,
      proposal: this.proposal,
      goals: this.persisted.goals,
      rulePacks: this.persisted.rulePacks,
      skills: this.persisted.skills,
      trail: this.trail.list(),
      provider: {
        baseUrl: this.providerReport.baseUrl || this.setting<string>("provider.baseUrl", ""),
        model: this.providerReport.model || this.setting<string>("provider.model", ""),
        reachable: this.providerReport.reachable,
        streaming: this.providerReport.streaming,
        tools: this.providerReport.tools,
        notes: this.providerReport.notes,
      },
      settings: this.settings(),
      blockedReason: this.blockedReason,
      budget: { spent: this.session?.spent ?? 0, total: this.session?.budget ?? this.budget() },
      error: null,
      profile: this.profile
        ? {
            name: this.profile.name,
            correctnessCommand: this.profileCommands.correctness || this.profile.correctnessCommand,
            witnessCommand: this.profileCommands.witness || this.profile.witnessCommand,
          }
        : null,
      brief: this.briefView(),
      briefPlan: this.briefPlanView(),
      briefBusy: this.briefBusy,
    });
  }

  refresh(): void {
    // Advance the decay clock: without this the policy's `now` stays frozen at
    // activation, so evidence never goes stale for the length of a window.
    this.engine.setPolicy({ now: Date.now() });
    const state = this.state();
    this.viewProvider.update(state);
    this.page?.update(state);
    this.decorations.refresh();
    this.updateStatusBar(state);
  }

  dotsForPath(path: string): ElementDots | undefined {
    const element = this.engine.elementsIn(path)[0];
    if (!element) return undefined;
    // Every tracked file carries the three dots, grey until evidence turns them
    // green; hiding them while they are all "none" made them vanish.
    return this.engine.dots(element.id);
  }

  private settings(): SettingsDraft {
    const tiers = this.setting<Partial<ModelTiers>>("provider.tiers", DEFAULT_SETTINGS.tiers);
    return {
      baseUrl: this.setting<string>("provider.baseUrl", DEFAULT_SETTINGS.baseUrl),
      model: this.setting<string>("provider.model", DEFAULT_SETTINGS.model),
      tiers: { ...DEFAULT_SETTINGS.tiers, ...tiers },
      extraHeaders: JSON.stringify(this.setting<Record<string, string>>("provider.extraHeaders", {}), null, 2),
      budget: this.setting<number>("session.budget", DEFAULT_SETTINGS.budget),
      decayMinutes: this.setting<number>("dots.decayMinutes", DEFAULT_SETTINGS.decayMinutes),
      correctnessCommand: this.setting<string>("checks.correctness", DEFAULT_SETTINGS.correctnessCommand),
      witnessCommand: this.setting<string>("checks.witness", DEFAULT_SETTINGS.witnessCommand),
      idleSeconds: this.setting<number>("presence.idleSeconds", DEFAULT_SETTINGS.idleSeconds),
      contextChars: this.setting<number>("context.budgetChars", DEFAULT_SETTINGS.contextChars),
      autoOpen: this.setting<boolean>("view.autoOpen", DEFAULT_SETTINGS.autoOpen),
    };
  }

  private setting<T>(key: string, fallback: T): T {
    return vscode.workspace.getConfiguration(CONFIG).get<T>(key) ?? fallback;
  }

  private updateStatusBar(state: PanelState): void {
    const marks = state.dots
      ? state.dots.map((d, i) => `${["C", "X", "G"][i]}${d.state === "pass" ? "●" : d.state === "fail" ? "×" : "○"}`).join(" ")
      : "C○ X○ G○";
    this.statusBar.text = `$(circle-outline) ${marks} ${state.session ? `${state.budget.spent} step${state.budget.spent === 1 ? "" : "s"}` : "idle"}`;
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
    return this.setting<number>("session.budget", DEFAULT_BUDGET);
  }

  private async persist(): Promise<void> {
    this.persisted = {
      ...this.persisted,
      schema: 2,
      session: this.session,
      elements: this.engineElements(),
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
      case "saveSettings":
        await this.saveSettings(message.settings);
        return;
      case "apiKey":
        await this.storeApiKey(message.value);
        return;
      case "raiseSkill":
        await this.raiseSkill(message.skill, message.level);
        return;
      case "composeBrief":
        await this.composeBrief(message.description, message.mode);
        return;
      case "applyBrief":
        await this.applyBrief(message.includeReview === true);
        return;
      case "discardBrief":
        this.pendingBrief = null;
        this.refresh();
        return;
      case "undoBrief":
        await this.undoBrief();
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
      case "setApiKey":
        return this.setApiKey();
      case "refresh":
        return this.refresh();
      case "openPanel":
        return this.open("session");
      case "showSettings":
        return this.showSettings();
      default:
        return this.refresh();
    }
  }
}

/** Settings keep extra headers as JSON text; the client wants an object. */
function parseHeaders(value: unknown): Record<string, string> {
  const json = normalizeHeaders(value);
  if (!json) return {};
  try {
    const parsed = JSON.parse(json) as Record<string, string>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function summarizePlan(plan: BriefPlan): string {
  const parts: string[] = [];
  if (plan.counts.added) parts.push(`added ${plan.counts.added}`);
  if (plan.counts.review) parts.push(`${plan.counts.review} kept for review`);
  if (plan.counts.blocked) parts.push(`${plan.counts.blocked} blocked`);
  const kept = plan.counts.kept;
  return parts.length ? parts.join(", ") : kept ? `${kept} item(s) already in force` : "no change";
}

function matches(glob: string, path: string): boolean {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`^${escaped.replace(/\*\*/g, "\u0000").replace(/\*/g, "[^/]*").replace(/\u0000/g, ".*")}$`);
  return re.test(path);
}
