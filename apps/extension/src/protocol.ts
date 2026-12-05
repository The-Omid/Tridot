import type {
  ElementDots,
  Goal,
  RulePack,
  SessionState,
  SkillId,
  SkillLevel,
  TrailEntry,
} from "@tridot/core";
import type { Proposal } from "@tridot/agent";

export type ViewName = "session" | "results" | "goals" | "rules" | "trail" | "settings";

export const VIEWS: ViewName[] = ["session", "results", "goals", "rules", "trail", "settings"];

export const VIEW_ID = "tridot.session";

export interface ProviderInfo {
  baseUrl: string;
  model: string;
  reachable: boolean;
  streaming: boolean;
  tools: boolean;
  notes: string[];
}

export interface ModelTiers {
  fast: string;
  balanced: string;
  deep: string;
}

/** The editable settings surfaced on the Settings page and in the sidebar tab. */
export interface SettingsDraft {
  baseUrl: string;
  model: string;
  tiers: ModelTiers;
  /** Extra gateway headers as JSON text, so the page can show and validate them. */
  extraHeaders: string;
  budget: number;
  decayMinutes: number;
  correctnessCommand: string;
  witnessCommand: string;
  idleSeconds: number;
  contextChars: number;
  autoOpen: boolean;
}

export const DEFAULT_SETTINGS: SettingsDraft = {
  baseUrl: "https://api.openai.com/v1",
  model: "gpt-4o-mini",
  tiers: { fast: "gpt-4o-mini", balanced: "gpt-4o", deep: "o3" },
  extraHeaders: "{}",
  budget: 5,
  decayMinutes: 10,
  correctnessCommand: "",
  witnessCommand: "",
  idleSeconds: 60,
  contextChars: 12_000,
  autoOpen: true,
};

export interface PanelState {
  view: ViewName;
  session: SessionState | null;
  dots: ElementDots | null;
  activePath: string | null;
  proposal: Proposal | null;
  goals: Goal[];
  rulePacks: RulePack[];
  skills: Partial<Record<SkillId, SkillLevel>>;
  trail: TrailEntry[];
  provider: ProviderInfo;
  settings: SettingsDraft;
  /** Human-readable reason the agent will not propose, when it will not. */
  blockedReason: string | null;
  budget: { spent: number; total: number };
  error: string | null;
  /** Auto-detected project profile, shown at the top of the sidebar. */
  profile: { name: string; correctnessCommand: string | null; witnessCommand: string | null } | null;
  /** The durable session brief, when one has been composed. */
  brief: BriefView | null;
  /** A composed-but-not-applied change to the brief. */
  briefPlan: BriefPlanView | null;
  /** True while the model is reading a description. */
  briefBusy: boolean;
}

export interface BriefHistoryView {
  revision: number;
  at: number;
  mode: "create" | "update";
  summary: string;
}

export interface BriefView {
  title: string;
  summary: string;
  goals: number;
  rules: number;
  constraints: Array<{ id: string; text: string; kind: string; pinned: boolean }>;
  scope: string[];
  checks: { correctness: string; witness: string };
  revision: number;
  createdAt: number;
  updatedAt: number;
  history: BriefHistoryView[];
  canUndo: boolean;
}

export type BriefChangeStatus = "apply" | "review" | "blocked";

export interface BriefPlanView {
  mode: "create" | "update";
  source: "model" | "offline" | "fallback";
  steps: Array<{ id: string; name: string; detail: string }>;
  changes: Array<{
    section: string;
    action: string;
    status: BriefChangeStatus;
    text: string;
    reason?: string;
  }>;
  counts: { added: number; kept: number; review: number; blocked: number };
  notes: string[];
  description: string;
  hasReview: boolean;
}

export type HostCommand =
  | "startSession"
  | "closeSession"
  | "propose"
  | "accept"
  | "reject"
  | "revert"
  | "saveGoals"
  | "saveRules"
  | "raiseSkill"
  | "probe"
  | "setApiKey"
  | "openPanel"
  | "showSettings"
  | "refresh";

export type ToWebview =
  | { type: "state"; state: PanelState }
  | { type: "toast"; message: string; level: "info" | "warn" | "error" }
  | { type: "error"; message: string };

export type FromWebview =
  | { type: "ready" }
  | { type: "switchView"; view: ViewName }
  | { type: "command"; command: HostCommand }
  | { type: "saveGoals"; goals: Goal[] }
  | { type: "saveRules"; packs: RulePack[] }
  | { type: "saveSettings"; settings: SettingsDraft }
  | { type: "apiKey"; value: string }
  | { type: "raiseSkill"; skill: SkillId; level: SkillLevel }
  | { type: "composeBrief"; description: string; mode: "create" | "update" }
  | { type: "applyBrief"; includeReview?: boolean }
  | { type: "discardBrief" }
  | { type: "undoBrief" };

export function isFromWebview(value: unknown): value is FromWebview {
  if (!value || typeof value !== "object") return false;
  const type = (value as { type?: unknown }).type;
  return (
    type === "ready" ||
    type === "switchView" ||
    type === "command" ||
    type === "saveGoals" ||
    type === "saveRules" ||
    type === "saveSettings" ||
    type === "apiKey" ||
    type === "raiseSkill" ||
    type === "composeBrief" ||
    type === "applyBrief" ||
    type === "discardBrief" ||
    type === "undoBrief"
  );
}

export function emptyPanelState(overrides: Partial<PanelState> = {}): PanelState {
  return {
    view: "session",
    session: null,
    dots: null,
    activePath: null,
    proposal: null,
    goals: [],
    rulePacks: [],
    skills: {},
    trail: [],
    provider: { baseUrl: "", model: "", reachable: false, streaming: false, tools: false, notes: [] },
    settings: { ...DEFAULT_SETTINGS },
    blockedReason: null,
    budget: { spent: 0, total: 0 },
    error: null,
    profile: null,
    brief: null,
    briefPlan: null,
    briefBusy: false,
    ...overrides,
  };
}

/** Coerce untrusted webview input into a settings draft without dropping fields. */
export function normalizeSettings(input: Partial<SettingsDraft>, base: SettingsDraft): SettingsDraft {
  const num = (value: unknown, fallback: number, min: number, max: number): number => {
    const parsed = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, Math.round(parsed)));
  };
  const text = (value: unknown, fallback: string): string =>
    typeof value === "string" && value.trim() ? value.trim() : fallback;
  const rawTiers = (input.tiers ?? {}) as Partial<ModelTiers>;
  const headers = normalizeHeaders(input.extraHeaders);
  return {
    baseUrl: text(input.baseUrl, base.baseUrl),
    model: text(input.model, base.model),
    tiers: {
      fast: text(rawTiers.fast, base.tiers.fast),
      balanced: text(rawTiers.balanced, base.tiers.balanced),
      deep: text(rawTiers.deep, base.tiers.deep),
    },
    extraHeaders: headers === null ? base.extraHeaders : headers,
    budget: num(input.budget, base.budget, 1, 50),
    decayMinutes: num(input.decayMinutes, base.decayMinutes, 1, 1440),
    correctnessCommand:
      typeof input.correctnessCommand === "string"
        ? input.correctnessCommand.trim()
        : base.correctnessCommand,
    witnessCommand:
      typeof input.witnessCommand === "string" ? input.witnessCommand.trim() : base.witnessCommand,
    idleSeconds: num(input.idleSeconds, base.idleSeconds, 5, 3600),
    contextChars: num(input.contextChars, base.contextChars, 1_000, 200_000),
    autoOpen: typeof input.autoOpen === "boolean" ? input.autoOpen : base.autoOpen,
  };
}

/**
 * Gateway headers are edited as JSON text. Returns the canonical text when the
 * input parses to a flat string map, and null when it does not, so callers can
 * keep the last good value instead of writing garbage to settings.
 */
export function normalizeHeaders(value: unknown): string | null {
  let parsed: unknown = value;
  if (typeof value === "string") {
    if (!value.trim()) return "{}";
    try {
      parsed = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const entries = Object.entries(parsed as Record<string, unknown>);
  if (entries.some(([, header]) => typeof header !== "string")) return null;
  const sorted = entries.sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify(Object.fromEntries(sorted), null, 2);
}
