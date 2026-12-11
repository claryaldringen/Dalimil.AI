import type { Municipality } from "@/domain/entities";
import type { BudgetService, MunicipalityBudget } from "@/domain/services";
import { isNotPublished } from "./not-published";
import type { PublicDataEntry } from "./types";

const formatCzk = (n: number) =>
  new Intl.NumberFormat("cs-CZ", { maximumFractionDigits: 0 }).format(n);

function topBudgetLines(rows: { nazev: string; skutecnost: number }[]) {
  return rows
    .filter((r) => r.skutecnost !== 0)
    .sort((a, b) => Math.abs(b.skutecnost) - Math.abs(a.skutecnost))
    .slice(0, 10)
    .map((r) => `  ${r.nazev}: ${formatCzk(r.skutecnost)} Kč`);
}

function budgetEntry(
  ico: string,
  budget: MunicipalityBudget,
  year: number,
): PublicDataEntry {
  return {
    source: "budget",
    title: `Rozpočet obce ${year} – souhrn`,
    content: [
      `Celkové příjmy: ${formatCzk(budget.totalRevenue)} Kč`,
      `Celkové výdaje: ${formatCzk(budget.totalExpenditure)} Kč`,
      `Saldo: ${formatCzk(budget.balance)} Kč`,
      "",
      "Hlavní příjmy:",
      ...topBudgetLines(budget.revenue),
      "",
      "Hlavní výdaje:",
      ...topBudgetLines(budget.expenditure),
    ].join("\n"),
    type: "statistic",
    category: "finance",
    date: new Date(`${year}-12-31`),
    dateEnd: null,
    sourceUrl: `https://monitor.statnipokladna.gov.cz/ucetni-jednotka/${ico}/rozpocet/souhrnny?rad=t&obdobi=${String(year).slice(2)}12`,
    tags: ["rozpocet", "monitor-sp"],
  };
}

function hasBudgetFigures(budget: MunicipalityBudget | undefined) {
  return (
    !!budget && (budget.totalRevenue !== 0 || budget.totalExpenditure !== 0)
  );
}

/**
 * The municipality's budget summary of the year; none when it has no figures
 * or Monitor has no extract for the year (before it is published, or a year
 * before Monitor's extracts).
 */
export async function readBudget(
  deps: { budgetService: BudgetService },
  municipality: Municipality,
  year: number,
): Promise<PublicDataEntry[]> {
  if (!municipality.ico) return [];
  let budgets: Map<string, MunicipalityBudget>;
  try {
    budgets = await deps.budgetService.fetchBudgetsForIcos(
      [municipality.ico],
      year,
    );
  } catch (e) {
    if (isNotPublished(e)) return [];
    throw e;
  }
  const budget = budgets.get(municipality.ico);
  if (!budget || !hasBudgetFigures(budget)) return [];
  return [budgetEntry(municipality.ico, budget, year)];
}
