export const SKILL_LEVEL_ORDER = {
    observe: 0,
    suggest: 1,
    apply: 2,
};
export const SKILLS = [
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
];
export function getSkill(id) {
    const skill = SKILLS.find((s) => s.id === id);
    if (!skill)
        throw new Error(`Unknown skill ${id}`);
    return skill;
}
export function skillAtLeast(levels, id, required) {
    const current = levels[id] ?? "observe";
    return SKILL_LEVEL_ORDER[current] >= SKILL_LEVEL_ORDER[required];
}
export function canRunSkill(levels, id) {
    const skill = getSkill(id);
    if (!skillAtLeast(levels, id, skill.minLevel)) {
        return {
            ok: false,
            reason: `${skill.name} needs level "${skill.minLevel}"; it is on "${levels[id] ?? "observe"}".`,
        };
    }
    return { ok: true };
}
export function skillsForDot(dot) {
    return SKILLS.filter((s) => s.dot === dot);
}
//# sourceMappingURL=skills.js.map