import type { ChatMessage } from "@tridot/provider";
import {
  FOUNDATIONAL_RULES,
  SESSION_CONSTRAINT_CAP,
  SESSION_GOAL_CAP,
  SESSION_RULE_CAP,
  SESSION_SCOPE_CAP,
  briefLines,
  heuristicDraft,
  type BriefDraft,
  type BriefMode,
  type ConstraintKind,
  type RuleSeverity,
  type SessionBrief,
} from "@tridot/core";

/**
 * Turning a developer's plain words into a session brief is its own skill: the
 * model reads the description, the project's detected profile and the brief
 * that is already in force, and returns a strict JSON draft. The draft is never
 * trusted — `planBriefMerge` in @tridot/core decides what may change — but a
 * malformed or unavailable model must never leave the developer with nothing,
 * so a deterministic extractor always runs as the floor.
 */

export interface BriefProfile {
  name?: string | null;
  languages?: string[];
  packageManager?: string | null;
  correctnessCommand?: string | null;
  witnessCommand?: string | null;
}

export interface CompileBriefInput {
  description: string;
  mode: BriefMode;
  current?: SessionBrief | null;
  profile?: BriefProfile | null;
  /** Extra context the extension already gathered (open file, top folders). */
  context?: string[];
}

export type BriefSource = "model" | "offline" | "fallback";

export interface BriefSkillStep {
  id: string;
  name: string;
  detail: string;
}

export interface CompiledBrief {
  draft: BriefDraft;
  source: BriefSource;
  /** What the compose skill actually did, in order. */
  steps: BriefSkillStep[];
  notes: string[];
  usage?: { promptTokens: number; completionTokens: number };
}

const MAX_DESCRIPTION = 4000;

export const BRIEF_SCHEMA_FIELDS = [
  "title",
  "summary",
  "goals[].text",
  "goals[].witness",
  "rules[].text",
  "rules[].severity",
  "rules[].pattern",
  "constraints[].text",
  "constraints[].kind",
  "checks.correctness",
  "checks.witness",
  "scope[]",
  "removeRules[]",
  "removeGoals[]",
] as const;

export function buildBriefSystemPrompt(): string {
  return [
    "You compose the session brief of a software project for Tridot.",
    "The brief is the durable contract of the session: its goals (each with a witness that proves it), its rules, its checks and the folders in scope.",
    "",
    "How to read the developer:",
    "- They write in English, Persian or a mix. Keep their meaning; write the brief in the language they used most.",
    "- Goals are outcomes the project must reach. A witness is one concrete, observable check of that outcome (a request and its response, a command and its expected result). If they gave no witness, use an empty string — never invent one.",
    "- Rules are short imperatives that constrain every edit (\"Never log access tokens\"). Put a regex in `pattern` only when the rule is literally about matching code (a banned call, an import, a header).",
    "- Constraints are softer project-wide promises: kind is `must`, `must-not` or `prefer`.",
    "- Checks are shell commands the project already uses. Use only commands the description or the project profile mentions.",
    "- Scope is a list of globs such as `src/api/**`. Omit it when the whole project is in play.",
    "- Only put into the draft what the description actually asks for. Do not add rules the developer never mentioned, and never repeat the untouchable rules below.",
    "",
    "These rules are untouchable. Never restate them, never change them, never list them for removal:",
    ...FOUNDATIONAL_RULES.map((rule) => `- ${rule.text}`),
    "",
    "If the developer asks to change or drop something that already exists, do exactly that and nothing else: use `removeRules` / `removeGoals` with the existing id, or give the new wording with the same id. Anything you leave out of the JSON stays as it is.",
    "",
    "Reply with one JSON object and nothing else:",
    '{"title":string,"summary":string,"goals":[{"text":string,"witness":string}],"rules":[{"id"?:string,"text":string,"severity":"off"|"warn"|"error","pattern"?:string}],"constraints":[{"text":string,"kind":"must"|"must-not"|"prefer"}],"checks":{"correctness"?:string,"witness"?:string},"scope":[string],"removeRules":[string],"removeGoals":[string]}',
    `Caps: at most ${SESSION_GOAL_CAP} goals, ${SESSION_RULE_CAP} rules, ${SESSION_CONSTRAINT_CAP} constraints, ${SESSION_SCOPE_CAP} scope globs.`,
  ].join("\n");
}

export function buildBriefMessages(input: CompileBriefInput): ChatMessage[] {
  const sections: string[] = [];
  const mode = input.mode === "create" ? "START a new session" : "UPDATE the session already in force";
  sections.push(`Task: ${mode}.`);
  if (input.current && input.current.goals.length) {
    sections.push(["", "Current brief (authoritative — keep everything you do not change):", ...briefLines(input.current)].join("\n"));
  }
  if (input.current?.constraints.length) {
    sections.push(
      [
        "",
        "Pinned rules (cannot be removed or reworded):",
        ...input.current.constraints.filter((rule) => rule.pinned).map((rule) => `- ${rule.text}`),
      ].join("\n"),
    );
  }
  const profile = input.profile;
  const profileLines: string[] = [];
  if (profile?.name) profileLines.push(`Stack: ${profile.name}`);
  if (profile?.packageManager) profileLines.push(`Package manager: ${profile.packageManager}`);
  if (profile?.correctnessCommand) profileLines.push(`Existing check command: ${profile.correctnessCommand}`);
  if (profile?.witnessCommand) profileLines.push(`Existing build command: ${profile.witnessCommand}`);
  if (profile?.languages?.length) profileLines.push(`Languages: ${profile.languages.join(", ")}`);
  if (profileLines.length) sections.push(["", "Project profile (auto-detected):", ...profileLines].join("\n"));
  if (input.context?.length) {
    sections.push(["", "Workspace context:", ...input.context.map((line) => `- ${line}`)].join("\n"));
  }
  sections.push(["", "The developer's words:", input.description.slice(0, MAX_DESCRIPTION)].join("\n"));
  sections.push(
    "",
    "Now emit the JSON draft for this description. Additions only unless the words ask to remove or change something by name.",
  );
  return [
    { role: "system", content: buildBriefSystemPrompt() },
    { role: "user", content: sections.join("\n") },
  ];
}

/**
 * Pull the first JSON object out of a model reply. Handles fenced blocks,
 * prose around the object, and the trailing commas models like to add.
 */
export function parseBriefReply(reply: string): BriefDraft | null {
  if (!reply) return null;
  const text = reply.replace(/```(?:json)?/gi, " ").trim();
  const candidates: string[] = [];
  const first = text.indexOf("{");
  const last = text.lastIndexOf("}");
  if (first >= 0 && last > first) candidates.push(text.slice(first, last + 1));
  candidates.push(text);
  for (const candidate of candidates) {
    const cleaned = candidate.replace(/,\s*([}\]])/g, "$1");
    try {
      const draft = draftFromJson(JSON.parse(cleaned));
      if (draft) return draft;
    } catch {
      // try the next candidate
    }
  }
  return null;
}

/** Validate untrusted JSON into a draft; null when it holds nothing usable. */
export function draftFromJson(input: unknown): BriefDraft | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;
  const str = (value: unknown, max = 240): string =>
    typeof value === "string" ? value.trim().slice(0, max) : "";
  const draft: BriefDraft = {};
  const title = str(raw.title, 120);
  if (title) draft.title = title;
  const summary = str(raw.summary, 400);
  if (summary) draft.summary = summary;

  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  const goals = list(raw.goals)
    .map((item) => {
      const goal = item as Record<string, unknown>;
      return { text: str(goal?.text), witness: str(goal?.witness) };
    })
    .filter((goal) => goal.text);
  if (goals.length) draft.goals = goals.slice(0, SESSION_GOAL_CAP);

  const rules = list(raw.rules)
    .map((item) => {
      const rule = item as Record<string, unknown>;
      return {
        id: str(rule?.id, 40) || undefined,
        text: str(rule?.text),
        severity: asSeverity(rule?.severity),
        pattern: str(rule?.pattern, 200) || undefined,
      };
    })
    .filter((rule) => rule.text);
  if (rules.length) draft.rules = rules.slice(0, SESSION_RULE_CAP);

  const constraints = list(raw.constraints)
    .map((item) => {
      const constraint = item as Record<string, unknown>;
      const kind = constraint?.kind;
      return {
        id: str(constraint?.id, 40) || undefined,
        text: str(constraint?.text),
        kind: kind === "must" || kind === "must-not" || kind === "prefer" ? (kind as ConstraintKind) : undefined,
      };
    })
    .filter((constraint) => constraint.text);
  if (constraints.length) draft.constraints = constraints.slice(0, SESSION_CONSTRAINT_CAP);

  const checks = (raw.checks ?? {}) as Record<string, unknown>;
  const correctness = str(checks.correctness, 200);
  const witness = str(checks.witness, 200);
  if (correctness || witness) draft.checks = { correctness, witness };

  const scope = list(raw.scope)
    .map((item) => str(item, 200))
    .filter(Boolean);
  if (scope.length) draft.scope = scope.slice(0, SESSION_SCOPE_CAP);

  const removeRules = list(raw.removeRules)
    .map((item) => str(item, 240))
    .filter(Boolean);
  if (removeRules.length) draft.removeRules = removeRules;
  const removeGoals = list(raw.removeGoals)
    .map((item) => str(item, 240))
    .filter(Boolean);
  if (removeGoals.length) draft.removeGoals = removeGoals;

  const hasContent =
    draft.title ||
    draft.summary ||
    draft.goals?.length ||
    draft.rules?.length ||
    draft.constraints?.length ||
    draft.checks ||
    draft.scope?.length ||
    draft.removeRules?.length ||
    draft.removeGoals?.length;
  return hasContent ? draft : null;
}

function asSeverity(value: unknown): RuleSeverity | undefined {
  return value === "off" || value === "warn" || value === "error" ? value : undefined;
}

export interface BriefComplete {
  (request: {
    messages: ChatMessage[];
    temperature?: number;
    maxTokens?: number;
    responseFormat?: { type: "json_object" };
    signal?: AbortSignal;
  }): Promise<{ text: string; usage?: { promptTokens: number; completionTokens: number } }>;
}

export interface CompileOptions {
  /** Model call. Omitted (or failing) means the offline extractor is used. */
  complete?: BriefComplete;
  signal?: AbortSignal;
  /** Skip the model even when a completion function exists. */
  offline?: boolean;
}

function countSteps(description: string, draft: BriefDraft, source: BriefSource): BriefSkillStep[] {
  const goals = draft.goals?.length ?? 0;
  const witnessless = draft.goals?.filter((goal) => !goal.witness).length ?? 0;
  const rules = draft.rules?.length ?? 0;
  const patterns = draft.rules?.filter((rule) => rule.pattern).length ?? 0;
  const commands = [draft.checks?.correctness, draft.checks?.witness].filter(Boolean);
  const scope = draft.scope?.length ?? 0;
  return [
    {
      id: "read",
      name: "Read the description",
      detail: `${description.trim().split(/\s+/).filter(Boolean).length} words${source === "model" ? " with the model" : " offline"}`,
    },
    {
      id: "goals",
      name: "Extract goals",
      detail: goals ? `${goals} goal${goals === 1 ? "" : "s"}, ${witnessless} still without a witness` : "no new goal named",
    },
    {
      id: "rules",
      name: "Extract rules and constraints",
      detail: rules || draft.constraints?.length
        ? `${rules} rule${rules === 1 ? "" : "s"}${patterns ? ` (${patterns} with a code pattern)` : ""}`
        : "nothing constraining named",
    },
    {
      id: "checks",
      name: "Find the proof commands",
      detail: commands.length ? commands.join(" · ") : "no command named",
    },
    {
      id: "scope",
      name: "Detect scope",
      detail: scope ? draft.scope!.join(", ") : "whole project",
    },
  ];
}

/**
 * Compile a description into a draft. The offline extractor always runs first
 * so there is a floor; the model replaces it when it answers with usable JSON.
 */
export async function compileBrief(input: CompileBriefInput, options: CompileOptions = {}): Promise<CompiledBrief> {
  const description = input.description.trim();
  const notes: string[] = [];
  const offline = heuristicDraft(description, { profile: input.profile ?? null });
  if (!description) {
    return { draft: {}, source: "offline", steps: [], notes: ["There was nothing to read."] };
  }
  if (!options.complete || options.offline) {
    return { draft: offline, source: "offline", steps: countSteps(description, offline, "offline"), notes };
  }
  try {
    const result = await options.complete({
      messages: buildBriefMessages(input),
      temperature: 0,
      maxTokens: 1200,
      responseFormat: { type: "json_object" },
      ...(options.signal ? { signal: options.signal } : {}),
    });
    const draft = parseBriefReply(result.text);
    if (!draft) {
      notes.push("The model's reply was not usable JSON; the offline reading was used instead.");
      return { draft: offline, source: "fallback", steps: countSteps(description, offline, "offline"), notes };
    }
    const merged = mergeOfflineGap(draft, offline);
    return {
      draft: merged,
      source: "model",
      steps: countSteps(description, merged, "model"),
      notes,
      ...(result.usage ? { usage: result.usage } : {}),
    };
  } catch (error) {
    notes.push(
      `The model could not be reached (${error instanceof Error ? error.message : String(error)}); the offline reading was used instead.`,
    );
    return { draft: offline, source: "fallback", steps: countSteps(description, offline, "offline"), notes };
  }
}

/**
 * Fill the gaps a model reply leaves: when the model names no goal at all but
 * the developer clearly stated one, keep the offline goal, and likewise for a
 * command the description contains verbatim.
 */
export function mergeOfflineGap(draft: BriefDraft, offline: BriefDraft): BriefDraft {
  const out: BriefDraft = { ...draft };
  if (!out.goals?.length && offline.goals?.length) out.goals = offline.goals;
  if (!out.rules?.length && offline.rules?.length) out.rules = offline.rules;
  if (!out.scope?.length && offline.scope?.length) out.scope = offline.scope;
  const checks = { ...(out.checks ?? {}) };
  if (!checks.correctness && offline.checks?.correctness) checks.correctness = offline.checks.correctness;
  if (!checks.witness && offline.checks?.witness) checks.witness = offline.checks.witness;
  if (checks.correctness || checks.witness) out.checks = checks;
  if (!out.title && offline.title) out.title = offline.title;
  if (!out.summary && offline.summary) out.summary = offline.summary;
  return out;
}
