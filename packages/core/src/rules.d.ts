export type RuleSeverity = "off" | "warn" | "error";
export interface Rule {
    id: string;
    text: string;
    severity: RuleSeverity;
}
export interface RulePack {
    id: string;
    name: string;
    /** Globs this pack claims, e.g. `src/api/**`. */
    scope: string[];
    /** Higher wins when two packs claim the same file. */
    priority: number;
    rules: Rule[];
}
export interface ResolvedRule extends Rule {
    packId: string;
    packPriority: number;
}
/** Minimal glob: `**` spans directories, `*` does not, `?` is one character. */
export declare function globToRegExp(glob: string): RegExp;
export declare function matchesScope(path: string, scope: string[]): boolean;
/**
 * Resolve which rules apply to a file. A narrower scope beats a broader one at
 * equal priority; a higher priority pack beats everything else. `off` wins over
 * `warn`/`error` for the same rule id so a project can disable an inherited rule.
 */
export declare function resolveRules(packs: RulePack[], path: string): ResolvedRule[];
export declare function violations(rules: ResolvedRule[]): ResolvedRule[];
//# sourceMappingURL=rules.d.ts.map