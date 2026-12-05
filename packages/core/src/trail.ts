import { stableId } from "./ids.js";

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

export const TRAIL_LIMIT = 120;

export class Trail {
  private entries: TrailEntry[] = [];

  constructor(private readonly limit = TRAIL_LIMIT) {}

  push(entry: Omit<TrailEntry, "id" | "at"> & { at?: number }): TrailEntry {
    const full: TrailEntry = {
      id: stableId(entry.kind, entry.target, entry.at ?? Date.now(), this.entries.length),
      at: entry.at ?? Date.now(),
      kind: entry.kind,
      target: entry.target,
      summary: entry.summary,
      snapshot: entry.snapshot,
    };
    this.entries.push(full);
    if (this.entries.length > this.limit) {
      this.entries = this.entries.slice(this.entries.length - this.limit);
    }
    return full;
  }

  list(): TrailEntry[] {
    return [...this.entries];
  }

  find(id: string): TrailEntry | undefined {
    return this.entries.find((e) => e.id === id);
  }

  latestSnapshot(target: string): TrailEntry | undefined {
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const e = this.entries[i]!;
      if (e.target === target && e.kind === "snapshot" && e.snapshot !== undefined) return e;
    }
    return undefined;
  }

  load(entries: TrailEntry[]): void {
    this.entries = entries.slice(-this.limit);
  }
}
