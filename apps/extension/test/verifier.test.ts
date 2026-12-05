import { describe, expect, it } from "vitest";
import { createVerifier, type CheckResult } from "../src/verifier.js";
import type { Goal } from "@tridot/core";

const GOAL: Goal = { id: "g1", text: "checkout works", witness: "guest buys one item" };
const PRIOR = `export function createUser(email: string): string { return email; }
export async function listUsers(): Promise<string[]> { return []; }
`;

function verifier(overrides: {
  checks?: Record<string, CheckResult>;
  correctness?: string;
  witness?: string;
  prior?: string | null;
  rules?: Array<{ id: string; text: string; severity: "off" | "warn" | "error" }>;
} = {}) {
  const calls: string[] = [];
  const instance = createVerifier({
    runCheck: async (command) => {
      calls.push(command);
      return overrides.checks?.[command] ?? { code: 0, stdout: "ok", stderr: "" };
    },
    correctnessCommand: () => overrides.correctness ?? "npm test",
    witnessCommand: () => overrides.witness ?? "npm run witness",
    priorSource: async () => (overrides.prior === undefined ? PRIOR : overrides.prior),
    rulesFor: () =>
      (overrides.rules ?? []).map((r) => ({ ...r, packId: "p", packPriority: 1 })),
  });
  return { instance, calls };
}

describe("three-dot verifier", () => {
  it("passes all three dots when the real checks pass", async () => {
    const { instance, calls } = verifier();
    const results = await instance({ path: "src/users.ts", content: PRIOR, goal: GOAL, intent: "add" });
    expect(results).toHaveLength(4);
    expect(results.every((r) => r.pass)).toBe(true);
    expect(calls).toEqual(["npm test", "npm run witness"]);
  });

  it("leaves Correctness red and names the setting when no command is configured", async () => {
    const { instance } = verifier({ correctness: "" });
    const results = await instance({ path: "src/users.ts", content: PRIOR, goal: GOAL, intent: "x" });
    const correctness = results.find((r) => r.dot === 0 && r.kind === "runtime")!;
    expect(correctness.pass).toBe(false);
    expect(correctness.summary).toContain("tridot.checks.correctness");
  });

  it("reports the failing command's first error line", async () => {
    const { instance } = verifier({
      checks: { "npm test": { code: 1, stdout: "", stderr: "\n  AssertionError: expected 2\n  at test.js:1" } },
    });
    const results = await instance({ path: "src/users.ts", content: PRIOR, goal: GOAL, intent: "x" });
    const correctness = results.find((r) => r.dot === 0 && r.kind === "runtime")!;
    expect(correctness.pass).toBe(false);
    expect(correctness.summary).toContain("AssertionError: expected 2");
  });

  it("fails Context when an existing export loses its signature", async () => {
    const { instance } = verifier();
    const changed = `${PRIOR}export function createUser(email: string, admin: boolean): string { return email; }\n`.replace(
      "export function createUser(email: string): string { return email; }\n",
      "",
    );
    const results = await instance({ path: "src/users.ts", content: changed, goal: GOAL, intent: "x" });
    const context = results.find((r) => r.dot === 1)!;
    expect(context.pass).toBe(false);
    expect(context.summary).toContain("arity");
  });

  it("keeps Context open when an error-level rule claims the file", async () => {
    const { instance } = verifier({
      rules: [{ id: "no-any", text: "No any in api", severity: "error" }],
    });
    const results = await instance({ path: "src/users.ts", content: PRIOR, goal: GOAL, intent: "x" });
    const context = results.find((r) => r.dot === 1)!;
    expect(context.pass).toBe(false);
    expect(context.summary).toContain("No any in api");
  });

  it("refuses the Goal dot without a witness or a witness check", async () => {
    const { instance } = verifier({ witness: "" });
    const noWitness = await instance({
      path: "src/users.ts",
      content: PRIOR,
      goal: { ...GOAL, witness: "" },
      intent: "x",
    });
    expect(noWitness.find((r) => r.dot === 2)!.pass).toBe(false);

    const noCommand = await instance({ path: "src/users.ts", content: PRIOR, goal: GOAL, intent: "x" });
    const goal = noCommand.find((r) => r.dot === 2)!;
    expect(goal.pass).toBe(false);
    expect(goal.summary).toContain("tridot.checks.witness");
  });

  it("fails Correctness on unbalanced braces before running any command", async () => {
    const { instance, calls } = verifier();
    const results = await instance({ path: "src/new.ts", content: "function f() {", goal: GOAL, intent: "x" });
    expect(results.find((r) => r.kind === "structural")!.pass).toBe(false);
    expect(calls).toEqual(["npm run witness"]);
  });

  it("treats a brand new file as preserving no prior contract", async () => {
    const { instance } = verifier({ prior: null });
    const results = await instance({ path: "src/new.ts", content: "export const a = 1;\n", goal: GOAL, intent: "x" });
    expect(results.find((r) => r.dot === 1)!.pass).toBe(true);
  });
});
