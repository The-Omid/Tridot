import * as vscode from "vscode";
import type { ContextEngine } from "@tridot/context";
import type { OpenAICompatClient } from "@tridot/provider";
import type { Goal } from "@tridot/core";

/**
 * Inline suggestions in the editor itself — the developer codes, Tridot ghosts
 * the next few lines, no sidebar round-trip. Responses are cached per
 * (file, document version, prefix hash) so re-opening a file or retyping a
 * line never repeats a model call. One request at a time, throttled.
 */
export class InlineSuggester implements vscode.InlineCompletionItemProvider, vscode.Disposable {
  private readonly cache = new Map<string, { text: string; at: number }>();
  private readonly pending = new Map<string, Promise<string | null>>();
  private lastRequestAt = 0;
  private enabled = true;

  constructor(
    private readonly client: () => OpenAICompatClient | null,
    private readonly contextEngine: () => ContextEngine,
    private readonly goals: () => Goal[],
    private readonly maxChars = 160,
    private readonly throttleMs = 1_500,
  ) {}

  dispose(): void {
    this.cache.clear();
    this.pending.clear();
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
  }

  /** Test seam: read a cached completion without going through the provider. */
  cached(key: string): string | null {
    return this.cache.get(key)?.text ?? null;
  }

  private static key(uri: vscode.Uri, version: number, prefix: string): string {
    return `${uri.toString()}#${version}#${hash(prefix)}`;
  }

  async provideInlineCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position,
    _context: vscode.InlineCompletionContext,
    token: vscode.CancellationToken,
  ): Promise<vscode.InlineCompletionItem[]> {
    if (!this.enabled || !this.client()) return [];
    const prefix = prefixOf(document, position);
    const key = InlineSuggester.key(document.uri, document.version, prefix);
    const hit = this.cache.get(key);
    if (hit) {
      this.cache.delete(key);
      this.cache.set(key, hit); // LRU touch
      return [itemFrom(hit.text, position)];
    }

    const inflight = this.pending.get(key);
    if (inflight) {
      const text = await inflight;
      return text && !token.isCancellationRequested ? [itemFrom(text, position)] : [];
    }

    const request = this.generate(document, position, prefix).finally(() => this.pending.delete(key));
    this.pending.set(key, request);
    const text = await request;
    return text && !token.isCancellationRequested ? [itemFrom(text, position)] : [];
  }

  private async generate(
    document: vscode.TextDocument,
    position: vscode.Position,
    prefix: string,
  ): Promise<string | null> {
    await this.throttle();
    const client = this.client();
    if (!client) return null;
    this.lastRequestAt = Date.now();
    try {
      const relPath = vscode.workspace.asRelativePath(document.uri, false);
      const pack = this.contextEngine().pack(headingLines(prefix), {
        budgetChars: 2_000,
        pathHint: relPath,
        k: 4,
      });
      const goalLines = this.goals()
        .slice(0, 5)
        .map((g) => `- ${g.text}`)
        .join("\n");
      const contextText = pack.chunks
        .map((c) => `// ${c.path}\n${c.text}`)
        .join("\n")
        .slice(0, 1_600);
      const completion = await client.complete({
        messages: [
          {
            role: "system",
            content: [
              "You complete the developer's next few lines of code, continuing at the cursor.",
              "Reply with code only — no prose, no markdown fences.",
              `Hard limit: ${this.maxChars} characters.`,
              goalLines ? `Active goals:\n${goalLines}` : "",
              contextText ? `Relevant project context:\n${contextText}` : "",
            ]
              .filter(Boolean)
              .join("\n"),
          },
          { role: "user", content: prefix },
        ],
        maxTokens: 256,
        temperature: 0.2,
      });
      const text = stripFences(completion.text.trim()).slice(0, this.maxChars);
      if (!text) return null;
      this.cache.set(key(document.uri, document.version, prefix), { text, at: Date.now() });
      if (this.cache.size > 100) {
        const oldest = [...this.cache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
        if (oldest) this.cache.delete(oldest[0]);
      }
      return text;
    } catch {
      // A failed ghost must never break typing; the next keystroke retries.
      return null;
    }
  }

  private async throttle(): Promise<void> {
    const wait = this.lastRequestAt + this.throttleMs - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, Math.min(wait, this.throttleMs)));
  }
}

function key(uri: vscode.Uri, version: number, prefix: string): string {
  return `${uri.toString()}#${version}#${hash(prefix)}`;
}

function itemFrom(text: string, position: vscode.Position): vscode.InlineCompletionItem {
  const item = new vscode.InlineCompletionItem(text);
  item.insertText = text;
  item.range = new vscode.Range(position, position);
  return item;
}

function prefixOf(document: vscode.TextDocument, position: vscode.Position): string {
  const from = Math.max(0, document.offsetAt(position) - 4_000);
  const start = document.positionAt(from);
  return document.getText(new vscode.Range(start, position));
}

function headingLines(prefix: string): string {
  return (
    prefix
      .split("\n")
      .filter((line) => /^(import|from|export|function|class|def|async|interface|type)\b/.test(line.trim()))
      .slice(-6)
      .join("\n") || prefix.slice(-200)
  );
}

function stripFences(text: string): string {
  return text.replace(/^```[a-zA-Z0-9]*\n?/, "").replace(/```\s*$/, "");
}

function hash(text: string): string {
  let out = 5381;
  for (let i = 0; i < text.length; i++) out = ((out << 5) + out + text.charCodeAt(i)) | 0;
  return (out >>> 0).toString(36);
}
