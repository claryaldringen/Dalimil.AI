export interface PopulationData {
  cisObce: string;
  year: number;
  /** Počet obyvatel k 1. 1. */
  populationStart: number;
  /** Počet obyvatel k 31. 12. */
  populationEnd: number;
  /** Živě narození */
  births: number;
  /** Zemřelí */
  deaths: number;
  /** Přistěhovalí */
  immigrated: number;
  /** Vystěhovalí */
  emigrated: number;
  /** Přirozený přírůstek */
  naturalIncrease: number;
  /** Celkový přírůstek */
  totalIncrease: number;
  /** Sňatky */
  marriages: number;
  /** Rozvody */
  divorces: number;
}

export interface PopulationService {
  fetchPopulationData(cisObce: string, year: number): Promise<PopulationData>;
  /**
   * Download the CSV once and return population data for ALL municipalities.
   * Key = cisObce code.
   */
  fetchAllPopulationData(year: number): Promise<Map<string, PopulationData>>;
}
