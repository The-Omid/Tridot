import {
  deriveDots,
  emptyDots,
  EvidenceStore,
  stableId,
  type DotIndex,
  type DotPolicy,
  type ElementDots,
  type ElementKind,
  type Evidence,
  type EvidenceKind,
  type ProjectElement,
  type VerdictSnapshot,
} from "@tridot/core";

export interface VerificationInput {
  kind: EvidenceKind;
  dot: DotIndex;
  pass: boolean;
  summary: string;
  artifact?: string;
  producer: string;
  key?: string;
}

export interface ElementExplanation {
  dot: DotIndex;
  state: string;
  reason: string;
  evidence: Evidence[];
}

/**
 * Owns the truth of every element: which version exists, what was proven about
 * it, and whether the three dots currently hold. Nothing else in the product is
 * allowed to decide that a dot is green.
 */
export class ThreeDotEngine {
  private elements = new Map<string, ProjectElement>();
  private cache = new Map<string, { version: number; count: number; dots: ElementDots }>();
  readonly store: EvidenceStore;

  constructor(
    private policy: DotPolicy,
    evidence: Evidence[] = [],
  ) {
    this.store = new EvidenceStore();
    this.store.load(evidence);
  }

  setPolicy(policy: Partial<DotPolicy>): void {
    this.policy = { ...this.policy, ...policy };
    this.cache.clear();
  }

  upsert(input: {
    path: string;
    name?: string;
    kind?: ElementKind;
    parentId?: string | null;
    version?: number;
  }): ProjectElement {
    const existing = [...this.elements.values()].find((e) => e.path === input.path);
    if (existing) {
      if (input.version !== undefined && input.version !== existing.version) {
        const updated = { ...existing, version: input.version };
        this.elements.set(updated.id, updated);
        this.cache.delete(updated.id);
        return updated;
      }
      return existing;
    }
    const element: ProjectElement = {
      id: stableId(input.path),
      name: input.name ?? (input.path.split("/").pop() || input.path),
      kind: input.kind ?? "file",
      path: input.path,
      parentId: input.parentId ?? null,
      version: input.version ?? 1,
    };
    this.elements.set(element.id, element);
    return element;
  }

  element(id: string): ProjectElement | undefined {
    return this.elements.get(id);
  }

  /** Restore persisted elements exactly as they were, versions included. */
  load(elements: ProjectElement[]): void {
    for (const element of elements) {
      this.elements.set(element.id, { ...element });
    }
    this.cache.clear();
  }

  /** Restore persisted evidence so dots survive a window reload. */
  loadEvidence(evidence: Evidence[]): void {
    this.store.load(evidence);
    this.cache.clear();
  }

  elementsIn(path: string): ProjectElement[] {
    return [...this.elements.values()].filter((e) => e.path === path);
  }

  remove(elementId: string): void {
    this.elements.delete(elementId);
    this.cache.delete(elementId);
    this.store.purgeElement(elementId);
  }

  record(elementId: string, input: VerificationInput): Evidence {
    const element = this.elements.get(elementId);
    if (!element) throw new Error(`Unknown element ${elementId}`);
    const { evidence } = this.store.record({
      elementId,
      dot: input.dot,
      kind: input.kind,
      summary: input.summary,
      artifact: input.artifact,
      pass: input.pass,
      producer: input.producer,
      version: element.version,
      key: input.key,
    });
    this.cache.delete(elementId);
    return evidence;
  }

  dots(elementId: string): ElementDots {
    const element = this.elements.get(elementId);
    if (!element) return emptyDots();
    const evidence = this.store.byElement(elementId);
    const cached = this.cache.get(elementId);
    if (cached && cached.version === element.version && cached.count === evidence.length) {
      return cached.dots;
    }
    const dots = deriveDots(evidence, element.version, this.policy);
    this.cache.set(elementId, { version: element.version, count: evidence.length, dots });
    return dots;
  }

  snapshot(elementId: string): VerdictSnapshot | undefined {
    const element = this.elements.get(elementId);
    if (!element) return undefined;
    return { elementId, version: element.version, dots: this.dots(elementId) };
  }

  /** Preview dots as if the given evidence existed — used before an edit lands. */
  preview(elementId: string, staged: VerificationInput[], version?: number): ElementDots {
    const element = this.elements.get(elementId);
    if (!element) return emptyDots();
    const targetVersion = version ?? element.version;
    const stagedEvidence: Evidence[] = staged.map((s, i) => ({
      id: `staged-${i}`,
      elementId,
      dot: s.dot,
      kind: s.kind,
      summary: s.summary,
      artifact: s.artifact,
      pass: s.pass,
      createdAt: this.policy.now,
      producer: s.producer,
      version: targetVersion,
    }));
    return deriveDots(
      [...this.store.byElement(elementId), ...stagedEvidence],
      targetVersion,
      this.policy,
    );
  }

  explain(elementId: string, dot: DotIndex): ElementExplanation {
    const verdict = this.dots(elementId)[dot];
    const evidence = this.store
      .byElement(elementId)
      .filter((e) => e.dot === dot)
      .sort((a, b) => b.createdAt - a.createdAt);
    return {
      dot,
      state: verdict.state,
      reason: verdict.reason ?? "No evidence yet.",
      evidence,
    };
  }

  /** Elements whose dots are not all green, worst first — the "what needs work" view. */
  needingWork(): Array<{ element: ProjectElement; green: number }> {
    return [...this.elements.values()]
      .map((element) => ({
        element,
        green: this.dots(element.id).filter((d) => d.state === "pass").length,
      }))
      .filter((row) => row.green < 3)
      .sort((a, b) => a.green - b.green || a.element.path.localeCompare(b.element.path));
  }
}
