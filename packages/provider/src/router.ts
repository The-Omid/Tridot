export type Tier = "fast" | "balanced" | "deep";

export interface ModelTier {
  tier: Tier;
  model: string;
  /** Relative cost weight used by the router. */
  weight: number;
}

export interface RouterConfig {
  tiers: ModelTier[];
  /** Prefer this tier when the heuristic is undecided. */
  defaultTier: Tier;
}

export const DEFAULT_TIERS: RouterConfig = {
  tiers: [
    { tier: "fast", model: "gpt-4o-mini", weight: 1 },
    { tier: "balanced", model: "gpt-4o", weight: 4 },
    { tier: "deep", model: "o3", weight: 12 },
  ],
  defaultTier: "balanced",
};

export interface RouteInput {
  promptChars: number;
  needsTools: boolean;
  /** Repair loops, multi-file edits and ambiguity push upward. */
  complexity: "low" | "medium" | "high";
  /** Max output tokens the caller is willing to pay for. */
  urgency?: "batch" | "interactive";
}

export function chooseTier(input: RouteInput, config: RouterConfig = DEFAULT_TIERS): ModelTier {
  let score = 0;
  if (input.promptChars > 24_000) score += 2;
  else if (input.promptChars > 8_000) score += 1;
  if (input.complexity === "high") score += 2;
  else if (input.complexity === "medium") score += 1;
  if (input.needsTools) score += 1;
  if (input.urgency === "batch") score -= 1;

  const wanted: Tier = score >= 4 ? "deep" : score >= 2 ? "balanced" : "fast";
  const found = config.tiers.find((t) => t.tier === wanted);
  return found ?? config.tiers.find((t) => t.tier === config.defaultTier) ?? config.tiers[0]!;
}

export function tierByName(config: RouterConfig, tier: Tier): ModelTier | undefined {
  return config.tiers.find((t) => t.tier === tier);
}
