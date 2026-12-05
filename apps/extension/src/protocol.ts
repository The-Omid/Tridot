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

export interface ProviderInfo {
  baseUrl: string;
  model: string;
  reachable: boolean;
  streaming: boolean;
  tools: boolean;
  notes: string[];
}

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
  /** Human-readable reason the agent will not propose, when it will not. */
  blockedReason: string | null;
  budget: { spent: number; total: number };
  error: string | null;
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
  | { type: "raiseSkill"; skill: SkillId; level: SkillLevel };

export function isFromWebview(value: unknown): value is FromWebview {
  if (!value || typeof value !== "object") return false;
  const type = (value as { type?: unknown }).type;
  return type === "ready" || type === "switchView" || type === "command" || type === "saveGoals" || type === "saveRules" || type === "raiseSkill";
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
    blockedReason: null,
    budget: { spent: 0, total: 0 },
    error: null,
    ...overrides,
  };
}
