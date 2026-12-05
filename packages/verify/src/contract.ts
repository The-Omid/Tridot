export interface ExportContract {
  name: string;
  /** How many parameters the caller expects. */
  params?: number;
  async?: boolean;
  /** Substring the return type annotation must contain, when declared. */
  returns?: string;
}

export interface ModuleContract {
  module: string;
  exports: ExportContract[];
  /** Imports this module is allowed to have; anything else is flagged. */
  allowedImports?: string[];
}

export interface ContractIssue {
  code: "missing-export" | "arity" | "async" | "returns" | "unexpected-import" | "syntax";
  message: string;
}

export interface ContractReport {
  ok: boolean;
  issues: ContractIssue[];
  found: ParsedExport[];
}

export interface ParsedExport {
  name: string;
  params: string[];
  isAsync: boolean;
  returnType: string | null;
  exported: boolean;
}

const DECL_RE =
  /^\s*(export\s+)?(?:default\s+)?(async\s+)?(?:function\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)(?:\s*:\s*([^{]+))?|(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::\s*([^=]+))?=\s*(async\s*)?\(([^)]*)\)\s*(?::\s*([^=]+))?=>)/;

/** Light structural read of a module's top-level exports. */
export function parseExports(source: string): ParsedExport[] {
  const out: ParsedExport[] = [];
  for (const line of source.split(/\r?\n/)) {
    const m = DECL_RE.exec(line);
    if (!m) continue;
    const isFunction = Boolean(m[3]);
    const name = (isFunction ? m[3] : m[6])!;
    const paramsRaw = isFunction ? (m[4] ?? "") : (m[9] ?? "");
    const returnRaw = isFunction ? (m[5] ?? null) : (m[10] ?? m[7] ?? null);
    out.push({
      name,
      params: splitParams(paramsRaw),
      isAsync: Boolean(m[2] || m[8]),
      returnType: returnRaw ? returnRaw.trim() : null,
      exported: Boolean(m[1]),
    });
  }
  return out;
}

function splitParams(raw: string): string[] {
  if (!raw.trim()) return [];
  return raw
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
}

export function validateContract(source: string, contract: ModuleContract): ContractReport {
  const issues: ContractIssue[] = [];
  const found = parseExports(source);
  const balanced = balancedBraces(source);
  if (!balanced) {
    issues.push({ code: "syntax", message: "Braces are not balanced; the module cannot parse." });
  }

  for (const expected of contract.exports) {
    const actual = found.find((e) => e.name === expected.name && e.exported);
    if (!actual) {
      const anyMatch = found.find((e) => e.name === expected.name);
      issues.push({
        code: "missing-export",
        message: anyMatch
          ? `"${expected.name}" exists but is not exported.`
          : `"${expected.name}" is missing from ${contract.module}.`,
      });
      continue;
    }
    if (expected.params !== undefined && actual.params.length !== expected.params) {
      issues.push({
        code: "arity",
        message: `"${expected.name}" takes ${actual.params.length} params; callers expect ${expected.params}.`,
      });
    }
    if (expected.async && !actual.isAsync) {
      issues.push({ code: "async", message: `"${expected.name}" must be async.` });
    }
    if (expected.returns && !(actual.returnType ?? "").includes(expected.returns)) {
      issues.push({
        code: "returns",
        message: `"${expected.name}" returns "${actual.returnType ?? "untyped"}"; expected "${expected.returns}".`,
      });
    }
  }

  if (contract.allowedImports) {
    const allowed = new Set(contract.allowedImports);
    for (const line of source.split(/\r?\n/)) {
      const m = /^\s*import[^'"]*['"]([^'"]+)['"]/.exec(line);
      if (m && !allowed.has(m[1]!)) {
        issues.push({
          code: "unexpected-import",
          message: `Imports "${m[1]}" which is outside this module's allowed boundaries.`,
        });
      }
    }
  }

  return { ok: issues.length === 0, issues, found };
}

function balancedBraces(source: string): boolean {
  let depth = 0;
  let inString: string | null = null;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i]!;
    if (inString) {
      if (ch === "\\") i++;
      else if (ch === inString) inString = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") inString = ch;
    else if (ch === "{" || ch === "(") depth++;
    else if (ch === "}" || ch === ")") depth--;
    if (depth < 0) return false;
  }
  return depth === 0;
}
