import { describe, it, expect } from "vitest";
import {
  DISCOVERY_STALE_MS,
  isDiscoveringContext,
  publicSourcesForChat,
} from "../chat-public-sources";

const NOW = new Date("2026-12-11T12:00:00.000Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms);

describe("isDiscoveringContext", () => {
  it("counts a busy step saved in the last ten minutes", () => {
    expect(
      isDiscoveringContext(
        { contextDiscoveryStep: "analyzing", updatedAt: ago(60_000) },
        NOW,
      ),
    ).toBe(true);
    expect(
      isDiscoveringContext(
        { contextDiscoveryStep: "error", updatedAt: ago(0) },
        NOW,
      ),
    ).toBe(false);
    expect(isDiscoveringContext(null, NOW)).toBe(false);
  });

  it("does not count a busy step left over from a discovery that died", () => {
    expect(DISCOVERY_STALE_MS).toBe(10 * 60 * 1000);
    expect(
      isDiscoveringContext(
        {
          contextDiscoveryStep: "fetching",
          updatedAt: ago(DISCOVERY_STALE_MS),
        },
        NOW,
      ),
    ).toBe(false);
  });
});

describe("publicSourcesForChat", () => {
  const bare = {
    ico: "00240001",
    cisObce: null,
    nutsOkres: null,
    district: null,
    munipolisSlug: null,
  };
  const population = (updatedAt: Date) =>
    publicSourcesForChat(
      { ...bare, contextDiscoveryStep: "saving", updatedAt },
      2024,
      NOW,
    ).find((s) => s.source === "population");

  it("calls the ČSÚ code missing once the discovery is stale", () => {
    expect(population(ago(1000))).toMatchObject({ applies: true });
    expect(population(ago(DISCOVERY_STALE_MS + 1))).toMatchObject({
      applies: false,
      reason: "chybí kód obce ČSÚ",
    });
  });
});
