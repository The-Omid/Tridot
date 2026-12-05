import type { Usage } from "./types.js";

export interface Price {
  /** USD per 1M input tokens. */
  input: number;
  /** USD per 1M output tokens. */
  output: number;
}

/** Deliberately coarse: unknown models fall back to a conservative default. */
export const PRICES: Array<{ match: RegExp; price: Price }> = [
  { match: /^gpt-4o-mini/, price: { input: 0.15, output: 0.6 } },
  { match: /^gpt-4o/, price: { input: 2.5, output: 10 } },
  { match: /^gpt-4\.1/, price: { input: 2, output: 8 } },
  { match: /^o3/, price: { input: 2, output: 8 } },
  { match: /^o4-mini/, price: { input: 1.1, output: 4.4 } },
  { match: /^claude.*sonnet/, price: { input: 3, output: 15 } },
  { match: /^claude.*haiku/, price: { input: 0.8, output: 4 } },
  { match: /^llama|^qwen|^mistral|^gemma/, price: { input: 0.2, output: 0.6 } },
];

export const DEFAULT_PRICE: Price = { input: 1, output: 3 };

export function priceFor(model: string): Price {
  const normalized = model.toLowerCase();
  return PRICES.find((p) => p.match.test(normalized))?.price ?? DEFAULT_PRICE;
}

export function costOf(model: string, usage: Usage): number {
  const price = priceFor(model);
  return (
    (usage.promptTokens / 1_000_000) * price.input +
    (usage.completionTokens / 1_000_000) * price.output
  );
}

export interface CostEntry {
  at: number;
  model: string;
  usage: Usage;
  usd: number;
}

/** Session-level meter with a hard ceiling the agent loop must respect. */
export class CostMeter {
  private entries: CostEntry[] = [];

  constructor(
    private readonly ceilingUsd = 2,
    private readonly now: () => number = Date.now,
  ) {}

  add(model: string, usage: Usage): CostEntry {
    const entry: CostEntry = { at: this.now(), model, usage, usd: costOf(model, usage) };
    this.entries.push(entry);
    return entry;
  }

  get totalUsd(): number {
    return round(this.entries.reduce((sum, e) => sum + e.usd, 0));
  }

  get remainingUsd(): number {
    return round(Math.max(0, this.ceilingUsd - this.totalUsd));
  }

  canAfford(estimateUsd: number): boolean {
    return estimateUsd <= this.remainingUsd;
  }

  list(): CostEntry[] {
    return [...this.entries];
  }

  reset(): void {
    this.entries = [];
  }
}

export function estimateCost(model: string, promptChars: number, maxOutputTokens: number): number {
  const price = priceFor(model);
  const promptTokens = Math.ceil(promptChars / 4);
  return (
    (promptTokens / 1_000_000) * price.input + (maxOutputTokens / 1_000_000) * price.output
  );
}

function round(n: number): number {
  return Math.round(n * 1_000_000) / 1_000_000;
}
