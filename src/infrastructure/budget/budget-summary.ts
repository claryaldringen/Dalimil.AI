import type {
  BudgetLine,
  BudgetSector,
  BudgetTotals,
  MunicipalityBudget,
  PlannedBudget,
} from "@/domain/services/budget-service";
import type { Finm201Row } from "./finm201";
import type { BudgetCodeLists } from "./monitor-code-lists";

/**
 * Paragraf 0000 holds the revenue without an odvětví – taxes, transfers
 * from the state and the region, and the like. Its name in the code list
 * is a technical one ("Pro příjmy (technický záznam)").
 */
export const REVENUE_WITHOUT_SECTOR = {
  code: "0000",
  name: "Daně, dotace a další příjmy bez odvětví",
} as const;

/** Transfers between a statutory city and its districts (consolidated). */
const CITY_DISTRICT_TRANSFERS = new Set(["4137", "4251", "5347", "6363"]);

/**
 * The income tax a municipality pays to itself: revenue item 1122 and the
 * same amount as expenditure item 5365 (tax paid to regions, municipalities
 * and state funds).
 */
const OWN_INCOME_TAX = { revenue: "1122", expenditure: "5365" } as const;

/** A sector's items, summed in haléře so that no rounding error adds up. */
interface Sums {
  total: number;
  items: Map<string, number>;
}

/**
 * The municipality's budget of the year as Monitor shows it: revenue and
 * expenditure summed by odvětví (paragraf) and named from Monitor's code
 * lists, the revenue without an odvětví broken down by budget item, and
 * the totals after consolidation – without the transfers within the
 * municipality, left out of the odvětví too; the approved budget and the
 * budget after changes as totals, consolidated alike and as the council
 * approved them (before consolidation).
 */
export function summarizeBudget(
  ico: string,
  year: number,
  rows: readonly Finm201Row[],
  codeLists: BudgetCodeLists,
): MunicipalityBudget {
  const revenue = new Map<string, Sums>();
  const expenditure = new Map<string, Sums>();
  const consolidated = { revenue: 0, expenditure: 0 };
  let cityDistricts = false;
  // The budget only as totals: without the consolidated items like the
  // actual amounts, and with them as the council approved it.
  const approved = plannedSums();
  const adjusted = plannedSums();

  for (const row of rows) {
    const trida = row.polozka.charAt(0);
    const side =
      trida >= "1" && trida <= "4"
        ? "revenue"
        : trida === "5" || trida === "6"
          ? "expenditure"
          : null;
    if (!side) continue;
    const amount = halere(row.amount);
    const isConsolidated = !!codeLists.items.entry(row.polozka, year)
      ?.consolidated;
    approved.beforeConsolidation[side] += halere(row.approved ?? 0);
    adjusted.beforeConsolidation[side] += halere(row.adjusted ?? 0);
    if (isConsolidated) {
      consolidated[side] += amount;
      if (amount !== 0 && CITY_DISTRICT_TRANSFERS.has(row.polozka)) {
        cityDistricts = true;
      }
      continue;
    }
    approved[side] += halere(row.approved ?? 0);
    adjusted[side] += halere(row.adjusted ?? 0);
    const sectors = side === "revenue" ? revenue : expenditure;
    const sums = sectors.get(row.paragraf) ?? { total: 0, items: new Map() };
    sums.total += amount;
    sums.items.set(row.polozka, (sums.items.get(row.polozka) ?? 0) + amount);
    sectors.set(row.paragraf, sums);
  }

  const sectorsOf = (
    sums: Map<string, Sums>,
    side: "revenue" | "expenditure",
  ): BudgetSector[] =>
    [...sums]
      .filter(([, s]) => s.total !== 0)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([code, s]) =>
        side === "revenue" && code === REVENUE_WITHOUT_SECTOR.code
          ? {
              ...REVENUE_WITHOUT_SECTOR,
              amount: czk(s.total),
              items: itemsOf(s.items),
            }
          : { code, name: sectorName(code), amount: czk(s.total) },
      );
  const itemsOf = (items: Map<string, number>): BudgetLine[] =>
    [...items]
      .filter(([, amount]) => amount !== 0)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([code, amount]) => ({
        code,
        name: codeLists.items.entry(code, year)?.name ?? `Položka ${code}`,
        amount: czk(amount),
      }));
  const sectorName = (code: string) =>
    codeLists.sectors.entry(code, year)?.name ?? `Paragraf ${code}`;
  const total = (sums: Map<string, Sums>) =>
    [...sums.values()].reduce((sum, s) => sum + s.total, 0);

  const ofItem = (sums: Map<string, Sums>, item: string) =>
    [...sums]
      .map(([code, s]) => ({ code, amount: s.items.get(item) ?? 0 }))
      .filter((s) => s.amount > 0)
      .sort((a, b) => b.amount - a.amount);
  const taxPaid = ofItem(expenditure, OWN_INCOME_TAX.expenditure);
  const ownTax = Math.min(
    ofItem(revenue, OWN_INCOME_TAX.revenue).reduce((s, r) => s + r.amount, 0),
    taxPaid.reduce((s, r) => s + r.amount, 0),
  );

  const totalRevenue = total(revenue);
  const totalExpenditure = total(expenditure);
  return {
    ico,
    year,
    revenue: sectorsOf(revenue, "revenue"),
    expenditure: sectorsOf(expenditure, "expenditure"),
    // The file gives a budgeted amount on every row or on none.
    approved: rows.every((r) => r.approved !== undefined)
      ? plannedInCzk(approved)
      : null,
    adjusted: rows.every((r) => r.adjusted !== undefined)
      ? plannedInCzk(adjusted)
      : null,
    totalRevenue: czk(totalRevenue),
    totalExpenditure: czk(totalExpenditure),
    consolidated: { ...totalsInCzk(consolidated), cityDistricts },
    ownIncomeTax:
      ownTax > 0
        ? {
            amount: czk(ownTax),
            expenditureSector: sectorName(taxPaid[0].code),
          }
        : null,
    balance: czk(totalRevenue - totalExpenditure),
  };
}

function halere(czk: number): number {
  return Math.round(czk * 100);
}

function czk(halere: number): number {
  return halere / 100;
}

function totalsInCzk(totals: BudgetTotals): BudgetTotals {
  return { revenue: czk(totals.revenue), expenditure: czk(totals.expenditure) };
}

/** A budget's sums in haléře, after and before consolidation. */
function plannedSums(): PlannedBudget {
  return {
    revenue: 0,
    expenditure: 0,
    beforeConsolidation: { revenue: 0, expenditure: 0 },
  };
}

function plannedInCzk(sums: PlannedBudget): PlannedBudget {
  return {
    ...totalsInCzk(sums),
    beforeConsolidation: totalsInCzk(sums.beforeConsolidation),
  };
}
