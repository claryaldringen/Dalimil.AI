import { tool } from "ai";
import { z } from "zod";
import type { ToolContext } from "./index";

export function createExtractFromUrlTool(ctx: ToolContext) {
  return tool({
    description:
      "Stáhne obsah z dané URL, extrahuje text a uloží jako knowledge items. Použij pro doplnění dat z konkrétní webové stránky.",
    inputSchema: z.object({
      url: z.string().url().describe("URL stránky ke stažení a zpracování"),
    }),
    execute: async ({ url }) => {
      try {
        // Fetch page HTML
        const pageResult = await ctx.crawlerService.fetchPage(url, url);
        if (!pageResult) {
          return {
            success: false as const,
            error: "Nepodařilo se stáhnout stránku",
          };
        }

        // Extract items from HTML
        const extractedItems = ctx.contentExtractorService.extractItems(
          pageResult.html,
          url,
        );

        if (extractedItems.length === 0) {
          return {
            success: false as const,
            error: "Ze stránky se nepodařilo extrahovat žádné položky",
          };
        }

        // Save extracted items as knowledge items
        const itemsToCreate = extractedItems.map((item) => ({
          municipalityId: ctx.municipalityId,
          title: item.title.slice(0, 200),
          content: item.description,
          type: "event" as const,
          category: item.type,
          sourceType: "external" as const,
          sourceId: null,
          sourceUrl: item.sourceUrl,
          contentHash: ctx.crawlerService.computeHash(
            item.title + (item.description ?? ""),
          ),
          date: item.date,
          dateEnd: null,
          confidence: 0.7,
          verified: false,
          relevance: 0.7,
          tags: ["web-extract"],
          metadata: { extractedFrom: url },
          createdBy: ctx.userId,
        }));

        const created =
          await ctx.knowledgeItemRepository.createMany(itemsToCreate);

        return {
          success: true as const,
          title: pageResult.title ?? url,
          itemsCreated: created.length,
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
