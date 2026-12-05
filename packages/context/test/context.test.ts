import { describe, expect, it } from "vitest";
import {
  chunkFile,
  ContextEngine,
  packToPrompt,
  resolveImport,
  SymbolGraph,
  tokenize,
} from "../src/index.js";

const FIXTURE: Record<string, string> = {
  "src/db/client.ts": `import { Pool } from "pg";

export const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export interface QueryResult<T> {
  rows: T[];
}

export async function query<T>(sql: string, params: unknown[] = []): Promise<QueryResult<T>> {
  const result = await pool.query(sql, params);
  return { rows: result.rows as T[] };
}

export function transactionLock(key: string): string {
  return \`lock:\${key}\`;
}
`,
  "src/api/users.ts": `import { query } from "../db/client";
import { formatDate } from "../util/format";

export interface User {
  id: string;
  email: string;
  createdAt: Date;
}

export async function createUser(email: string): Promise<User> {
  const result = await query<User>(
    "insert into users (email) values ($1) returning *",
    [email],
  );
  return result.rows[0]!;
}

export async function listUsers(limit = 20): Promise<User[]> {
  const result = await query<User>("select * from users limit $1", [limit]);
  return result.rows;
}

export function describeUser(user: User): string {
  return \`\${user.email} joined \${formatDate(user.createdAt)}\`;
}
`,
  "src/auth/token.ts": `import { createHmac } from "node:crypto";

const SECRET = process.env.TOKEN_SECRET ?? "dev";

export function signToken(subject: string, ttlSeconds = 3600): string {
  const payload = Buffer.from(JSON.stringify({ subject, exp: Date.now() + ttlSeconds * 1000 }));
  const signature = createHmac("sha256", SECRET).update(payload).digest("base64url");
  return \`\${payload.toString("base64url")}.\${signature}\`;
}

export function verifyToken(token: string): { subject: string } | null {
  const [body, signature] = token.split(".");
  if (!body || !signature) return null;
  const expected = createHmac("sha256", SECRET).update(body).digest("base64url");
  if (expected !== signature) return null;
  const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  return { subject: parsed.subject };
}
`,
  "src/util/format.ts": `export function formatDate(value: Date | string): string {
  const date = typeof value === "string" ? new Date(value) : value;
  return date.toISOString().slice(0, 10);
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}
`,
};

function engine(): ContextEngine {
  const e = new ContextEngine();
  for (const [path, text] of Object.entries(FIXTURE)) e.updateFile({ path, text });
  return e;
}

describe("chunking", () => {
  it("finds declarations with their line ranges", () => {
    const chunks = chunkFile("src/auth/token.ts", FIXTURE["src/auth/token.ts"]!);
    const names = chunks.map((c) => c.name);
    expect(names).toContain("signToken");
    expect(names).toContain("verifyToken");
    const verify = chunks.find((c) => c.name === "verifyToken")!;
    expect(verify.kind).toBe("function");
    expect(verify.startLine).toBeLessThan(verify.endLine);
    expect(verify.text).toContain("createHmac");
  });

  it("splits camelCase into searchable tokens", () => {
    expect(tokenize("createUser listUsers")).toEqual(["create", "user", "list", "user"]);
  });
});

describe("symbol graph", () => {
  it("resolves relative imports against known files", () => {
    expect(resolveImport("src/api/users.ts", "../db/client", Object.keys(FIXTURE))).toBe(
      "src/db/client.ts",
    );
    expect(resolveImport("src/api/users.ts", "../db/missing", Object.keys(FIXTURE))).toBeNull();
  });

  it("reports what a file defines and imports", () => {
    const graph = new SymbolGraph();
    for (const [path, text] of Object.entries(FIXTURE)) {
      const chunks = chunkFile(path, text);
      graph.addFile(
        path,
        text,
        chunks
          .filter((c) => c.kind !== "file")
          .map((c) => ({ id: c.id, name: c.name, path, kind: c.kind, startLine: c.startLine })),
      );
    }
    expect(graph.definitionsIn("src/api/users.ts").map((s) => s.name)).toContain("createUser");
    expect(graph.resolvedImportsOf("src/api/users.ts", Object.keys(FIXTURE))).toEqual([
      "src/db/client.ts",
      "src/util/format.ts",
    ]);
  });
});

describe("hybrid retrieval", () => {
  const queries: Array<{ q: string; expectPath: string }> = [
    { q: "where is a user created", expectPath: "src/api/users.ts" },
    { q: "verify a signed token", expectPath: "src/auth/token.ts" },
    { q: "format a date as ISO", expectPath: "src/util/format.ts" },
    { q: "run a sql query against the pool", expectPath: "src/db/client.ts" },
    { q: "list users with a limit", expectPath: "src/api/users.ts" },
  ];

  it("keeps recall@5 high on the fixture repo", () => {
    const e = engine();
    let hits = 0;
    for (const { q, expectPath } of queries) {
      const top = e.search(q, { k: 5 });
      if (top.some((r) => r.chunk.path === expectPath)) hits++;
    }
    const recall = hits / queries.length;
    expect(recall).toBeGreaterThanOrEqual(0.8);
  });

  it("ranks the defining symbol first for a name query", () => {
    const top = engine().search("verifyToken", { k: 3 });
    expect(top[0]!.chunk.name).toBe("verifyToken");
  });

  it("boosts the open file's folder", () => {
    const e = engine();
    const plain = e.search("query", { k: 5 });
    const hinted = e.search("query", { k: 5, pathHint: "src/db/client.ts" });
    expect(hinted[0]!.chunk.path).toBe("src/db/client.ts");
    expect(plain.length).toBeGreaterThan(0);
  });
});

describe("context packs", () => {
  it("respects the character budget and cites every chunk", () => {
    const pack = engine().pack("create a user", { budgetChars: 900, pathHint: "src/api/users.ts" });
    expect(pack.totalChars).toBeLessThanOrEqual(900);
    expect(pack.chunks.length).toBeGreaterThan(0);
    expect(pack.citations.length).toBe(pack.chunks.length);
    expect(pack.imports).toContain("src/db/client.ts");
    expect(packToPrompt(pack)).toContain("createUser");
  });

  it("marks a pack as truncated when the budget cannot hold the hits", () => {
    const pack = engine().pack("token users date query", { budgetChars: 200, k: 6 });
    expect(pack.truncated).toBe(true);
  });

  it("removes deleted files from search", () => {
    const e = engine();
    e.removeFile("src/util/format.ts");
    const top = e.search("format a date", { k: 4 });
    expect(top.some((r) => r.chunk.path === "src/util/format.ts")).toBe(false);
  });
});
