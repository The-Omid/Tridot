import { describe, expect, it } from "vitest";
import { emptyBrief } from "@tridot/core";
import {
  buildBriefMessages,
  compileBrief,
  draftFromJson,
  mergeOfflineGap,
  parseBriefReply,
  type BriefComplete,
} from "../src/brief.js";

const validReply = `Here you go:
\`\`\`json
{
  "title": "Storefront",
  "summary": "Sell goods online.",
  "goals": [{ "text": "a guest can pay", "witness": "POST /checkout returns 201" }],
  "rules": [{ "text": "never log card numbers", "severity": "error" }],
  "checks": { "correctness": "pnpm test" },
  "scope": ["src/checkout"],
}
\`\`\``;

function fakeModel(text: string): BriefComplete {
  return async () => ({ text, usage: { promptTokens: 10, completionTokens: 20 } });
}

describe("parseBriefReply", () => {
  it("reads JSON out of fences, prose and trailing commas", () => {
    const draft = parseBriefReply(validReply);
    expect(draft?.title).toBe("Storefront");
    expect(draft?.goals?.[0]?.witness).toBe("POST /checkout returns 201");
    expect(draft?.rules?.[0]?.severity).toBe("error");
    expect(draft?.checks?.correctness).toBe("pnpm test");
  });

  it("returns null for prose that holds no draft", () => {
    expect(parseBriefReply("I could not do that.")).toBeNull();
    expect(parseBriefReply("")).toBeNull();
  });

  it("drops junk fields and keeps the usable ones", () => {
    const draft = draftFromJson({
      title: 7,
      goals: [{ text: "ship it" }, { nope: true }, "string"],
      rules: [{ text: "no globals", severity: "explode" }],
      checks: "nope",
      scope: ["src", 4],
      removeRules: ["r-old"],
    });
    expect(draft?.title).toBeUndefined();
    expect(draft?.goals).toEqual([{ text: "ship it", witness: "" }]);
    expect(draft?.rules?.[0]?.severity).toBeUndefined();
    expect(draft?.scope).toEqual(["src"]);
    expect(draft?.removeRules).toEqual(["r-old"]);
  });

  it("refuses an object with nothing in it", () => {
    expect(draftFromJson({})).toBeNull();
    expect(draftFromJson([])).toBeNull();
    expect(draftFromJson(null)).toBeNull();
  });
});

describe("compileBrief", () => {
  it("uses the model when it answers with usable JSON", async () => {
    const compiled = await compileBrief(
      { description: "Sell goods online with a checkout.", mode: "create" },
      { complete: fakeModel(validReply) },
    );
    expect(compiled.source).toBe("model");
    expect(compiled.draft.title).toBe("Storefront");
    expect(compiled.steps.map((step) => step.id)).toEqual(["read", "goals", "rules", "checks", "scope"]);
    expect(compiled.steps.find((step) => step.id === "goals")?.detail).toContain("1 goal");
    expect(compiled.usage?.completionTokens).toBe(20);
  });

  it("falls back to the offline reading when the model fails", async () => {
    const compiled = await compileBrief(
      {
        description: "Goal: a guest can pay with a saved card.\nNever log card numbers.\nRun pnpm test.",
        mode: "create",
      },
      {
        complete: async () => {
          throw new Error("network down");
        },
      },
    );
    expect(compiled.source).toBe("fallback");
    expect(compiled.draft.goals?.[0]?.text).toContain("a guest can pay");
    expect(compiled.draft.rules?.[0]?.text).toBe("Never log card numbers.");
    expect(compiled.notes[0]).toContain("network down");
  });

  it("falls back when the model replies with prose instead of JSON", async () => {
    const compiled = await compileBrief(
      { description: "We want the export button to work.", mode: "create" },
      { complete: fakeModel("Sure! I will help with that.") },
    );
    expect(compiled.source).toBe("fallback");
    expect(compiled.draft.goals?.[0]?.text).toContain("export button");
    expect(compiled.notes[0]).toContain("not usable JSON");
  });

  it("works with no model at all", async () => {
    const compiled = await compileBrief({ description: "Ship the export button.", mode: "create" });
    expect(compiled.source).toBe("offline");
    expect(compiled.draft.goals?.[0]?.text).toBe("Ship the export button.");
  });

  it("says so when there is nothing to read", async () => {
    const compiled = await compileBrief({ description: "   ", mode: "update" }, { complete: fakeModel(validReply) });
    expect(compiled.draft).toEqual({});
    expect(compiled.source).toBe("offline");
    expect(compiled.steps).toEqual([]);
  });
});

describe("buildBriefMessages", () => {
  it("puts the current brief and the project profile in the prompt, and never asks for pinned rules", () => {
    const current = {
      ...emptyBrief(1),
      title: "Storefront",
      goals: [{ id: "g-pay", text: "a guest can pay", witness: "" }],
      rules: [{ id: "r-log", text: "never log tokens", severity: "warn" as const }],
    };
    const messages = buildBriefMessages({
      description: "Add a refund endpoint under src/refunds.",
      mode: "update",
      current,
      profile: { name: "Node · TypeScript (pnpm)", correctnessCommand: "pnpm test" },
    });
    expect(messages[0]?.role).toBe("system");
    expect(messages[0]?.content).toContain("never change them");
    const user = messages[1]?.content ?? "";
    expect(user).toContain("UPDATE the session");
    expect(user).toContain("a guest can pay");
    expect(user).toContain("pnpm test");
    expect(user).toContain("Add a refund endpoint");
  });
});

describe("mergeOfflineGap", () => {
  it("keeps an offline goal when the model forgot goals", () => {
    const offline = { goals: [{ text: "a guest can pay" }], checks: { correctness: "pnpm test" } };
    const merged = mergeOfflineGap({ title: "Storefront", rules: [{ text: "no globals" }] }, offline);
    expect(merged.goals).toEqual(offline.goals);
    expect(merged.checks?.correctness).toBe("pnpm test");
    expect(merged.rules).toEqual([{ text: "no globals" }]);
  });
});
