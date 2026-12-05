/**
 * Domain types shared by every Tridot layer. This package is pure: it must never
 * import `vscode`, `fs` write APIs or any network client.
 */
export type DotIndex = 0 | 1 | 2;
export declare const DOT_NAMES: readonly [string, string, string];
export declare const DOT_TAGS: readonly [string, string, string];
export type DotState = "none" | "pass" | "fail" | "stale";
export type ElementKind = "folder" | "file" | "class" | "method" | "document";
export interface ProjectElement {
    id: string;
    name: string;
    kind: ElementKind;
    /** Project-relative path, POSIX separators. */
    path: string;
    parentId: string | null;
    /** Content hash / revision counter. Evidence is only valid for one version. */
    version: number;
}
export type EvidenceKind = "runtime" | "contract" | "mutation" | "fuzz" | "rule" | "goal" | "structural" | "review";
export interface Evidence {
    id: string;
    elementId: string;
    dot: DotIndex;
    kind: EvidenceKind;
    /** One line a developer can read without opening the artifact. */
    summary: string;
    detail?: string;
    /** File under `.tridot/evidence/` that backs this claim. */
    artifact?: string;
    pass: boolean;
    createdAt: number;
    producer: string;
    /** Element version this evidence was produced against. */
    version: number;
}
export interface DotVerdict {
    state: DotState;
    evidenceIds: string[];
    updatedAt: number;
    /** Why the dot is not green, in the developer's language. */
    reason?: string;
}
export type ElementDots = [DotVerdict, DotVerdict, DotVerdict];
export interface VerdictSnapshot {
    elementId: string;
    version: number;
    dots: ElementDots;
}
export interface Goal {
    id: string;
    text: string;
    /** A concrete example that must pass. Empty witness means the goal is unproven. */
    witness: string;
}
//# sourceMappingURL=types.d.ts.map