import { stableId } from "@tridot/core";

export type ChunkKind = "file" | "class" | "function" | "method" | "interface" | "export" | "block";

export interface Chunk {
  id: string;
  path: string;
  kind: ChunkKind;
  name: string;
  startLine: number;
  endLine: number;
  text: string;
  /** Cheap content hash used for incremental re-indexing. */
  hash: string;
}

interface Rule {
  kind: ChunkKind;
  re: RegExp;
}

const TS_RULES: Rule[] = [
  { kind: "class", re: /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/ },
  { kind: "interface", re: /^\s*(?:export\s+)?(?:declare\s+)?interface\s+([A-Za-z_$][\w$]*)/ },
  { kind: "function", re: /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/ },
  { kind: "method", re: /^\s*(?:public\s+|private\s+|protected\s+|static\s+|async\s+|readonly\s+)*(?:get\s+|set\s+)?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?::\s*[^{;]+)?\{/ },
  { kind: "export", re: /^\s*(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*[:=]/ },
];

const PY_RULES: Rule[] = [
  { kind: "class", re: /^\s*class\s+([A-Za-z_]\w*)/ },
  { kind: "function", re: /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/ },
];

const GO_RULES: Rule[] = [
  { kind: "function", re: /^func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/ },
  { kind: "interface", re: /^type\s+([A-Za-z_]\w*)\s+struct/ },
];

export function rulesFor(path: string): Rule[] {
  if (path.endsWith(".py")) return PY_RULES;
  if (path.endsWith(".go")) return GO_RULES;
  if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(path)) return TS_RULES;
  return [];
}

export function hashText(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(16);
}

/**
 * Split a file into symbol-aware chunks. Deliberately language-light: a regex
 * scan for declaration lines, then each declaration owns lines until the next
 * declaration at the same or lower indentation. Good enough for retrieval and
 * honesty: it never claims to be a parser.
 */
export function chunkFile(path: string, text: string): Chunk[] {
  const lines = text.split(/\r?\n/);
  const rules = rulesFor(path);
  const header: Chunk = {
    id: stableId(path, "file"),
    path,
    kind: "file",
    name: path.split("/").pop() ?? path,
    startLine: 1,
    endLine: lines.length,
    text: lines.slice(0, 40).join("\n"),
    hash: hashText(text),
  };
  if (rules.length === 0) return [header];

  const decls: Array<{ kind: ChunkKind; name: string; line: number; indent: number }> = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line.trim() || line.trimStart().startsWith("//") || line.trimStart().startsWith("*")) continue;
    const indent = line.length - line.trimStart().length;
    for (const rule of rules) {
      const m = rule.re.exec(line);
      if (m) {
        decls.push({ kind: rule.kind, name: m[1] ?? "anonymous", line: i, indent });
        break;
      }
    }
  }

  const chunks: Chunk[] = [header];
  for (let d = 0; d < decls.length; d++) {
    const decl = decls[d]!;
    let end = lines.length - 1;
    for (let n = d + 1; n < decls.length; n++) {
      if (decls[n]!.indent <= decl.indent) {
        end = decls[n]!.line - 1;
        break;
      }
    }
    const body = lines.slice(decl.line, end + 1).join("\n");
    if (body.trim().length === 0) continue;
    chunks.push({
      id: stableId(path, decl.kind, decl.name, decl.line),
      path,
      kind: decl.kind,
      name: decl.name,
      startLine: decl.line + 1,
      endLine: end + 1,
      text: body,
      hash: hashText(body),
    });
  }
  return chunks;
}
