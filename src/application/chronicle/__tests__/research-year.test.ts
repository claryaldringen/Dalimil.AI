import { describe, expect, it, vi } from "vitest";
import { keptFacts, researchYear } from "../research-year";

const fact = (url: string, title = "Titul") => ({
  title,
  content: "Obsah.",
  category: "kultura",
  date: "2023-06-10",
  url,
});

describe("keptFacts", () => {
  it("drops the municipality's own website, excluded addresses and repeats", () => {
    const kept = keptFacts(
      [
        fact("https://www.trzek.cz/akce"),
        fact("https://denik.cz/kronika-obce"),
        fact("https://denik.cz/a"),
        fact("https://denik.cz/a"),
        fact("https://denik.cz/b", "Známé"),
        fact("nic"),
      ],
      {
        excludeHosts: ["trzek.cz"],
        exclude: ["kronik"],
        seen: ["https://denik.cz/b známé"],
      },
    );
    expect(kept.map((f) => f.url)).toEqual(["https://denik.cz/a"]);
  });
});

describe("researchYear", () => {
  const deps = (facts: ReturnType<typeof fact>[]) => {
    const createMany = vi.fn(async (items: unknown[]) => items);
    const research = vi.fn(async (_model: string, _input: unknown) => ({
      facts,
    }));
    return {
      createMany,
      research,
      deps: {
        aiService: { researchYear: research },
        chronicleEntryRepository: {
          findById: vi.fn(async () => ({ id: "e1", year: 2023 })),
        },
        municipalityRepository: {
          findById: vi.fn(async () => ({
            id: "m1",
            name: "Tržek",
            district: "Svitavy",
            region: "Pardubický kraj",
            websiteUrl: "https://trzek.cz",
          })),
        },
        knowledgeItemRepository: {
          findByMunicipality: vi.fn(async () => [
            {
              title: "Karneval",
              type: "event",
              sourceType: "crawl",
              sourceUrl: "https://trzek.cz/x",
              date: new Date("2023-02-04"),
              dateEnd: null,
              metadata: { year: 2023 },
            },
          ]),
          createMany,
        },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any,
    };
  };

  it("saves what it found as facts from the internet of the year, with their pages", async () => {
    const f = deps([
      fact("https://svitavsky.denik.cz/tržek-znak"),
      { ...fact("https://ofs.cz/tabulka"), date: "2024-01-01" },
    ]);
    const result = await researchYear(f.deps, {
      entryId: "e1",
      municipalityId: "m1",
      userId: "u1",
    });
    expect(result.saved).toHaveLength(2);
    expect(f.research.mock.calls[0][1]).toMatchObject({
      municipalityName: "Tržek",
      year: 2023,
      known: ["Karneval"],
      excludeHosts: ["trzek.cz"],
    });
    const saved = f.createMany.mock.calls[0][0] as Record<string, unknown>[];
    expect(saved[0]).toMatchObject({
      sourceType: "web",
      sourceUrl: "https://svitavsky.denik.cz/tržek-znak",
      tags: ["web", "research"],
      metadata: { year: 2023 },
      date: new Date("2023-06-10T00:00:00.000Z"),
    });
    // A day of another year is no date of this year's fact.
    expect(saved[1].date).toBeNull();
  });
});
