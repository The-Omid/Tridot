import {
  DOT_NAMES,
  SKILLS,
  type Goal,
  type RulePack,
  type SessionState,
  type SkillLevel,
} from "@tridot/core";
import type { ContextPack } from "@tridot/context";

export interface PromptInput {
  intent: string;
  goal: Goal | null;
  goals: Goal[];
  activePath: string | null;
  pack: ContextPack;
  rulePacks: RulePack[];
  session: SessionState;
  skillLevels: Partial<Record<string, SkillLevel>>;
}

export const SYSTEM_PROMPT = `You are Tridot, an active-mode coding partner inside the developer's editor.

Non-negotiables:
1. You propose; the developer applies. Never claim a change is made.
2. Every proposal must be checkable. State what you verified and how.
3. Every element you touch carries three dots:
   - Correctness (C): it runs alone, with every dependency mocked or named.
   - Context (X): it fits its parent, folder, imports and active rule packs.
   - Goal (G): it serves a named project goal, proven by a witness example.
4. If a dot would not be green, say which one and why instead of hiding it.
5. Prefer the smallest edit that satisfies the goal. No drive-by refactors.
6. When you are missing a fact, read the file with a tool. Do not invent paths.
7. Use propose_edit with the complete new file content. Partial patches are rejected.`;

export function buildSystemPrompt(input: PromptInput): string {
  const activeRules = input.activePath
    ? input.rulePacks
        .filter((p) => p.scope.some((s) => matchSimple(s, input.activePath!)))
        .flatMap((p) => p.rules.filter((r) => r.severity !== "off").map((r) => `- [${r.severity}] ${r.text} (${p.name})`))
    : [];

  const goals = input.goals.length
    ? input.goals
        .map((g) => `- ${g.text}${g.witness ? ` — witness: ${g.witness}` : " — NO WITNESS (unproven)"}`)
        .join("\n")
    : "- none declared; ask or propose one with a witness before claiming the Goal dot";

  const skills = SKILLS.map(
    (s) => `- ${s.id} ${s.name} [${DOT_NAMES[s.dot]}] level=${input.skillLevels[s.id] ?? "observe"} cost=${s.cost}`,
  ).join("\n");

  return `${SYSTEM_PROMPT}

## Session
Budget remaining: ${Math.max(0, input.session.budget - input.session.spent)} of ${input.session.budget} steps.
Accepted so far: ${input.session.accepted}. Rejected: ${input.session.rejected}.

## Project goals
${goals}

## Active rules${input.activePath ? ` for ${input.activePath}` : ""}
${activeRules.length ? activeRules.join("\n") : "- none"}

## Skills and levels
${skills}`;
}

export function buildUserPrompt(input: PromptInput): string {
  const context = input.pack.chunks
    .map((c) => `--- ${c.path}:${c.startLine}-${c.endLine}\n${c.text}`)
    .join("\n\n");
  const citations = input.pack.citations.length
    ? `\nSources considered:\n${input.pack.citations.map((c) => `- ${c}`).join("\n")}`
    : "";

  return `Intent: ${input.intent}
${input.activePath ? `Open file: ${input.activePath}` : ""}
${input.goal ? `Goal to serve: ${input.goal.text} — witness: ${input.goal.witness || "MISSING"}` : "No goal selected."}

Context (already retrieved, trust it over memory):
${context || "(no matching files)"}
${citations}

Propose the smallest complete edit. Call propose_edit once you are confident, with the full file content.`;
}

function matchSimple(glob: string, path: string): boolean {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`^${escaped.replace(/\*\*/g, "\u0000").replace(/\*/g, "[^/]*").replace(/\u0000/g, ".*")}$`);
  return re.test(path);
}
