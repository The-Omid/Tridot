import { describe, expect, it } from "vitest";
import {
  DOC_HISTORY_LIMIT,
  FOUNDATIONAL_RULES,
  SESSION_RULE_CAP,
  createSessionDoc,
  emptyBrief,
  heuristicDraft,
  normalizeBrief,
  normalizeSessionDoc,
  planBriefMerge,
  reviseSessionDoc,
  undoSessionDoc,
  withBriefPacks,
  type BriefDraft,
  type SessionBrief,
} from "../src/brief.js";

function briefWith(overrides: Partial<SessionBrief>): SessionBrief {
  return { ...emptyBrief(1), ...overrides };
}

describe("heuristicDraft", () => {
  it("reads a goal, a rule, a check and a scope out of an English description", () => {
    const draft = heuristicDraft(
      [
        "Checkout for the storefront.",
        "Goal: a guest can pay with a saved card.",
        "Never log card numbers.",
        "Run pnpm test before calling it done.",
        "Scope: src/checkout/",
      ].join("\n"),
    );
    expect(draft.title).toBe("Checkout for the storefront");
    expect(draft.goals?.map((goal) => goal.text)).toEqual(["a guest can pay with a saved card."]);
    expect(draft.rules?.[0]?.text).toBe("Never log card numbers.");
    expect(draft.checks?.correctness).toBe("pnpm test");
    expect(draft.scope).toContain("src/checkout/");
  });

  it("does not repeat a structured description in the summary", () => {
    const description = [
      "Checkout for the storefront.",
      "Goal: a guest can pay with a saved card.",
      "Never log card numbers.",
      "Run pnpm test before calling it done.",
      "Scope: src/checkout/",
    ].join("\n");
    const draft = heuristicDraft(description);
    expect(draft.title).toBe("Checkout for the storefront");
    expect(draft.summary ?? "").toBe("");
  });

  it("keeps a summary when the description has no structure to read", () => {
    const prose = "The storefront checkout feels slow on a phone and people give up in the last step.";
    const draft = heuristicDraft(prose);
    expect(draft.goals ?? []).toHaveLength(0);
    expect(draft.summary).toBe(prose);
  });

  it("handles Persian the same way", () => {
    const draft = heuristicDraft(
      [
        "می‌خواهم ثبت‌نام با ایمیل اضافه شود.",
        "نباید توکن‌ها در لاگ نوشته شوند.",
        "تست را با pnpm test اجرا کن.",
        "محدوده: src/auth/",
      ].join("\n"),
    );
    expect(draft.goals?.[0]?.text).toContain("ثبت‌نام با ایمیل");
    expect(draft.rules?.[0]?.text).toContain("توکن‌ها در لاگ");
    expect(draft.checks?.correctness).toBe("pnpm test");
    expect(draft.scope).toContain("src/auth/");
  });

  it("turns a backticked literal into a rule pattern and a witness onto the goal", () => {
    const draft = heuristicDraft(
      ["We want the API to return 422 on bad input.", "Never call `console.log` in handlers."].join("\n"),
    );
    expect(draft.goals?.[0]?.text).toContain("API to return 422");
    expect(draft.rules?.[0]?.text).toContain("console.log");
    expect(draft.rules?.[0]?.pattern).toBe("console\\.log");
  });

  it("uses the profile's commands when the description names none", () => {
    const draft = heuristicDraft("Ship the export button.", {
      profile: { correctnessCommand: "pnpm test", witnessCommand: "pnpm build" },
    });
    expect(draft.checks).toEqual({ correctness: "pnpm test", witness: "pnpm build" });
  });

  it("returns an empty draft for an empty description", () => {
    expect(heuristicDraft("   ")).toEqual({ goals: [], rules: [], constraints: [], scope: [], checks: {} });
  });
});

describe("planBriefMerge", () => {
  it("fills an empty session and always keeps the pinned rules", () => {
    const plan = planBriefMerge(null, {
      title: "Storefront",
      summary: "Sell goods online.",
      goals: [{ text: "a guest can pay", witness: "POST /checkout with a saved card returns 201" }],
      rules: [{ text: "never log card numbers", severity: "error" }],
      checks: { correctness: "pnpm test" },
      scope: ["src/checkout"],
    });
    expect(plan.brief.title).toBe("Storefront");
    expect(plan.brief.goals).toHaveLength(1);
    expect(plan.brief.rules[0]?.severity).toBe("error");
    expect(plan.brief.checks.correctness).toBe("pnpm test");
    expect(plan.brief.scope).toEqual(["src/checkout/**"]);
    expect(plan.brief.constraints.filter((rule) => rule.pinned)).toHaveLength(FOUNDATIONAL_RULES.length);
    expect(plan.brief.revision).toBe(2);
    expect(plan.counts.added).toBeGreaterThan(0);
  });

  it("keeps the wording of an existing rule and asks before changing it", () => {
    const current = briefWith({ rules: [{ id: "r-never-log", text: "Never log tokens", severity: "warn" }] });
    const draft: BriefDraft = { rules: [{ id: "r-never-log", text: "Never log user ids", severity: "warn" }] };
    const planned = planBriefMerge(current, draft, { now: 5 });
    expect(planned.brief.rules[0]?.text).toBe("Never log tokens");
    expect(planned.counts.review).toBe(1);
    expect(planned.changes.find((change) => change.section === "rule")?.status).toBe("review");

    const accepted = planBriefMerge(current, draft, { now: 5, acceptReview: true });
    expect(accepted.brief.rules[0]?.text).toBe("Never log user ids");
    expect(accepted.acceptedReview).toBe(true);
  });

  it("never removes a pinned rule, and reports it as blocked", () => {
    const planned = planBriefMerge(emptyBrief(1), { removeRules: ["f-propose-only", "f-evidence"] }, { now: 5 });
    expect(planned.brief.constraints.map((rule) => rule.id)).toEqual(
      FOUNDATIONAL_RULES.map((rule) => rule.id),
    );
    expect(planned.counts.blocked).toBe(2);
    expect(planned.changes.every((change) => change.status === "blocked")).toBe(true);
  });

  it("does not duplicate a rule whose text is already pinned", () => {
    const planned = planBriefMerge(emptyBrief(1), {
      rules: [{ text: FOUNDATIONAL_RULES[0]!.text }],
    });
    expect(planned.brief.rules).toHaveLength(0);
    expect(planned.changes[0]?.action).toBe("keep");
  });

  it("keeps the session bounded: over the rule cap the extras are dropped, not added", () => {
    const rules = Array.from({ length: SESSION_RULE_CAP + 6 }, (_, index) => ({
      text: `rule number ${index}`,
    }));
    const planned = planBriefMerge(null, { rules });
    expect(planned.brief.rules).toHaveLength(SESSION_RULE_CAP);
    expect(planned.dropped.length).toBe(6);
    expect(planned.counts.blocked).toBe(6);
  });

  it("widens scope but never narrows it", () => {
    const current = briefWith({ scope: ["src/**"] });
    const widened = planBriefMerge(current, { scope: ["packages/agent"] });
    expect(widened.brief.scope).toEqual(["src/**", "packages/agent/**"]);
    const narrow = planBriefMerge(current, { scope: ["src/api"] });
    expect(narrow.brief.scope).toEqual(["src/**"]);
  });

  it("leaves the existing title and summary alone until confirmed", () => {
    const current = briefWith({ title: "Storefront", summary: "Sell goods online." });
    const planned = planBriefMerge(current, { title: "Storefront v2", summary: "Something else." });
    expect(planned.brief.title).toBe("Storefront");
    expect(planned.brief.summary).toBe("Sell goods online.");
    expect(planned.counts.review).toBe(2);
  });

  it("fills a missing witness without touching the goal text", () => {
    const current = briefWith({ goals: [{ id: "g-pay", text: "a guest can pay", witness: "" }] });
    const planned = planBriefMerge(current, { goals: [{ text: "a guest can pay", witness: "201 on POST /checkout" }] });
    expect(planned.brief.goals[0]?.witness).toBe("201 on POST /checkout");
    expect(planned.changes[0]?.action).toBe("update");
  });

  it("survives a corrupt brief and a draft with the wrong shapes", () => {
    const corrupt = normalizeBrief({ goals: "nope", rules: [{ text: 5 }], checks: 7 }, 3);
    expect(corrupt.goals).toEqual([]);
    expect(corrupt.rules).toEqual([]);
    expect(corrupt.checks).toEqual({ correctness: "", witness: "" });
    const planned = planBriefMerge(corrupt, { goals: [{ text: "" }], rules: [] });
    expect(planned.brief.constraints.length).toBeGreaterThanOrEqual(FOUNDATIONAL_RULES.length);
  });
});

describe("session document", () => {
  it("keeps the story across revisions and can undo back", () => {
    const first = planBriefMerge(null, { title: "Storefront", goals: [{ text: "a guest can pay" }] }, { now: 10 });
    let doc = createSessionDoc(first.brief, 10, "sell goods online");
    expect(doc.history).toHaveLength(1);
    expect(doc.createdAt).toBe(10);

    const second = planBriefMerge(doc.brief, { rules: [{ text: "never log card numbers" }] }, { now: 20 });
    doc = reviseSessionDoc(doc, second.brief, {
      mode: "update",
      description: "never log card numbers",
      summary: "Added 1 rule",
      changes: ["rule [warn]: never log card numbers"],
      kept: 1,
    }, 20);
    expect(doc.history).toHaveLength(2);
    expect(doc.history[1]?.mode).toBe("update");
    expect(doc.brief.rules).toHaveLength(1);

    const undone = undoSessionDoc(doc, 30);
    expect(undone?.brief.rules).toHaveLength(0);
    expect(undone?.brief.goals).toHaveLength(1);
    expect(undone?.history.at(-1)?.description).toBe("Undo");
    expect(undoSessionDoc(undone!)).toBeNull();
  });

  it("caps the history and snapshots", () => {
    let doc = createSessionDoc(emptyBrief(1), 1, "start");
    for (let index = 0; index < DOC_HISTORY_LIMIT + 5; index++) {
      doc = reviseSessionDoc(doc, { ...doc.brief, revision: doc.brief.revision + 1 }, {
        mode: "update",
        description: `change ${index}`,
        summary: `change ${index}`,
        changes: [],
        kept: 0,
      }, 10 + index);
    }
    expect(doc.history).toHaveLength(DOC_HISTORY_LIMIT);
    expect(doc.snapshots).toHaveLength(DOC_HISTORY_LIMIT);
  });

  it("round-trips through JSON and rejects a wrong schema", () => {
    const doc = createSessionDoc(emptyBrief(1), 1, "start");
    const loaded = normalizeSessionDoc(JSON.parse(JSON.stringify(doc)), 2);
    expect(loaded?.brief.title).toBe(doc.brief.title);
    expect(loaded?.openedAt).toBe(doc.openedAt);
    expect(normalizeSessionDoc({ schema: 9, brief: {} }, 2)).toBeNull();
    expect(normalizeSessionDoc("nope", 2)).toBeNull();
  });

  it("merges only the session-owned rule packs", () => {
    const packs = [
      { id: "manual", name: "Mine", scope: ["**/*"], priority: 10, rules: [] },
      { id: "session", name: "Old", scope: ["**/*"], priority: 1, rules: [] },
    ];
    const merged = withBriefPacks(packs, emptyBrief(1));
    expect(merged.map((pack) => pack.id).sort()).toEqual(["foundation", "manual", "session"]);
    expect(merged.find((pack) => pack.id === "manual")?.name).toBe("Mine");
  });
});
