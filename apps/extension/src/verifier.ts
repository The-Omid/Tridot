import type { Goal, ResolvedRule } from "@tridot/core";
import { parseExports, verifySyntax, type VerificationResult } from "@tridot/verify";
import type { VerifyFn } from "@tridot/agent";

export interface CheckResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

export type CheckRunner = (command: string) => Promise<CheckResult>;

export interface VerifierConfig {
  runCheck: CheckRunner;
  correctnessCommand: () => string;
  witnessCommand: () => string;
  priorSource: (path: string) => Promise<string | null>;
  rulesFor: (path: string) => ResolvedRule[];
  now?: () => number;
}

/**
 * Builds the three-dot verifier for the editor. Every dot must rest on a real
 * check: unconfigured correctness leaves the dot red with the setting named,
 * never silently green.
 */
export function createVerifier(config: VerifierConfig): VerifyFn {
  return async (input) => {
    const results: VerificationResult[] = [];
    const syntax = verifySyntax(input.content);
    results.push(syntax);

    if (syntax.pass) {
      results.push(await correctness(config, input.content));
    }

    results.push(await context(config, input.path, input.content));
    results.push(await goal(config, input.goal, input.content));
    return results;
  };
}

async function correctness(config: VerifierConfig, content: string): Promise<VerificationResult> {
  const command = config.correctnessCommand().trim();
  if (!command) {
    return {
      kind: "runtime",
      dot: 0,
      pass: false,
      summary: "No correctness check configured. Set tridot.checks.correctness (e.g. npm test).",
      artifact: JSON.stringify({ configured: false }, null, 2),
    };
  }
  const result = await config.runCheck(command);
  const passed = result.code === 0;
  return {
    kind: "runtime",
    dot: 0,
    pass: passed,
    summary: passed
      ? `\`${command}\` exited 0.`
      : `\`${command}\` exited ${result.code ?? "with no code"}: ${firstLine(result.stderr || result.stdout)}`,
    artifact: JSON.stringify({ command, ...result, bytes: content.length }, null, 2),
  };
}

async function context(config: VerifierConfig, path: string, content: string): Promise<VerificationResult> {
  const prior = await config.priorSource(path);
  const rules = config.rulesFor(path).filter((r) => r.severity === "error");

  if (rules.length > 0) {
    return {
      kind: "rule",
      dot: 1,
      pass: false,
      summary: `Rule packs claim this file: ${rules.map((r) => r.text).join("; ")}. A machine check for these rules is not configured, so Context stays open.`,
      artifact: JSON.stringify({ rules }, null, 2),
    };
  }

  if (!prior) {
    return {
      kind: "contract",
      dot: 1,
      pass: true,
      summary: "New file; no prior contract to preserve and no error-level rules apply.",
      artifact: JSON.stringify({ path, newFile: true }, null, 2),
    };
  }

  const before = parseExports(prior).filter((e) => e.exported);
  const after = parseExports(content).filter((e) => e.exported);
  const broken: string[] = [];
  for (const previous of before) {
    const next = after.find((e) => e.name === previous.name);
    if (!next) broken.push(`"${previous.name}" is no longer exported`);
    else if (next.params.length !== previous.params.length) {
      broken.push(`"${previous.name}" changed arity from ${previous.params.length} to ${next.params.length}`);
    } else if (previous.isAsync && !next.isAsync) {
      broken.push(`"${previous.name}" is no longer async`);
    }
  }

  return {
    kind: "contract",
    dot: 1,
    pass: broken.length === 0,
    summary: broken.length === 0
      ? `All ${before.length} existing exports keep their signature.`
      : broken.join("; "),
    artifact: JSON.stringify({ before, after, broken }, null, 2),
  };
}

async function goal(config: VerifierConfig, goal: Goal | null, content: string): Promise<VerificationResult> {
  if (!goal) {
    return {
      kind: "goal",
      dot: 2,
      pass: false,
      summary: "No goal selected for this proposal; the Goal dot cannot be proven.",
      artifact: JSON.stringify({ goal: null }, null, 2),
    };
  }
  if (!goal.witness.trim()) {
    return {
      kind: "goal",
      dot: 2,
      pass: false,
      summary: `Goal "${goal.text}" has no witness example.`,
      artifact: JSON.stringify({ goal }, null, 2),
    };
  }
  const command = config.witnessCommand().trim();
  if (!command) {
    return {
      kind: "goal",
      dot: 2,
      pass: false,
      summary: `Goal "${goal.text}" names a witness but no witness command is configured (tridot.checks.witness).`,
      artifact: JSON.stringify({ goal, configured: false }, null, 2),
    };
  }
  const result = await config.runCheck(command);
  const passed = result.code === 0;
  return {
    kind: "goal",
    dot: 2,
    pass: passed,
    summary: passed
      ? `Witness "${goal.witness}" passes (${command} exited 0).`
      : `Witness "${goal.witness}" failed: ${firstLine(result.stderr || result.stdout)}`,
    artifact: JSON.stringify({ goal, command, ...result, bytes: content.length }, null, 2),
  };
}

function firstLine(value: string): string {
  return value.split("\n").find((line) => line.trim().length > 0)?.slice(0, 200) ?? "no output";
}
