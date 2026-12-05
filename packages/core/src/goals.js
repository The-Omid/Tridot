/**
 * Goal dot rules: every goal needs a witness example, and a witness is only
 * proof when a passing goal evidence cites it.
 */
export function validateGoals(goals) {
    const missingWitness = goals.filter((g) => g.witness.trim().length === 0).map((g) => g.text);
    return { ok: missingWitness.length === 0, missingWitness, unproven: [] };
}
export function evaluateGoals(goals, evidence) {
    const base = validateGoals(goals);
    const unproven = goals
        .filter((g) => {
        const marker = `goal:${g.id}`;
        const proof = evidence.find((e) => e.dot === 2 && e.pass && (e.detail ?? "").includes(marker));
        return !proof;
    })
        .map((g) => g.text);
    return { ...base, unproven, ok: base.missingWitness.length === 0 && unproven.length === 0 };
}
export function goalById(goals, id) {
    return goals.find((g) => g.id === id);
}
//# sourceMappingURL=goals.js.map