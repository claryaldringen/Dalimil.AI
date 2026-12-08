export interface WikipediaArticle {
  title: string;
  extract: string;
  url: string;
  lat: number | null;
  lon: number | null;
}

const BASE_URL = "https://cs.wikipedia.org/w/api.php";
const TIMEOUT_MS = 10_000;

async function fetchJson(url: string): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/** Czech Wikipedia disambiguation pages typically start with these patterns. */
const DISAMBIG_PATTERNS = [
  /může označovat/i,
  /může znamenat/i,
  /může být/i,
  /může odkazovat/i,
  /je název/i,
  /se může vztahovat/i,
];

function isDisambiguation(extract: string): boolean {
  const firstLine = extract.split("\n")[0];
  return DISAMBIG_PATTERNS.some((p) => p.test(firstLine));
}

/**
 * Try to fetch article by exact title (e.g. "Jeseník").
 */
export async function fetchByTitle(
  title: string,
): Promise<WikipediaArticle | null> {
  const params = new URLSearchParams({
    action: "query",
    titles: title,
    prop: "extracts|coordinates|pageprops",
    ppprop: "disambiguation",
    explaintext: "true",
    format: "json",
    redirects: "1",
  });

  const data = (await fetchJson(`${BASE_URL}?${params}`)) as {
    query?: {
      pages?: Record<
        string,
        {
          pageid?: number;
          title?: string;
          extract?: string;
          coordinates?: { lat: number; lon: number }[];
          pageprops?: { disambiguation?: string };
        }
      >;
    };
  } | null;

  if (!data?.query?.pages) return null;

  const pages = Object.values(data.query.pages);
  const page = pages[0];
  if (!page?.pageid || !page.extract) return null;

  // Skip disambiguation pages (marked by the API; the wording is a fallback)
  if (page.pageprops?.disambiguation !== undefined) return null;
  if (isDisambiguation(page.extract)) return null;

  const coords = page.coordinates?.[0] ?? null;

  return {
    title: page.title ?? title,
    extract: page.extract,
    url: `https://cs.wikipedia.org/wiki/${encodeURIComponent((page.title ?? title).replace(/ /g, "_"))}`,
    lat: coords?.lat ?? null,
    lon: coords?.lon ?? null,
  };
}

/**
 * Search via opensearch, try each result title.
 * Disambiguates by checking if the extract mentions region/district.
 */
async function searchAndFetch(
  name: string,
  region: string | null,
  district: string | null,
): Promise<WikipediaArticle | null> {
  const params = new URLSearchParams({
    action: "opensearch",
    search: name,
    limit: "5",
    namespace: "0",
    format: "json",
  });

  const data = (await fetchJson(`${BASE_URL}?${params}`)) as
    | [string, string[]]
    | null;

  if (!data || !Array.isArray(data) || !data[1]?.length) return null;

  const titles = data[1];

  // Try to find best match — prefer title containing region/district hint
  for (const title of titles) {
    const article = await fetchByTitle(title);
    if (!article) continue;

    // If we have region/district, check if article mentions it (disambiguation)
    if (region || district) {
      const text = article.extract.toLowerCase();
      const matchesRegion = region && text.includes(region.toLowerCase());
      const matchesDistrict = district && text.includes(district.toLowerCase());
      if (matchesRegion || matchesDistrict) return article;
    } else {
      return article;
    }
  }

  // Fallback: return first article that has content
  for (const title of titles) {
    const article = await fetchByTitle(title);
    if (article) return article;
  }

  return null;
}

/**
 * Fetch a Czech Wikipedia article about a municipality.
 * Strategy 1: Direct title lookup.
 * Strategy 2: Opensearch with region/district disambiguation.
 */
export async function fetchWikipediaArticle(
  municipalityName: string,
  region: string | null,
  district: string | null,
): Promise<WikipediaArticle | null> {
  // Strip common ARES prefixes ("Obec Račice" → "Račice", "Město Cheb" → "Cheb")
  const name = municipalityName
    .replace(/^(Obec|Město|Městys|Statutární město)\s+/i, "")
    .trim();

  // Strategy 1: direct title
  const direct = await fetchByTitle(name);
  if (direct) {
    // Verify it's about our municipality (check region/district if available)
    if (region || district) {
      const text = direct.extract.toLowerCase();
      const matchesRegion = region && text.includes(region.toLowerCase());
      const matchesDistrict = district && text.includes(district.toLowerCase());
      if (matchesRegion || matchesDistrict) return direct;
    } else {
      return direct;
    }
  }

  // Strategy 2: search with disambiguation
  // Try with district suffix first (e.g. "Lhota (okres Benešov)")
  if (district) {
    const withDistrict = await fetchByTitle(`${name} (okres ${district})`);
    if (withDistrict) return withDistrict;
  }

  // Fallback: opensearch
  return searchAndFetch(name, region, district);
}
