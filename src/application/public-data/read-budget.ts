import type { Municipality } from "@/domain/entities";
import type {
  BudgetLine,
  BudgetSector,
  BudgetService,
  BudgetTotals,
  PlannedBudget,
  MunicipalityBudget,
} from "@/domain/services";
import { MATERIAL_ITEM_MAX_CHARS } from "../chronicle/materials";
import { isNotPublished } from "./not-published";
import type { PublicDataEntry } from "./types";

/**
 * Lines of a list at most: every odvětví of a village, a city's largest
 * ones and the rest summed.
 */
const MAX_LINES = 30;
/** A list is cut to no fewer lines to fit the writer's entry. */
const MIN_LINES = 5;

type ListLimits = { revenue: number; items: number; expenditure: number };

/** An amount as Czech writes it, haléře included: "4 713 780,70 Kč". */
function formatCzk(amount: number): string {
  const halere = Math.round(amount * 100);
  const abs = Math.abs(halere);
  const whole = String(Math.floor(abs / 100)).replace(
    /\B(?=(\d{3})+(?!\d))/g,
    " ",
  );
  const fraction = String(abs % 100).padStart(2, "0");
  return `${halere < 0 ? "-" : ""}${whole},${fraction} Kč`;
}

function sumOf(lines: readonly BudgetLine[]): number {
  return lines.reduce((s, l) => s + Math.round(l.amount * 100), 0) / 100;
}

/**
 * The lines, at most `limit` of them: when there are more, the largest
 * `limit - 1` in their order and the rest summed as `rest(count)`.
 */
function shortened<T extends BudgetLine>(
  lines: readonly T[],
  limit: number,
  rest: (count: number) => string,
): BudgetLine[] {
  if (lines.length <= limit) return [...lines];
  const largest = new Set(
    [...lines]
      .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
      .slice(0, limit - 1),
  );
  const others = lines.filter((l) => !largest.has(l));
  return [
    ...lines.filter((l) => largest.has(l)),
    { code: "", name: rest(others.length), amount: sumOf(others) },
  ];
}

function sectorLines(
  sectors: readonly BudgetSector[],
  limit: number,
  itemsLimit: number,
): string[] {
  return shortened(sectors, limit, (n) => `Ostatní odvětví (${n})`).flatMap(
    (sector: BudgetSector) => {
      const line = `  ${sector.name}: ${formatCzk(sector.amount)}`;
      if (!sector.items?.length) return [line];
      return [
        `${line}, z toho:`,
        ...shortened(
          sector.items,
          itemsLimit,
          (n) => `Ostatní položky (${n})`,
        ).map((item) => `    ${item.name}: ${formatCzk(item.amount)}`),
      ];
    },
  );
}

function consolidationNote({
  revenue,
  expenditure,
  cityDistricts,
}: MunicipalityBudget["consolidated"]): string[] {
  if (revenue === 0 && expenditure === 0) return [];
  const transfers = cityDistricts
    ? "mezi jejími účty a fondy a mezi městem a jeho městskými obvody"
    : "mezi jejími účty a fondy";
  const amounts =
    revenue === expenditure
      ? `${formatCzk(revenue)} v příjmech i ve výdajích`
      : `${formatCzk(revenue)} v příjmech, ${formatCzk(expenditure)} ve výdajích`;
  return [
    `Všechny částky jsou po konsolidaci, jak je uvádí Monitor: bez převodů uvnitř obce ${transfers} – ve skutečnosti ${amounts}.`,
  ];
}

/**
 * The tax a municipality pays to itself is no money earned or spent: said
 * so, or a writer names it among the largest revenues and expenditures.
 */
function ownIncomeTaxNote(tax: MunicipalityBudget["ownIncomeTax"]): string[] {
  if (!tax) return [];
  return [
    `Daň z příjmů právnických osob, kterou obec platí sama sobě: ${formatCzk(tax.amount)}. Je v příjmech (mezi daněmi) i ve výdajích (v odvětví „${tax.expenditureSector}“), ale obec ji nikomu nezaplatila ani nedostala – je to jen účetní zápis. Nepiš ji jako příjem ani jako výdaj obce a mezi největší položky ji nepočítej. Celkové příjmy a výdaje roku uváděj dál tak, jak jsou výše: je v obou, saldo nemění.`,
  ];
}

const sameTotals = (a: BudgetTotals, b: BudgetTotals) =>
  Math.round(a.revenue * 100) === Math.round(b.revenue * 100) &&
  Math.round(a.expenditure * 100) === Math.round(b.expenditure * 100);

/**
 * A budget's revenue and expenditure and what kind of budget that is
 * (vyrovnaný, přebytkový, schodkový) – and, when the municipality budgeted
 * transfers within it, the figures before consolidation, as its council
 * approved them; none when Monitor has no figures.
 */
function budgetLine(label: string, budget: PlannedBudget | null) {
  if (!budget) return [];
  const { revenue, expenditure, beforeConsolidation: before } = budget;
  const none = { revenue: 0, expenditure: 0 };
  if (sameTotals(budget, none) && sameTotals(before, none)) return [];
  const balance = Math.round(revenue * 100) - Math.round(expenditure * 100);
  const kind =
    balance === 0 ? "vyrovnaný" : balance > 0 ? "přebytkový" : "schodkový";
  const unconsolidated = sameTotals(budget, before)
    ? ""
    : `, před konsolidací příjmy ${formatCzk(before.revenue)}, výdaje ${formatCzk(before.expenditure)}`;
  return [
    `${label}: příjmy ${formatCzk(revenue)}, výdaje ${formatCzk(expenditure)} (${kind})${unconsolidated}`,
  ];
}

const isDeficit = (budget: PlannedBudget | null) =>
  !!budget &&
  Math.round(budget.revenue * 100) < Math.round(budget.expenditure * 100);

/**
 * A municipality covers a planned deficit from its savings or a loan and
 * then calls the budget balanced: said so, or the writer puts the council's
 * "vyrovnaný" next to Monitor's "schodkový" and explains the difference.
 */
function deficitNote(budget: MunicipalityBudget): string[] {
  if (!isDeficit(budget.approved) && !isDeficit(budget.adjusted)) return [];
  return [
    "Schodek rozpočtu kryje obec financováním (úspory z minulých let, úvěr) a rozpočet, který takto vyjde, sama často nazývá vyrovnaným. Není to rozpor a čtenáři se nevysvětluje: napiš příjmy a výdaje a nejvýš jednou větou, čím obec rozdíl kryla – jen když to výslovně říká její vlastní zdroj (zápis zastupitelstva, závěrečný účet); z toho, že obec má úvěr nebo úspory, to neodvozuj – slova „vyrovnaný“ a „schodkový“ o témž rozpočtu vedle sebe nepiš.",
  ];
}

function budgetText(
  budget: MunicipalityBudget,
  year: number,
  limits: ListLimits,
): string {
  const list = (heading: string, lines: string[]) =>
    lines.length > 0 ? ["", heading, ...lines] : [];
  return [
    `Rozpočet obce na rok ${year} podle Monitoru státní pokladny (výkaz FIN 2-12 M k 31. 12. ${year}).`,
    ...budgetLine("Schválený rozpočet", budget.approved),
    ...budgetLine("Rozpočet po změnách", budget.adjusted),
    ...deficitNote(budget),
    `Skutečnost za celý rok ${year}:`,
    `Celkové příjmy: ${formatCzk(budget.totalRevenue)}`,
    `Celkové výdaje: ${formatCzk(budget.totalExpenditure)}`,
    `Saldo: ${formatCzk(budget.balance)}`,
    ...consolidationNote(budget.consolidated),
    ...ownIncomeTaxNote(budget.ownIncomeTax),
    ...list(
      "Příjmy podle odvětví (skutečnost):",
      sectorLines(budget.revenue, limits.revenue, limits.items),
    ),
    ...list(
      "Výdaje podle odvětví (skutečnost):",
      sectorLines(budget.expenditure, limits.expenditure, limits.items),
    ),
  ].join("\n");
}

/**
 * The budget's text, within what the writer gets of one entry: while it is
 * longer, the list showing the most lines gives one up to its "ostatní".
 */
function budgetContent(budget: MunicipalityBudget, year: number): string {
  const counts: ListLimits = {
    revenue: budget.revenue.length,
    items: budget.revenue.find((s) => s.items)?.items?.length ?? 0,
    expenditure: budget.expenditure.length,
  };
  const limits: ListLimits = {
    revenue: MAX_LINES,
    items: MAX_LINES,
    expenditure: MAX_LINES,
  };
  const shown = (list: keyof ListLimits) =>
    Math.min(limits[list], counts[list]);
  for (;;) {
    const content = budgetText(budget, year, limits);
    if (content.length <= MATERIAL_ITEM_MAX_CHARS) return content;
    const longest = (["revenue", "items", "expenditure"] as const).reduce(
      (a, b) => (shown(b) > shown(a) ? b : a),
    );
    if (shown(longest) <= MIN_LINES) return content;
    limits[longest] = shown(longest) - 1;
  }
}

function budgetEntry(
  ico: string,
  budget: MunicipalityBudget,
  year: number,
): PublicDataEntry {
  return {
    source: "budget",
    title: `Rozpočet obce ${year} – souhrn`,
    content: budgetContent(budget, year),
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
 * The municipality's budget summary of the year – revenue and expenditure
 * by odvětví with their names, the totals as Monitor shows them – none
 * when it has no figures or Monitor has no extract for the year (before it
 * is published, or a year before Monitor's extracts).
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
