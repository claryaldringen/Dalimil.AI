export interface CallUsage {
  modelId: string;
  /** Input tokens without the cached ones. */
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  webSearches: number;
  webFetches: number;
}

/** CZK per USD, set a little above the market rate on purpose. */
export const USD_CZK = 25;

/** Anthropic web search: $10 per 1,000 searches (OpenAI's is the same $10 per 1,000). Web fetch is free. */
export const WEB_SEARCH_USD = 0.01;

export interface ModelPrice {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** Prices for a call whose prompt (input + cache reads + cache writes) exceeds `promptTokens`. */
  over?: { promptTokens: number; price: Omit<ModelPrice, "over"> };
}

/**
 * USD per million tokens.
 * Anthropic: https://platform.claude.com/docs/en/about-claude/pricing (fetched 2026-12-23);
 *   cacheWrite is the 5-minute write price. Haiku 5.5 costs more for a whole call whose prompt
 *   (input + cache reads + cache writes) is over 100k tokens (`over`).
 * OpenAI: https://developers.openai.com/api/docs/pricing (fetched 2026-12-23);
 *   OpenAI has no cache write fee, so cacheWrite equals input.
 */
export const MODEL_PRICES: Record<string, ModelPrice> = {
  "anthropic:claude-opus-5-5": {
    input: 4,
    output: 20,
    cacheRead: 0.2,
    cacheWrite: 5,
  },
  "anthropic:claude-sonnet-5-5": {
    input: 2,
    output: 10,
    cacheRead: 0.1,
    cacheWrite: 2.5,
  },
  "anthropic:claude-haiku-5-5": {
    input: 0.1,
    output: 0.5,
    cacheRead: 0.01,
    cacheWrite: 0.125,
    over: {
      promptTokens: 100_000,
      price: { input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 },
    },
  },
  "openai:gpt-4o": { input: 2.5, output: 10, cacheRead: 1.25, cacheWrite: 2.5 },
  "openai:gpt-4o-mini": {
    input: 0.15,
    output: 0.6,
    cacheRead: 0.075,
    cacheWrite: 0.15,
  },
};

const warned = new Set<string>();

function priceOf(modelId: string): ModelPrice {
  const known = MODEL_PRICES[modelId];
  if (known) return known;
  if (!warned.has(modelId)) {
    warned.add(modelId);
    console.warn(
      `No price for model ${modelId}, pricing it as the dearest of its provider`,
    );
  }
  const provider = modelId.split(":")[0];
  const same = Object.entries(MODEL_PRICES)
    .filter(([id]) => id.startsWith(`${provider}:`))
    .map(([, p]) => p);
  const pool = same.length > 0 ? same : Object.values(MODEL_PRICES);
  return pool.reduce((a, b) => (b.output > a.output ? b : a));
}

/** Cost of one model call in whole haléře, rounded up. */
export function costHaler(usage: CallUsage): number {
  const base = priceOf(usage.modelId);
  const prompt =
    usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
  const p =
    base.over && prompt > base.over.promptTokens ? base.over.price : base;
  const usd =
    (usage.inputTokens * p.input +
      usage.outputTokens * p.output +
      usage.cacheReadTokens * p.cacheRead +
      usage.cacheWriteTokens * p.cacheWrite) /
      1e6 +
    usage.webSearches * WEB_SEARCH_USD;
  // Round away float noise before ceil so exact amounts do not gain a haléř.
  return Math.ceil(Math.round(usd * USD_CZK * 100 * 1e6) / 1e6);
}
