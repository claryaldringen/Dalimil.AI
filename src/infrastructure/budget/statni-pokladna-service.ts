import { createWriteStream } from "node:fs";
import { mkdir, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
// Lazy imports to avoid Turbopack native binding issues
const loadCsvParse = () => import("csv-parse").then((m) => m.parse);
const loadYauzl = () => import("yauzl-promise").then((m) => m.default);
import type {
  BudgetService,
  BudgetRow,
  MunicipalityBudget,
} from "@/domain/services/budget-service";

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
 * Downloads the FINM (financial statements) bulk CSV export,
 * filters rows by municipality IČO, and parses budget items.
 *
 * CSV structure (semicolon-separated, Windows-1250 encoding):
 * - ZC_ICO: IČO (with leading zeros, 10 chars)
 * - ZCMMT_ITM: budget item code (položka)
 * - ZU_ROZSCH: approved budget
 * - ZU_ROZUP: adjusted budget
 * - ZU_SKUT: actual amount
 */
export class StatniPokladnaService implements BudgetService {
  async fetchBudgetsForIcos(
    icos: string[],
    year: number,
  ): Promise<Map<string, MunicipalityBudget>> {
    const zipPath = await this.downloadZip(year);

    try {
      const icoSet = new Set(icos);
      const rowsByIco = await this.parseZipForIcos(zipPath, icoSet);

      const results = new Map<string, MunicipalityBudget>();

      for (const [ico, rows] of rowsByIco) {
        const revenue: BudgetRow[] = [];
        const expenditure: BudgetRow[] = [];

        for (const row of rows) {
          const trida = parseInt(row.polozka.charAt(0), 10);
          if (trida >= 1 && trida <= 4) {
            revenue.push(row);
          } else if (trida >= 5 && trida <= 6) {
            expenditure.push(row);
          }
        }

        const totalRevenue = revenue.reduce((s, r) => s + r.skutecnost, 0);
        const totalExpenditure = expenditure.reduce(
          (s, r) => s + r.skutecnost,
          0,
        );

        results.set(ico, {
          ico,
          year,
          revenue,
          expenditure,
          totalRevenue,
          totalExpenditure,
          balance: totalRevenue - totalExpenditure,
        });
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

  /**
   * Parse ZIP and collect budget rows for a set of IČOs in one pass.
   * Returns Map<ico, BudgetRow[]> where ico is the normalized (unpadded) IČO.
   */
  private async parseZipForIcos(
    zipPath: string,
    icos: Set<string>,
  ): Promise<Map<string, BudgetRow[]>> {
    // Build lookup sets: normalized (no leading zeros) and padded (8 digits)
    const normalizedSet = new Set<string>();
    const paddedToNormalized = new Map<string, string>();
    for (const ico of icos) {
      const normalized = ico.replace(/^0+/, "");
      normalizedSet.add(normalized);
      paddedToNormalized.set(ico.padStart(8, "0"), normalized);
    }

    const yauzl = await loadYauzl();
    const parse = await loadCsvParse();
    const zipFile = await yauzl.open(zipPath);
    const rowsByIco = new Map<string, BudgetRow[]>();

    // Find the FINM201 entry (main budget execution table)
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

    if (!targetEntry) {
      await zipFile.close().catch(() => {});
      throw new Error("FINM201 CSV not found in ZIP");
    }

    const readStream = await targetEntry.openReadStream();

    // Fully consume the CSV stream before closing ZIP
    await new Promise<void>((resolve, reject) => {
      const records = readStream.pipe(
        parse({
          delimiter: ";",
          columns: true,
          skip_empty_lines: true,
          relax_column_count: true,
          quote: false,
        }),
      );

      records.on("data", (record: Record<string, string>) => {
        const rawIco = this.findField(record, "ICO") ?? "";
        const normalizedIco = rawIco.replace(/^0+/, "").trim();
        const paddedIco = rawIco.trim();

        // Match against any of our target IČOs
        let matchedIco: string | undefined;
        if (normalizedSet.has(normalizedIco)) {
          matchedIco = normalizedIco;
        } else if (paddedToNormalized.has(paddedIco)) {
          matchedIco = paddedToNormalized.get(paddedIco);
        }
        if (!matchedIco) return;

        // Find the original IČO from the input set
        const originalIco = [...icos].find(
          (i) => i.replace(/^0+/, "") === matchedIco,
        );
        if (!originalIco) return;

        const polozka = this.findField(record, "ITM") ?? "";
        if (!polozka || polozka.length < 4) return;

        let rows = rowsByIco.get(originalIco);
        if (!rows) {
          rows = [];
          rowsByIco.set(originalIco, rows);
        }

        rows.push({
          polozka,
          nazev: polozka,
          schvaleny: this.parseAmount(this.findField(record, "ROZSCH") ?? "0"),
          upraveny: this.parseAmount(
            this.findField(record, "ROZPZM") ??
              this.findField(record, "ROZUP") ??
              "0",
          ),
          skutecnost: this.parseAmount(
            this.findField(record, "ROZKZ") ??
              this.findField(record, "SKUT") ??
              "0",
          ),
        });
      });

      records.on("end", resolve);
      records.on("error", reject);
    });

    await zipFile.close().catch(() => {});
    return rowsByIco;
  }

  /**
   * Find a field in a record by partial key match.
   * CSV headers from Monitor often have prefixes like "ZC_ICO:ZC_ICO"
   * or BOM characters.
   */
  private findField(
    record: Record<string, string>,
    suffix: string,
  ): string | undefined {
    const upper = suffix.toUpperCase();
    for (const key of Object.keys(record)) {
      if (key.toUpperCase().includes(upper)) {
        return record[key];
      }
    }
    return undefined;
  }

  private parseAmount(value: string): number {
    // Czech format: "1 234 567,89" or "-1234567.89"
    const cleaned = value
      .replace(/\s/g, "")
      .replace(",", ".")
      .replace(/[^0-9.\-]/g, "");
    const num = parseFloat(cleaned);
    return isNaN(num) ? 0 : num;
  }
}
