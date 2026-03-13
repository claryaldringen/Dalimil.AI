export interface BudgetRow {
  /** Budget item code (e.g. "1111") */
  polozka: string;
  /** Budget item name */
  nazev: string;
  /** Approved budget amount in CZK */
  schvaleny: number;
  /** Adjusted budget amount in CZK */
  upraveny: number;
  /** Actual amount in CZK */
  skutecnost: number;
}

export interface MunicipalityBudget {
  ico: string;
  year: number;
  /** Revenue items (třída 1-4) */
  revenue: BudgetRow[];
  /** Expenditure items (třída 5-6) */
  expenditure: BudgetRow[];
  /** Total revenue */
  totalRevenue: number;
  /** Total expenditure */
  totalExpenditure: number;
  /** Revenue - Expenditure */
  balance: number;
}

export interface BudgetService {
  /**
   * Fetch budget data for a municipality from Monitor Státní Pokladny.
   * Downloads the FINM bulk CSV, filters by IČO, parses budget items.
   */
  fetchMunicipalityBudget(
    ico: string,
    year: number,
  ): Promise<MunicipalityBudget>;
}
