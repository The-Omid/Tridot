import type { DotIndex, DotVerdict, Evidence, ElementDots } from "./types.js";
export declare const DEFAULT_DECAY_MS: number;
export declare const EMPTY_DOT: DotVerdict;
export declare function emptyDots(): ElementDots;
export interface DotPolicy {
    /** A pass older than this becomes stale. */
    decayMs: number;
    /** Evidence from an older element version never keeps a dot green. */
    now: number;
}
export declare const DEFAULT_POLICY: DotPolicy;
/**
 * The single place that decides what a dot means.
 *
 * Rules, in order:
 *  1. Only evidence produced against the element's current version counts.
 *  2. A failing evidence newer than every passing one forces `fail`.
 *  3. `pass` requires at least one passing evidence, and that evidence must
 *     still be fresh. No evidence means `none`; expired or outdated means `stale`.
 *  4. Every verdict carries the ids of the evidence it rests on, so the UI can
 *     always answer "why is this green?".
 */
export declare function deriveDotState(dot: DotIndex, evidence: Evidence[], elementVersion: number, policy: DotPolicy): DotVerdict;
export declare function deriveDots(evidence: Evidence[], elementVersion: number, policy: DotPolicy): ElementDots;
export declare function allGreen(dots: ElementDots): boolean;
export declare function greenCount(dots: ElementDots): number;
/** Green without a cited artifact is impossible by construction; this asserts it. */
export declare function hasCiteableEvidence(dot: DotVerdict, evidence: Evidence[]): boolean;
//# sourceMappingURL=dots.d.ts.map