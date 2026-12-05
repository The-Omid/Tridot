import type { DotIndex } from "./types.js";

export type SkillId = "S1" | "S2" | "S3" | "S4" | "S5" | "S6" | "S7";
export type SkillLevel = "observe" | "suggest" | "apply";

export const SKILL_LEVEL_ORDER: Record<SkillLevel, number> = {
  observe: 0,
  suggest: 1,
  apply: 2,
};

export interface Skill {
  id: SkillId;
  name: string;
  /** The dot this skill primarily serves. */
  dot: DotIndex;
  /** Minimum level required before the skill may produce anything. */
  minLevel: SkillLevel;
  /** Ghost-step cost. */
  cost: number;
  description: string;
}

export const SKILLS: readonly Skill[] = [
  {
    id: "S1",
    name: "Read file names and locations",
    dot: 0,
    minLevel: "observe",
    cost: 1,
    description: "Ground the proposal in the real files that exist.",
  },
  {
    id: "S2",
    name: "Mock dependencies in isolation",
    dot: 0,
    minLevel: "suggest",
    cost: 2,
    description: "Prove the element runs alone by naming every mocked boundary.",
  },
  {
    id: "S3",
    name: "Check type and contract fit",
    dot: 1,
    minLevel: "suggest",
    cost: 2,
    description: "Signature, imports and exports agree with the parent and callers.",
  },
  {
    id: "S4",
    name: "Match surrounding conventions",
    dot: 1,
    minLevel: "observe",
    cost: 1,
    description: "Naming, errors, logging and file layout follow the folder's style.",
  },
  {
    id: "S5",
    name: "Name the goal and witness",
    dot: 2,
    minLevel: "suggest",
    cost: 2,
    description: "Tie the change to a project goal and the example that proves it.",
  },
  {
    id: "S6",
    name: "Run the done-checks",
    dot: 2,
    minLevel: "apply",
    cost: 3,
    description: "Execute the project's own verification before calling the work done.",
  },
  {
    id: "S7",
    name: "Compose the session from your words",
    dot: 2,
    minLevel: "observe",
    cost: 0,
    description:
      "Turn a plain-language description into goals, rules, checks and scope, and revise them mid-project without losing what is already agreed.",
  },
] as const;

export function getSkill(id: SkillId): Skill {
  const skill = SKILLS.find((s) => s.id === id);
  if (!skill) throw new Error(`Unknown skill ${id}`);
  return skill;
}

export function skillAtLeast(
  levels: Partial<Record<SkillId, SkillLevel>>,
  id: SkillId,
  required: SkillLevel,
): boolean {
  const current = levels[id] ?? "observe";
  return SKILL_LEVEL_ORDER[current] >= SKILL_LEVEL_ORDER[required];
}

export function canRunSkill(
  levels: Partial<Record<SkillId, SkillLevel>>,
  id: SkillId,
): { ok: true } | { ok: false; reason: string } {
  const skill = getSkill(id);
  if (!skillAtLeast(levels, id, skill.minLevel)) {
    return {
      ok: false,
      reason: `${skill.name} needs level "${skill.minLevel}"; it is on "${levels[id] ?? "observe"}".`,
    };
  }
  return { ok: true };
}

export function skillsForDot(dot: DotIndex): Skill[] {
  return SKILLS.filter((s) => s.dot === dot);
}
