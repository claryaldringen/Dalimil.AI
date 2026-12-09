/**
 * What a tool goes through while it runs (sources, pages, registers), shown
 * in the chat like the pages ChatGPT or Gemini list while browsing.
 *
 * While the tool runs, it streams `data-activity` parts (transient); when it
 * finishes, its output carries the whole list as `activity`.
 */

export type ActivityItem = {
  label: string;
  /** The public page of the source, opened in a new tab. */
  href?: string;
  state: "running" | "done" | "failed";
  /** A short Czech note: "12 položek", an error, "nalezeno". */
  note?: string;
};

export type ActivityEvent = { toolCallId: string; item: ActivityItem };

/** The same source again: same label, and no other page behind it. */
function sameSource(a: ActivityItem, b: ActivityItem): boolean {
  return a.label === b.label && (!a.href || !b.href || a.href === b.href);
}

/** Adds an item, or replaces the earlier one for the same source. */
export function mergeActivity(
  items: ActivityItem[],
  item: ActivityItem,
): ActivityItem[] {
  const at = items.findIndex((i) => sameSource(i, item));
  if (at === -1) return [...items, item];
  return items.map((i, n) => (n === at ? item : i));
}

/** Czech plural: 1 → one, 2–4 → few, otherwise many. */
export function czechPlural(
  n: number,
  one: string,
  few: string,
  many: string,
): string {
  if (n === 1) return `${n} ${one}`;
  if (n >= 2 && n <= 4) return `${n} ${few}`;
  return `${n} ${many}`;
}

type WebSearchResult = {
  type: "web_search_result";
  url: string;
  title: string | null;
};

function isWebSearchResult(value: unknown): value is WebSearchResult {
  const r = value as Partial<WebSearchResult> | null;
  return r?.type === "web_search_result" && typeof r.url === "string";
}

type WebFetchResult = {
  type: "web_fetch_result";
  url: string;
  content?: { title?: string | null } | null;
};

function isWebFetchResult(value: unknown): value is WebFetchResult {
  const r = value as Partial<WebFetchResult> | null;
  return r?.type === "web_fetch_result" && typeof r.url === "string";
}

/** The site of a link, for a short label: "cs.wikipedia.org". */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

/**
 * The activity a tool's output carries, if any: our tools list it as
 * `activity`, the provider's web search returns the pages it found and its
 * page reading the page it read.
 */
export function activityOf(output: unknown): ActivityItem[] {
  if (Array.isArray(output)) {
    return output.filter(isWebSearchResult).map((r) => ({
      label: r.title || hostOf(r.url),
      href: r.url,
      state: "done" as const,
    }));
  }
  if (isWebFetchResult(output)) {
    return [
      {
        label: output.content?.title || hostOf(output.url),
        href: output.url,
        state: "done",
      },
    ];
  }
  const activity = (output as { activity?: unknown } | null | undefined)
    ?.activity;
  return Array.isArray(activity) ? (activity as ActivityItem[]) : [];
}
