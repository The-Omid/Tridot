import { runInSandbox } from "./sandbox.js";

export interface Mutant {
  id: string;
  description: string;
  code: string;
}

export interface MutationReport {
  ok: boolean;
  /** Base code must pass the test before mutants mean anything. */
  basePassed: boolean;
  total: number;
  killed: number;
  score: number;
  survivors: Mutant[];
  baseError?: string;
}

interface MutationRule {
  name: string;
  re: RegExp;
  replace: (match: string) => string;
}

const RULES: MutationRule[] = [
  { name: "flip equality", re: /===/g, replace: () => "!==" },
  { name: "flip inequality", re: /!==/g, replace: () => "===" },
  { name: "weaken equality", re: /(?<![=!])==(?!=)/g, replace: () => "!=" },
  { name: "flip comparison", re: /<=/g, replace: () => "<" },
  { name: "flip less-than", re: /(?<![<=])<(?![<=])/g, replace: () => "<=" },
  { name: "flip and", re: /&&/g, replace: () => "||" },
  { name: "flip or", re: /\|\|/g, replace: () => "&&" },
  { name: "flip addition", re: /(?<![+\-])\+(?![+=])/g, replace: () => "-" },
  { name: "flip subtraction", re: /(?<![-])\-(?![-=>])/g, replace: () => "+" },
  { name: "off-by-one", re: /\+ 1/g, replace: (m) => m.replace("1", "2") },
  { name: "drop increment", re: /\+\+/g, replace: () => "" },
  { name: "flip boolean", re: /\btrue\b/g, replace: () => "false" },
];

const MAX_MUTANTS = 24;

/**
 * Simple textual mutants. Enough to answer "would a test notice if this
 * changed?" without a parser; each mutant is labelled with the edit it makes so
 * a survivor teaches something.
 */
export function generateMutations(code: string): Mutant[] {
  const mutants: Mutant[] = [];
  const seen = new Set<string>([code]);
  for (const rule of RULES) {
    let match: RegExpExecArray | null;
    const regex = new RegExp(rule.re.source, rule.re.flags);
    while ((match = regex.exec(code)) !== null && mutants.length < MAX_MUTANTS) {
      const mutated = `${code.slice(0, match.index)}${rule.replace(match[0])}${code.slice(match.index + match[0].length)}`;
      if (!seen.has(mutated)) {
        seen.add(mutated);
        mutants.push({
          id: `m${mutants.length + 1}`,
          description: `${rule.name} at offset ${match.index}`,
          code: mutated,
        });
      }
      if (match[0].length === 0) regex.lastIndex++;
    }
  }
  return mutants;
}

/**
 * `test` runs after `code` in the same sandbox and must throw when the
 * behaviour is wrong. An `assert` helper is provided.
 */
export function runMutations(input: {
  code: string;
  test: string;
  timeoutMs?: number;
  mutants?: Mutant[];
}): MutationReport {
  const mutants = input.mutants ?? generateMutations(input.code);
  const base = execute(input.code, input.test, input.timeoutMs);
  if (!base.passed) {
    return {
      ok: false,
      basePassed: false,
      total: mutants.length,
      killed: 0,
      score: 0,
      survivors: [],
      baseError: base.error,
    };
  }

  const survivors: Mutant[] = [];
  for (const mutant of mutants) {
    const result = execute(mutant.code, input.test, input.timeoutMs);
    if (result.passed) survivors.push(mutant);
  }
  const killed = mutants.length - survivors.length;
  return {
    ok: mutants.length > 0 && survivors.length === 0,
    basePassed: true,
    total: mutants.length,
    killed,
    score: mutants.length === 0 ? 0 : killed / mutants.length,
    survivors,
  };
}

function execute(code: string, test: string, timeoutMs = 2000): { passed: boolean; error?: string } {
  const script = `
${code}
;(function () {
  const assert = (cond, message) => { if (!cond) throw new Error(message || "assertion failed"); };
  try {
${indent(test, 4)}
  } catch (err) {
    __result = { passed: false, error: String(err && err.message ? err.message : err) };
    return;
  }
  __result = { passed: true };
})();`;
  const result = runInSandbox(script, { timeoutMs });
  if (!result.ok) return { passed: false, error: result.error };
  const value = result.value as { passed?: boolean; error?: string } | undefined;
  if (!value) return { passed: false, error: "test did not report a result" };
  return { passed: value.passed === true, error: value.error };
}

function indent(text: string, spaces: number): string {
  const pad = " ".repeat(spaces);
  return text
    .split("\n")
    .map((line) => pad + line)
    .join("\n");
}
