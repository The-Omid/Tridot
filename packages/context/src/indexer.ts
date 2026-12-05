import type { Chunk } from "./chunker.js";
import { tokenize } from "./tokenize.js";

export interface IndexedChunk extends Chunk {
  tokens: string[];
  length: number;
}

export interface SearchOptions {
  k?: number;
  /** Boost chunks in the same folder as the file being edited. */
  pathHint?: string;
  /** Chunk ids to exclude (already in the prompt). */
  exclude?: string[];
  /** Weight of lexical vs vector score. */
  lexicalWeight?: number;
}

export interface ScoredChunk {
  chunk: IndexedChunk;
  score: number;
  lexical: number;
  vector: number;
  reasons: string[];
}

const VECTOR_DIM = 256;
const K1 = 1.4;
const B = 0.75;

function embed(tokens: string[]): Float64Array {
  const vec = new Float64Array(VECTOR_DIM);
  for (const token of tokens) {
    let h = 2166136261;
    for (let i = 0; i < token.length; i++) {
      h ^= token.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const idx = Math.abs(h) % VECTOR_DIM;
    vec[idx] = (vec[idx] ?? 0) + 1;
  }
  let norm = 0;
  for (const v of vec) norm += v * v;
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < VECTOR_DIM; i++) vec[i]! / norm;
  return vec;
}

function cosine(a: Float64Array, b: Float64Array): number {
  let dot = 0;
  for (let i = 0; i < VECTOR_DIM; i++) dot += a[i]! * b[i]!;
  return dot;
}

/**
 * Hybrid retrieval: BM25 for exact naming, a local hashed bag-of-words vector
 * for fuzzy similarity, then deterministic rerank bonuses. No network, no
 * model download — swapped for real embeddings by passing another embedder
 * later, but the default must work offline.
 */
export class HybridIndex {
  private chunks = new Map<string, IndexedChunk>();
  private vectors = new Map<string, Float64Array>();
  private df = new Map<string, number>();
  private avgLength = 0;

  get size(): number {
    return this.chunks.size;
  }

  paths(): string[] {
    return [...new Set([...this.chunks.values()].map((c) => c.path))].sort();
  }

  add(chunks: Chunk[]): void {
    for (const chunk of chunks) {
      const tokens = tokenize(`${chunk.name} ${chunk.path} ${chunk.text}`);
      this.chunks.set(chunk.id, { ...chunk, tokens, length: tokens.length });
      this.vectors.set(chunk.id, embed(tokens));
    }
    this.rebuildStats();
  }

  removePath(path: string): void {
    for (const [id, chunk] of this.chunks) {
      if (chunk.path === path) {
        this.chunks.delete(id);
        this.vectors.delete(id);
      }
    }
    this.rebuildStats();
  }

  get(id: string): IndexedChunk | undefined {
    return this.chunks.get(id);
  }

  all(): IndexedChunk[] {
    return [...this.chunks.values()];
  }

  search(query: string, options: SearchOptions = {}): ScoredChunk[] {
    const k = options.k ?? 8;
    const queryTokens = tokenize(query);
    if (queryTokens.length === 0) return [];
    const queryVector = embed(queryTokens);
    const excluded = new Set(options.exclude ?? []);

    const scored: ScoredChunk[] = [];
    for (const chunk of this.chunks.values()) {
      if (excluded.has(chunk.id)) continue;
      const lexical = this.bm25(chunk, queryTokens);
      const vector = cosine(queryVector, this.vectors.get(chunk.id)!);
      scored.push({ chunk, score: 0, lexical, vector, reasons: [] });
    }

    const maxLexical = Math.max(1e-9, ...scored.map((s) => s.lexical));
    const lexicalWeight = options.lexicalWeight ?? 0.65;

    for (const item of scored) {
      const lex = item.lexical / maxLexical;
      let score = lexicalWeight * lex + (1 - lexicalWeight) * Math.max(0, item.vector);
      const reasons: string[] = [];

      if (item.lexical > 0) reasons.push(`lexical ${lex.toFixed(2)}`);
      if (item.vector > 0.25) reasons.push(`similar ${item.vector.toFixed(2)}`);
      if (item.chunk.name.toLowerCase() === query.trim().toLowerCase()) {
        score += 0.5;
        reasons.push("exact symbol name");
      } else if (queryTokens.includes(item.chunk.name.toLowerCase())) {
        score += 0.15;
        reasons.push("name matches query");
      }
      if (options.pathHint) {
        const dir = options.pathHint.split("/").slice(0, -1).join("/");
        if (dir && item.chunk.path.startsWith(dir)) {
          score += 0.1;
          reasons.push("same folder");
        }
        if (item.chunk.path === options.pathHint) {
          score += 0.1;
          reasons.push("open file");
        }
      }
      if (item.chunk.kind === "file") score -= 0.3;
      item.score = score;
      item.reasons = reasons;
    }

    return scored
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score || a.chunk.id.localeCompare(b.chunk.id))
      .slice(0, k);
  }

  private bm25(chunk: IndexedChunk, queryTokens: string[]): number {
    const tf = new Map<string, number>();
    for (const token of chunk.tokens) tf.set(token, (tf.get(token) ?? 0) + 1);
    const total = this.chunks.size || 1;
    let score = 0;
    for (const token of queryTokens) {
      const freq = tf.get(token) ?? 0;
      if (freq === 0) continue;
      const df = this.df.get(token) ?? 0;
      const idf = Math.log(1 + (total - df + 0.5) / (df + 0.5));
      const denom = freq + K1 * (1 - B + (B * chunk.length) / (this.avgLength || 1));
      score += idf * ((freq * (K1 + 1)) / denom);
    }
    return score;
  }

  private rebuildStats(): void {
    this.df.clear();
    let totalLength = 0;
    for (const chunk of this.chunks.values()) {
      totalLength += chunk.length;
      for (const token of new Set(chunk.tokens)) {
        this.df.set(token, (this.df.get(token) ?? 0) + 1);
      }
    }
    this.avgLength = this.chunks.size === 0 ? 0 : totalLength / this.chunks.size;
  }
}
