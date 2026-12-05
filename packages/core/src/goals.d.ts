import type { Evidence, Goal } from "./types.js";
export interface GoalCheck {
    ok: boolean;
    missingWitness: string[];
    unproven: string[];
}
/**
 * Goal dot rules: every goal needs a witness example, and a witness is only
 * proof when a passing goal evidence cites it.
 */
export declare function validateGoals(goals: Goal[]): GoalCheck;
export declare function evaluateGoals(goals: Goal[], evidence: Evidence[]): GoalCheck;
export declare function goalById(goals: Goal[], id: string): Goal | undefined;
//# sourceMappingURL=goals.d.ts.map