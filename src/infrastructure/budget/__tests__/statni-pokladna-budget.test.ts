// @vitest-environment node
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { StatniPokladnaService } from "../statni-pokladna-service";

/**
 * Monitor serving the 2024 FINM extract – cut down to Račice's rows of
 * FINM203 and FINM201, in this order – and its code lists.
 */
function stubMonitor() {
  const fixture = (name: string) =>
    readFileSync(join(__dirname, "fixtures", name));
  const fetch = vi.fn(async (url: string | URL) => {
    const path = new URL(String(url)).pathname;
    if (path === "/data/extrakty/csv/FinM/2024_12_Data_CSUIS_FINM.zip") {
      return new Response(new Uint8Array(fixture("finm-racice-2024.zip")));
    }
    if (path === "/data/xml/polozka.xml") {
      return new Response(new Uint8Array(fixture("polozka.xml")));
    }
    if (path === "/data/xml/paragraf.xml") {
      return new Response(new Uint8Array(fixture("paragraf.xml")));
    }
    return new Response("", { status: 404 });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("StatniPokladnaService – a budget from Monitor's files", () => {
  it("names Račice's 2024 budget by odvětví with the totals Monitor shows", async () => {
    stubMonitor();

    const budgets = await new StatniPokladnaService().fetchBudgetsForIcos(
      ["16981901"],
      2024,
    );

    const budget = budgets.get("16981901");
    expect(budget).toMatchObject({
      ico: "16981901",
      year: 2024,
      approved: {
        revenue: 6170485.09,
        expenditure: 6170485.09,
        beforeConsolidation: { revenue: 6170485.09, expenditure: 6170485.09 },
      },
      adjusted: {
        revenue: 8371632.77,
        expenditure: 8371632.77,
        beforeConsolidation: { revenue: 8371632.77, expenditure: 8371632.77 },
      },
      totalRevenue: 7027595.98,
      totalExpenditure: 7030140.61,
      consolidated: {
        revenue: 683240,
        expenditure: 683240,
        cityDistricts: false,
      },
      ownIncomeTax: {
        amount: 43890,
        expenditureSector: "Ostatní finanční operace",
      },
      balance: -2544.63,
    });
    expect(budget?.expenditure[0]).toEqual({
      code: "2141",
      name: "Vnitřní obchod",
      amount: 1158961.87,
    });
    expect(budget?.revenue[0].items?.[0]).toEqual({
      code: "1111",
      name: "Příjem z daně z příjmů fyzických osob placené plátci",
      amount: 659232.11,
    });
  });

  it("downloads the code lists once for the budgets read after each other", async () => {
    const fetch = stubMonitor();
    const service = new StatniPokladnaService();

    await service.fetchBudgetsForIcos(["16981901"], 2024);
    await service.fetchBudgetsForIcos(["16981901"], 2024);

    const paths = fetch.mock.calls.map(
      ([url]) => new URL(String(url)).pathname,
    );
    expect(paths.filter((p) => p.endsWith("polozka.xml"))).toHaveLength(1);
    expect(paths.filter((p) => p.endsWith("paragraf.xml"))).toHaveLength(1);
    expect(paths.filter((p) => p.endsWith(".zip"))).toHaveLength(2);
  });
});
