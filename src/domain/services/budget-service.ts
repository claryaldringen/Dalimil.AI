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

/** Total revenue and expenditure in CZK. */
export interface BudgetTotals {
  revenue: number;
  expenditure: number;
}

/** A budget of the year (approved, or after changes), after consolidation. */
export interface PlannedBudget extends BudgetTotals {
  /**
   * The same before consolidation, with the transfers within the
   * municipality it budgeted: what its council approved.
   */
  beforeConsolidation: BudgetTotals;
}

export interface MunicipalityBudget {
  ico: string;
  year: number;
  /**
   * Revenue (třída 1–4) by odvětví with an amount, in code order; without
   * the transfers within the municipality (`consolidated`).
   */
  revenue: BudgetSector[];
  /** Expenditure (třída 5–6) by odvětví, likewise. */
  expenditure: BudgetSector[];
  /**
   * The budget as approved for the year (schválený rozpočet), after
   * consolidation; null when Monitor's file does not give it.
   */
  approved: PlannedBudget | null;
  /**
   * The budget after the year's changes (rozpočet po změnách), after
   * consolidation; null when Monitor's file does not give it.
   */
  adjusted: PlannedBudget | null;
  /** Total revenue after consolidation: the figure Monitor shows. */
  totalRevenue: number;
  /** Total expenditure after consolidation: the figure Monitor shows. */
  totalExpenditure: number;
  /**
   * Transfers within the municipality – between its own accounts and funds
   * (e.g. 4134 and 5345) or a statutory city and its districts –
   * consolidated away: left out of the totals and the odvětví.
   */
  consolidated: BudgetTotals & {
    /** Whether they include a statutory city's transfers with its districts. */
    cityDistricts: boolean;
  };
  /**
   * The income tax a municipality pays to itself (daň z příjmů právnických
   * osob za obce): booked as revenue (item 1122) and as expenditure (item
   * 5365) alike, though no money leaves it – so its amount stands in both
   * totals and in an odvětví of the expenditure. Null when the year has none.
   */
  ownIncomeTax: {
    amount: number;
    /** The name of the expenditure's odvětví that holds it. */
    expenditureSector: string;
  } | null;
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
