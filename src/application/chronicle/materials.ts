import type { KnowledgeItem, KnowledgeSourceType } from "@/domain/entities";
import type { KnowledgeItemRepository } from "@/domain/repositories";

/**
 * All materials of a chronicle year, formatted for a model: nothing is
 * sorted into chapters or dropped – the model gets everything and is told
 * what to write (see docs/plans/2026-12-08-chronicle-workflow-design.md).
 * The year's materials are only the items of that year
 * (docs/plans/2026-12-10-materials-as-chronicler-notes-design.md) that the
 * user gave; the municipality's website is a cache kept apart, and public
 * data is never stored (docs/plans/2026-12-10-public-data-at-write-time-design.md).
 */

export const MATERIAL_ITEM_MAX_CHARS = 6_000;
export const MATERIALS_PAGE_CHARS = 40_000;
/**
 * What the user gave and the website's extracts for one model call: ~80k
 * tokens, room left for the rest (the writing context splits it).
 */
export const MATERIALS_BUDGET_CHARS = 240_000;
/** Shortest content an item is cut to when the materials do not fit. */
export const MIN_ITEM_CHARS = 300;

export const ORIGIN_LABELS: Record<KnowledgeSourceType, string> = {
  crawl: "web obce",
  upload: "nahraný soubor",
  api: "veřejná data",
  manual: "od uživatele",
  question: "odpověď uživatele",
  external: "Claude Code",
  web: "z internetu",
};

/** Origins of the user's own facts: they count for every year. */
const USER_ORIGINS: KnowledgeSourceType[] = ["manual", "question"];

/** Origins of what the user gave: the materials (podklady). */
export const MATERIAL_ORIGINS: readonly KnowledgeSourceType[] = [
  "upload",
  "external",
  "manual",
  "question",
  "web",
];

/** Origins of the municipality's website: a cache the writer gets. */
export const WEBSITE_ORIGINS: readonly KnowledgeSourceType[] = ["crawl"];

/**
 * Whether an item belongs to a chronicle year: dated within it (a range
 * reaching into it counts), read for it (`metadata.year`), or one of the
 * user's own undated facts.
 */
export function isMaterialOfYear(
  item: Pick<KnowledgeItem, "date" | "dateEnd" | "sourceType" | "metadata">,
  year: number,
): boolean {
  if (item.date) {
    const end = item.dateEnd ?? item.date;
    return item.date.getFullYear() <= year && end.getFullYear() >= year;
  }
  return item.metadata?.year === year || USER_ORIGINS.includes(item.sourceType);
}

interface YearItemsDeps {
  knowledgeItemRepository: Pick<KnowledgeItemRepository, "findByMunicipality">;
}

/** The year's items of the given origins, by date, undated last. */
async function loadYearItems(
  deps: YearItemsDeps,
  municipalityId: string,
  year: number,
  origins: readonly KnowledgeSourceType[],
): Promise<KnowledgeItem[]> {
  const items = (
    await deps.knowledgeItemRepository.findByMunicipality(municipalityId)
  ).filter(
    (item) => origins.includes(item.sourceType) && isMaterialOfYear(item, year),
  );
  return items.sort((a, b) => {
    if (!a.date) return b.date ? 1 : 0;
    if (!b.date) return -1;
    return a.date.getTime() - b.date.getTime();
  });
}

/** What the user gave for the year (MATERIAL_ORIGINS). */
export function loadYearMaterials(
  deps: YearItemsDeps,
  municipalityId: string,
  year: number,
): Promise<KnowledgeItem[]> {
  return loadYearItems(deps, municipalityId, year, MATERIAL_ORIGINS);
}

/** The municipality website's extracts for the year (WEBSITE_ORIGINS). */
export function loadYearWebsite(
  deps: YearItemsDeps,
  municipalityId: string,
  year: number,
): Promise<KnowledgeItem[]> {
  return loadYearItems(deps, municipalityId, year, WEBSITE_ORIGINS);
}

function formatDate(date: Date | null): string {
  if (!date) return "bez data";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function formatMaterialItem(
  item: KnowledgeItem,
  maxChars = MATERIAL_ITEM_MAX_CHARS,
): string {
  const header = [
    `[${item.id}] ${formatDate(item.date)}`,
    item.type,
    item.category ?? "bez kategorie",
    ORIGIN_LABELS[item.sourceType] ?? item.sourceType,
  ].join(" | ");
  let content = item.content ?? "";
  if (content.length > maxChars) {
    content = `${content.slice(0, maxChars)}… [zkráceno]`;
  }
  // A title that only repeats the start of the content (a Wikipedia event's
  // is its text cut short) is left out.
  const title =
    item.title && repeatsTitle(item.title, content) ? "" : item.title;
  return [header, title, content].filter(Boolean).join("\n");
}

/**
 * Whether the content starts with the title as whole words: the title is
 * followed by the content's end, a space or punctuation ("Les" is not the
 * start of "Lesní cesta").
 */
function repeatsTitle(title: string, content: string): boolean {
  if (!content.startsWith(title)) return false;
  const next = content.charAt(title.length);
  return next === "" || /[\s\p{P}]/u.test(next);
}

export function paginateMaterials(
  items: KnowledgeItem[],
  page: number,
  pageChars = MATERIALS_PAGE_CHARS,
): { text: string; page: number; pages: number; total: number } {
  const pages: string[][] = [[]];
  let size = 0;
  for (const item of items) {
    const block = formatMaterialItem(item);
    const current = pages[pages.length - 1];
    if (current.length > 0 && size + block.length > pageChars) {
      pages.push([block]);
      size = block.length;
    } else {
      current.push(block);
      size += block.length;
    }
  }
  return {
    text: (pages[page - 1] ?? []).join("\n\n"),
    page,
    pages: pages.length,
    total: items.length,
  };
}

export interface MaterialsForModel {
  /** All items, formatted and joined; "(no materials)" when there are none. */
  text: string;
  total: number;
  /** Items whose content was cut. */
  shortened: number;
  /** Per-item content cap that was used. */
  itemLimit: number;
  /** For the model; null when nothing was cut. */
  note: string | null;
}

function joinItems(items: KnowledgeItem[], cap: number): string {
  return items.map((item) => formatMaterialItem(item, cap)).join("\n\n");
}

/**
 * Every material of the year in one text within `budgetChars`. When they do
 * not fit, each item's content is cut to the largest common length that fits
 * (never below MIN_ITEM_CHARS); no item is ever left out. `what` names the
 * items in the note.
 */
export function materialsForModel(
  items: KnowledgeItem[],
  budgetChars = MATERIALS_BUDGET_CHARS,
  what = "materials",
): MaterialsForModel {
  if (items.length === 0) {
    return {
      text: "(no materials)",
      total: 0,
      shortened: 0,
      itemLimit: MATERIAL_ITEM_MAX_CHARS,
      note: null,
    };
  }
  let itemLimit = MATERIAL_ITEM_MAX_CHARS;
  if (joinItems(items, itemLimit).length > budgetChars) {
    let low = MIN_ITEM_CHARS;
    let high = MATERIAL_ITEM_MAX_CHARS - 1;
    itemLimit = MIN_ITEM_CHARS;
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      if (joinItems(items, mid).length <= budgetChars) {
        itemLimit = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
  }
  const shortened = items.filter(
    (item) => (item.content ?? "").length > itemLimit,
  ).length;
  return {
    text: joinItems(items, itemLimit),
    total: items.length,
    shortened,
    itemLimit,
    note:
      shortened > 0
        ? `Note: ${shortened} of ${items.length} ${what} were shortened to ${itemLimit} characters (marked "[zkráceno]"). Do not guess what was cut.`
        : null,
  };
}
