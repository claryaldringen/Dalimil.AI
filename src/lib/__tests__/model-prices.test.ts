import { describe, expect, it, vi } from "vitest";
import {
  MODEL_PRICES,
  USD_CZK,
  WEB_SEARCH_USD,
  costHaler,
} from "../model-prices";
import type { CallUsage } from "../model-prices";

const none = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  webSearches: 0,
  webFetches: 0,
};
const usage = (over: Partial<CallUsage>): CallUsage => ({
  modelId: "anthropic:claude-sonnet-5-5",
  ...none,
  ...over,
});

describe("costHaler", () => {
  it("prices a million tokens of every kind", () => {
    const p = MODEL_PRICES["anthropic:claude-sonnet-5-5"];
    const usd = p.input + p.output + p.cacheRead + p.cacheWrite;
    const cost = costHaler(
      usage({
        inputTokens: 1e6,
        outputTokens: 1e6,
        cacheReadTokens: 1e6,
        cacheWriteTokens: 1e6,
      }),
    );
    expect(cost).toBe(Math.ceil(Math.round(usd * USD_CZK * 100 * 1e6) / 1e6));
  });

  it("rounds up: one token costs one haléř, nothing costs zero", () => {
    expect(costHaler(usage({ inputTokens: 1 }))).toBe(1);
    expect(costHaler(usage({}))).toBe(0);
  });

  it("prices an unknown model as the dearest of its provider and warns once", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const dearest = Math.max(
      ...Object.entries(MODEL_PRICES)
        .filter(([id]) => id.startsWith("anthropic:"))
        .map(([, p]) => p.output),
    );
    const u = usage({
      modelId: "anthropic:claude-future-9",
      outputTokens: 1e6,
    });
    expect(costHaler(u)).toBe(Math.ceil(dearest * USD_CZK * 100));
    costHaler(u);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("adds the price of web searches", () => {
    expect(costHaler(usage({ webSearches: 2 }))).toBe(
      Math.ceil(2 * WEB_SEARCH_USD * USD_CZK * 100),
    );
  });

  it("prices every model of the app", () => {
    for (const id of [
      "anthropic:claude-sonnet-5-5",
      "anthropic:claude-opus-5-5",
      "anthropic:claude-haiku-5-5",
      "openai:gpt-4o",
      "openai:gpt-4o-mini",
    ]) {
      expect(MODEL_PRICES[id]).toBeDefined();
    }
  });
});
