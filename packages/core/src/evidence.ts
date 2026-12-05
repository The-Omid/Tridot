import { stableId } from "./ids.js";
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
export class EvidenceStore {
  private byId = new Map<string, Evidence>();

  constructor(private readonly limitPerElement = 40) {}

  record(input: EvidenceInput): { evidence: Evidence; replaced: string | null } {
    const id = stableId(
      input.elementId,
      input.dot,
      input.kind,
      input.key ?? input.summary,
    );
    const replaced = this.byId.has(id) ? id : null;
    const evidence: Evidence = {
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

  all(): Evidence[] {
    return [...this.byId.values()];
  }

  byElement(elementId: string): Evidence[] {
    return this.all().filter((e) => e.elementId === elementId);
  }

  find(id: string): Evidence | undefined {
    return this.byId.get(id);
  }

  revoke(id: string): boolean {
    return this.byId.delete(id);
  }

  /** Drop evidence for an element that was deleted. */
  purgeElement(elementId: string): string[] {
    const ids = this.byElement(elementId).map((e) => e.id);
    for (const id of ids) this.byId.delete(id);
    return ids;
  }

  load(evidence: Evidence[]): void {
    this.byId = new Map(evidence.map((e) => [e.id, e]));
  }

  private trim(elementId: string): void {
    const mine = this.byElement(elementId).sort((a, b) => b.createdAt - a.createdAt);
    for (const stale of mine.slice(this.limitPerElement)) this.byId.delete(stale.id);
  }
}
