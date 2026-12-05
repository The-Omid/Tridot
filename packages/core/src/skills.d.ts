import type { DotIndex } from "./types.js";
export type SkillId = "S1" | "S2" | "S3" | "S4" | "S5" | "S6";
export type SkillLevel = "observe" | "suggest" | "apply";
export declare const SKILL_LEVEL_ORDER: Record<SkillLevel, number>;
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
export declare const SKILLS: readonly Skill[];
export declare function getSkill(id: SkillId): Skill;
export declare function skillAtLeast(levels: Partial<Record<SkillId, SkillLevel>>, id: SkillId, required: SkillLevel): boolean;
export declare function canRunSkill(levels: Partial<Record<SkillId, SkillLevel>>, id: SkillId): {
    ok: true;
} | {
    ok: false;
    reason: string;
};
export declare function skillsForDot(dot: DotIndex): Skill[];
//# sourceMappingURL=skills.d.ts.map