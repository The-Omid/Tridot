import { stableId } from "./ids.js";
/**
 * In-memory evidence store. `record` returns the stored evidence and the id it
 * replaced, so a caller can prune the artifact on disk.
 */
export class EvidenceStore {
    limitPerElement;
    byId = new Map();
    constructor(limitPerElement = 40) {
        this.limitPerElement = limitPerElement;
    }
    record(input) {
        const id = stableId(input.elementId, input.dot, input.kind, input.key ?? input.summary);
        const replaced = this.byId.has(id) ? id : null;
        const evidence = {
            id,
            elementId: input.elementId,
            dot: input.dot,
            kind: input.kind,
            summary: input.summary,
            detail: input.detail,
            artifact: input.artifact,
            pass: input.pass,
            createdAt: input.createdAt ?? Date.now(),
            producer: input.producer,
            version: input.version,
        };
        this.byId.set(id, evidence);
        this.trim(input.elementId);
        return { evidence, replaced };
    }
    all() {
        return [...this.byId.values()];
    }
    byElement(elementId) {
        return this.all().filter((e) => e.elementId === elementId);
    }
    find(id) {
        return this.byId.get(id);
    }
    revoke(id) {
        return this.byId.delete(id);
    }
    /** Drop evidence for an element that was deleted. */
    purgeElement(elementId) {
        const ids = this.byElement(elementId).map((e) => e.id);
        for (const id of ids)
            this.byId.delete(id);
        return ids;
    }
    load(evidence) {
        this.byId = new Map(evidence.map((e) => [e.id, e]));
    }
    trim(elementId) {
        const mine = this.byElement(elementId).sort((a, b) => b.createdAt - a.createdAt);
        for (const stale of mine.slice(this.limitPerElement))
            this.byId.delete(stale.id);
    }
}
//# sourceMappingURL=evidence.js.map