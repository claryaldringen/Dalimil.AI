import type { KnowledgeItem, KnowledgeSourceType } from "@/domain/entities";
import type { KnowledgeItemRepository } from "@/domain/repositories";
import { filterItemsForYear } from "@/application/use-cases/chronicle-sources";

/**
 * All materials of a chronicle year, formatted for a model: nothing is
 * sorted into chapters or dropped – the model gets everything and is told
 * what to write (see docs/plans/2026-12-08-chronicle-workflow-design.md).
 */

export const MATERIAL_ITEM_MAX_CHARS = 6_000;
export const MATERIALS_PAGE_CHARS = 40_000;

const ORIGIN_LABELS: Record<KnowledgeSourceType, string> = {
  crawl: "web obce",
  upload: "nahraný soubor",
  api: "veřejná data",
  manual: "od uživatele",
  question: "odpověď uživatele",
  external: "Claude Code",
};

export async function loadYearMaterials(
  deps: { knowledgeItemRepository: KnowledgeItemRepository },
  municipalityId: string,
  year: number,
): Promise<KnowledgeItem[]> {
  const items = filterItemsForYear(
    await deps.knowledgeItemRepository.findByMunicipality(municipalityId),
    year,
  );
  return [...items].sort((a, b) => {
    if (!a.date) return b.date ? 1 : 0;
    if (!b.date) return -1;
    return a.date.getTime() - b.date.getTime();
  });
}

function formatDate(date: Date | null): string {
  if (!date) return "bez data";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function formatMaterialItem(item: KnowledgeItem): string {
  const header = [
    `[${item.id}] ${formatDate(item.date)}`,
    item.type,
    item.category ?? "bez kategorie",
    ORIGIN_LABELS[item.sourceType] ?? item.sourceType,
  ].join(" | ");
  let content = item.content ?? "";
  if (content.length > MATERIAL_ITEM_MAX_CHARS) {
    content = `${content.slice(0, MATERIAL_ITEM_MAX_CHARS)}… [zkráceno]`;
  }
  return [header, item.title, content].filter(Boolean).join("\n");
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
