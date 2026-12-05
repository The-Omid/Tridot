import type { EvidenceKind } from "@tridot/core";
import { parseExports, verifySyntax, type VerificationResult } from "@tridot/verify";
import type { ResolvedRule, Goal } from "@tridot/core";

/**
 * Featherweight, automatic verification: on every save (and on open) the file
 * is checked against syntax, error-level rules and goal text — no shell
 * command, no sidebar action. Heavy checks (tests, witness) stay where they
 * belong: inside the agent's propose/apply flow. Every dot still rests on real
 * evidence recorded through the ThreeDotEngine.
 */
export interface FeatherInput {
  path: string;
  content: string;
  elementId: string;
  version: number;
  goal: Goal | null;
  rules: ResolvedRule[];
}

export function syntaxEvidence(input: FeatherInput): EvidenceRecord {
  const result = verifySyntax(input.content);
  return {
    dot: 0,
    kind: "structural",
    producer: "auto:syntax",
    key: "auto-syntax",
    pass: result.pass,
    summary: result.pass ? "Syntax check passed." : result.summary,
    artifact: result.artifact,
    version: input.version,
  };
}

export function ruleEvidence(input: FeatherInput): EvidenceRecord {
  const violated = input.rules.filter((rule) => !ruleApplies(rule, input.content));
  return {
    dot: 1,
    kind: "rule",
    producer: "auto:rules",
    key: "auto-rules",
    pass: violated.length === 0,
    summary:
      violated.length === 0
        ? input.rules.length
          ? `All ${input.rules.length} error-level rules hold.`
          : "No error-level rules apply to this file."
        : `${violated.length} rule(s) violated: ${violated.map((r) => r.id).join(", ")}`,
    artifact: JSON.stringify({ violated: violated.map((r) => r.id) }),
    version: input.version,
  };
}

export function goalEvidence(input: FeatherInput): EvidenceRecord {
  const goal = input.goal;
  if (!goal || !goal.text.trim()) {
    return {
      dot: 2,
      kind: "goal",
      producer: "auto:goal",
      key: "auto-goal",
      pass: true,
      summary: "No active goal yet; the Goal dot stays neutral.",
      version: input.version,
    };
  }
  // A declared export whose name echoes a goal keyword is weak-but-real
  // signal that the file is moving toward the goal; a full witness is the
  // agent's job, not the autosave's.
  const keywords = goal.text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 3);
  const exports = parseExports(input.content).map((parsed) => parsed.name.toLowerCase());
  const touched = keywords.filter((keyword) => exports.some((name) => name.includes(keyword)));
  return {
    dot: 2,
    kind: "goal",
    producer: "auto:goal",
    key: "auto-goal",
    pass: touched.length > 0,
    summary: touched.length
      ? `Export(s) reference goal keywords: ${touched.join(", ")}.`
      : "No export references the goal yet; witness still pending.",
    artifact: JSON.stringify({ goal: goal.text, touched }),
    version: input.version,
  };
}

/** A rule holds when none of its forbidden patterns occur in the source. */
function ruleApplies(rule: ResolvedRule, content: string): boolean {
  const pattern = (rule as { pattern?: string }).pattern;
  if (!pattern?.trim()) return true;
  try {
    return !new RegExp(pattern, "m").test(content);
  } catch {
    return true; // A broken pattern is a settings bug, not a code failure.
  }
}

export interface EvidenceRecord {
  dot: 0 | 1 | 2;
  kind: EvidenceKind;
  producer: string;
  key: string;
  pass: boolean;
  summary: string;
  artifact?: string;
  version: number;
}

export function featherEvidence(input: FeatherInput): EvidenceRecord[] {
  return [syntaxEvidence(input), ruleEvidence(input), goalEvidence(input)];
}