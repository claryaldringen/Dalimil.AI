import { describe, it, expect, vi } from "vitest";
import type { KnowledgeItem, Municipality } from "@/domain/entities";
import { publicDataStatus } from "../public-data-status";

const item = (over: Partial<KnowledgeItem>): KnowledgeItem =>
  ({
    id: Math.random().toString(36).slice(2),
    sourceType: "api",
    category: null,
    tags: [],
    date: new Date("2024-06-01"),
    createdAt: new Date("2025-01-10T10:00:00Z"),
    ...over,
  }) as KnowledgeItem;

function deps(
  items: KnowledgeItem[],
  municipality: Partial<Municipality> = {
    ico: "00248363",
    cisObce: "548111",
    munipolisSlug: "testovaci-obec",
  },
) {
  return {
    knowledgeItemRepository: {
      findByMunicipality: vi.fn(async () => items),
    },
    municipalityRepository: {
      findById: vi.fn(
        async () => ({ id: "m1", ...municipality }) as Municipality,
      ),
    },
  };
}

describe("publicDataStatus", () => {
  it("counts each source's items in the year and when they were downloaded", async () => {
    const d = deps([
      item({ category: "pocasi", createdAt: new Date("2025-01-10T10:00:00Z") }),
      item({ category: "pocasi", createdAt: new Date("2025-02-03T08:00:00Z") }),
      item({ category: "volby", tags: ["volby"] }),
      // A Munipolis announcement about elections is Munipolis, not elections.
      item({ category: "volby", tags: ["munipolis"] }),
      item({ category: "national", tags: ["wikipedie", "republika"] }),
    ]);
    const status = await publicDataStatus(d, "m1", 2024);

    expect(d.knowledgeItemRepository.findByMunicipality).toHaveBeenCalledWith(
      "m1",
      {
        sourceType: "api",
        dateRange: {
          from: new Date("2024-01-01T00:00:00.000Z"),
          to: new Date("2024-12-31T23:59:59.999Z"),
        },
      },
    );
    const by = Object.fromEntries(status.map((s) => [s.source, s]));
    expect(status.map((s) => s.source)).toEqual([
      "wikipedia",
      "weather",
      "elections",
      "budget",
      "population",
      "munipolis",
    ]);
    expect(by.weather).toMatchObject({
      label: "Počasí (ČHMÚ)",
      items: 2,
      fetchedAt: "2025-02-03T08:00:00.000Z",
    });
    expect(by.elections.items).toBe(1);
    expect(by.munipolis.items).toBe(1);
    expect(by.wikipedia.items).toBe(1);
    expect(by.budget).toMatchObject({ items: 0, fetchedAt: null });
  });

  it("says what a source needs when the municipality lacks it", async () => {
    const status = await publicDataStatus(
      deps([], { ico: null, cisObce: null, munipolisSlug: null }),
      "m1",
      2024,
    );
    const by = Object.fromEntries(status.map((s) => [s.source, s]));
    expect(by.budget.needs).toMatch(/IČO/);
    expect(by.population.needs).toMatch(/kód obce ČSÚ/);
    expect(by.munipolis.needs).toMatch(/Munipolis/);
    expect(by.weather.needs).toBeUndefined();
  });
});
