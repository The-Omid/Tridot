import { runInSandbox } from "./sandbox.js";

export type FieldSpec =
  | { kind: "int"; min: number; max: number }
  | { kind: "string"; maxLength?: number }
  | { kind: "bool" }
  | { kind: "array"; of: FieldSpec; maxLength?: number }
  | { kind: "oneOf"; values: unknown[] };

export interface FuzzSchema {
  [field: string]: FieldSpec;
}

export interface FuzzFailure {
  input: Record<string, unknown>;
  reason: string;
}

export interface FuzzReport {
  ok: boolean;
  runs: number;
  failures: FuzzFailure[];
  seed: number;
  /** True when the same input produced different outputs across two runs. */
  nondeterministic: boolean;
}

/** Deterministic PRNG so a failing seed is always reproducible. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateValue(spec: FieldSpec, rng: () => number): unknown {
  switch (spec.kind) {
    case "int":
      return spec.min + Math.floor(rng() * (spec.max - spec.min + 1));
    case "string": {
      const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789 _-";
      const len = Math.floor(rng() * ((spec.maxLength ?? 16) + 1));
      let out = "";
      for (let i = 0; i < len; i++) out += alphabet[Math.floor(rng() * alphabet.length)];
      return out;
    }
    case "bool":
      return rng() > 0.5;
    case "array": {
      const len = Math.floor(rng() * ((spec.maxLength ?? 4) + 1));
      const out: unknown[] = [];
      for (let i = 0; i < len; i++) out.push(generateValue(spec.of, rng));
      return out;
    }
    case "oneOf":
      return spec.values[Math.floor(rng() * spec.values.length)];
  }
}

export function generateCase(schema: FuzzSchema, rng: () => number): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [field, spec] of Object.entries(schema)) out[field] = generateValue(spec, rng);
  return out;
}

/**
 * Call `fn` with generated inputs and check invariants. `fn` is a JS expression
 * evaluated inside the sandbox with `input` in scope; `invariant` is an
 * expression that must evaluate truthy, or a statement block that throws.
 */
export function runFuzz(input: {
  code: string;
  call: string;
  schema: FuzzSchema;
  runs?: number;
  seed?: number;
  invariant?: string;
  timeoutMs?: number;
}): FuzzReport {
  const runs = input.runs ?? 40;
  const seed = input.seed ?? 12345;
  const rng = mulberry32(seed);
  const failures: FuzzFailure[] = [];
  let nondeterministic = false;

  for (let i = 0; i < runs; i++) {
    const generated = generateCase(input.schema, rng);
    const first = evaluate(input, generated);
    if (!first.ok) {
      failures.push({ input: generated, reason: first.reason ?? "threw" });
      continue;
    }
    if (first.value === "__NONDETERMINISTIC__") {
      nondeterministic = true;
      failures.push({ input: generated, reason: "different output for the same input" });
      continue;
    }
    if (input.invariant !== undefined && first.invariantOk === false) {
      failures.push({ input: generated, reason: `invariant failed: ${input.invariant}` });
    }
    if (failures.length >= 10) break;
  }

  return { ok: failures.length === 0, runs, failures, seed, nondeterministic };
}

function evaluate(
  input: { code: string; call: string; invariant?: string; timeoutMs?: number },
  args: Record<string, unknown>,
): { ok: boolean; value?: unknown; reason?: string; invariantOk?: boolean } {
  const invariantExpr = input.invariant ?? "true";
  const script = `
${input.code}
;(function () {
  const input = ${JSON.stringify(args)};
  const run = () => (${input.call});
  let a, b;
  try { a = run(); } catch (err) { __result = { ok: false, reason: String(err && err.message || err) }; return; }
  try { b = run(); } catch (err) { __result = { ok: false, reason: String(err && err.message || err) }; return; }
  if (JSON.stringify(a) !== JSON.stringify(b)) { __result = { ok: true, value: "__NONDETERMINISTIC__" }; return; }
  if (!(${invariantExpr})) { __result = { ok: true, value: a, invariantOk: false }; return; }
  __result = { ok: true, value: a, invariantOk: true };
})();`;
  const result = runInSandbox(script, { timeoutMs: input.timeoutMs ?? 1500 });
  if (!result.ok) return { ok: false, reason: result.error };
  const value = result.value as { ok?: boolean; value?: unknown; reason?: string; invariantOk?: boolean };
  if (!value) return { ok: false, reason: "no result" };
  return {
    ok: value.ok === true,
    value: value.value,
    reason: value.reason,
    invariantOk: value.invariantOk,
  };
}
