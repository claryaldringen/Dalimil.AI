import type { KnowledgeItem } from "@/domain/entities";
import { normalize, termsOf } from "@/lib/text-passages";
import { shortUrl } from "@/application/chat/activity-reporter";
import { ORIGIN_LABELS } from "./materials";

/** Most items one search returns to the model. */
export const SEARCH_MATERIALS_LIMIT = 12;
/** Content of a found item is cut to this many characters. */
const HIT_CONTENT_CHARS = 500;

export interface MaterialHit {
  /** To remove the item when it is a wrong fact (removeFacts). */
  id: string;
  title: string;
  content: string;
  /** YYYY-MM-DD, or null when the item has no date. */
  date: string | null;
  /** Where the item comes from: "web obce – www.obec.cz/dotace/". */
  source: string;
}

/**
 * The part of a word that stays the same in its Czech forms, roughly:
 * "kompostery" and "kompostérů" share "komposte".
 */
function stem(term: string): string {
  if (term.length >= 6) return term.slice(0, -2);
  if (term.length === 5) return term.slice(0, -1);
  return term;
}

export function formatDate(date: Date | null): string | null {
  if (!date) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function sourceOf(item: KnowledgeItem): string {
  const origin = ORIGIN_LABELS[item.sourceType] ?? item.sourceType;
  const fileName = item.metadata?.fileName;
  if (item.sourceUrl) return `${origin} – ${shortUrl(item.sourceUrl)}`;
  if (typeof fileName === "string" && fileName)
    return `${origin} – ${fileName}`;
  return origin;
}

function byDate(a: KnowledgeItem, b: KnowledgeItem): number {
  return (
    (a.date?.getTime() ?? Number.MAX_SAFE_INTEGER) -
    (b.date?.getTime() ?? Number.MAX_SAFE_INTEGER)
  );
}

/**
 * Up to `limit` of equally good matches, taken in turn from each source, so
 * that a file with many items (an older chronicle's monthly records) does not
 * push the public data or the website out of the result.
 */
function takeFromEachSource(
  items: KnowledgeItem[],
  limit: number,
): KnowledgeItem[] {
  const bySource = new Map<string, KnowledgeItem[]>();
  for (const item of [...items].sort(byDate)) {
    const key = `${item.sourceType}:${item.sourceId ?? item.sourceUrl ?? ""}`;
    bySource.set(key, [...(bySource.get(key) ?? []), item]);
  }
  const queues = [...bySource.values()];
  const taken: KnowledgeItem[] = [];
  while (taken.length < limit && queues.some((q) => q.length > 0)) {
    for (const queue of queues) {
      const next = queue.shift();
      if (next && taken.length < limit) taken.push(next);
    }
  }
  return taken.sort(byDate);
}

/**
 * Finds the materials that mention the words of a query (case, accents and
 * Czech endings aside). A word in the title counts twice as much as one in
 * the text; the best matches come first, earlier dates before later ones.
 * When equally good matches do not all fit, each source gets its turn.
 */
export function searchMaterials(
  items: KnowledgeItem[],
  query: string,
  limit = SEARCH_MATERIALS_LIMIT,
): { total: number; hits: MaterialHit[] } {
  const stems = termsOf(query).map(stem);
  if (stems.length === 0) return { total: 0, hits: [] };

  const byScore = new Map<number, KnowledgeItem[]>();
  for (const item of items) {
    const title = normalize(item.title);
    const content = normalize(item.content ?? "");
    const score = stems.reduce(
      (sum, s) => sum + (title.includes(s) ? 2 : content.includes(s) ? 1 : 0),
      0,
    );
    if (score > 0) byScore.set(score, [...(byScore.get(score) ?? []), item]);
  }

  const hits: KnowledgeItem[] = [];
  let total = 0;
  for (const score of [...byScore.keys()].sort((a, b) => b - a)) {
    const matches = byScore.get(score)!;
    total += matches.length;
    hits.push(...takeFromEachSource(matches, limit - hits.length));
  }
  return { total, hits: hits.map(toHit) };
}

/** Most items one listing returns (a year has about twenty national events). */
export const LIST_MATERIALS_LIMIT = 40;

/** All the given items, by date, as a search returns them. */
export function listMaterials(
  items: KnowledgeItem[],
  limit = LIST_MATERIALS_LIMIT,
): { total: number; hits: MaterialHit[] } {
  const sorted = [...items].sort(byDate);
  return { total: items.length, hits: sorted.slice(0, limit).map(toHit) };
}

function toHit(item: KnowledgeItem): MaterialHit {
  return {
    id: item.id,
    title: item.title,
    content: (item.content ?? "").slice(0, HIT_CONTENT_CHARS),
    date: formatDate(item.date),
    source: sourceOf(item),
  };
}
