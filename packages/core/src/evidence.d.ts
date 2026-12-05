import type { DotIndex, Evidence, EvidenceKind } from "./types.js";
export interface EvidenceInput {
    elementId: string;
    dot: DotIndex;
    kind: EvidenceKind;
    summary: string;
    detail?: string;
    artifact?: string;
    pass: boolean;
    producer: string;
    version: number;
    createdAt?: number;
    /** Optional stable suffix so re-running the same check replaces, not piles up. */
    key?: string;
}
/**
 * In-memory evidence store. `record` returns the stored evidence and the id it
 * replaced, so a caller can prune the artifact on disk.
 */
export declare class EvidenceStore {
    private readonly limitPerElement;
    private byId;
    constructor(limitPerElement?: number);
    record(input: EvidenceInput): {
        evidence: Evidence;
        replaced: string | null;
    };
    all(): Evidence[];
    byElement(elementId: string): Evidence[];
    find(id: string): Evidence | undefined;
    revoke(id: string): boolean;
    /** Drop evidence for an element that was deleted. */
    purgeElement(elementId: string): string[];
    load(evidence: Evidence[]): void;
    private trim;
}
//# sourceMappingURL=evidence.d.ts.map