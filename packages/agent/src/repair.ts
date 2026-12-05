import type { VerificationResult } from "@tridot/verify";

export interface RepairDecision {
  retry: boolean;
  guidance: string;
  /** Which dots are keeping the proposal from shipping. */
  blockingDots: string[];
}

const MAX_REPAIRS = 2;

/**
 * Decide whether another round of repair can plausibly fix a failing check.
 * Repeating an identical failure is waste: after two attempts we stop and show
 * the developer exactly what is red.
 */
export function decideRepair(input: {
  failures: VerificationResult[];
  attempt: number;
  budgetRemaining: number;
  maxRepairs?: number;
}): RepairDecision {
  const failing = input.failures.filter((f) => !f.pass);
  const blockingDots = [...new Set(failing.map((f) => dotName(f.dot)))];
  if (failing.length === 0) {
    return { retry: false, guidance: "Everything passed.", blockingDots: [] };
  }
  const max = input.maxRepairs ?? MAX_REPAIRS;
  if (input.attempt >= max) {
    return {
      retry: false,
      guidance: `Stopped after ${input.attempt} repair attempts. The fix needs a human: ${failing
        .map((f) => f.summary)
        .join(" ")}`,
      blockingDots,
    };
  }
  if (input.budgetRemaining <= 0) {
    return {
      retry: false,
      guidance: "Session budget is spent before the dots could go green.",
      blockingDots,
    };
  }
  return {
    retry: true,
    guidance: `Fix these before proposing again: ${failing.map((f) => f.summary).join(" ")}`,
    blockingDots,
  };
}

function dotName(dot: number): string {
  return ["Correctness", "Context", "Goal"][dot] ?? "Unknown";
}
