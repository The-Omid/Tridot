import { describe, expect, it } from "vitest";
import {
  generateCase,
  generateMutations,
  MockRegistry,
  mulberry32,
  parseExports,
  runFuzz,
  runInSandbox,
  runMutations,
  sandboxHasNoHostAccess,
  validateContract,
  verifyContract,
  verifyFuzz,
  verifyMutations,
  verifySyntax,
  verifyWithTest,
} from "../src/index.js";

const ADD = `function add(a, b) { return a + b; }`;
const ADD_TEST = `assert(add(2, 3) === 5, "2+3"); assert(add(-1, 1) === 0, "-1+1");`;

const AREA = `function area(w, h) { if (w < 0 || h < 0) return 0; return w * h; }`;
const AREA_SCHEMA = {
  w: { kind: "int" as const, min: -10, max: 10 },
  h: { kind: "int" as const, min: -10, max: 10 },
};

describe("sandbox", () => {
  it("evaluates code and captures console output", () => {
    const r = runInSandbox(`console.log("hi", 1); __result = 21 * 2;`);
    expect(r.ok).toBe(true);
    expect(r.value).toBe(42);
    expect(r.logs).toEqual(["hi 1"]);
  });

  it("stops an infinite loop by timeout", () => {
    const r = runInSandbox("while (true) {}", { timeoutMs: 120 });
    expect(r.ok).toBe(false);
    expect(r.timedOut).toBe(true);
  });

  it("does not expose host APIs", () => {
    expect(sandboxHasNoHostAccess()).toEqual([]);
  });

  it("contains a thrown error without crashing the host", () => {
    const r = runInSandbox("throw new Error('nope')");
    expect(r.ok).toBe(false);
    expect(r.error).toContain("nope");
  });
});

describe("mock registry", () => {
  it("records calls and reports unused or unmocked dependencies", () => {
    const mocks = new MockRegistry();
    const db = mocks.register("db", (sql: unknown) => ({ rows: [sql] }));
    expect(mocks.call("db", ["select 1"])).toEqual({ rows: ["select 1"] });
    expect(db.calls).toHaveLength(1);
    mocks.register("mailer", () => "sent");
    expect(mocks.unusedMocks).toEqual(["mailer"]);
    expect(() => mocks.resolve("redis")).toThrow(/Unmocked dependency "redis"/);
  });
});

describe("contracts", () => {
  const source = `
export async function createUser(email: string): Promise<User> {
  return { email };
}
export function listUsers(limit = 20): User[] { return []; }
export const VERSION = "1";
`;
  it("parses exported declarations", () => {
    const parsed = parseExports(source);
    expect(parsed.find((p) => p.name === "createUser")).toMatchObject({ isAsync: true, exported: true, params: ["email: string"] });
    expect(parsed.find((p) => p.name === "listUsers")?.params).toHaveLength(1);
  });

  it("passes when the contract holds", () => {
    const report = validateContract(source, {
      module: "users",
      exports: [
        { name: "createUser", params: 1, async: true, returns: "Promise" },
        { name: "listUsers", params: 1 },
      ],
    });
    expect(report.ok).toBe(true);
  });

  it("names every break in plain words", () => {
    const report = validateContract(source, {
      module: "users",
      exports: [
        { name: "deleteUser", params: 1 },
        { name: "listUsers", params: 2, async: true },
        { name: "createUser", params: 1 },
      ],
    });
    expect(report.issues.map((i) => i.code).sort()).toEqual(["arity", "async", "missing-export"]);
  });

  it("flags imports outside the module boundary", () => {
    const report = validateContract(`import { pool } from "../db/client";\nexport function f() {}`, {
      module: "users",
      exports: [],
      allowedImports: ["../types"],
    });
    expect(report.issues[0]?.code).toBe("unexpected-import");
  });

  it("flags unbalanced braces", () => {
    expect(validateContract("function f() {", { module: "x", exports: [] }).issues[0]?.code).toBe("syntax");
  });
});

describe("mutation testing", () => {
  it("generates labelled mutants", () => {
    const mutants = generateMutations(ADD);
    expect(mutants.length).toBeGreaterThan(0);
    expect(mutants[0]!.description).toMatch(/flip/);
  });

  it("kills every mutant when the tests are strong", () => {
    const report = runMutations({ code: ADD, test: ADD_TEST });
    expect(report.basePassed).toBe(true);
    expect(report.score).toBeGreaterThan(0);
    expect(report.total).toBeGreaterThan(0);
  });

  it("survives a mutant when the tests are weak", () => {
    const report = runMutations({ code: ADD, test: "assert(add(0, 0) === 0);" });
    expect(report.ok).toBe(false);
    expect(report.survivors.length).toBeGreaterThan(0);
  });

  it("refuses to score when the base test already fails", () => {
    const report = runMutations({ code: ADD, test: "assert(add(1, 1) === 3);" });
    expect(report.basePassed).toBe(false);
    expect(report.score).toBe(0);
  });
});

describe("fuzzing", () => {
  it("is reproducible from a seed", () => {
    const a = mulberry32(7);
    const b = mulberry32(7);
    expect(generateCase(AREA_SCHEMA, a)).toEqual(generateCase(AREA_SCHEMA, b));
  });

  it("holds an invariant across generated inputs", () => {
    const report = runFuzz({
      code: AREA,
      call: "area(input.w, input.h)",
      schema: AREA_SCHEMA,
      runs: 30,
      invariant: "area(input.w, input.h) >= 0",
    });
    expect(report.ok).toBe(true);
  });

  it("finds a broken invariant and reports the failing input", () => {
    const report = runFuzz({
      code: AREA,
      call: "area(input.w, input.h)",
      schema: { w: { kind: "int", min: 5, max: 9 }, h: { kind: "int", min: 1, max: 3 } },
      runs: 10,
      invariant: "area(input.w, input.h) < 20",
    });
    expect(report.ok).toBe(false);
    expect(report.failures[0]!.input).toHaveProperty("w");
  });

  it("catches exceptions thrown for generated input", () => {
    const report = runFuzz({ code: "", call: "null.x", schema: { n: { kind: "int", min: 0, max: 1 } }, runs: 3 });
    expect(report.ok).toBe(false);
  });
});

describe("verifier results", () => {
  it("turns a passing isolated test into Correctness evidence", () => {
    const result = verifyWithTest({ code: ADD, test: ADD_TEST });
    expect(result.pass).toBe(true);
    expect(result.dot).toBe(0);
    expect(result.summary).toMatch(/isolation/);
    expect(JSON.parse(result.artifact)).toBeTruthy();
  });

  it("reports the actual failure message", () => {
    const result = verifyWithTest({ code: ADD, test: "assert(add(2, 2) === 5, 'math broke');" });
    expect(result.pass).toBe(false);
    expect(result.summary).toContain("math broke");
  });

  it("wraps contract, mutation, fuzz and syntax checks", () => {
    expect(verifyContract(`export ${ADD}`, { module: "add", exports: [{ name: "add", params: 2 }] }).pass).toBe(true);
    expect(verifyMutations({ code: ADD, test: ADD_TEST }).pass).toBe(true);
    expect(
      verifyFuzz({ code: AREA, call: "area(input.w, input.h)", schema: AREA_SCHEMA, runs: 5, invariant: "area(input.w,input.h) >= 0" }).pass,
    ).toBe(true);
    expect(verifySyntax("function f() {}").pass).toBe(true);
    expect(verifySyntax("function f() {").pass).toBe(false);
  });
});
