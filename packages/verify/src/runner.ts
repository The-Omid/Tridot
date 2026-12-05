import type { DotIndex, EvidenceKind } from "@tridot/core";
import { validateContract, type ContractReport, type ModuleContract } from "./contract.js";
import { runFuzz, type FuzzReport, type FuzzSchema } from "./fuzz.js";
import { runMutations, type MutationReport } from "./mutation.js";
import { runInSandbox } from "./sandbox.js";

export interface VerificationResult {
  kind: EvidenceKind;
  dot: DotIndex;
  pass: boolean;
  /** One sentence the developer reads in the panel. */
  summary: string;
  detail?: string;
  /** JSON body to persist as the evidence artifact. */
  artifact: string;
}

/** Run a snippet's own test in isolation: the Correctness dot's base case. */
export function verifyWithTest(input: {
  code: string;
  test: string;
  timeoutMs?: number;
}): VerificationResult {
  const script = `
${input.code}
;(function () {
  const assert = (cond, message) => { if (!cond) throw new Error(message || "assertion failed"); };
  try {
${input.test
  .split("\n")
  .map((l) => `    ${l}`)
  .join("\n")}
  } catch (err) {
    __result = { passed: false, error: String(err && err.message ? err.message : err) };
    return;
  }
  __result = { passed: true };
})();`;
  const result = runInSandbox(script, { timeoutMs: input.timeoutMs ?? 2000 });
  const value = result.value as { passed?: boolean; error?: string } | undefined;
  const pass = result.ok && value?.passed === true;
  return {
    kind: "runtime",
    dot: 0,
    pass,
    summary: pass
      ? "Runs in isolation and its own test passes."
      : `Isolated run failed: ${value?.error ?? result.error ?? "no result"}`,
    artifact: JSON.stringify({ result, script }, null, 2),
  };
}

export function verifyContract(source: string, contract: ModuleContract): VerificationResult {
  const report: ContractReport = validateContract(source, contract);
  return {
    kind: "contract",
    dot: 1,
    pass: report.ok,
    summary: report.ok
      ? `Signature and imports match ${contract.module}'s contract.`
      : report.issues.map((i) => i.message).join(" "),
    artifact: JSON.stringify(report, null, 2),
  };
}

export function verifyMutations(input: {
  code: string;
  test: string;
  timeoutMs?: number;
}): VerificationResult {
  const report: MutationReport = runMutations(input);
  if (!report.basePassed) {
    return {
      kind: "mutation",
      dot: 0,
      pass: false,
      summary: `Mutation run skipped: the base test already fails (${report.baseError}).`,
      artifact: JSON.stringify(report, null, 2),
    };
  }
  return {
    kind: "mutation",
    dot: 0,
    pass: report.ok,
    summary: report.ok
      ? `All ${report.total} mutants were caught; the tests would notice a change.`
      : `${report.survivors.length} of ${report.total} mutants survived: ${report.survivors
          .map((s) => s.description)
          .join("; ")}`,
    artifact: JSON.stringify(report, null, 2),
  };
}

export function verifyFuzz(input: {
  code: string;
  call: string;
  schema: FuzzSchema;
  runs?: number;
  seed?: number;
  invariant?: string;
}): VerificationResult {
  const report: FuzzReport = runFuzz(input);
  return {
    kind: "fuzz",
    dot: 0,
    pass: report.ok,
    summary: report.ok
      ? `${report.runs} generated inputs all held${input.invariant ? ` (${input.invariant})` : ""}.`
      : `${report.failures.length} fuzz failures, first: ${report.failures[0]?.reason ?? "unknown"} (seed ${report.seed})`,
    artifact: JSON.stringify(report, null, 2),
  };
}

/** Structural sanity used when no framework is configured. */
export function verifySyntax(source: string, languageHint = "ts"): VerificationResult {
  const opened = (source.match(/\{/g) ?? []).length;
  const closed = (source.match(/\}/g) ?? []).length;
  const pass = opened === closed;
  return {
    kind: "structural",
    dot: 0,
    pass,
    summary: pass
      ? "Braces balance; the file is structurally intact."
      : `Unbalanced braces (${opened} open, ${closed} close).`,
    artifact: JSON.stringify({ languageHint, opened, closed }, null, 2),
  };
}
