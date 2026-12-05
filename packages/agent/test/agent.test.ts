import { describe, expect, it } from "vitest";
import {
  setPresence,
  startSession,
  Trail,
  type SessionState,
} from "@tridot/core";
import { ContextEngine } from "@tridot/context";
import type { ChatRequest, CompletionResult } from "@tridot/provider";
import {
  acceptProposal,
  AgentLoop,
  applySkillGate,
  decideRepair,
  describeDots,
  dotVector,
  revertFile,
  ThreeDotEngine,
  type AgentHost,
  type ChatBackend,
} from "../src/index.js";
import type { VerificationResult } from "@tridot/verify";

const T0 = 1_700_000_000_000;

class MemoryHost implements AgentHost {
  files = new Map<string, string>();
  writes: string[] = [];
  constructor(seed: Record<string, string> = {}) {
    for (const [k, v] of Object.entries(seed)) this.files.set(k, v);
  }
  async readFile(path: string) {
    return this.files.get(path) ?? null;
  }
  async listFiles() {
    return [...this.files.keys()].sort();
  }
  async search(query: string, limit = 20) {
    const hits: Array<{ path: string; line: number; text: string }> = [];
    for (const [path, text] of this.files) {
      text.split("\n").forEach((line, i) => {
        if (line.includes(query)) hits.push({ path, line: i + 1, text: line.trim() });
      });
    }
    return hits.slice(0, limit);
  }
  async writeFile(path: string, content: string) {
    this.writes.push(path);
    this.files.set(path, content);
  }
}

class ScriptedBackend implements ChatBackend {
  calls: ChatRequest[] = [];
  constructor(private script: CompletionResult[]) {}
  async complete(req: ChatRequest): Promise<CompletionResult> {
    this.calls.push(req);
    const next = this.script.shift();
    if (!next) throw new Error("script exhausted");
    return next;
  }
}

function toolCall(name: string, args: Record<string, unknown>, id = `call_${name}`): CompletionResult {
  return {
    text: "",
    toolCalls: [{ id, name, arguments: JSON.stringify(args) }],
    usage: { promptTokens: 10, completionTokens: 5 },
    finishReason: "tool_calls",
  };
}

function textOnly(text: string): CompletionResult {
  return { text, toolCalls: [], usage: { promptTokens: 1, completionTokens: 1 }, finishReason: "stop" };
}

function green(): VerificationResult[] {
  return [
    { kind: "runtime", dot: 0, pass: true, summary: "runs alone", artifact: "{}" },
    { kind: "contract", dot: 1, pass: true, summary: "fits contract", artifact: "{}" },
    { kind: "goal", dot: 2, pass: true, summary: "witness passes", artifact: "{}" },
  ];
}

const LEVELS = { S2: "suggest" as const, S3: "suggest" as const, S6: "apply" as const };

function drivingSession(budget = 5): SessionState {
  return setPresence(startSession(T0, budget), "driving");
}

function loopWith(backend: ChatBackend, engine: ThreeDotEngine) {
  return new AgentLoop({ backend, engine, context: new ContextEngine(), now: () => T0 });
}

describe("three-dot engine", () => {
  it("never goes green without evidence", () => {
    const engine = new ThreeDotEngine({ decayMs: 60_000, now: T0 });
    const el = engine.upsert({ path: "src/a.ts" });
    expect(dotVector(engine.dots(el.id))).toEqual(["none", "none", "none"]);
    engine.record(el.id, { kind: "runtime", dot: 0, pass: true, summary: "runs", producer: "test" });
    expect(dotVector(engine.dots(el.id))).toEqual(["pass", "none", "none"]);
  });

  it("invalidates evidence when the element version changes", () => {
    const engine = new ThreeDotEngine({ decayMs: 60_000, now: T0 });
    const el = engine.upsert({ path: "src/a.ts" });
    engine.record(el.id, { kind: "runtime", dot: 0, pass: true, summary: "runs", producer: "test" });
    engine.upsert({ path: "src/a.ts", version: el.version + 1 });
    expect(engine.dots(el.id)[0]!.state).toBe("stale");
  });

  it("previews staged evidence against the next version", () => {
    const engine = new ThreeDotEngine({ decayMs: 60_000, now: T0 });
    const el = engine.upsert({ path: "src/a.ts" });
    const preview = engine.preview(
      el.id,
      [{ kind: "runtime", dot: 0, pass: true, summary: "ok", producer: "staged" }],
      el.version + 1,
    );
    expect(preview[0]!.state).toBe("pass");
    expect(engine.dots(el.id)[0]!.state).toBe("none");
  });

  it("explains what a dot rests on", () => {
    const engine = new ThreeDotEngine({ decayMs: 60_000, now: T0 });
    const el = engine.upsert({ path: "src/a.ts" });
    engine.record(el.id, { kind: "runtime", dot: 0, pass: false, summary: "mock leaked", producer: "test" });
    const explanation = engine.explain(el.id, 0);
    expect(explanation.state).toBe("fail");
    expect(explanation.reason).toBe("mock leaked");
    expect(explanation.evidence).toHaveLength(1);
  });

  it("keeps dots after a reload restores elements and evidence", () => {
    const first = new ThreeDotEngine({ decayMs: 60_000, now: T0 });
    const el = first.upsert({ path: "src/a.ts" });
    first.record(el.id, { kind: "runtime", dot: 0, pass: true, summary: "runs", producer: "test" });

    const reloaded = new ThreeDotEngine({ decayMs: 60_000, now: T0 });
    reloaded.load([first.element(el.id)!]);
    reloaded.loadEvidence(first.store.byElement(el.id));
    expect(reloaded.dots(el.id)[0]!.state).toBe("pass");
  });
});

describe("skill gating", () => {
  it("drops verification a skill level cannot back", () => {
    const gated = applySkillGate(green(), { S2: "observe", S3: "suggest", S6: "apply" });
    expect(gated.kept.map((r) => r.dot)).toEqual([1, 2]);
    expect(gated.blocked[0]!.reason).toMatch(/needs level "suggest"/);
  });
});

describe("repair controller", () => {
  it("stops after the repair cap", () => {
    const decision = decideRepair({
      failures: [{ kind: "runtime", dot: 0, pass: false, summary: "broken", artifact: "{}" }],
      attempt: 2,
      budgetRemaining: 3,
    });
    expect(decision.retry).toBe(false);
    expect(decision.blockingDots).toEqual(["Correctness"]);
  });

  it("retries when budget remains", () => {
    expect(
      decideRepair({
        failures: [{ kind: "runtime", dot: 0, pass: false, summary: "broken", artifact: "{}" }],
        attempt: 0,
        budgetRemaining: 3,
      }).retry,
    ).toBe(true);
  });
});

describe("agent loop", () => {
  it("refuses to propose while resting", async () => {
    const engine = new ThreeDotEngine({ decayMs: 60_000, now: T0 });
    const backend = new ScriptedBackend([textOnly("hi")]);
    const run = await loopWith(backend, engine).run({
      intent: "add a function",
      session: startSession(T0, 5),
      host: new MemoryHost(),
      verify: async () => green(),
    });
    expect(run.status).toBe("blocked");
    expect(backend.calls).toHaveLength(0);
  });

  it("returns a green proposal without writing anything", async () => {
    const engine = new ThreeDotEngine({ decayMs: 60_000, now: T0 });
    const host = new MemoryHost({ "src/a.ts": "export const a = 1;\n" });
    const backend = new ScriptedBackend([
      toolCall("read_file", { path: "src/a.ts" }),
      toolCall("propose_edit", {
        path: "src/a.ts",
        content: "export const a = 2;\n",
        rationale: "bump a to 2 for the checkout goal",
      }),
    ]);
    const run = await loopWith(backend, engine).run({
      intent: "set a to 2",
      session: drivingSession(5),
      goal: { id: "g1", text: "checkout works", witness: "guest buys one item" },
      skillLevels: LEVELS,
      host,
      verify: async () => green(),
    });

    expect(run.status).toBe("proposal");
    expect(run.proposal?.files[0]!.next).toBe("export const a = 2;\n");
    expect(run.proposal?.rationale).toContain("checkout goal");
    expect(dotVector(run.proposal!.dots)).toEqual(["pass", "pass", "pass"]);
    expect(host.writes).toEqual([]);
    expect(run.session.spent).toBe(2);
    expect(backend.calls[1]!.messages.some((m) => m.role === "tool")).toBe(true);
  });

  it("repairs a failing check and reports the repair count", async () => {
    const engine = new ThreeDotEngine({ decayMs: 60_000, now: T0 });
    const host = new MemoryHost({ "src/b.ts": "export const b = 1;\n" });
    let attempts = 0;
    const backend = new ScriptedBackend([
      toolCall("propose_edit", { path: "src/b.ts", content: "export const b = 2;\n", rationale: "first attempt" }),
      toolCall("propose_edit", { path: "src/b.ts", content: "export const b = 3;\n", rationale: "fixed" }),
    ]);
    const run = await loopWith(backend, engine).run({
      intent: "make b 3",
      session: drivingSession(5),
      skillLevels: LEVELS,
      host,
      verify: async () => {
        attempts++;
        return attempts === 1
          ? [
              { kind: "runtime", dot: 0, pass: false, summary: "test expected 3", artifact: "{}" },
              { kind: "contract", dot: 1, pass: true, summary: "ok", artifact: "{}" },
              { kind: "goal", dot: 2, pass: true, summary: "ok", artifact: "{}" },
            ]
          : green();
      },
    });
    expect(run.status).toBe("proposal");
    expect(run.repairs).toBe(1);
    expect(run.proposal?.repairs).toBe(1);
    expect(run.steps).toBe(2);
    expect(run.session.spent).toBe(2);
  });

  it("returns an unverified proposal when repairs run out", async () => {
    const engine = new ThreeDotEngine({ decayMs: 60_000, now: T0 });
    const host = new MemoryHost({ "src/c.ts": "x" });
    const backend = new ScriptedBackend([
      toolCall("propose_edit", { path: "src/c.ts", content: "y", rationale: "a" }),
      toolCall("propose_edit", { path: "src/c.ts", content: "z", rationale: "b" }),
      toolCall("propose_edit", { path: "src/c.ts", content: "w", rationale: "c" }),
    ]);
    const run = await loopWith(backend, engine).run({
      intent: "never passes",
      session: drivingSession(5),
      skillLevels: LEVELS,
      host,
      verify: async () => [
        { kind: "runtime", dot: 0, pass: false, summary: "still broken", artifact: "{}" },
      ],
    });
    expect(run.status).toBe("proposal");
    expect(dotVector(run.proposal!.dots)[0]).toBe("fail");
    expect(run.message).toContain("still broken");
    expect(run.repairs).toBe(2);
  });

  it("does not invent green dots when skills are too low", async () => {
    const engine = new ThreeDotEngine({ decayMs: 60_000, now: T0 });
    const host = new MemoryHost({ "src/d.ts": "x" });
    const backend = new ScriptedBackend([
      toolCall("propose_edit", { path: "src/d.ts", content: "y", rationale: "a" }),
    ]);
    const run = await loopWith(backend, engine).run({
      intent: "change d",
      session: drivingSession(3),
      host,
      verify: async () => green(),
    });
    expect(run.status).toBe("proposal");
    expect(run.proposal!.dots[0]!.state).toBe("none");
    expect(run.message).toMatch(/skill level/i);
    expect(host.writes).toEqual([]);
  });

  it("returns a plain message when the model does not propose", async () => {
    const engine = new ThreeDotEngine({ decayMs: 60_000, now: T0 });
    const backend = new ScriptedBackend([textOnly("I need the file path first.")]);
    const run = await loopWith(backend, engine).run({
      intent: "what is this?",
      session: drivingSession(3),
      host: new MemoryHost(),
      verify: async () => green(),
    });
    expect(run.status).toBe("message");
    expect(run.message).toContain("file path");
  });

  it("caps work at the session budget", async () => {
    const engine = new ThreeDotEngine({ decayMs: 60_000, now: T0 });
    const host = new MemoryHost({ "src/e.ts": "x" });
    const backend = new ScriptedBackend([
      toolCall("read_file", { path: "src/e.ts" }),
      toolCall("read_file", { path: "src/e.ts" }),
    ]);
    const run = await loopWith(backend, engine).run({
      intent: "loop",
      session: drivingSession(1),
      host,
      verify: async () => green(),
    });
    expect(run.status).toBe("exhausted");
    expect(run.session.spent).toBe(1);
    expect(backend.calls).toHaveLength(1);
  });
});

describe("accepting a proposal", () => {
  it("writes, versions, records evidence and can be reverted", async () => {
    const engine = new ThreeDotEngine({ decayMs: 60_000, now: T0 });
    const host = new MemoryHost({ "src/a.ts": "old" });
    const trail = new Trail();
    const backend = new ScriptedBackend([
      toolCall("propose_edit", { path: "src/a.ts", content: "new", rationale: "better" }),
    ]);
    const run = await loopWith(backend, engine).run({
      intent: "change",
      session: drivingSession(3),
      skillLevels: LEVELS,
      host,
      verify: async () => green(),
    });
    const proposal = run.proposal!;
    const accepted = await acceptProposal(proposal, { host, engine, trail, now: () => T0 });
    expect(accepted.applied).toEqual(["src/a.ts"]);
    expect(host.files.get("src/a.ts")).toBe("new");
    expect(accepted.versions["src/a.ts"]).toBe(2);
    expect(dotVector(engine.dots(proposal.elementId))).toEqual(["pass", "pass", "pass"]);
    expect(accepted.evidence).toHaveLength(3);

    const reverted = await revertFile("src/a.ts", { host, engine, trail });
    expect(reverted).toBe(true);
    expect(host.files.get("src/a.ts")).toBe("old");
  });
});

describe("formatting", () => {
  it("renders a compact dot line", () => {
    const engine = new ThreeDotEngine({ decayMs: 60_000, now: T0 });
    const el = engine.upsert({ path: "src/a.ts" });
    expect(describeDots(engine.dots(el.id))).toBe("C:○ X:○ G:○");
  });
});
