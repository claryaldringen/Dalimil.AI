import { tool } from "ai";
import { z } from "zod";
import type { ToolContext } from "./index";

export function createSaveKnowledgeItemsTool(ctx: ToolContext) {
  return tool({
    description:
      "Uloží uživatelem zadaná data jako knowledge items. Použij, když uživatel poskytne informace ke zpracování.",
    inputSchema: z.object({
      items: z
        .array(
          z.object({
            title: z.string().describe("Krátký název položky"),
            content: z.string().describe("Podrobný popis / obsah"),
            type: z
              .enum(["event", "fact", "statistic", "document_excerpt"])
              .optional()
              .describe("Typ položky (výchozí: event)"),
            category: z
              .string()
              .optional()
              .describe("Kategorie (např. kultura, sport, obec)"),
            date: z.string().optional().describe("Datum ve formátu YYYY-MM-DD"),
          }),
        )
        .describe("Pole položek k uložení"),
    }),
    execute: async ({ items }) => {
      try {
        const itemsToCreate = items.map((item) => ({
          municipalityId: ctx.municipalityId,
          title: item.title.slice(0, 200),
          content: item.content,
          type: (item.type ?? "event") as
            | "event"
            | "fact"
            | "statistic"
            | "document_excerpt",
          category: item.category ?? null,
          sourceType: "manual" as const,
          sourceId: null,
          sourceUrl: null,
          contentHash: null,
          date: item.date ? new Date(item.date) : null,
          dateEnd: null,
          confidence: 0.8,
          verified: false,
          relevance: 0.8,
          tags: ["manual"],
          metadata: {},
          createdBy: ctx.userId,
        }));

        const created =
          await ctx.knowledgeItemRepository.createMany(itemsToCreate);

        return {
          success: true as const,
          created: created.length,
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
