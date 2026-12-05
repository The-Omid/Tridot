/** Minimal glob: `**` spans directories, `*` does not, `?` is one character. */
export function globToRegExp(glob) {
    let out = "^";
    for (let i = 0; i < glob.length; i++) {
        const ch = glob[i];
        if (ch === "*") {
            if (glob[i + 1] === "*") {
                out += ".*";
                i++;
                if (glob[i + 1] === "/")
                    i++;
            }
            else {
                out += "[^/]*";
            }
        }
        else if (ch === "?") {
            out += "[^/]";
        }
        else if ("\\^$.|+()[]{}".includes(ch)) {
            out += `\\${ch}`;
        }
        else {
            out += ch;
        }
    }
    return new RegExp(`${out}$`);
}
export function matchesScope(path, scope) {
    const normalized = path.replace(/^\.\//, "");
    return scope.some((g) => globToRegExp(g).test(normalized));
}
function specificity(scope) {
    return Math.max(0, ...scope.map((g) => g.replace(/\*/g, "").length));
}
/**
 * Resolve which rules apply to a file. A narrower scope beats a broader one at
 * equal priority; a higher priority pack beats everything else. `off` wins over
 * `warn`/`error` for the same rule id so a project can disable an inherited rule.
 */
export function resolveRules(packs, path) {
    const claimed = packs
        .filter((p) => matchesScope(path, p.scope))
        .sort((a, b) => b.priority - a.priority || specificity(b.scope) - specificity(a.scope));
    const merged = new Map();
    for (const pack of claimed) {
        for (const rule of pack.rules) {
            const existing = merged.get(rule.id);
            if (existing && existing.packPriority > pack.priority)
                continue;
            merged.set(rule.id, {
                ...rule,
                packId: pack.id,
                packPriority: pack.priority,
            });
        }
    }
    return [...merged.values()].filter((r) => r.severity !== "off");
}
export function violations(rules) {
    return rules.filter((r) => r.severity === "error");
}
//# sourceMappingURL=rules.js.map