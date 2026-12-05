import { stableId } from "./ids.js";
export const TRAIL_LIMIT = 120;
export class Trail {
    limit;
    entries = [];
    constructor(limit = TRAIL_LIMIT) {
        this.limit = limit;
    }
    push(entry) {
        const full = {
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
    list() {
        return [...this.entries];
    }
    find(id) {
        return this.entries.find((e) => e.id === id);
    }
    latestSnapshot(target) {
        for (let i = this.entries.length - 1; i >= 0; i--) {
            const e = this.entries[i];
            if (e.target === target && e.kind === "snapshot" && e.snapshot !== undefined)
                return e;
        }
        return undefined;
    }
    load(entries) {
        this.entries = entries.slice(-this.limit);
    }
}
//# sourceMappingURL=trail.js.map