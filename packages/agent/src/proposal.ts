import type { DotIndex, DotState, ElementDots, Goal } from "@tridot/core";
import type { VerificationResult } from "@tridot/verify";

export interface ProposedFile {
  path: string;
  /** Null means a new file. */
  original: string | null;
  next: string;
}

export type Risk = "low" | "medium" | "high";

export interface Proposal {
  id: string;
  createdAt: number;
  /** Element the proposal is attached to (the file being edited). */
  elementId: string;
  elementPath: string;
  goal: Goal | null;
  files: ProposedFile[];
  /** One paragraph: what changes and why, in the developer's terms. */
  rationale: string;
  risk: Risk;
  verifications: VerificationResult[];
  /** Dots as they would stand if this proposal were accepted. */
  dots: ElementDots;
  /** Which evidence the dots rest on, by id, for the evidence popover. */
  evidenceIds: string[];
  /** Repair attempts spent getting here. */
  repairs: number;
}

export type DotVector = [DotState, DotState, DotState];

export function dotVector(dots: ElementDots): DotVector {
  return [dots[0].state, dots[1].state, dots[2].state];
}

export function allDotsGreen(dots: ElementDots): boolean {
  return dots.every((d) => d.state === "pass");
}

export function worstDot(dots: ElementDots): DotIndex {
  const order: Record<DotState, number> = { pass: 0, stale: 1, none: 2, fail: 3 };
  let worst: DotIndex = 0;
  for (const index of [1, 2] as DotIndex[]) {
    if (order[dots[index].state] > order[dots[worst].state]) worst = index;
  }
  return worst;
}

export function describeDots(dots: ElementDots): string {
  const tags = ["C", "X", "G"];
  return dots
    .map((d, i) => `${tags[i]}:${d.state === "pass" ? "●" : d.state === "fail" ? "×" : "○"}`)
    .join(" ");
}

export function riskOf(files: ProposedFile[], verificationPassed: boolean): Risk {
  const touched = files.reduce((sum, f) => sum + Math.abs(f.next.length - (f.original?.length ?? 0)), 0);
  if (!verificationPassed) return "high";
  if (files.length > 3 || touched > 400) return "high";
  if (files.length > 1 || touched > 120) return "medium";
  return "low";
}
