export type TrailKind = "snapshot" | "proposal" | "apply" | "revert" | "check" | "note";
export interface TrailEntry {
    id: string;
    kind: TrailKind;
    at: number;
    /** Element or file the entry concerns. */
    target: string;
    summary: string;
    /** Inline content captured before a change, so a revert is a restore. */
    snapshot?: string;
}
export declare const TRAIL_LIMIT = 120;
export declare class Trail {
    private readonly limit;
    private entries;
    constructor(limit?: number);
    push(entry: Omit<TrailEntry, "id" | "at"> & {
        at?: number;
    }): TrailEntry;
    list(): TrailEntry[];
    find(id: string): TrailEntry | undefined;
    latestSnapshot(target: string): TrailEntry | undefined;
    load(entries: TrailEntry[]): void;
}
//# sourceMappingURL=trail.d.ts.map