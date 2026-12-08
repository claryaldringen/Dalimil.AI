import { describe, it, expect } from "vitest";
import type { KnowledgeItem } from "@/domain/entities";
import {
  MATERIAL_ITEM_MAX_CHARS,
  formatMaterialItem,
  loadYearMaterials,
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
    sourceType: "crawl",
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

describe("loadYearMaterials", () => {
  it("keeps items within two years of the chronicle year and undated ones", async () => {
    const items = [
      item({ id: "y2022", date: new Date("2022-06-01") }),
      item({ id: "y2023", date: new Date("2023-06-01") }),
      item({ id: "y2025", date: new Date("2025-06-01") }),
      item({ id: "y2027", date: new Date("2027-06-01") }),
      item({ id: "undated" }),
      item({ id: "other", municipalityId: "m2", date: new Date("2025-01-01") }),
    ];
    const ids = (await loadYearMaterials(repo(items), "m1", 2025)).map(
      (i) => i.id,
    );
    expect(ids).toEqual(["y2023", "y2025", "y2027", "undated"]);
  });

  it("orders by date with undated items last", async () => {
    const items = [
      item({ id: "undated" }),
      item({ id: "march", date: new Date("2025-03-01") }),
      item({ id: "january", date: new Date("2025-01-15") }),
    ];
    const ids = (await loadYearMaterials(repo(items), "m1", 2025)).map(
      (i) => i.id,
    );
    expect(ids).toEqual(["january", "march", "undated"]);
  });
});

describe("formatMaterialItem", () => {
  it("shows id, date, type, category and origin", () => {
    const text = formatMaterialItem(
      item({
        id: "k-abc",
        title: "Pouť",
        content: "Pouť se konala na návsi.",
        date: new Date("2025-07-12T00:00:00"),
        type: "event",
        category: "kultura",
        sourceType: "upload",
      }),
    );
    expect(text).toBe(
      "[k-abc] 2025-07-12 | event | kultura | nahraný soubor\nPouť\nPouť se konala na návsi.",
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
