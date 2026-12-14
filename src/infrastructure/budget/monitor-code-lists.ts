import { XMLParser } from "fast-xml-parser";

const BASE_URL = "https://monitor.statnipokladna.gov.cz";
/** The code lists are ~760 KB (položky) and ~340 KB (paragrafy). */
const DOWNLOAD_TIMEOUT_MS = 60_000;
/** The code lists change a few times a year: downloaded once a day. */
export const CODE_LISTS_KEPT_MS = 24 * 60 * 60 * 1000;
/** After a failed refresh, the old lists serve this long before the next try. */
export const CODE_LISTS_RETRY_MS = 5 * 60 * 1000;

/** What a code list says about a code in a budget year. */
export interface CodeListEntry {
  name: string;
  /**
   * Whether Monitor leaves the item out of the municipality's totals: a
   * transfer within the municipality – between its own accounts and funds
   * (e.g. 4134 and 5345) or a statutory city and its districts (4137,
   * 5347) – consolidated away (`kon_pol`).
   */
  consolidated: boolean;
}

interface CodeListRow extends CodeListEntry {
  start: string;
  end: string;
}

/**
 * One of Monitor's code lists – budget items (položky) or odvětví
 * (paragrafy). A code is renamed now and then, so it has a row per
 * validity period.
 */
export class MonitorCodeList {
  constructor(private readonly rows: ReadonlyMap<string, CodeListRow[]>) {}

  get size(): number {
    return this.rows.size;
  }

  /**
   * The code as the list had it in the year: the period valid at the end
   * of the year (the date of the year's statement), else the latest one
   * that began before it, else the first.
   */
  entry(code: string, year: number): CodeListEntry | undefined {
    const periods = this.rows.get(code);
    if (!periods) return undefined;
    const yearStart = `${year}-01-01`;
    const yearEnd = `${year}-12-31`;
    const begun = periods.filter((p) => p.start <= yearEnd);
    const row =
      begun.findLast((p) => p.end >= yearStart) ?? begun.at(-1) ?? periods[0];
    return { name: row.name, consolidated: row.consolidated };
  }
}

const xmlParser = new XMLParser({
  ignoreDeclaration: true,
  // Codes keep their leading zeros ("0000").
  parseTagValue: false,
  isArray: (tagName) => tagName === "row",
});

/**
 * A code list as Monitor serves it (`<row>` elements with the code under
 * `codeTag`, `start_date`, `end_date`, `nazev` and – for položky –
 * `kon_pol`). Anything else gives a list without codes.
 */
export function parseCodeList(
  xml: string,
  codeTag: "polozka" | "paragraf",
): MonitorCodeList {
  let doc: unknown;
  try {
    doc = xmlParser.parse(xml);
  } catch {
    return new MonitorCodeList(new Map());
  }
  const root = Object.values((doc ?? {}) as Record<string, unknown>)[0] as
    | { row?: Record<string, unknown>[] }
    | undefined;
  const byCode = new Map<string, CodeListRow[]>();
  for (const row of root?.row ?? []) {
    const code = text(row[codeTag]);
    const name = text(row.nazev);
    if (!code || !name) continue;
    const periods = byCode.get(code) ?? [];
    periods.push({
      name,
      start: text(row.start_date) || "0000-01-01",
      end: text(row.end_date) || "9999-12-31",
      consolidated: text(row.kon_pol) === "true",
    });
    byCode.set(code, periods);
  }
  for (const periods of byCode.values()) {
    periods.sort((a, b) => a.start.localeCompare(b.start));
  }
  return new MonitorCodeList(byCode);
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * A code list Monitor did not give. Never carries Monitor's HTTP status: a
 * missing code list is an outage, not a year Monitor has not published.
 */
export class MonitorCodeListError extends Error {}

/** The code lists a budget is named with. */
export interface BudgetCodeLists {
  /** Budget items (položky), e.g. 1211 "Příjem z daně z přidané hodnoty". */
  items: MonitorCodeList;
  /** Odvětví (paragrafy), e.g. 3639 "Komunální služby a územní rozvoj…". */
  sectors: MonitorCodeList;
}

async function downloadCodeList(
  codeTag: "polozka" | "paragraf",
): Promise<MonitorCodeList> {
  const url = `${BASE_URL}/data/xml/${codeTag}.xml`;
  const response = await fetch(url, {
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new MonitorCodeListError(
      `Monitor code list not available: HTTP ${response.status} (${url})`,
    );
  }
  const list = parseCodeList(await response.text(), codeTag);
  if (list.size === 0) {
    throw new MonitorCodeListError(`Monitor code list without codes (${url})`);
  }
  return list;
}

/**
 * Monitor's code lists, downloaded once a day and shared by the reads
 * waiting for them. A failed download is not kept: the next read tries
 * again. When a day-old refresh fails, the lists already downloaded serve
 * on – a code list changes a few times a year – and the refresh waits
 * CODE_LISTS_RETRY_MS before it is tried again; only without any lists does
 * a read fail.
 */
export class MonitorCodeLists {
  private kept: { at: number; lists: BudgetCodeLists } | null = null;
  private download: Promise<BudgetCodeLists> | null = null;
  private refreshFailedAt = 0;

  get(): Promise<BudgetCodeLists> {
    const kept = this.kept;
    const now = Date.now();
    if (
      kept &&
      (now - kept.at < CODE_LISTS_KEPT_MS ||
        now - this.refreshFailedAt < CODE_LISTS_RETRY_MS)
    ) {
      return Promise.resolve(kept.lists);
    }
    const download = this.refresh();
    return kept ? download.catch(() => kept.lists) : download;
  }

  /** The download of both lists, started or joined. */
  private refresh(): Promise<BudgetCodeLists> {
    if (!this.download) {
      // Settled state is set before any read waiting for it goes on.
      const settled = () => {
        if (this.download === download) this.download = null;
      };
      const download: Promise<BudgetCodeLists> = Promise.all([
        downloadCodeList("polozka"),
        downloadCodeList("paragraf"),
      ]).then(
        ([items, sectors]) => {
          settled();
          const lists = { items, sectors };
          this.kept = { at: Date.now(), lists };
          return lists;
        },
        (e: unknown) => {
          settled();
          // Once per refresh, and only when there are lists to serve on.
          const kept = this.kept;
          if (kept) {
            this.refreshFailedAt = Date.now();
            console.warn(
              `[budget] Monitor code lists not refreshed, using those from ${new Date(kept.at).toISOString()}:`,
              e instanceof Error ? e.message : e,
            );
          }
          throw e;
        },
      );
      this.download = download;
    }
    return this.download;
  }
}
