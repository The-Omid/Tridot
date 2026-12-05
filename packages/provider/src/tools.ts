import type { ToolCall } from "./types.js";

interface PartialCall {
  id: string;
  name: string;
  arguments: string;
}

/**
 * OpenAI streams tool calls as deltas keyed by index. The name arrives once,
 * arguments arrive as fragments that may split mid-JSON, and the id may only
 * appear on the first fragment. This accumulates safely.
 */
export class ToolCallAccumulator {
  private calls = new Map<number, PartialCall>();

  apply(index: number, delta: { id?: string | null; name?: string; argumentsDelta?: string }): void {
    const existing = this.calls.get(index) ?? { id: "", name: "", arguments: "" };
    if (delta.id) existing.id = delta.id;
    if (delta.name) existing.name = delta.name;
    if (delta.argumentsDelta) existing.arguments += delta.argumentsDelta;
    this.calls.set(index, existing);
  }

  result(): ToolCall[] {
    return [...this.calls.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([index, call]) => ({
        id: call.id || `call_${index}`,
        name: call.name,
        arguments: call.arguments || "{}",
      }));
  }

  get size(): number {
    return this.calls.size;
  }
}

export function safeParseArguments(raw: string): Record<string, unknown> {
  try {
    const value = JSON.parse(raw);
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}
