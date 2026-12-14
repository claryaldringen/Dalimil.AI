/** An amount of the municipality's budget under one code of the budget's classification. */
export interface BudgetLine {
  /** An odvětví (paragraf, e.g. "3639") or a budget item (položka, e.g. "1211"). */
  code: string;
  /** What the code is called in the budget year. */
  name: string;
  /** The actual amount of the year (skutečnost) in CZK, haléře included. */
  amount: number;
}

/** An odvětví (paragraf) of the budget: its budget items summed. */
export interface BudgetSector extends BudgetLine {
  /**
   * Only for the revenue without an odvětví (paragraf 0000 – taxes,
   * transfers and the like): what it is made of, by budget item.
   */
  items?: BudgetLine[];
}

export interface MunicipalityBudget {
  ico: string;
  year: number;
  /**
   * Revenue (třída 1–4) by odvětví with an amount, in code order; without
   * the transfers between the municipality's own accounts.
   */
  revenue: BudgetSector[];
  /** Expenditure (třída 5–6) by odvětví, likewise. */
  expenditure: BudgetSector[];
  /** Total revenue after consolidation: the figure Monitor shows. */
  totalRevenue: number;
  /** Total expenditure after consolidation: the figure Monitor shows. */
  totalExpenditure: number;
  /**
   * Transfers between the municipality's own accounts (e.g. 4134 and 5345),
   * consolidated away: left out of the totals and the odvětví.
   */
  consolidated: { revenue: number; expenditure: number };
  /** Revenue - Expenditure */
  balance: number;
}

export interface BudgetService {
  /**
   * Fetch budget data from Monitor Státní Pokladny: downloads the FINM bulk
   * ZIP once, filters by IČO, and sums and names the budget by odvětví.
   */
  fetchBudgetsForIcos(
    icos: string[],
    year: number,
  ): Promise<Map<string, MunicipalityBudget>>;
}
