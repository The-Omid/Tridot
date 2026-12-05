export const DEFAULT_BUDGET = 5;
export function startSession(now = Date.now(), budget = DEFAULT_BUDGET) {
    return {
        active: true,
        startedAt: now,
        budget,
        spent: 0,
        accepted: 0,
        rejected: 0,
        presence: "resting",
    };
}
export function remaining(s) {
    return Math.max(0, s.budget - s.spent);
}
/**
 * The core gate of an active-mode extension: no proposal unless the session is
 * open, the developer is at the keyboard, and budget remains.
 */
export function canPropose(s) {
    if (!s.active)
        return { ok: false, reason: "Session is closed." };
    if (s.presence !== "driving") {
        return { ok: false, reason: "Tridot only proposes while you are driving." };
    }
    if (remaining(s) <= 0) {
        return { ok: false, reason: "Session budget is spent. Extend it or close out." };
    }
    return { ok: true };
}
export function spend(s, cost = 1) {
    const gate = canPropose(s);
    if (!gate.ok)
        throw new Error(gate.reason);
    if (cost > remaining(s)) {
        throw new Error(`Step costs ${cost} but only ${remaining(s)} budget remains.`);
    }
    return { ...s, spent: s.spent + cost };
}
export function settle(s, outcome) {
    if (outcome === "accepted")
        return { ...s, accepted: s.accepted + 1 };
    return { ...s, rejected: s.rejected + 1 };
}
export function setPresence(s, presence) {
    return { ...s, presence };
}
export function closeSession(s, carryOver, now = Date.now()) {
    const decisions = s.accepted + s.rejected;
    return {
        ...s,
        active: false,
        endedAt: now,
        presence: "resting",
        closeout: {
            durationMs: Math.max(0, now - s.startedAt),
            spent: s.spent,
            accepted: s.accepted,
            rejected: s.rejected,
            acceptanceRate: decisions === 0 ? 0 : s.accepted / decisions,
            carryOver: [...carryOver],
        },
    };
}
/** Skill spend is tracked per skill so the UI can show where budget went. */
export function spendOnSkill(ledger, skill, cost) {
    return { ...ledger, [skill]: (ledger[skill] ?? 0) + cost };
}
//# sourceMappingURL=session.js.map