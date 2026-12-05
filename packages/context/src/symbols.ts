import { dirname, join, normalize } from "node:path/posix";

export interface SymbolNode {
  id: string;
  name: string;
  path: string;
  kind: string;
  startLine: number;
}

export interface Edge {
  from: string;
  to: string;
  kind: "defines" | "imports" | "references";
}

const IMPORT_RE =
  /^\s*(?:import\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?|export\s+[^'"]*?\s+from\s+|require\()\s*['"]([^'"]+)['"]/;

/**
 * Symbols plus the edges the agent needs for the Context dot: what a file
 * imports, what it defines, and which local symbols it references. Resolution is
 * lexical and relative-path based; unresolvable imports stay as raw specifiers.
 */
export class SymbolGraph {
  private nodes = new Map<string, SymbolNode>();
  private imports = new Map<string, string[]>();
  private references = new Map<string, Set<string>>();

  addFile(path: string, text: string, symbols: SymbolNode[]): void {
    for (const node of symbols) {
      this.nodes.set(node.id, node);
      const refs = this.references.get(path) ?? new Set<string>();
      for (const other of symbols) {
        if (other.id !== node.id && new RegExp(`\\b${escapeRegExp(other.name)}\\b`).test(text)) {
          refs.add(other.id);
        }
      }
      this.references.set(path, refs);
    }
    this.imports.set(
      path,
      text
        .split(/\r?\n/)
        .map((line) => IMPORT_RE.exec(line)?.[1])
        .filter((v): v is string => Boolean(v)),
    );
  }

  removeFile(path: string): void {
    for (const [id, node] of this.nodes) {
      if (node.path === path) this.nodes.delete(id);
    }
    this.imports.delete(path);
    this.references.delete(path);
  }

  importsOf(path: string): string[] {
    return [...(this.imports.get(path) ?? [])];
  }

  resolvedImportsOf(path: string, knownPaths: string[]): string[] {
    const out: string[] = [];
    for (const spec of this.importsOf(path)) {
      const resolved = resolveImport(path, spec, knownPaths);
      if (resolved) out.push(resolved);
    }
    return out;
  }

  definitionsIn(path: string): SymbolNode[] {
    return [...this.nodes.values()].filter((n) => n.path === path);
  }

  neighbors(id: string): SymbolNode[] {
    const node = this.nodes.get(id);
    if (!node) return [];
    const refs = this.references.get(node.path) ?? new Set<string>();
    const out = new Map<string, SymbolNode>();
    for (const refId of refs) {
      const target = this.nodes.get(refId);
      if (target && target.id !== id) out.set(target.id, target);
    }
    for (const [otherId, other] of this.nodes) {
      if (other.path === node.path) continue;
      const otherRefs = this.references.get(other.path);
      if (otherRefs?.has(id)) out.set(otherId, other);
    }
    return [...out.values()];
  }

  findByName(name: string): SymbolNode[] {
    return [...this.nodes.values()].filter((n) => n.name === name);
  }
}

export function resolveImport(fromPath: string, spec: string, knownPaths: string[]): string | null {
  if (!spec.startsWith(".")) {
    const bare = knownPaths.find((p) => p === spec || p.endsWith(`/${spec}`));
    return bare ?? null;
  }
  const base = normalize(join(dirname(fromPath), spec));
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.jsx`,
    `${base}.mjs`,
    `${base}/index.ts`,
    `${base}/index.js`,
    `${base}.py`,
  ];
  return candidates.find((c) => knownPaths.includes(c)) ?? null;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
