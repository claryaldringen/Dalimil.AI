/** An address without its query: its views and filters share it. */
function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return u.origin + u.pathname;
  } catch {
    return url;
  }
}

export interface FrontierPage {
  url: string;
  depth: number;
}

/**
 * The pages a crawl has yet to read, in the order found – except other views
 * of a page already queued (a calendar's months, a list's filters and pages,
 * "…/akce?month=5"): those wait until every page of its own is read, so that
 * they do not use up the pages the crawl may read.
 */
export function createFrontier(start: string) {
  const pages: FrontierPage[] = [{ url: start, depth: 0 }];
  const views: FrontierPage[] = [];
  const queuedPaths = new Set<string>([pathOf(start)]);
  return {
    add(url: string, depth: number): void {
      const path = pathOf(url);
      if (url !== path && queuedPaths.has(path)) {
        views.push({ url, depth });
      } else {
        queuedPaths.add(path);
        pages.push({ url, depth });
      }
    },
    next(): FrontierPage | undefined {
      return pages.shift() ?? views.shift();
    },
    get size(): number {
      return pages.length + views.length;
    },
  };
}
