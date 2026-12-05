import * as vscode from "vscode";
import type { AgentHost } from "@tridot/agent";

const SKIP = "**/{node_modules,.git,dist,out,coverage,.tridot,build,target}/**";

/** Editor-backed host: reads and writes through the VS Code FS API only. */
export class VscodeHost implements AgentHost {
  constructor(private readonly root: vscode.Uri) {}

  private uri(path: string): vscode.Uri {
    return vscode.Uri.joinPath(this.root, ...path.split("/"));
  }

  async readFile(path: string): Promise<string | null> {
    try {
      const bytes = await vscode.workspace.fs.readFile(this.uri(path));
      return new TextDecoder().decode(bytes);
    } catch {
      return null;
    }
  }

  async listFiles(): Promise<string[]> {
    const files = await vscode.workspace.findFiles("**/*", SKIP, 500);
    return files
      .map((uri) => vscode.workspace.asRelativePath(uri, false))
      .sort((a, b) => a.localeCompare(b));
  }

  async search(query: string, limit = 20): Promise<Array<{ path: string; line: number; text: string }>> {
    const files = await this.listFiles();
    const hits: Array<{ path: string; line: number; text: string }> = [];
    for (const path of files) {
      if (hits.length >= limit) break;
      const text = await this.readFile(path);
      if (!text || text.length > 200_000) continue;
      text.split(/\r?\n/).forEach((line, index) => {
        if (hits.length < limit && line.includes(query)) {
          hits.push({ path, line: index + 1, text: line.trim().slice(0, 200) });
        }
      });
    }
    return hits;
  }

  async writeFile(path: string, content: string): Promise<void> {
    await vscode.workspace.fs.writeFile(this.uri(path), new TextEncoder().encode(content));
  }
}

export async function workspaceRoot(): Promise<vscode.Uri | null> {
  const folder = vscode.workspace.workspaceFolders?.[0];
  return folder?.uri ?? null;
}
