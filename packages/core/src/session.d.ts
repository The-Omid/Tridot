import type { SkillId } from "./skills.js";
export type Presence = "resting" | "driving" | "reviewing";
export interface SessionState {
    active: boolean;
    startedAt: number;
    endedAt?: number;
    /** Total ghost-step budget for the session. */
    budget: number;
    spent: number;
    accepted: number;
    rejected: number;
    presence: Presence;
    closeout?: Closeout;
}
export interface Closeout {
    durationMs: number;
    spent: number;
    accepted: number;
    rejected: number;
    acceptanceRate: number;
    /** What the session left behind, one line each. */
    carryOver: string[];
}
export declare const DEFAULT_BUDGET = 5;
export declare function startSession(now?: number, budget?: number): SessionState;
export declare function remaining(s: SessionState): number;
/**
 * The core gate of an active-mode extension: no proposal unless the session is
 * open, the developer is at the keyboard, and budget remains.
 */
export declare function canPropose(s: SessionState): {
    ok: true;
} | {
    ok: false;
    reason: string;
};
export declare function spend(s: SessionState, cost?: number): SessionState;
export declare function settle(s: SessionState, outcome: "accepted" | "rejected"): SessionState;
export declare function setPresence(s: SessionState, presence: Presence): SessionState;
export declare function closeSession(s: SessionState, carryOver: string[], now?: number): SessionState;
/** Skill spend is tracked per skill so the UI can show where budget went. */
export declare function spendOnSkill(ledger: Partial<Record<SkillId, number>>, skill: SkillId, cost: number): Partial<Record<SkillId, number>>;
//# sourceMappingURL=session.d.ts.map