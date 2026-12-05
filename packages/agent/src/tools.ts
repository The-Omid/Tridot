import type { ChatRequest, CompletionResult, ToolDef } from "@tridot/provider";

/** The editor surface the agent may touch. Read-only except writeFile, which
 * only acceptProposal calls. */
export interface AgentHost {
  readFile(path: string): Promise<string | null>;
  listFiles(): Promise<string[]>;
  search(query: string, limit?: number): Promise<Array<{ path: string; line: number; text: string }>>;
  writeFile(path: string, content: string): Promise<void>;
}

/** Anything that can answer a chat request; OpenAICompatClient fits. */
export interface ChatBackend {
  complete(request: ChatRequest): Promise<CompletionResult>;
}

export const TOOL_DEFS: ToolDef[] = [
  {
    name: "read_file",
    description: "Read a project file. Returns its full text or an error if missing.",
    parameters: {
      type: "object",
      properties: { path: { type: "string", description: "Project-relative path" } },
      required: ["path"],
    },
  },
  {
    name: "list_files",
    description: "List project files, optionally filtered by a substring.",
    parameters: {
      type: "object",
      properties: { filter: { type: "string" } },
    },
  },
  {
    name: "search_code",
    description: "Search the project for a string or identifier.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string" },
        limit: { type: "number" },
      },
      required: ["query"],
    },
  },
  {
    name: "propose_edit",
    description:
      "Propose the complete new content of one file. The developer reviews and applies it; you never write directly.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string" },
        content: { type: "string", description: "Full new file content, not a patch" },
        rationale: { type: "string", description: "Why this edit, in one paragraph" },
      },
      required: ["path", "content", "rationale"],
    },
  },
];

export interface ProposedEdit {
  path: string;
  content: string;
  rationale: string;
}

export interface ToolOutcome {
  content: string;
  isError?: boolean;
  edit?: ProposedEdit;
}

export async function executeTool(
  name: string,
  rawArguments: string,
  host: AgentHost,
): Promise<ToolOutcome> {
  let args: Record<string, unknown>;
  try {
    args = rawArguments.trim() ? JSON.parse(rawArguments) : {};
  } catch {
    return { content: `Arguments are not valid JSON: ${rawArguments.slice(0, 200)}`, isError: true };
  }

  switch (name) {
    case "read_file": {
      const path = asString(args.path);
      if (!path) return { content: "read_file needs a path", isError: true };
      const text = await host.readFile(path);
      return text === null
        ? { content: `No file at ${path}. Use list_files to check.`, isError: true }
        : { content: text };
    }
    case "list_files": {
      const files = await host.listFiles();
      const filter = asString(args.filter)?.toLowerCase();
      const filtered = filter ? files.filter((f) => f.toLowerCase().includes(filter)) : files;
      return { content: filtered.slice(0, 200).join("\n") || "(no files)" };
    }
    case "search_code": {
      const query = asString(args.query);
      if (!query) return { content: "search_code needs a query", isError: true };
      const limit = typeof args.limit === "number" ? args.limit : 20;
      const hits = await host.search(query, limit);
      return {
        content: hits.length
          ? hits.map((h) => `${h.path}:${h.line}: ${h.text}`).join("\n")
          : `No matches for "${query}".`,
      };
    }
    case "propose_edit": {
      const path = asString(args.path);
      const content = asString(args.content);
      const rationale = asString(args.rationale) ?? "";
      if (!path || content === undefined || content === null) {
        return { content: "propose_edit needs path and full content", isError: true };
      }
      if (path.includes("..") || path.startsWith("/")) {
        return { content: "Path must stay inside the project and be relative.", isError: true };
      }
      return { content: `Proposal recorded for ${path}.`, edit: { path, content, rationale } };
    }
    default:
      return { content: `Unknown tool "${name}".`, isError: true };
  }
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}
