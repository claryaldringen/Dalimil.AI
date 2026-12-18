// @vitest-environment node
import { describe, it, expect, beforeAll } from "vitest";
import { createReadStream, readFileSync } from "node:fs";
import { join } from "node:path";
import type { MunicipalityBudget } from "@/domain/services/budget-service";
import { REVENUE_WITHOUT_SECTOR, summarizeBudget } from "../budget-summary";
import { readFinm201Rows, type Finm201Row } from "../finm201";
import { parseCodeList, type BudgetCodeLists } from "../monitor-code-lists";

const fixture = (name: string) => join(__dirname, "fixtures", name);
const codeLists: BudgetCodeLists = {
  items: parseCodeList(
    readFileSync(fixture("polozka.xml"), "utf-8"),
    "polozka",
  ),
  sectors: parseCodeList(
    readFileSync(fixture("paragraf.xml"), "utf-8"),
    "paragraf",
  ),
};

describe("summarizeBudget – Račice 2024, as Monitor shows it", () => {
  let budget: MunicipalityBudget;
  beforeAll(async () => {
    const rows = await readFinm201Rows(
      createReadStream(fixture("finm201-racice-2024.csv")),
      ["16981901"],
    );
    budget = summarizeBudget(
      "16981901",
      2024,
      rows.get("16981901") ?? [],
      codeLists,
    );
  });

  it("gives the totals after consolidation, as Monitor shows them", () => {
    // Monitor: příjmy 7 027 595,98 Kč, výdaje 7 030 140,61 Kč (FINM203
    // rows 4200 and 4430); before consolidation 7 710 835,98 and
    // 7 713 380,61 Kč.
    expect(budget.totalRevenue).toBe(7027595.98);
    expect(budget.totalExpenditure).toBe(7030140.61);
    expect(budget.balance).toBe(-2544.63);
    expect(budget.consolidated).toEqual({
      revenue: 683240,
      expenditure: 683240,
      cityDistricts: false,
    });
  });

  it("gives the approved and the adjusted budget after consolidation", () => {
    // FINM203 rows 4200 and 4430: approved 6 170 485,09 Kč both ways,
    // after changes 8 371 632,77 Kč both ways. Račice budgeted no
    // transfers within the municipality: the same before consolidation.
    expect(budget.approved).toEqual({
      revenue: 6170485.09,
      expenditure: 6170485.09,
      beforeConsolidation: { revenue: 6170485.09, expenditure: 6170485.09 },
    });
    expect(budget.adjusted).toEqual({
      revenue: 8371632.77,
      expenditure: 8371632.77,
      beforeConsolidation: { revenue: 8371632.77, expenditure: 8371632.77 },
    });
  });

  it("sums each odvětví and names it as the code list does", () => {
    expect(budget.expenditure[0]).toEqual({
      code: "2141",
      name: "Vnitřní obchod",
      amount: 1158961.87,
    });
    expect(budget.expenditure).toContainEqual({
      code: "6171",
      name: "Činnost místní správy",
      amount: 1550084.68,
    });
    expect(budget.revenue).toContainEqual({
      code: "3639",
      name: "Komunální služby a územní rozvoj jinde nezařazené",
      amount: 767612,
    });
  });

  it("lists every odvětví with an amount once, in code order", () => {
    const codes = (sectors: { code: string }[]) => sectors.map((s) => s.code);
    expect(codes(budget.revenue)).toEqual([
      "0000",
      "1012",
      "2142",
      "2310",
      "3113",
      "3319",
      "3612",
      "3639",
      "3722",
      "3725",
      "6171",
      "6310",
      "6330",
    ]);
    expect(budget.expenditure).toHaveLength(22);
    expect(budget.expenditure.every((s) => s.amount !== 0)).toBe(true);
  });

  it("leaves transfers within the municipality out of the odvětví", () => {
    // 6330 has 4131 (301 303,03) and 4134 (683 240, consolidated) in
    // revenue, 5341 (137 240) and 5345 (683 240, consolidated) in
    // expenditure.
    expect(budget.revenue.find((s) => s.code === "6330")?.amount).toBe(
      301303.03,
    );
    expect(budget.expenditure.find((s) => s.code === "6330")?.amount).toBe(
      137240,
    );
    const sum = (sectors: { amount: number }[]) =>
      Math.round(sectors.reduce((s, x) => s + x.amount * 100, 0)) / 100;
    expect(sum(budget.revenue)).toBe(budget.totalRevenue);
    expect(sum(budget.expenditure)).toBe(budget.totalExpenditure);
  });

  it("tells what the revenue without an odvětví is made of", () => {
    const noSector = budget.revenue[0];
    expect(noSector).toMatchObject({
      code: REVENUE_WITHOUT_SECTOR.code,
      name: REVENUE_WITHOUT_SECTOR.name,
      amount: 5580110.32,
    });
    expect(noSector.name).not.toMatch(/technický záznam/);
    expect(noSector.items).toContainEqual({
      code: "1211",
      name: "Příjem z daně z přidané hodnoty",
      amount: 1883773.45,
    });
    expect(noSector.items).toContainEqual({
      code: "4116",
      name: "Ostatní neinvestiční přijaté transfery ze státního rozpočtu",
      amount: 396353.21,
    });
    // 1344 and 1349 had nothing in 2024.
    expect(noSector.items?.map((i) => i.code)).not.toContain("1344");
    expect(noSector.items).toHaveLength(22);
    expect(budget.revenue.slice(1).every((s) => s.items === undefined)).toBe(
      true,
    );
  });
});

describe("summarizeBudget", () => {
  const row = (
    paragraf: string,
    polozka: string,
    amount: number,
    budgeted: { approved?: number; adjusted?: number } = {},
  ): Finm201Row => ({
    paragraf,
    polozka,
    approved: budgeted.approved ?? 0,
    adjusted: budgeted.adjusted ?? 0,
    amount,
  });

  it("calls only revenue at paragraf 0000 revenue without an odvětví", () => {
    const budget = summarizeBudget(
      "1",
      2024,
      [row("0000", "1211", 10), row("0000", "5169", 3)],
      codeLists,
    );
    expect(budget.revenue[0]).toMatchObject({
      name: REVENUE_WITHOUT_SECTOR.name,
    });
    expect(budget.expenditure).toEqual([
      { code: "0000", name: "Pro příjmy (technický záznam)", amount: 3 },
    ]);
  });

  it("tells when a statutory city's transfers with its districts were consolidated", () => {
    const city = summarizeBudget(
      "1",
      2024,
      [
        row("6330", "4134", 100),
        row("6330", "5345", 100),
        row("6409", "5347", 250),
        row("6409", "4137", 0),
      ],
      codeLists,
    );
    expect(city.consolidated).toEqual({
      revenue: 100,
      expenditure: 350,
      cityDistricts: true,
    });

    const village = summarizeBudget(
      "1",
      2024,
      [row("6330", "4134", 100), row("6409", "6363", 0)],
      codeLists,
    );
    expect(village.consolidated.cityDistricts).toBe(false);
  });

  it("sums the approved and the adjusted budget without the consolidated items, and with them", () => {
    const budget = summarizeBudget(
      "1",
      2024,
      [
        row("0000", "1211", 0, { approved: 0.1, adjusted: 0.2 }),
        row("6330", "4134", 0, { approved: 500, adjusted: 700 }),
        row("6171", "5169", 0, { approved: 0.2, adjusted: -0.5 }),
        row("6330", "5345", 0, { approved: 500, adjusted: 700 }),
        row("6171", "8115", 0, { approved: 99, adjusted: 99 }),
      ],
      codeLists,
    );
    // Before consolidation as the council approves it: the transfers within
    // the municipality included; financing (třída 8) never.
    expect(budget.approved).toEqual({
      revenue: 0.1,
      expenditure: 0.2,
      beforeConsolidation: { revenue: 500.1, expenditure: 500.2 },
    });
    expect(budget.adjusted).toEqual({
      revenue: 0.2,
      expenditure: -0.5,
      beforeConsolidation: { revenue: 700.2, expenditure: 699.5 },
    });
  });

  it("has no approved or adjusted budget when the file did not give them", () => {
    const budget = summarizeBudget(
      "1",
      2024,
      [
        { paragraf: "0000", polozka: "1211", amount: 10 },
        { paragraf: "6171", polozka: "5169", approved: 4, amount: 3 },
      ],
      codeLists,
    );
    expect(budget.approved).toBeNull();
    expect(budget.adjusted).toBeNull();
    expect(budget.totalRevenue).toBe(10);
  });

  it("sums without rounding errors and keeps a negative amount negative", () => {
    const budget = summarizeBudget(
      "1",
      2024,
      [
        row("6171", "5169", 0.1),
        row("6171", "5169", 0.2),
        row("6171", "5182", -215016.16),
        row("6171", "5021", 300000),
      ],
      codeLists,
    );
    expect(budget.expenditure).toEqual([
      { code: "6171", name: "Činnost místní správy", amount: 84984.14 },
    ]);
  });

  it("names a code the code list does not know by its code", () => {
    const budget = summarizeBudget(
      "1",
      2024,
      [row("9999", "5999", 10), row("0000", "1999", 5)],
      codeLists,
    );
    expect(budget.expenditure).toEqual([
      { code: "9999", name: "Paragraf 9999", amount: 10 },
    ]);
    expect(budget.revenue[0].items).toEqual([
      { code: "1999", name: "Položka 1999", amount: 5 },
    ]);
  });

  it("tells the income tax the municipality pays to itself, and the odvětví that holds it", () => {
    const budget = summarizeBudget(
      "1",
      2023,
      [
        row("0000", "1121", 756003.35),
        row("0000", "1122", 657020),
        row("6399", "5362", 1000),
        row("6399", "5365", 657020),
      ],
      codeLists,
    );
    expect(budget.ownIncomeTax).toEqual({
      amount: 657020,
      expenditureSector: "Ostatní finanční operace",
    });
    // It stays in the totals, as Monitor shows them.
    expect(budget.totalExpenditure).toBe(658020);
  });

  it("has no own income tax when it is booked on one side only", () => {
    const rows = [row("0000", "1121", 10), row("6399", "5365", 5)];
    expect(summarizeBudget("1", 2023, rows, codeLists).ownIncomeTax).toBeNull();
    expect(
      summarizeBudget("1", 2023, [row("0000", "1122", 5)], codeLists)
        .ownIncomeTax,
    ).toBeNull();
  });

  it("leaves out financing (třída 8)", () => {
    const budget = summarizeBudget(
      "1",
      2024,
      [row("6171", "8115", 2544.63)],
      codeLists,
    );
    expect(budget.revenue).toEqual([]);
    expect(budget.expenditure).toEqual([]);
    expect(budget.totalRevenue).toBe(0);
  });
});
