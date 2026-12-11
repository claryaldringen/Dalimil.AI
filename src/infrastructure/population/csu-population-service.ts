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
 * The product page does not list the year's file: not published yet, or not
 * a year ČSÚ publishes. Carries status 404 like a missing file, which is
 * what the readers match on.
 */
export class CsuNotPublishedError extends Error {
  readonly status = 404;
}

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
    const all = await this.fetchAllPopulationData(year);
    const data = all.get(cisObce);
    if (!data) {
      throw new Error(
        `No population data found for municipality ${cisObce} in year ${year}`,
      );
    }
    return data;
  }

  async fetchAllPopulationData(
    year: number,
  ): Promise<Map<string, PopulationData>> {
    const csvUrl = await this.findCsvUrl(year);
    const csvText = await this.downloadCsv(csvUrl);
    return this.parseCsvAll(csvText, year);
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
      throw new CsuNotPublishedError(
        `ČSÚ zatím nezveřejnil počet obyvatel obcí za rok ${year}.`,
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

  /** Parse CSV and return data for ALL municipalities in one pass. */
  private async parseCsvAll(
    csvText: string,
    year: number,
  ): Promise<Map<string, PopulationData>> {
    const parse = await loadCsvParseSync();
    const records = parse(csvText, {
      columns: true,
      skip_empty_lines: true,
      relax_column_count: true,
    }) as Record<string, string>[];

    const map = new Map<string, PopulationData>();

    for (const row of records) {
      // vuzemi_cis 43 = municipality level
      if (row.vuzemi_cis !== "43") continue;

      const code = row.vuzemi_kod;
      const field = INDICATORS[row.vuk];
      if (!field) continue;

      let entry = map.get(code);
      if (!entry) {
        entry = {
          cisObce: code,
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
        map.set(code, entry);
      }

      entry[field] = parseInt(row.hodnota, 10) || 0;
    }

    return map;
  }
}
