import { describe, it, expect } from "vitest";
import type { KnowledgeItem } from "@/domain/entities";
import { listMaterials, searchMaterials } from "../search-materials";

function item(overrides: Partial<KnowledgeItem>): KnowledgeItem {
  return {
    id: "k1",
    municipalityId: "m1",
    title: "Položka",
    content: null,
    type: "event",
    category: null,
    sourceType: "crawl",
    sourceId: null,
    sourceUrl: null,
    contentHash: null,
    date: null,
    dateEnd: null,
    confidence: 1,
    verified: false,
    relevance: 0.5,
    tags: [],
    metadata: {},
    createdBy: "u1",
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe("searchMaterials", () => {
  it("finds an item whatever the case, accents and ending of the words", () => {
    const result = searchMaterials(
      [
        item({ id: "a", title: "Pořízení kompostérů a štěpkovače" }),
        item({ id: "b", title: "Pouť na návsi" }),
      ],
      "Kompostery",
    );
    expect(result.hits.map((h) => h.title)).toEqual([
      "Pořízení kompostérů a štěpkovače",
    ]);
  });

  it("puts first the items that match more of the words", () => {
    const result = searchMaterials(
      [
        item({ id: "a", title: "Hřiště", content: "Oprava plotu." }),
        item({
          id: "b",
          title: "Dětské a sportovní hřiště",
          content: "Hřiště v tábořišti bylo dokončeno v září.",
        }),
      ],
      "hřiště tábořiště",
    );
    expect(result.hits.map((h) => h.title)).toEqual([
      "Dětské a sportovní hřiště",
      "Hřiště",
    ]);
  });

  it("says when and where each item comes from", () => {
    const result = searchMaterials(
      [
        item({
          id: "k-web",
          title: "Revitalizace intravilánu",
          date: new Date(2024, 1, 19),
          sourceType: "crawl",
          sourceUrl: "https://www.obec-racice.cz/obec/dotace/",
        }),
        item({
          id: "k-file",
          title: "Zasedání – revitalizace",
          sourceType: "upload",
          metadata: { fileName: "Kronika2024.pdf" },
        }),
      ],
      "revitalizace",
    );
    expect(result.hits).toEqual([
      {
        id: "k-web",
        title: "Revitalizace intravilánu",
        content: "",
        date: "2024-02-19",
        source: "web obce – www.obec-racice.cz/obec/dotace/",
      },
      {
        id: "k-file",
        title: "Zasedání – revitalizace",
        content: "",
        date: null,
        source: "nahraný soubor – Kronika2024.pdf",
      },
    ]);
  });

  it("returns only the best matches and says how many there are", () => {
    const items = Array.from({ length: 30 }, (_, i) =>
      item({ id: `k${i}`, title: `Zasedání zastupitelstva ${i + 1}` }),
    );
    const result = searchMaterials(items, "zasedání", 12);
    expect(result.total).toBe(30);
    expect(result.hits).toHaveLength(12);
  });

  it("does not let one file crowd the other sources out of a full result", () => {
    // Twelve monthly records from an older chronicle and the year's summary
    // from public data, all with the word in the title.
    const months = Array.from({ length: 12 }, (_, i) =>
      item({
        id: `m${i}`,
        title: `Pohyb obyvatelstva – měsíc ${i + 1}`,
        sourceType: "upload",
        sourceId: "kronika",
        date: new Date(2024, i, 1),
      }),
    );
    const summary = item({
      id: "csu",
      title: "Pohyb obyvatelstva 2024",
      content: "Počet obyvatel k 31. 12. 2024: 170",
      sourceType: "api",
      date: new Date(2024, 11, 31),
    });
    const result = searchMaterials([...months, summary], "obyvatel", 12);
    expect(result.total).toBe(13);
    expect(result.hits.map((h) => h.id)).toContain("csu");
    // Still shown by date.
    const dates = result.hits.map((h) => h.date!);
    expect(dates).toEqual([...dates].sort());
  });

  it("gives a long item whole when it is the only match", () => {
    const budget = `Rozpočet obce 2024 – souhrn\n${"Výdaje podle odvětví: Činnost místní správy 1 550 084,68 Kč\n".repeat(60)}`;
    const result = searchMaterials(
      [
        item({
          id: "b",
          title: "Rozpočet obce 2024 – souhrn",
          content: budget,
        }),
      ],
      "odvětví",
    );
    expect(result.hits[0].content).toBe(budget);
  });

  it("shares the room among many matches, the best one first, and says what is cut", () => {
    const long = (word: string) => `${word} ${"x".repeat(5000)}`;
    const items = [
      item({ id: "best", title: "Rozpočet obce", content: long("rozpočet") }),
      ...Array.from({ length: 11 }, (_, i) =>
        item({ id: `w${i}`, title: `Zápis ${i}`, content: long("rozpočet") }),
      ),
    ];
    const result = searchMaterials(items, "rozpočet");
    const total = result.hits.reduce((sum, h) => sum + h.content.length, 0);

    expect(result.hits[0].id).toBe("best");
    expect(result.hits[0].content.length).toBeGreaterThan(5000);
    expect(result.hits[0].content.endsWith("…")).toBe(false);
    expect(result.hits[1].content.endsWith("…")).toBe(true);
    expect(result.hits[11].content.length).toBe(501);
    expect(result.hits[11].content.endsWith("…")).toBe(true);
    expect(total).toBeLessThanOrEqual(12_000 + 12);
  });

  it("finds nothing for a query without real words", () => {
    const result = searchMaterials([item({ title: "Pouť" })], "a v");
    expect(result).toEqual({ total: 0, hits: [] });
  });
});

describe("listMaterials", () => {
  it("lists the items by date and says how many there are", () => {
    const result = listMaterials(
      [
        item({ id: "b", title: "Povodeň", date: new Date(2024, 8, 13) }),
        item({ id: "a", title: "eDoklady", date: new Date(2024, 0, 19) }),
        item({ id: "c", title: "Dálnice D4", date: new Date(2024, 11, 17) }),
      ],
      2,
    );
    expect(result.total).toBe(3);
    expect(result.hits.map((h) => h.title)).toEqual(["eDoklady", "Povodeň"]);
  });
});
