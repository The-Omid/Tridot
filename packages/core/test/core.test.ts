import { describe, expect, it } from "vitest";
import {
  allGreen,
  canPropose,
  canRunSkill,
  closeSession,
  deriveDotState,
  deriveDots,
  emptyDots,
  EvidenceStore,
  hasCiteableEvidence,
  resolveRules,
  remaining,
  setPresence,
  skillAtLeast,
  spend,
  startSession,
  Trail,
  validateGoals,
  evaluateGoals,
  type Evidence,
  type RulePack,
  type SessionState,
} from "../src/index.js";

const T0 = 1_700_000_000_000;

function ev(partial: Partial<Evidence> & { dot: Evidence["dot"] }): Evidence {
  return {
    id: `e${Math.random().toString(16).slice(2)}`,
    elementId: "el",
    kind: "runtime",
    summary: "ran alone",
    pass: true,
    createdAt: T0,
    producer: "test",
    version: 1,
    ...partial,
  };
}

describe("dot derivation", () => {
  it("is none without evidence", () => {
    expect(deriveDotState(0, [], 1, { decayMs: 1000, now: T0 }).state).toBe("none");
  });

  it("turns pass only with passing evidence at the current version", () => {
    const v = deriveDotState(0, [ev({ dot: 0 })], 1, { decayMs: 1000, now: T0 + 10 });
    expect(v.state).toBe("pass");
    expect(v.evidenceIds).toHaveLength(1);
  });

  it("goes stale when the element version changes", () => {
    const v = deriveDotState(0, [ev({ dot: 0 })], 2, { decayMs: 1000, now: T0 + 10 });
    expect(v.state).toBe("stale");
    expect(v.evidenceIds).toEqual([]);
  });

  it("goes stale when the pass ages past the policy", () => {
    const v = deriveDotState(0, [ev({ dot: 0 })], 1, { decayMs: 1000, now: T0 + 2000 });
    expect(v.state).toBe("stale");
  });

  it("lets the newest failing evidence win", () => {
    const v = deriveDotState(
      0,
      [ev({ dot: 0, createdAt: T0 }), ev({ dot: 0, pass: false, summary: "mock leaked", createdAt: T0 + 5 })],
      1,
      { decayMs: 1000, now: T0 + 10 },
    );
    expect(v.state).toBe("fail");
    expect(v.reason).toBe("mock leaked");
  });

  it("never reports green without a cited artifact", () => {
    const dots = deriveDots([], 1, { decayMs: 1000, now: T0 });
    expect(allGreen(dots)).toBe(false);
    const fakePass = { state: "pass" as const, evidenceIds: [], updatedAt: T0 };
    expect(hasCiteableEvidence(fakePass, [])).toBe(false);
  });
});

describe("evidence store", () => {
  it("replaces instead of piling up for the same check", () => {
    const store = new EvidenceStore();
    store.record({ elementId: "el", dot: 0, kind: "runtime", summary: "ran", pass: true, producer: "t", version: 1, key: "run" });
    const second = store.record({ elementId: "el", dot: 0, kind: "runtime", summary: "ran", pass: false, producer: "t", version: 2, key: "run" });
    expect(store.all()).toHaveLength(1);
    expect(second.replaced).toBe(second.evidence.id);
    expect(store.all()[0]!.version).toBe(2);
  });
});

describe("session gate", () => {
  it("refuses to propose while resting", () => {
    const s = startSession(T0, 5);
    const gate = canPropose(s);
    expect(gate.ok).toBe(false);
    if (!gate.ok) expect(gate.reason).toMatch(/driving/);
  });

  it("allows a proposal when driving with budget", () => {
    const s = setPresence(startSession(T0, 3), "driving");
    expect(canPropose(s).ok).toBe(true);
    const spent = spend(s, 2);
    expect(remaining(spent)).toBe(1);
    expect(() => spend(spent, 2)).toThrow(/only 1 budget/);
  });

  it("never runs out of budget when the session is unlimited", () => {
    const s = setPresence(startSession(T0, 0), "driving");
    expect(remaining(s)).toBe(Number.POSITIVE_INFINITY);
    const spent = spend(spend(s, 25), 25);
    expect(spent.spent).toBe(50);
    expect(canPropose(spent).ok).toBe(true);
    expect(() => spend(spent, 10)).not.toThrow();
  });

  it("closes out with an acceptance rate", () => {
    let s: SessionState = setPresence(startSession(T0, 5), "driving");
    s = { ...s, accepted: 3, rejected: 1 };
    const closed = closeSession(s, ["unused witness on goal G2"], T0 + 60_000);
    expect(closed.active).toBe(false);
    expect(closed.closeout?.acceptanceRate).toBe(0.75);
    expect(closed.closeout?.carryOver).toEqual(["unused witness on goal G2"]);
  });
});

describe("skills", () => {
  it("requires a level before a skill runs", () => {
    expect(skillAtLeast({ S2: "observe" }, "S2", "suggest")).toBe(false);
    expect(canRunSkill({}, "S2").ok).toBe(false);
    expect(canRunSkill({ S2: "suggest" }, "S2").ok).toBe(true);
  });
});

describe("rule packs", () => {
  const packs: RulePack[] = [
    {
      id: "base",
      name: "Base",
      scope: ["**/*.ts"],
      priority: 1,
      rules: [{ id: "no-any", text: "No any", severity: "error" }],
    },
    {
      id: "api",
      name: "API",
      scope: ["src/api/**"],
      priority: 5,
      rules: [{ id: "no-any", text: "Use schemas", severity: "warn" }],
    },
    {
      id: "legacy",
      name: "Legacy",
      scope: ["src/legacy/**"],
      priority: 9,
      rules: [{ id: "no-any", text: "disabled here", severity: "off" }],
    },
  ];

  it("picks the higher-priority pack for a matching file", () => {
    const rules = resolveRules(packs, "src/api/users.ts");
    expect(rules).toHaveLength(1);
    expect(rules[0]!.packId).toBe("api");
    expect(rules[0]!.severity).toBe("warn");
  });

  it("honours a scope that turns a rule off", () => {
    expect(resolveRules(packs, "src/legacy/old.ts")).toHaveLength(0);
  });

  it("falls back to the base pack outside narrower scopes", () => {
    const rules = resolveRules(packs, "src/util.ts");
    expect(rules[0]!.packId).toBe("base");
  });
});

describe("goals", () => {
  it("reports goals without a witness", () => {
    const check = validateGoals([
      { id: "g1", text: "Checkout works", witness: "guest buys one item" },
      { id: "g2", text: "Fast", witness: "" },
    ]);
    expect(check.ok).toBe(false);
    expect(check.missingWitness).toEqual(["Fast"]);
  });

  it("requires cited proof to consider a goal proven", () => {
    const goals = [{ id: "g1", text: "Checkout works", witness: "guest buys one item" }];
    const unproven = evaluateGoals(goals, []);
    expect(unproven.ok).toBe(false);
    const proven = evaluateGoals(goals, [
      ev({ dot: 2, detail: "goal:g1 witness passed" }),
    ]);
    expect(proven.ok).toBe(true);
  });
});

describe("trail", () => {
  it("caps entries and restores the latest snapshot", () => {
    const trail = new Trail(3);
    for (let i = 0; i < 5; i++) trail.push({ kind: "note", target: "f", summary: `n${i}` });
    expect(trail.list()).toHaveLength(3);
    trail.push({ kind: "snapshot", target: "src/a.ts", summary: "before", snapshot: "old" });
    expect(trail.latestSnapshot("src/a.ts")?.snapshot).toBe("old");
  });
});

describe("empty dots", () => {
  it("starts at none for every dot", () => {
    expect(emptyDots().map((d) => d.state)).toEqual(["none", "none", "none"]);
  });
});
