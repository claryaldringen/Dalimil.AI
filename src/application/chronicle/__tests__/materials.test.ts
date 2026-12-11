import { describe, it, expect } from "vitest";
import type { KnowledgeItem } from "@/domain/entities";
import {
  MATERIAL_ITEM_MAX_CHARS,
  MATERIAL_ORIGINS,
  MIN_ITEM_CHARS,
  WEBSITE_ORIGINS,
  formatMaterialItem,
  isMaterialOfYear,
  loadYearMaterials,
  loadYearWebsite,
  materialsForModel,
  paginateMaterials,
} from "../materials";

let seq = 0;
function item(overrides: Partial<KnowledgeItem> = {}): KnowledgeItem {
  seq++;
  return {
    id: `k${seq}`,
    municipalityId: "m1",
    title: `Podklad ${seq}`,
    content: "Obsah podkladu.",
    type: "event",
    category: "kultura",
    sourceType: "upload",
    sourceId: null,
    sourceUrl: null,
    contentHash: null,
    date: null,
    dateEnd: null,
    confidence: 0.8,
    verified: false,
    relevance: 0.8,
    tags: [],
    metadata: {},
    createdBy: "u1",
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function repo(items: KnowledgeItem[]) {
  return {
    knowledgeItemRepository: {
      findByMunicipality: async (municipalityId: string) =>
        items.filter((i) => i.municipalityId === municipalityId),
    },
  } as unknown as Parameters<typeof loadYearMaterials>[0];
}

describe("isMaterialOfYear", () => {
  it("keeps an item dated within the year", () => {
    expect(isMaterialOfYear(item({ date: new Date(2024, 5, 4) }), 2024)).toBe(
      true,
    );
  });

  it("leaves out other years", () => {
    expect(isMaterialOfYear(item({ date: new Date(2026, 8, 29) }), 2024)).toBe(
      false,
    );
    expect(isMaterialOfYear(item({ date: new Date(2023, 11, 31) }), 2024)).toBe(
      false,
    );
  });

  it("keeps the year's first and last day only in that year", () => {
    expect(isMaterialOfYear(item({ date: new Date(2024, 0, 1) }), 2024)).toBe(
      true,
    );
    expect(isMaterialOfYear(item({ date: new Date(2024, 11, 31) }), 2024)).toBe(
      true,
    );
    expect(isMaterialOfYear(item({ date: new Date(2024, 11, 31) }), 2025)).toBe(
      false,
    );
  });

  it("keeps a range that reaches into the year", () => {
    const range = item({
      date: new Date(2023, 11, 20),
      dateEnd: new Date(2024, 0, 6),
    });
    expect(isMaterialOfYear(range, 2023)).toBe(true);
    expect(isMaterialOfYear(range, 2024)).toBe(true);
    expect(isMaterialOfYear(range, 2025)).toBe(false);
  });

  it("keeps an undated item read for the year", () => {
    const read = item({ date: null, metadata: { year: 2024 } });
    expect(isMaterialOfYear(read, 2024)).toBe(true);
    expect(isMaterialOfYear(read, 2025)).toBe(false);
  });

  it("leaves out undated items of no year", () => {
    expect(
      isMaterialOfYear(
        item({ sourceType: "crawl", date: null, metadata: {} }),
        2024,
      ),
    ).toBe(false);
    expect(
      isMaterialOfYear(
        item({ sourceType: "api", date: null, metadata: {} }),
        2024,
      ),
    ).toBe(false);
  });

  it("keeps the user's own undated facts", () => {
    for (const sourceType of ["manual", "question"] as const) {
      expect(
        isMaterialOfYear(item({ sourceType, date: null, metadata: {} }), 2024),
      ).toBe(true);
    }
  });
});

describe("loadYearMaterials", () => {
  it("loads only the year's materials", async () => {
    const items = [
      item({ id: "y2024", date: new Date(2024, 5, 1) }),
      item({ id: "y2026", date: new Date(2026, 8, 29) }),
      item({ id: "undated", sourceType: "upload" }),
      item({ id: "other", municipalityId: "m2", date: new Date(2024, 0, 1) }),
    ];
    const ids = (await loadYearMaterials(repo(items), "m1", 2024)).map(
      (i) => i.id,
    );
    expect(ids).toEqual(["y2024"]);
  });

  it("loads only what the user gave, not the website or public data", async () => {
    const date = new Date(2024, 5, 1);
    const items = [
      ...MATERIAL_ORIGINS.map((sourceType) =>
        item({ id: sourceType, sourceType, date }),
      ),
      item({ id: "crawl", sourceType: "crawl", date }),
      item({ id: "api", sourceType: "api", date }),
    ];
    const ids = (await loadYearMaterials(repo(items), "m1", 2024)).map(
      (i) => i.id,
    );
    expect(ids).toEqual(["upload", "external", "manual", "question", "web"]);
  });

  it("orders by date with undated items last", async () => {
    const items = [
      item({ id: "undated", metadata: { year: 2025 } }),
      item({ id: "march", date: new Date("2025-03-01") }),
      item({ id: "january", date: new Date("2025-01-15") }),
    ];
    const ids = (await loadYearMaterials(repo(items), "m1", 2025)).map(
      (i) => i.id,
    );
    expect(ids).toEqual(["january", "march", "undated"]);
  });
});

describe("loadYearWebsite", () => {
  it("loads the website's items of the year only", async () => {
    const items = [
      item({ id: "page", sourceType: "crawl", date: new Date(2024, 2, 1) }),
      item({ id: "read", sourceType: "crawl", metadata: { year: 2024 } }),
      item({ id: "old", sourceType: "crawl", date: new Date(2019, 2, 1) }),
      item({ id: "undated", sourceType: "crawl" }),
      item({ id: "upload", sourceType: "upload", date: new Date(2024, 2, 1) }),
      item({ id: "api", sourceType: "api", date: new Date(2024, 2, 1) }),
    ];
    const ids = (await loadYearWebsite(repo(items), "m1", 2024)).map(
      (i) => i.id,
    );
    expect(WEBSITE_ORIGINS).toEqual(["crawl"]);
    expect(ids).toEqual(["page", "read"]);
  });
});

describe("formatMaterialItem", () => {
  it("shows id, date, type, category and origin", () => {
    const text = formatMaterialItem(
      item({
        id: "k-abc",
        title: "Pouť",
        content: "Konala se na návsi.",
        date: new Date("2025-07-12T00:00:00"),
        type: "event",
        category: "kultura",
        sourceType: "upload",
      }),
    );
    expect(text).toBe(
      "[k-abc] 2025-07-12 | event | kultura | nahraný soubor\nPouť\nKonala se na návsi.",
    );
  });

  it("prints the content only when it starts with the title", () => {
    // A Wikipedia event's title is the start of its text.
    const event = "Tenistka Barbora Krejčíková vyhrála Wimbledon.";
    expect(
      formatMaterialItem(
        item({ id: "k1", title: "Tenistka Barbora", content: event }),
      ),
    ).toBe(`[k1] bez data | event | kultura | nahraný soubor\n${event}`);
    expect(
      formatMaterialItem(item({ id: "k3", title: event, content: event })),
    ).toBe(`[k3] bez data | event | kultura | nahraný soubor\n${event}`);
    expect(
      formatMaterialItem(
        item({ id: "k2", title: "Pouť", content: "Pouť se konala na návsi." }),
      ),
    ).toBe(
      "[k2] bez data | event | kultura | nahraný soubor\nPouť se konala na návsi.",
    );
    expect(
      formatMaterialItem(
        item({ id: "k4", title: "Pouť", content: "Pouť, jak bývá, na návsi." }),
      ),
    ).toBe(
      "[k4] bez data | event | kultura | nahraný soubor\nPouť, jak bývá, na návsi.",
    );
  });

  it("keeps a title that is only the start of the content's first word", () => {
    expect(
      formatMaterialItem(
        item({ id: "k1", title: "Les", content: "Lesní cesta je opravená." }),
      ),
    ).toBe(
      "[k1] bez data | event | kultura | nahraný soubor\nLes\nLesní cesta je opravená.",
    );
  });

  it("labels undated items and items without a category", () => {
    const text = formatMaterialItem(
      item({ category: null, sourceType: "external" }),
    );
    expect(text).toContain("bez data");
    expect(text).toContain("bez kategorie");
    expect(text).toContain("Claude Code");
  });

  it("names every origin", () => {
    const labels = {
      crawl: "web obce",
      upload: "nahraný soubor",
      api: "veřejná data",
      manual: "od uživatele",
      question: "odpověď uživatele",
      external: "Claude Code",
    } as const;
    for (const [sourceType, label] of Object.entries(labels)) {
      expect(
        formatMaterialItem(
          item({ sourceType: sourceType as KnowledgeItem["sourceType"] }),
        ),
      ).toContain(`| ${label}`);
    }
  });

  it("shortens long content and says so", () => {
    const text = formatMaterialItem(
      item({ content: "x".repeat(MATERIAL_ITEM_MAX_CHARS + 500) }),
    );
    expect(text.endsWith("… [zkráceno]")).toBe(true);
    expect(text.length).toBeLessThan(MATERIAL_ITEM_MAX_CHARS + 200);
  });
});

describe("paginateMaterials", () => {
  const items = Array.from({ length: 10 }, (_, n) =>
    item({ id: `p${n}`, content: "y".repeat(900) }),
  );

  it("never splits an item and counts pages", () => {
    const first = paginateMaterials(items, 1, 2_000);
    expect(first.pages).toBe(5);
    expect(first.total).toBe(10);
    expect(first.page).toBe(1);
    expect(first.text).toContain("[p0]");
    expect(first.text).toContain("[p1]");
    expect(first.text).not.toContain("[p2]");
    const all = Array.from(
      { length: first.pages },
      (_, i) => paginateMaterials(items, i + 1, 2_000).text,
    ).join("\n");
    for (const i of items) expect(all).toContain(`[${i.id}]`);
  });

  it("returns empty text past the end with the real page count", () => {
    const page = paginateMaterials(items, 99, 2_000);
    expect(page.text).toBe("");
    expect(page.pages).toBe(5);
    expect(page.page).toBe(99);
  });

  it("puts an item larger than a page on a page of its own", () => {
    const big = [
      item({ id: "big", content: "z".repeat(3_000) }),
      item({ id: "small" }),
    ];
    expect(paginateMaterials(big, 1, 2_000).text).toContain("[big]");
    expect(paginateMaterials(big, 2, 2_000).text).toContain("[small]");
  });

  it("has one empty page without materials", () => {
    expect(paginateMaterials([], 1)).toEqual({
      text: "",
      page: 1,
      pages: 1,
      total: 0,
    });
  });
});

describe("materialsForModel", () => {
  const sized = (id: string, chars: number) =>
    item({ id, content: "x".repeat(chars), date: new Date(2025, 2, 1) });

  it("keeps every item whole when under the budget", () => {
    const items = [
      sized("a", 100),
      item({ id: "b", content: "y".repeat(100) }),
    ];
    const m = materialsForModel(items, 10_000);
    expect(m.shortened).toBe(0);
    expect(m.note).toBeNull();
    expect(m.total).toBe(2);
    expect(m.text).toContain("[a]");
    expect(m.text).toContain("[b]");
    expect(m.text).toContain("y".repeat(100));
  });

  it("shortens long items instead of dropping any when over the budget", () => {
    const items = Array.from({ length: 30 }, (_, i) => sized(`i${i}`, 5000));
    const m = materialsForModel(items, 60_000);
    for (let i = 0; i < 30; i++) expect(m.text).toContain(`[i${i}]`);
    expect(m.text.length).toBeLessThanOrEqual(60_000);
    expect(m.shortened).toBe(30);
    expect(m.note).toContain("30 of 30");
    expect(m.note).toContain(String(m.itemLimit));
  });

  it("never drops items even when the minimum length does not fit", () => {
    const items = Array.from({ length: 500 }, (_, i) => sized(`n${i}`, 1000));
    const m = materialsForModel(items, 10_000);
    for (let i = 0; i < 500; i++) expect(m.text).toContain(`[n${i}]`);
    expect(m.itemLimit).toBe(MIN_ITEM_CHARS);
  });

  it("counts items cut by the per-item cap", () => {
    const m = materialsForModel(
      [sized("long", MATERIAL_ITEM_MAX_CHARS + 1000)],
      1_000_000,
    );
    expect(m.shortened).toBe(1);
    expect(m.note).toContain("1 of 1 materials");
  });

  it("names what was shortened", () => {
    const m = materialsForModel(
      [sized("long", MATERIAL_ITEM_MAX_CHARS + 1000)],
      1_000_000,
      "website extracts",
    );
    expect(m.note).toMatch(/^Note: 1 of 1 website extracts were shortened/);
  });

  it("says so when there are no materials", () => {
    expect(materialsForModel([], 1000)).toMatchObject({
      text: "(no materials)",
      total: 0,
      shortened: 0,
      note: null,
    });
  });
});
