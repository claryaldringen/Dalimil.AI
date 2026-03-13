import type {
  PopulationService,
  PopulationData,
} from "@/domain/services/population-service";

const INDICATORS: Record<
  string,
  keyof Omit<PopulationData, "cisObce" | "year">
> = {
  DEM0007: "births",
  DEM0008: "deaths",
  DEM0009: "immigrated",
  DEM0010: "emigrated",
  DEM0011: "naturalIncrease",
  DEM0012: "totalIncrease",
  DEM0013: "marriages",
  DEM0014: "divorces",
  DEM0026A: "populationStart",
  DEM0026B: "populationEnd",
};

// Lazy import to avoid Turbopack bundling issues
const loadCsvParseSync = () => import("csv-parse/sync").then((m) => m.parse);

const PRODUCT_PAGE = "https://csu.gov.cz/produkty/pohyb-obyvatel";

/**
 * Implementation of PopulationService using ČSÚ (Czech Statistical Office) open data.
 *
 * Scrapes the product page to find the CSV download link for the requested year,
 * downloads the CSV, and filters rows by municipality code (cisObce).
 *
 * CSV columns: vuzemi_cis (43 = municipality), vuzemi_kod, vuk (indicator code), hodnota
 */
export class CsuPopulationService implements PopulationService {
  async fetchPopulationData(
    cisObce: string,
    year: number,
  ): Promise<PopulationData> {
    const csvUrl = await this.findCsvUrl(year);
    const csvText = await this.downloadCsv(csvUrl);
    return this.parseCsv(csvText, cisObce, year);
  }

  /** Scrape the ČSÚ product page to find the CSV download link for the given year. */
  private async findCsvUrl(year: number): Promise<string> {
    const response = await fetch(PRODUCT_PAGE);
    if (!response.ok) {
      throw new Error(`Failed to load ČSÚ product page: ${response.status}`);
    }
    const html = await response.text();

    // The CSV is published in the year after the data year, e.g. 2024 data → 25data2024.csv
    const pubYearSuffix = String(year + 1).slice(2);
    // Look for a link matching pattern: /docs/107508/UUID/130141-YYdataYYYY.csv
    const pattern = new RegExp(
      `/docs/107508/[a-f0-9-]+/130141-${pubYearSuffix}data${year}\\.csv`,
    );
    const match = html.match(pattern);
    if (!match) {
      throw new Error(
        `CSV download link for year ${year} not found on ČSÚ product page`,
      );
    }
    return `https://csu.gov.cz${match[0]}`;
  }

  private async downloadCsv(url: string): Promise<string> {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(
        `Failed to download population data: ${response.status} ${response.statusText} (${url})`,
      );
    }
    return response.text();
  }

  private async parseCsv(
    csvText: string,
    cisObce: string,
    year: number,
  ): Promise<PopulationData> {
    const parse = await loadCsvParseSync();
    const records = parse(csvText, {
      columns: true,
      skip_empty_lines: true,
      relax_column_count: true,
    }) as Record<string, string>[];

    const result: PopulationData = {
      cisObce,
      year,
      populationStart: 0,
      populationEnd: 0,
      births: 0,
      deaths: 0,
      immigrated: 0,
      emigrated: 0,
      naturalIncrease: 0,
      totalIncrease: 0,
      marriages: 0,
      divorces: 0,
    };

    for (const row of records) {
      // vuzemi_cis 43 = municipality level
      if (row.vuzemi_cis !== "43") continue;
      if (row.vuzemi_kod !== cisObce) continue;

      const field = INDICATORS[row.vuk];
      if (field) {
        result[field] = parseInt(row.hodnota, 10) || 0;
      }
    }

    if (
      result.populationStart === 0 &&
      result.populationEnd === 0 &&
      result.births === 0 &&
      result.deaths === 0
    ) {
      throw new Error(
        `No population data found for municipality ${cisObce} in year ${year}`,
      );
    }

    return result;
  }
}
