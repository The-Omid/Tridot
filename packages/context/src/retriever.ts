import { chunkFile, type Chunk } from "./chunker.js";
import { HybridIndex, type ScoredChunk, type SearchOptions } from "./indexer.js";
import { SymbolGraph, type SymbolNode } from "./symbols.js";

export interface SourceFile {
  path: string;
  text: string;
}

export interface ContextPack {
  chunks: Array<Chunk & { score: number; reasons: string[] }>;
  /** One line per chunk that says why it is in the prompt. */
  citations: string[];
  totalChars: number;
  imports: string[];
  symbols: string[];
  truncated: boolean;
}

export interface PackOptions {
  /** Hard cap on characters put in front of the model. */
  budgetChars?: number;
  pathHint?: string;
  exclude?: string[];
  k?: number;
}

/**
 * The context engine the agent calls before every proposal. It owns the index
 * and the symbol graph for one workspace and keeps them in sync file by file.
 */
export class ContextEngine {
  readonly index = new HybridIndex();
  readonly graph = new SymbolGraph();
  private files = new Map<string, string>();

  get fileCount(): number {
    return this.files.size;
  }

  paths(): string[] {
    return [...this.files.keys()].sort();
  }

  updateFile(file: SourceFile): Chunk[] {
    this.index.removePath(file.path);
    const chunks = chunkFile(file.path, file.text);
    this.files.set(file.path, file.text);
    const symbols: SymbolNode[] = chunks
      .filter((c) => c.kind !== "file")
      .map((c) => ({
        id: c.id,
        name: c.name,
        path: file.path,
        kind: c.kind,
        startLine: c.startLine,
      }));
    this.graph.removeFile(file.path);
    this.graph.addFile(file.path, file.text, symbols);
    this.index.add(chunks);
    return chunks;
  }

  removeFile(path: string): void {
    this.files.delete(path);
    this.graph.removeFile(path);
    this.index.removePath(path);
  }

  search(query: string, options: SearchOptions = {}): ScoredChunk[] {
    return this.index.search(query, options);
  }

  importsOf(path: string): string[] {
    return this.graph.resolvedImportsOf(path, this.paths());
  }

  /** Assemble a prompt-ready pack, imports first, then the best chunks. */
  pack(query: string, options: PackOptions = {}): ContextPack {
    const budget = options.budgetChars ?? 12_000;
    const hits = this.search(query, {
      k: options.k ?? 10,
      pathHint: options.pathHint,
      exclude: options.exclude,
    });

    const chunks: ContextPack["chunks"] = [];
    const citations: string[] = [];
    let used = 0;
    let truncated = false;

    if (options.pathHint) {
      const importBudget = Math.floor(budget * 0.4);
      let importUsed = 0;
      for (const path of this.importsOf(options.pathHint)) {
        const fileChunk = this.index.all().find((c) => c.path === path && c.kind === "file");
        if (!fileChunk) continue;
        const cost = fileChunk.text.length;
        if (importUsed + cost > importBudget) {
          truncated = true;
          continue;
        }
        chunks.push({ ...fileChunk, score: 0.5, reasons: ["imported by the open file"] });
        citations.push(`${path} — imported by ${options.pathHint}`);
        used += cost;
        importUsed += cost;
      }
    }

    const ordered = [...hits].sort((a, b) => {
      const aFile = a.chunk.kind === "file" ? 1 : 0;
      const bFile = b.chunk.kind === "file" ? 1 : 0;
      return aFile - bFile || b.score - a.score;
    });

    for (const hit of ordered) {
      const cost = hit.chunk.text.length;
      if (used + cost > budget) {
        truncated = true;
        continue;
      }
      chunks.push({ ...hit.chunk, score: hit.score, reasons: hit.reasons });
      citations.push(
        `${hit.chunk.path}:${hit.chunk.startLine}-${hit.chunk.endLine} (${hit.chunk.kind} ${hit.chunk.name}) — ${hit.reasons.join(", ") || "matched"}`,
      );
      used += cost;
    }

    const symbols = options.pathHint
      ? this.graph.definitionsIn(options.pathHint).map((s) => s.name)
      : [];

    return {
      chunks,
      citations,
      totalChars: used,
      imports: options.pathHint ? this.importsOf(options.pathHint) : [],
      symbols,
      truncated,
    };
  }
}

export function packToPrompt(pack: ContextPack): string {
  const parts = pack.chunks.map(
    (chunk) => `--- ${chunk.path}:${chunk.startLine}-${chunk.endLine}\n${chunk.text}`,
  );
  return parts.join("\n\n");
}
