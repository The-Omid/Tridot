import { stableId } from "./ids.js";
import type { Goal } from "./types.js";
import type { Rule, RulePack, RuleSeverity } from "./rules.js";

/**
 * The session brief is the durable story of a project: what it is for, the
 * goals with their witnesses, the rules the developer has agreed to, the
 * checks that count as proof, and the part of the tree that is in scope.
 *
 * It is built from the developer's own words and revised the same way. Every
 * change goes through `planBriefMerge`, which gives the rules already in the
 * brief priority over anything a new description claims: additions are applied,
 * rewording and removal need an explicit yes, and the pinned rules that make
 * Tridot's contract safe can never be removed at all.
 */

export const SESSION_PACK_ID = "session";
export const FOUNDATION_PACK_ID = "foundation";

export const SESSION_GOAL_CAP = 12;
export const SESSION_RULE_CAP = 24;
export const SESSION_CONSTRAINT_CAP = 24;
export const SESSION_SCOPE_CAP = 8;
export const DOC_HISTORY_LIMIT = 25;

export type BriefMode = "create" | "update";

export type ConstraintKind = "must" | "must-not" | "prefer";

export interface SessionConstraint {
  id: string;
  text: string;
  kind: ConstraintKind;
  /** Part of Tridot's own contract: never removed, reworded or downgraded. */
  pinned: boolean;
}

export interface SessionChecks {
  /** Command that keeps the Correctness dot honest. */
  correctness: string;
  /** Command that proves the goal (build / typecheck / acceptance test). */
  witness: string;
}

export interface SessionBrief {
  title: string;
  summary: string;
  goals: Goal[];
  rules: Rule[];
  constraints: SessionConstraint[];
  /** Globs the session rules claim; the whole project by default. */
  scope: string[];
  checks: SessionChecks;
  /** Monotonic revision number, bumped on every accepted change. */
  revision: number;
  updatedAt: number;
}

export interface BriefRevision {
  revision: number;
  at: number;
  mode: BriefMode;
  description: string;
  summary: string;
  /** Lines a developer can read: what actually changed. */
  changes: string[];
  kept: number;
}

/** The long-lived record. Goals, rules and history survive closing a session. */
export interface SessionDoc {
  schema: 1;
  createdAt: number;
  updatedAt: number;
  /** Last time the developer opened a session on this document. */
  openedAt: number;
  brief: SessionBrief;
  /** Newest last; capped at DOC_HISTORY_LIMIT. */
  history: BriefRevision[];
  /** Briefs as they were before each revision, for undo; newest last. */
  snapshots: SessionBrief[];
}

/**
 * The rules Tridot will not trade away, whatever a description asks for. They
 * are shown in the session view and fed to the agent; the merge refuses to let
 * a draft remove or reword them.
 */
export const FOUNDATIONAL_RULES: readonly SessionConstraint[] = [
  {
    id: "f-propose-only",
    text: "Changes are proposed, never written without the developer applying them.",
    kind: "must",
    pinned: true,
  },
  {
    id: "f-evidence",
    text: "Every dot claim carries evidence produced by a real check.",
    kind: "must",
    pinned: true,
  },
  {
    id: "f-witness",
    text: "Every goal has a witness example that must pass.",
    kind: "must",
    pinned: true,
  },
  {
    id: "f-smallest-edit",
    text: "The smallest edit that satisfies the goal; no drive-by refactors.",
    kind: "must",
    pinned: true,
  },
  {
    id: "f-no-secrets",
    text: "Secrets never enter source files, prompts or the trail.",
    kind: "must-not",
    pinned: true,
  },
  {
    id: "f-read-first",
    text: "Read the file instead of inventing paths, APIs or behaviour.",
    kind: "must",
    pinned: true,
  },
];

export function emptyBrief(now = 0): SessionBrief {
  return {
    title: "Project session",
    summary: "",
    goals: [],
    rules: [],
    constraints: FOUNDATIONAL_RULES.map((rule) => ({ ...rule })),
    scope: ["**/*"],
    checks: { correctness: "", witness: "" },
    revision: 1,
    updatedAt: now,
  };
}

/** Coerce untrusted JSON (from a model, a file or a webview) into a brief. */
export function normalizeBrief(input: unknown, now = 0): SessionBrief {
  const base = emptyBrief(now);
  if (!input || typeof input !== "object") return base;
  const raw = input as Partial<SessionBrief>;
  const text = (value: unknown, fallback: string, max = 400): string =>
    typeof value === "string" && value.trim() ? value.trim().slice(0, max) : fallback;
  const goals = Array.isArray(raw.goals) ? raw.goals : [];
  const rules = Array.isArray(raw.rules) ? raw.rules : [];
  const constraints = Array.isArray(raw.constraints) ? raw.constraints : [];
  const scope = Array.isArray(raw.scope) ? raw.scope.filter((s): s is string => typeof s === "string") : [];
  const checks = (raw.checks ?? {}) as Partial<SessionChecks>;
  return {
    title: text(raw.title, base.title, 120),
    summary: text(raw.summary, "", 400),
    goals: goals
      .filter((goal) => goal && typeof goal.text === "string" && goal.text.trim())
      .slice(0, SESSION_GOAL_CAP)
      .map((goal) => ({
        id: sanitizeId(goal.id, "g", goal.text),
        text: goal.text.trim().slice(0, 240),
        witness: typeof goal.witness === "string" ? goal.witness.trim().slice(0, 240) : "",
      })),
    rules: rules
      .filter((rule) => rule && typeof rule.text === "string" && rule.text.trim())
      .slice(0, SESSION_RULE_CAP)
      .map((rule) => ({
        id: sanitizeId(rule.id, "r", rule.text),
        text: rule.text.trim().slice(0, 240),
        severity: isSeverity(rule.severity) ? rule.severity : "warn",
      })),
    constraints: normalizeConstraints(constraints),
    scope: normalizeScope(scope),
    checks: {
      correctness: text(checks.correctness, "", 200),
      witness: text(checks.witness, "", 200),
    },
    revision:
      typeof raw.revision === "number" && Number.isFinite(raw.revision) && raw.revision > 0
        ? Math.floor(raw.revision)
        : 1,
    updatedAt: typeof raw.updatedAt === "number" && raw.updatedAt > 0 ? raw.updatedAt : now,
  };
}

function isSeverity(value: unknown): value is RuleSeverity {
  return value === "off" || value === "warn" || value === "error";
}

function normalizeConstraints(input: unknown[]): SessionConstraint[] {
  const out: SessionConstraint[] = FOUNDATIONAL_RULES.map((rule) => ({ ...rule }));
  const seen = new Set(out.map((rule) => normalizeText(rule.text)));
  for (const item of input) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Partial<SessionConstraint>;
    const text = typeof raw.text === "string" ? raw.text.trim().slice(0, 240) : "";
    if (!text) continue;
    const key = normalizeText(text);
    if (seen.has(key)) continue;
    if (out.length >= SESSION_CONSTRAINT_CAP) break;
    seen.add(key);
    out.push({
      id: sanitizeId(raw.id, "rule", text),
      text,
      kind: raw.kind === "must-not" || raw.kind === "prefer" ? raw.kind : "must",
      pinned: raw.pinned === true,
    });
  }
  return out;
}

export function normalizeScope(input: string[]): string[] {
  const out: string[] = [];
  for (const raw of input) {
    const glob = raw.trim().replace(/^\.\//, "").replace(/\/+$/, "");
    if (!glob) continue;
    const normalized = /[*?]/.test(glob) ? glob : `${glob}/**`;
    if (!out.includes(normalized)) out.push(normalized);
    if (out.length >= SESSION_SCOPE_CAP) break;
  }
  return out.length ? out : ["**/*"];
}

/** True when an existing glob already covers `glob` (e.g. `src/**` covers `src/api/**`). */
export function scopeCovers(scope: string[], glob: string): boolean {
  for (const existing of scope) {
    if (existing === "**/*" || existing === glob) return true;
    if (existing.endsWith("/**")) {
      const prefix = existing.slice(0, -3);
      if (glob === prefix || glob.startsWith(`${prefix}/`)) return true;
    }
  }
  return false;
}

export function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[\u064a\u0649]/g, "\u06cc")
    .replace(/\u0643/g, "\u06a9")
    .replace(/\u200c/g, " ")
    .replace(/[.,;:!?\u061f\u060c\u061b"'«»()[\]{}]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function sanitizeId(value: unknown, prefix: string, text: string): string {
  if (typeof value === "string" && /^[a-z0-9][a-z0-9-_]{1,40}$/i.test(value.trim())) return value.trim();
  const words = normalizeText(text).split(" ").filter((word) => /^[a-z0-9][a-z0-9-]*$/.test(word));
  if (words.length >= 2) return `${prefix}-${words.slice(0, 3).join("-")}`.slice(0, 48);
  return `${prefix}-${stableId(prefix, text)}`;
}

/** What a description (or a model reply) proposes. Never trusted as-is. */
export interface BriefDraftGoal {
  text: string;
  witness?: string;
}

export interface BriefDraftRule {
  id?: string;
  text: string;
  severity?: RuleSeverity;
  pattern?: string;
}

export interface BriefDraft {
  title?: string;
  summary?: string;
  goals?: BriefDraftGoal[];
  rules?: BriefDraftRule[];
  constraints?: Array<{ id?: string; text: string; kind?: ConstraintKind }>;
  scope?: string[];
  checks?: Partial<SessionChecks>;
  /** Explicit asks to take something away. These always need a yes. */
  removeRules?: string[];
  removeGoals?: string[];
}

export type BriefChangeStatus = "apply" | "review" | "blocked";
export type BriefSection = "title" | "summary" | "goal" | "rule" | "constraint" | "check" | "scope";
export type BriefAction = "add" | "keep" | "update" | "remove" | "skip";

export interface BriefChange {
  section: BriefSection;
  action: BriefAction;
  status: BriefChangeStatus;
  id?: string;
  /** One readable line, e.g. `rule: never log tokens`. */
  text: string;
  reason?: string;
}

export interface BriefPlan {
  mode: BriefMode;
  acceptedReview: boolean;
  /** The brief after every auto-applied change. */
  brief: SessionBrief;
  changes: BriefChange[];
  dropped: string[];
  counts: { added: number; kept: number; review: number; blocked: number };
  /** Kept so a second plan can accept the review items without re-asking. */
  draft: BriefDraft;
}

export interface MergeOptions {
  now?: number;
  mode?: BriefMode;
  /** Accept the changes that would otherwise wait for the developer's yes. */
  acceptReview?: boolean;
}

export function planBriefMerge(
  current: SessionBrief | null,
  draft: BriefDraft,
  options: MergeOptions = {},
): BriefPlan {
  const now = options.now ?? Date.now();
  const mode = options.mode ?? (current ? "update" : "create");
  const acceptReview = options.acceptReview === true;
  const before = current ? normalizeBrief(current, now) : emptyBrief(now);
  const next: SessionBrief = {
    ...before,
    goals: before.goals.map((goal) => ({ ...goal })),
    rules: before.rules.map((rule) => ({ ...rule })),
    constraints: before.constraints.map((rule) => ({ ...rule })),
    scope: [...before.scope],
    checks: { ...before.checks },
    updatedAt: now,
  };
  const changes: BriefChange[] = [];
  const dropped: string[] = [];
  const pinnedText = new Set(FOUNDATIONAL_RULES.map((rule) => normalizeText(rule.text)));
  const pinnedIds = new Set(FOUNDATIONAL_RULES.map((rule) => rule.id));

  const decide = (
    section: BriefSection,
    action: BriefAction,
    text: string,
    detail?: { id?: string; reason?: string; auto?: boolean; blocked?: boolean },
  ): boolean => {
    // Additions are safe and get applied; anything that alters or removes what
    // the developer already agreed to waits for a yes (unless it is blocked).
    const status: BriefChangeStatus = detail?.blocked
      ? "blocked"
      : action === "add" || detail?.auto === true || acceptReview
        ? "apply"
        : "review";
    changes.push({ section, action, status, id: detail?.id, text, reason: detail?.reason });
    return status === "apply";
  };

  // Title and summary: the existing wording wins; a rewrite waits for a yes.
  const beforeHasContent = before.goals.length > 0 || before.rules.length > 0 || before.title !== "Project session";
  const incomingTitle = typeof draft.title === "string" ? draft.title.trim().slice(0, 120) : "";
  if (incomingTitle && (!beforeHasContent || !before.title.trim() || before.title === "Project session")) {
    next.title = incomingTitle;
    decide("title", "update", `title: ${incomingTitle}`, { auto: true });
  } else if (incomingTitle && normalizeText(incomingTitle) !== normalizeText(before.title)) {
    decide("title", "update", `title: ${incomingTitle}`, {
      reason: "the current title stays until you confirm",
    });
  }
  const incomingSummary = typeof draft.summary === "string" ? draft.summary.trim().slice(0, 400) : "";
  if (incomingSummary && (!before.summary.trim() || !beforeHasContent)) {
    next.summary = incomingSummary;
    decide("summary", "update", `summary: ${ellipsis(incomingSummary, 90)}`, { auto: true });
  } else if (incomingSummary && normalizeText(incomingSummary) !== normalizeText(before.summary)) {
    decide("summary", "update", `summary: ${ellipsis(incomingSummary, 90)}`, {
      reason: "the current summary stays until you confirm",
    });
  }

  // Goals. A new goal is added; a missing witness is filled; nothing existing
  // is reworded or dropped without a yes.
  for (const incoming of draft.goals ?? []) {
    const text = typeof incoming?.text === "string" ? incoming.text.trim().slice(0, 240) : "";
    if (!text) continue;
    const witness = typeof incoming.witness === "string" ? incoming.witness.trim().slice(0, 240) : "";
    const existing = next.goals.find((goal) => normalizeText(goal.text) === normalizeText(text));
    if (existing) {
      if (!existing.witness && witness) {
        existing.witness = witness;
        decide("goal", "update", `goal witness: ${text}`, { id: existing.id, auto: true });
      } else {
        decide("goal", "keep", `goal already in the session: ${text}`, { id: existing.id });
      }
      continue;
    }
    if (next.goals.length >= SESSION_GOAL_CAP) {
      dropped.push(`goal over the ${SESSION_GOAL_CAP}-goal cap: ${text}`);
      changes.push({ section: "goal", action: "skip", status: "blocked", text, reason: "goal cap reached" });
      continue;
    }
    const goal: Goal = { id: sanitizeId(undefined, "g", text), text, witness };
    next.goals.push(goal);
    decide("goal", "add", `goal: ${text}${witness ? ` — witness: ${witness}` : " (no witness yet)"}`, {
      id: goal.id,
      auto: true,
    });
  }

  for (const remove of draft.removeGoals ?? []) {
    const key = normalizeText(String(remove));
    const index = next.goals.findIndex((goal) => goal.id === remove || normalizeText(goal.text) === key);
    if (index < 0) continue;
    const goal = next.goals[index]!;
    if (next.goals.length === 1) {
      decide("goal", "remove", `goal: ${goal.text}`, {
        id: goal.id,
        blocked: true,
        reason: "a session needs at least one goal",
      });
      continue;
    }
    if (decide("goal", "remove", `remove goal: ${goal.text}`, { id: goal.id })) next.goals.splice(index, 1);
  }

  // Session rules.
  for (const incoming of draft.rules ?? []) {
    const text = typeof incoming?.text === "string" ? incoming.text.trim().slice(0, 240) : "";
    if (!text) continue;
    const pattern = typeof incoming.pattern === "string" ? incoming.pattern.trim().slice(0, 200) : "";
    const severity: RuleSeverity = isSeverity(incoming.severity)
      ? incoming.severity
      : pattern
        ? "error"
        : "warn";
    const rawId = typeof incoming.id === "string" ? incoming.id.trim() : "";
    const existingById = rawId ? next.rules.find((rule) => rule.id === rawId) : undefined;
    const existingByText = next.rules.find((rule) => normalizeText(rule.text) === normalizeText(text));
    const existing = existingById ?? existingByText;

    if (rawId && pinnedIds.has(rawId)) {
      decide("rule", "update", `rule: ${text}`, {
        id: rawId,
        blocked: true,
        reason: "this id belongs to a pinned Tridot rule",
      });
      continue;
    }
    if (pinnedText.has(normalizeText(text))) {
      decide("rule", "keep", `rule already pinned by Tridot: ${text}`, { id: rawId || undefined });
      continue;
    }
    if (existing) {
      if (normalizeText(existing.text) === normalizeText(text)) {
        decide("rule", "keep", `rule already in force: ${existing.text}`, { id: existing.id });
      } else if (acceptReview) {
        existing.text = text;
        existing.severity = severity;
        decide("rule", "update", `rule: ${text}`, { id: existing.id, auto: true });
      } else {
        decide("rule", "update", `rule: ${existing.text} → ${text}`, {
          id: existing.id,
          reason: "changes an existing rule; it stays as written until you confirm",
        });
      }
      continue;
    }
    if (next.rules.length >= SESSION_RULE_CAP) {
      dropped.push(`rule over the ${SESSION_RULE_CAP}-rule cap: ${text}`);
      changes.push({ section: "rule", action: "skip", status: "blocked", text, reason: "rule cap reached" });
      continue;
    }
    const rule: Rule = { id: sanitizeId(rawId || undefined, "r", text), text, severity };
    next.rules.push(rule);
    decide("rule", "add", `rule [${severity}]: ${text}`, { id: rule.id, auto: true });
  }

  for (const remove of draft.removeRules ?? []) {
    const key = normalizeText(String(remove));
    const constraint = next.constraints.find(
      (rule) => rule.id === remove || normalizeText(rule.text) === key,
    );
    if (constraint) {
      if (constraint.pinned) {
        decide("constraint", "remove", `constraint: ${constraint.text}`, {
          id: constraint.id,
          blocked: true,
          reason: "pinned rule: it cannot be removed",
        });
      } else if (decide("constraint", "remove", `remove constraint: ${constraint.text}`, { id: constraint.id })) {
        next.constraints = next.constraints.filter((rule) => rule !== constraint);
      }
      continue;
    }
    const index = next.rules.findIndex((rule) => rule.id === remove || normalizeText(rule.text) === key);
    if (index < 0) continue;
    const rule = next.rules[index]!;
    if (pinnedIds.has(rule.id) || pinnedText.has(normalizeText(rule.text))) {
      decide("rule", "remove", `rule: ${rule.text}`, {
        id: rule.id,
        blocked: true,
        reason: "pinned rule: it cannot be removed",
      });
      continue;
    }
    if (decide("rule", "remove", `remove rule: ${rule.text}`, { id: rule.id })) next.rules.splice(index, 1);
  }

  // Constraints, with the pinned ones always present.
  for (const incoming of draft.constraints ?? []) {
    const text = typeof incoming?.text === "string" ? incoming.text.trim().slice(0, 240) : "";
    if (!text) continue;
    const key = normalizeText(text);
    if (next.constraints.some((rule) => normalizeText(rule.text) === key)) {
      decide("constraint", "keep", `constraint already in the session: ${text}`);
      continue;
    }
    if (pinnedText.has(key)) continue;
    if (next.constraints.length >= SESSION_CONSTRAINT_CAP) {
      dropped.push(`constraint over the ${SESSION_CONSTRAINT_CAP}-item cap: ${text}`);
      continue;
    }
    const constraint: SessionConstraint = {
      id: sanitizeId(incoming.id, "rule", text),
      text,
      kind: incoming.kind === "must-not" || incoming.kind === "prefer" ? incoming.kind : "must",
      pinned: false,
    };
    next.constraints.push(constraint);
    decide("constraint", "add", `constraint (${constraint.kind}): ${text}`, { id: constraint.id, auto: true });
  }

  // Checks: fill the blanks automatically; replacing a working command needs a yes.
  const checks = draft.checks ?? {};
  for (const key of ["correctness", "witness"] as const) {
    const value = typeof checks[key] === "string" ? (checks[key] as string).trim().slice(0, 200) : "";
    if (!value) continue;
    if (!next.checks[key]) {
      next.checks[key] = value;
      decide("check", "add", `${key} check: ${value}`, { auto: true });
    } else if (next.checks[key] !== value) {
      if (acceptReview) {
        next.checks[key] = value;
        decide("check", "update", `${key} check: ${value}`, { auto: true });
      } else {
        decide("check", "update", `${key} check: ${next.checks[key]} → ${value}`, {
          reason: "replaces the current check; it stays until you confirm",
        });
      }
    } else {
      decide("check", "keep", `${key} check already set: ${value}`);
    }
  }

  // Scope only widens. A `**/*` brief already covers everything, so narrower
  // globs add nothing; narrowing never happens silently. A brand-new brief
  // adopts what the description named.
  if (draft.scope?.length) {
    const incomingScope = normalizeScope(draft.scope.filter((s): s is string => typeof s === "string"));
    if (!current) {
      next.scope = incomingScope;
      decide("scope", "add", `scope: ${incomingScope.join(", ")}`, { auto: true });
    } else {
      const added = incomingScope.filter(
        (glob) => !next.scope.includes(glob) && !scopeCovers(next.scope, glob),
      );
      if (added.length) {
        next.scope = [...next.scope, ...added].slice(0, SESSION_SCOPE_CAP);
        decide("scope", "add", `scope: ${added.join(", ")}`, { auto: true });
      }
    }
  }

  // Pinned rules are re-seeded last so a merge can never lose them.
  for (const pinned of FOUNDATIONAL_RULES) {
    const present = next.constraints.find((rule) => rule.id === pinned.id);
    if (!present) next.constraints.unshift({ ...pinned });
    else present.pinned = true;
  }
  next.constraints = next.constraints.slice(0, SESSION_CONSTRAINT_CAP);
  next.updatedAt = now;
  if (changes.some((change) => change.status === "apply")) next.revision = before.revision + 1;

  const counts = { added: 0, kept: 0, review: 0, blocked: 0 };
  for (const change of changes) {
    if (change.status === "apply" && change.action === "add") counts.added++;
    else if (change.status === "apply" && change.action === "keep") counts.kept++;
    else if (change.status === "review") counts.review++;
    else if (change.status === "blocked") counts.blocked++;
  }
  return { mode, acceptedReview: acceptReview, brief: next, changes, dropped, counts, draft };
}

/** The packs the session owns. Manual packs in the Rules tab are left alone. */
export function briefRulePacks(brief: SessionBrief): RulePack[] {
  const foundation: RulePack = {
    id: FOUNDATION_PACK_ID,
    name: "Tridot foundation",
    scope: ["**/*"],
    priority: 100,
    // Warn, not error: these are promises to the developer, not code patterns
    // that can be regex-tested against a file.
    rules: FOUNDATIONAL_RULES.map((rule) => ({
      id: rule.id,
      text: rule.text,
      severity: "warn" as RuleSeverity,
    })),
  };
  return [
    foundation,
    {
      id: SESSION_PACK_ID,
      name: "Session",
      scope: brief.scope.length ? brief.scope : ["**/*"],
      priority: 50,
      rules: brief.rules.map((rule) => ({ ...rule })),
    },
  ];
}

/** Merge the session-owned packs into the workspace packs without touching the rest. */
export function withBriefPacks(packs: RulePack[], brief: SessionBrief | null): RulePack[] {
  if (!brief) return packs;
  const owned = new Set([SESSION_PACK_ID, FOUNDATION_PACK_ID]);
  return [...packs.filter((pack) => !owned.has(pack.id)), ...briefRulePacks(brief)];
}

/** Short lines for prompts and the sidebar. */
export function briefLines(brief: SessionBrief): string[] {
  const lines = [`Title: ${brief.title}`];
  if (brief.summary) lines.push(`Summary: ${brief.summary}`);
  if (brief.goals.length) {
    lines.push("Goals:");
    for (const goal of brief.goals) {
      lines.push(`- ${goal.text}${goal.witness ? ` — witness: ${goal.witness}` : " — witness missing"}`);
    }
  }
  if (brief.rules.length) {
    lines.push("Rules:");
    for (const rule of brief.rules) lines.push(`- [${rule.severity}] ${rule.text}`);
  }
  const constraints = brief.constraints.filter((rule) => !rule.pinned);
  if (constraints.length) {
    lines.push("Constraints:");
    for (const rule of constraints) lines.push(`- (${rule.kind}) ${rule.text}`);
  }
  if (brief.scope.length) lines.push(`Scope: ${brief.scope.join(", ")}`);
  if (brief.checks.correctness) lines.push(`Checks: ${brief.checks.correctness}`);
  if (brief.checks.witness) lines.push(`Witness: ${brief.checks.witness}`);
  return lines;
}

/**
 * Deterministic extraction used with no model (or when its reply cannot be
 * parsed): it reads goals, rules, checks and scope out of the developer's own
 * sentences in English or Persian. Conservative on purpose — an item it is not
 * sure about is left for the model, not guessed into a rule.
 */
export function heuristicDraft(
  description: string,
  options: { profile?: { correctnessCommand?: string | null; witnessCommand?: string | null } | null } = {},
): BriefDraft {
  const raw = description.replace(/\r/g, "").trim();
  const draft: BriefDraft = { goals: [], rules: [], constraints: [], scope: [], checks: {} };
  if (!raw) return draft;

  const lines = raw
    .split(/\n+/)
    .flatMap((line) => (line.length > 240 ? line.split(/(?<=[.!?\u061f\u3002])\s+/g) : [line]))
    .map((line) => line.replace(/^\s*(?:[-*\u2022]|\d+[.)])\s+/, "").trim())
    .filter(Boolean);

  const goalCue = /\b(goal|we want|i want|so that|support|implement|build|add|ship|allow|let users)\b|\u0647\u062f\u0641|\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645|\u0645\u06cc\u062e\u0648\u0627\u0645|\u0645\u06cc\u200c\u062e\u0648\u0627\u06cc\u0645|\u0628\u0627\u06cc\u062f \u0628\u062a\u0648\u0627\u0646\u062f|\u0627\u0636\u0627\u0641\u0647 \u06a9\u0646|\u0628\u0633\u0627\u0632/i;
  const ruleCue = /\b(never|must not|mustn't|do not|don't|avoid|always|only|no more|forbidden|prohibited)\b|\u0646\u0628\u0627\u06cc\u062f|\u0647\u0631\u06af\u0632|\u0645\u0645\u0646\u0648\u0639|\u0647\u0645\u06cc\u0634\u0647|\u0627\u062c\u062a\u0646\u0627\u0628|\u0642\u0627\u0646\u0648\u0646|\u0645\u062c\u0627\u0632 \u0646\u06cc\u0633\u062a|\u0627\u0633\u062a\u0641\u0627\u062f\u0647 \u0646\u06a9\u0646/i;
  const witnessCue = /^(witness|proof|example|\u0645\u062b\u0627\u0644|\u0627\u062b\u0628\u0627\u062a|\u062a\u0633\u062a \u067e\u0630\u06cc\u0631\u0634)\s*[:\uff1a-]\s*/i;
  const commandPattern =
    /\b((?:npm|pnpm|yarn|bun)(?:\s+run)?\s+(?:test|build|lint|typecheck|check)|npx\s+(?:vitest|jest|tsc)|pytest|go\s+test(?:\s+\.\/\.\.\.)?|cargo\s+(?:test|build)|make(?:\s+\w+)?|mvn\s+\w+|\.\/gradlew\s+\w+|vitest|jest|tsc(?:\s+-p\s+\S+)?)\b/i;

  const goals = draft.goals ?? [];
  let title = "";
  const summaryParts: string[] = [];
  let sawFirstLine = false;

  for (const line of lines) {
    const witness = line.match(witnessCue);
    if (witness) {
      const last = goals[goals.length - 1];
      if (last && !last.witness) last.witness = line.replace(witnessCue, "").trim().slice(0, 240);
      continue;
    }

    const command = line.match(commandPattern);
    if (command) {
      const value = command[0];
      const isBuild = /\b(build|lint|typecheck|tsc|make|mvn|gradlew)\b/i.test(value);
      const isTest = /\b(test|vitest|jest|pytest)\b/i.test(value);
      const checks = draft.checks ?? {};
      if (isTest && !checks.correctness) checks.correctness = value;
      else if (isBuild && !checks.witness) checks.witness = value;
      else if (!isTest && !isBuild && !checks.correctness) checks.correctness = value;
      draft.checks = checks;
      // A command line is a check, not a goal; long prose around it still
      // contributes to the summary.
      if (line.length < 90) {
        sawFirstLine = true;
        continue;
      }
    }

    const isNegative = ruleCue.test(line) && !/\u0628\u0627\u06cc\u062f \u0628\u062a\u0648\u0627\u0646\u062f/.test(line);
    if (isNegative) {
      const cleaned = line.replace(/^(?:rule\s*[:\uff1a-]\s*)/i, "").trim();
      const pattern = cleaned.match(/`([^`]+)`/)?.[1] ?? "";
      draft.rules?.push({
        text: cleaned,
        pattern: pattern ? escapeRegExp(pattern) : undefined,
      });
      draft.constraints?.push({ text: cleaned, kind: "must-not" });
      sawFirstLine = true;
      continue;
    }
    if (goalCue.test(line)) {
      const cleaned = line.replace(/^(?:goal|aim|objective|\u0647\u062f\u0641)\s*[:\uff1a-]\s*/i, "").trim();
      goals.push({ text: cleaned, witness: "" });
      sawFirstLine = true;
      continue;
    }
    if (!sawFirstLine && line.length >= 8 && line.length <= 80) {
      title = line.replace(/[.!?\u061f]$/, "").trim();
      sawFirstLine = true;
      continue;
    }
    if (line.length >= 30) summaryParts.push(line);
    sawFirstLine = true;
  }

  // Explicit scope globs such as `src/api/**`, `app/` or `packages/core`.
  for (const match of raw.matchAll(/(?:^|\s)(\.?\/?(?:[a-z0-9_.-]+\/)+[a-z0-9_.*-]*\/?)/gi)) {
    const value = match[1]!.trim();
    if (value.includes("://") || value.startsWith("//") || /^\d/.test(value)) continue;
    const scope = draft.scope ?? [];
    if (!scope.includes(value)) scope.push(value);
    draft.scope = scope;
    if (scope.length >= SESSION_SCOPE_CAP) break;
  }

  draft.title = title || undefined;
  const structured = goals.length > 0 || (draft.rules?.length ?? 0) > 0 || Boolean(draft.checks?.correctness || draft.checks?.witness);
  draft.summary = (summaryParts.join(" ").trim() || (structured ? "" : raw.slice(0, 280))).slice(0, 400) || undefined;
  if (goals.length === 0) delete draft.goals;
  if (!draft.rules?.length) delete draft.rules;
  if (!draft.constraints?.length) delete draft.constraints;
  if (!draft.scope?.length) delete draft.scope;
  const checks = draft.checks ?? {};
  if (!checks.correctness && options.profile?.correctnessCommand) checks.correctness = options.profile.correctnessCommand;
  if (!checks.witness && options.profile?.witnessCommand) checks.witness = options.profile.witnessCommand;
  draft.checks = checks;
  return draft;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function ellipsis(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}\u2026` : value;
}

export function createSessionDoc(brief: SessionBrief, now = Date.now(), description = ""): SessionDoc {
  const normalized = normalizeBrief(brief, now);
  return {
    schema: 1,
    createdAt: now,
    updatedAt: now,
    openedAt: now,
    brief: normalized,
    history: [
      {
        revision: normalized.revision,
        at: now,
        mode: "create",
        description: description.slice(0, 500),
        summary: `Session started: ${normalized.title}`,
        changes: briefLines(normalized),
        kept: 0,
      },
    ],
    snapshots: [],
  };
}

export function reviseSessionDoc(
  doc: SessionDoc,
  brief: SessionBrief,
  revision: Omit<BriefRevision, "revision" | "at"> & { at?: number },
  now = Date.now(),
): SessionDoc {
  const next = normalizeBrief(brief, now);
  const snapshots = [...doc.snapshots, normalizeBrief(doc.brief, doc.updatedAt)].slice(-DOC_HISTORY_LIMIT);
  const history = [
    ...doc.history,
    {
      revision: next.revision,
      at: revision.at ?? now,
      mode: revision.mode,
      description: revision.description.slice(0, 500),
      summary: revision.summary,
      changes: revision.changes.slice(0, 30),
      kept: revision.kept,
    },
  ].slice(-DOC_HISTORY_LIMIT);
  return { ...doc, updatedAt: now, brief: next, snapshots, history };
}

/** Put the previous brief back. Returns null when there is nothing to undo. */
export function undoSessionDoc(doc: SessionDoc, now = Date.now()): SessionDoc | null {
  const previous = doc.snapshots[doc.snapshots.length - 1];
  if (!previous) return null;
  const restored: SessionBrief = {
    ...normalizeBrief(previous, doc.updatedAt),
    revision: doc.brief.revision + 1,
    updatedAt: now,
  };
  const history = [
    ...doc.history,
    {
      revision: restored.revision,
      at: now,
      mode: "update" as BriefMode,
      description: "Undo",
      summary: `Reverted to revision ${previous.revision}`,
      changes: ["restored the previous brief"],
      kept: 0,
    },
  ].slice(-DOC_HISTORY_LIMIT);
  return {
    ...doc,
    updatedAt: now,
    brief: restored,
    history,
    snapshots: doc.snapshots.slice(0, -1),
  };
}

export function normalizeSessionDoc(input: unknown, now = 0): SessionDoc | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Partial<SessionDoc>;
  if (raw.schema !== 1 || !raw.brief) return null;
  const brief = normalizeBrief(raw.brief, now);
  const history = Array.isArray(raw.history)
    ? raw.history
        .filter((item) => item && typeof item.revision === "number")
        .slice(-DOC_HISTORY_LIMIT)
        .map((item) => ({
          revision: Math.floor(item.revision),
          at: typeof item.at === "number" ? item.at : now,
          mode: item.mode === "create" ? ("create" as BriefMode) : ("update" as BriefMode),
          description: typeof item.description === "string" ? item.description.slice(0, 500) : "",
          summary: typeof item.summary === "string" ? item.summary.slice(0, 300) : "",
          changes: Array.isArray(item.changes)
            ? item.changes.filter((c): c is string => typeof c === "string").slice(0, 30)
            : [],
          kept: typeof item.kept === "number" ? item.kept : 0,
        }))
    : [];
  const snapshots = Array.isArray(raw.snapshots)
    ? raw.snapshots.slice(-DOC_HISTORY_LIMIT).map((snapshot) => normalizeBrief(snapshot, now))
    : [];
  return {
    schema: 1,
    createdAt: typeof raw.createdAt === "number" && raw.createdAt > 0 ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === "number" && raw.updatedAt > 0 ? raw.updatedAt : now,
    openedAt: typeof raw.openedAt === "number" && raw.openedAt > 0 ? raw.openedAt : now,
    brief,
    history,
    snapshots,
  };
}
