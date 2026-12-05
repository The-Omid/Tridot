import { describe, expect, it } from "vitest";
import { profileFromFiles } from "../src/project-profile.js";
import { featherEvidence, type FeatherInput } from "../src/feather-verify.js";
import type { Goal, ResolvedRule } from "@tridot/core";

describe("project profile detection", () => {
  it("detects a pnpm TypeScript workspace with its test script", () => {
    const profile = profileFromFiles({
      "package.json": JSON.stringify({
        scripts: { test: "vitest run", build: "tsc -p ." },
        devDependencies: { typescript: "^5" },
      }),
      "pnpm-lock.yaml": null,
    });
    expect(profile?.name).toBe("Node · TypeScript (pnpm)");
    expect(profile?.correctnessCommand).toBe("pnpm test");
    expect(profile?.witnessCommand).toBe("pnpm build");
    expect(profile?.evidence).toEqual(["package.json"]);
  });

  it("detects Go and Python projects from their manifests", () => {
    expect(profileFromFiles({ "go.mod": "module x" })?.correctnessCommand).toBe("go test ./...");
    expect(profileFromFiles({ "requirements.txt": "flask" })?.name).toBe("Python");
  });

  it("returns null for an unrecognised workspace", () => {
    expect(profileFromFiles({})).toBeNull();
  });
});

describe("feather verification", () => {
  const goal: Goal = { id: "g1", text: "Implement parseConfig loader", witness: "" };
  const rule: ResolvedRule = {
    id: "no-console",
    text: "No console.log",
    severity: "error",
    pattern: "console\\.log",
    packId: "p1",
    packPriority: 0,
  } as unknown as ResolvedRule;

  const base: FeatherInput = {
    path: "src/config.ts",
    content: "export function parseConfig(raw: string) { return JSON.parse(raw); }",
    elementId: "e1",
    version: 3,
    goal,
    rules: [],
  };

  it("passes a clean file on all three dots", () => {
    const records = featherEvidence(base);
    expect(records.map((r) => r.pass)).toEqual([true, true, true]);
    expect(records.map((r) => r.dot)).toEqual([0, 1, 2]);
    expect(records.every((r) => r.producer.startsWith("auto:"))).toBe(true);
  });

  it("fails the Context dot when an error-level rule is violated", () => {
    const records = featherEvidence({ ...base, content: "console.log('hi');\n" + base.content, rules: [rule] });
    const ruleRecord = records.find((r) => r.dot === 1);
    expect(ruleRecord?.pass).toBe(false);
    expect(ruleRecord?.summary).toContain("no-console");
  });

  it("keeps the Goal dot neutral when no goal exists", () => {
    const records = featherEvidence({ ...base, goal: null });
    const goalRecord = records.find((r) => r.dot === 2);
    expect(goalRecord?.pass).toBe(true);
    expect(goalRecord?.summary).toContain("No active goal");
  });
});
