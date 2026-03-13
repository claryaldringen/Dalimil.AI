import { createWriteStream, createReadStream } from "node:fs";
import { mkdir, unlink, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { parse } from "csv-parse";
import yauzl from "yauzl-promise";
import type {
  BudgetService,
  BudgetRow,
  MunicipalityBudget,
} from "@/domain/services/budget-service";

const BASE_URL = "https://monitor.statnipokladna.gov.cz";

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
  async fetchMunicipalityBudget(
    ico: string,
    year: number,
  ): Promise<MunicipalityBudget> {
    // Download ZIP
    const zipPath = await this.downloadZip(year);

    try {
      // Extract CSV and filter by IČO
      const rows = await this.parseZipForIco(zipPath, ico);

      // Split into revenue (třída 1-4) and expenditure (třída 5-6)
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

      return {
        ico,
        year,
        revenue,
        expenditure,
        totalRevenue,
        totalExpenditure,
        balance: totalRevenue - totalExpenditure,
      };
    } finally {
      // Clean up temp file
      await unlink(zipPath).catch(() => {});
    }
  }

  private async downloadZip(year: number): Promise<string> {
    const url = `${BASE_URL}/data/extrakty/csv/FinM/${year}_12_Data_CSUIS_FINM.zip`;

    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(
        `Failed to download budget data: ${response.status} ${response.statusText} (${url})`,
      );
    }

    const dir = join(tmpdir(), "dalimil-budget");
    await mkdir(dir, { recursive: true });
    const zipPath = join(dir, `finm_${year}.zip`);

    const body = response.body;
    if (!body) throw new Error("Empty response body");

    await pipeline(
      Readable.fromWeb(body as import("node:stream/web").ReadableStream),
      createWriteStream(zipPath),
    );

    return zipPath;
  }

  private async parseZipForIco(
    zipPath: string,
    ico: string,
  ): Promise<BudgetRow[]> {
    // Pad IČO to 8 digits for comparison (the CSV may have leading zeros up to 10 chars)
    const paddedIco = ico.padStart(8, "0");

    const zipFile = await yauzl.open(zipPath);
    const rows: BudgetRow[] = [];

    try {
      for await (const entry of zipFile) {
        // Look for FINM CSV files (skip structure/metadata files)
        if (!entry.filename.endsWith(".csv")) continue;
        if (entry.filename.includes("struktura")) continue;

        const readStream = await entry.openReadStream();

        const records = readStream.pipe(
          parse({
            delimiter: ";",
            columns: true,
            skip_empty_lines: true,
            relax_column_count: true,
          }),
        );

        for await (const record of records) {
          // Extract IČO — field may be "ZC_ICO" or contain prefix
          const rawIco = this.findField(record, "ICO") ?? "";
          // Strip leading zeros and compare
          const normalizedIco = rawIco.replace(/^0+/, "").trim();
          if (
            normalizedIco !== ico &&
            normalizedIco !== paddedIco &&
            rawIco.trim() !== paddedIco
          ) {
            continue;
          }

          const polozka = this.findField(record, "ITM") ?? "";
          // Skip aggregate/empty rows
          if (!polozka || polozka.length < 4) continue;

          const nazev = this.findField(record, "ITM_TEXT") ?? polozka;
          const schvaleny = this.parseAmount(
            this.findField(record, "ROZSCH") ?? "0",
          );
          const upraveny = this.parseAmount(
            this.findField(record, "ROZUP") ?? "0",
          );
          const skutecnost = this.parseAmount(
            this.findField(record, "SKUT") ?? "0",
          );

          rows.push({ polozka, nazev, schvaleny, upraveny, skutecnost });
        }
      }
    } finally {
      await zipFile.close();
    }

    return rows;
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
