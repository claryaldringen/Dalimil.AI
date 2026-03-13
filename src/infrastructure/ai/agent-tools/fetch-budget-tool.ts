import { tool } from "ai";
import { z } from "zod";
import type { ToolContext } from "./index";

export function createFetchBudgetTool(ctx: ToolContext) {
  return tool({
    description:
      "Stáhne rozpočtová data obce z Monitoru Státní Pokladny (příjmy, výdaje, saldo). Volej automaticky na začátku přípravy.",
    inputSchema: z.object({}),
    execute: async () => {
      try {
        // Get municipality IČO
        const municipality = await ctx.municipalityRepository.findById(
          ctx.municipalityId,
        );
        if (!municipality?.ico) {
          return {
            success: false as const,
            error: "Obec nemá nastavené IČO — rozpočtová data nelze stáhnout.",
          };
        }

        const budget = await ctx.budgetService.fetchMunicipalityBudget(
          municipality.ico,
          ctx.year,
        );

        // Format amounts for display
        const fmt = (n: number) =>
          new Intl.NumberFormat("cs-CZ", {
            style: "currency",
            currency: "CZK",
            maximumFractionDigits: 0,
          }).format(n);

        // Build summary content for knowledge items
        const summaryLines = [
          `Rozpočet obce za rok ${ctx.year}`,
          `Celkové příjmy: ${fmt(budget.totalRevenue)}`,
          `Celkové výdaje: ${fmt(budget.totalExpenditure)}`,
          `Saldo: ${fmt(budget.balance)}`,
          "",
          "Hlavní příjmové položky:",
          ...budget.revenue
            .filter((r) => r.skutecnost !== 0)
            .sort((a, b) => Math.abs(b.skutecnost) - Math.abs(a.skutecnost))
            .slice(0, 15)
            .map((r) => `  ${r.polozka} ${r.nazev}: ${fmt(r.skutecnost)}`),
          "",
          "Hlavní výdajové položky:",
          ...budget.expenditure
            .filter((r) => r.skutecnost !== 0)
            .sort((a, b) => Math.abs(b.skutecnost) - Math.abs(a.skutecnost))
            .slice(0, 15)
            .map((r) => `  ${r.polozka} ${r.nazev}: ${fmt(r.skutecnost)}`),
        ];

        // Save as knowledge items
        const users = await ctx.userRepository.findByMunicipality(
          ctx.municipalityId,
        );
        const createdBy = users[0]?.id ?? ctx.userId;

        const items = [
          {
            municipalityId: ctx.municipalityId,
            title: `Rozpočet obce ${ctx.year} — souhrn`,
            content: summaryLines.join("\n"),
            type: "statistic" as const,
            category: "finance",
            sourceType: "api" as const,
            sourceId: null,
            sourceUrl: `https://monitor.statnipokladna.gov.cz/ucetni-jednotka/${municipality.ico}/rozpocet/souhrnny?rad=t&obdobi=${String(ctx.year).slice(2)}12`,
            contentHash: null,
            date: new Date(`${ctx.year}-12-31`),
            dateEnd: null,
            confidence: 1.0,
            verified: true,
            relevance: 0.9,
            tags: ["rozpocet", "monitor-sp"],
            metadata: {
              totalRevenue: budget.totalRevenue,
              totalExpenditure: budget.totalExpenditure,
              balance: budget.balance,
            },
            createdBy,
          },
          {
            municipalityId: ctx.municipalityId,
            title: `Příjmy obce ${ctx.year} — detail`,
            content: budget.revenue
              .filter((r) => r.skutecnost !== 0)
              .sort((a, b) => Math.abs(b.skutecnost) - Math.abs(a.skutecnost))
              .map(
                (r) =>
                  `${r.polozka} ${r.nazev}: schváleno ${fmt(r.schvaleny)}, upraveno ${fmt(r.upraveny)}, skutečnost ${fmt(r.skutecnost)}`,
              )
              .join("\n"),
            type: "statistic" as const,
            category: "finance",
            sourceType: "api" as const,
            sourceId: null,
            sourceUrl: null,
            contentHash: null,
            date: new Date(`${ctx.year}-12-31`),
            dateEnd: null,
            confidence: 1.0,
            verified: true,
            relevance: 0.8,
            tags: ["rozpocet", "prijmy", "monitor-sp"],
            metadata: {},
            createdBy,
          },
          {
            municipalityId: ctx.municipalityId,
            title: `Výdaje obce ${ctx.year} — detail`,
            content: budget.expenditure
              .filter((r) => r.skutecnost !== 0)
              .sort((a, b) => Math.abs(b.skutecnost) - Math.abs(a.skutecnost))
              .map(
                (r) =>
                  `${r.polozka} ${r.nazev}: schváleno ${fmt(r.schvaleny)}, upraveno ${fmt(r.upraveny)}, skutečnost ${fmt(r.skutecnost)}`,
              )
              .join("\n"),
            type: "statistic" as const,
            category: "finance",
            sourceType: "api" as const,
            sourceId: null,
            sourceUrl: null,
            contentHash: null,
            date: new Date(`${ctx.year}-12-31`),
            dateEnd: null,
            confidence: 1.0,
            verified: true,
            relevance: 0.8,
            tags: ["rozpocet", "vydaje", "monitor-sp"],
            metadata: {},
            createdBy,
          },
        ];

        const created = await ctx.knowledgeItemRepository.createMany(items);

        return {
          success: true as const,
          created: created.length,
          totalRevenue: budget.totalRevenue,
          totalExpenditure: budget.totalExpenditure,
          balance: budget.balance,
          revenueItems: budget.revenue.length,
          expenditureItems: budget.expenditure.length,
        };
      } catch (error) {
        return {
          success: false as const,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
  });
}
