import type { DotIndex, DotState, DotVerdict, Evidence, ElementDots } from "./types.js";

export const DEFAULT_DECAY_MS = 10 * 60 * 1000;

export const EMPTY_DOT: DotVerdict = { state: "none", evidenceIds: [], updatedAt: 0 };

export function emptyDots(): ElementDots {
  return [{ ...EMPTY_DOT }, { ...EMPTY_DOT }, { ...EMPTY_DOT }];
}

export interface DotPolicy {
  /** A pass older than this becomes stale. */
  decayMs: number;
  /** Evidence from an older element version never keeps a dot green. */
  now: number;
}

export const DEFAULT_POLICY: DotPolicy = { decayMs: DEFAULT_DECAY_MS, now: 0 };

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
export function deriveDotState(
  dot: DotIndex,
  evidence: Evidence[],
  elementVersion: number,
  policy: DotPolicy,
): DotVerdict {
  const current = evidence.filter((e) => e.dot === dot && e.version === elementVersion);
  if (current.length === 0) {
    const older = evidence.filter((e) => e.dot === dot);
    if (older.length === 0) return { ...EMPTY_DOT };
    return {
      state: "stale",
      evidenceIds: [],
      updatedAt: Math.max(...older.map((e) => e.createdAt)),
      reason: "Evidence was produced for an older version of this element.",
    };
  }

  const sorted = [...current].sort((a, b) => a.createdAt - b.createdAt);
  const latest = sorted[sorted.length - 1]!;
  if (!latest.pass) {
    return {
      state: "fail",
      evidenceIds: [latest.id],
      updatedAt: latest.createdAt,
      reason: latest.summary,
    };
  }

  const age = policy.now - latest.createdAt;
  if (age > policy.decayMs) {
    return {
      state: "stale",
      evidenceIds: [latest.id],
      updatedAt: latest.createdAt,
      reason: `Evidence aged out after ${Math.round(policy.decayMs / 1000)}s; re-run to keep this dot green.`,
    };
  }

  return {
    state: "pass",
    evidenceIds: [latest.id],
    updatedAt: latest.createdAt,
    reason: latest.summary,
  };
}

export function deriveDots(
  evidence: Evidence[],
  elementVersion: number,
  policy: DotPolicy,
): ElementDots {
  return [0, 1, 2].map((d) => deriveDotState(d as DotIndex, evidence, elementVersion, policy)) as
    ElementDots;
}

export function allGreen(dots: ElementDots): boolean {
  return dots.every((d) => d.state === "pass");
}

export function greenCount(dots: ElementDots): number {
  return dots.filter((d) => d.state === "pass").length;
}

/** Green without a cited artifact is impossible by construction; this asserts it. */
export function hasCiteableEvidence(dot: DotVerdict, evidence: Evidence[]): boolean {
  if (dot.state !== "pass") return true;
  if (dot.evidenceIds.length === 0) return false;
  return dot.evidenceIds.every((id) => {
    const e = evidence.find((x) => x.id === id);
    return Boolean(e && e.pass && e.summary.trim().length > 0);
  });
}
