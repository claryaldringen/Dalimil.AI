import { createWriteStream } from "node:fs";
import { mkdir, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
// Lazy import to avoid Turbopack native binding issues
const loadYauzl = () => import("yauzl-promise").then((m) => m.default);
import type {
  BudgetService,
  MunicipalityBudget,
} from "@/domain/services/budget-service";
import { summarizeBudget } from "./budget-summary";
import { readFinm201Rows, type Finm201Row } from "./finm201";
import { MonitorCodeLists } from "./monitor-code-lists";

const BASE_URL = "https://monitor.statnipokladna.gov.cz";

/**
 * A failed download from Monitor, carrying the response status: 404 when
 * Monitor has no extract for the year (not yet, or not any more).
 */
export class MonitorHttpError extends Error {
  constructor(
    readonly status: number,
    url: string,
  ) {
    super(`Failed to download budget data: HTTP ${status} (${url})`);
  }
}

/**
 * Implementation of BudgetService using Monitor Státní Pokladny open data.
 *
 * Downloads the year's FINM extract (the FIN 2-12 M statements of all
 * accounting units at the end of the year) and Monitor's code lists, reads
 * the FINM201 table – revenue and expenditure by odvětví and budget item,
 * its columns described at `readFinm201Rows` – for the IČOs asked for, and
 * sums and names their budgets (`summarizeBudget`).
 */
export class StatniPokladnaService implements BudgetService {
  private readonly codeLists = new MonitorCodeLists();

  async fetchBudgetsForIcos(
    icos: string[],
    year: number,
  ): Promise<Map<string, MunicipalityBudget>> {
    // Both at once; the zip's failure first (a 404 is a year not
    // published), and its file always removed.
    const [zip, codeLists] = await Promise.allSettled([
      this.downloadZip(year),
      this.codeLists.get(),
    ]);
    if (zip.status === "rejected") throw zip.reason;
    const zipPath = zip.value;

    try {
      if (codeLists.status === "rejected") throw codeLists.reason;
      const rowsByIco = await this.readZip(zipPath, icos);
      const results = new Map<string, MunicipalityBudget>();
      for (const [ico, rows] of rowsByIco) {
        results.set(ico, summarizeBudget(ico, year, rows, codeLists.value));
      }
      return results;
    } finally {
      await unlink(zipPath).catch(() => {});
    }
  }

  private async downloadZip(year: number): Promise<string> {
    const url = `${BASE_URL}/data/extrakty/csv/FinM/${year}_12_Data_CSUIS_FINM.zip`;

    const response = await fetch(url);
    if (!response.ok) throw new MonitorHttpError(response.status, url);

    const dir = join(tmpdir(), "dalimil-budget");
    await mkdir(dir, { recursive: true });
    // Its own file per call: two downloads at once must not share one.
    const zipPath = join(dir, `finm_${year}_${randomUUID()}.zip`);

    const body = response.body;
    if (!body) throw new Error("Empty response body");

    try {
      await pipeline(
        Readable.fromWeb(body as import("node:stream/web").ReadableStream),
        createWriteStream(zipPath),
      );
    } catch (e) {
      // A download cut short leaves no partial file behind.
      await unlink(zipPath).catch(() => {});
      throw e;
    }

    return zipPath;
  }

  /** The FINM201 rows of the IČOs, from the downloaded zip. */
  private async readZip(
    zipPath: string,
    icos: string[],
  ): Promise<Map<string, Finm201Row[]>> {
    const yauzl = await loadYauzl();
    const zipFile = await yauzl.open(zipPath);
    try {
      // The FINM201 table: the budget's revenue and expenditure.
      let targetEntry = null;
      for await (const entry of zipFile) {
        if (
          entry.filename.startsWith("FINM201") &&
          entry.filename.endsWith(".csv")
        ) {
          targetEntry = entry;
          break;
        }
      }
      if (!targetEntry) throw new Error("FINM201 CSV not found in ZIP");

      // Read whole before the zip is closed.
      return await readFinm201Rows(await targetEntry.openReadStream(), icos);
    } finally {
      await zipFile.close().catch(() => {});
    }
  }
}
