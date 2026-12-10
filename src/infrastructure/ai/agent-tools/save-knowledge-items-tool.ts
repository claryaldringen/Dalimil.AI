import { tool } from "ai";
import { z } from "zod";
import type { ToolContext } from "./index";

/** Categories of a knowledge item; they decide the chronicle chapter. */
export const KNOWLEDGE_CATEGORIES = [
  "zastupitelstvo",
  "urad",
  "hospodareni",
  "finance",
  "podnikani",
  "stavby",
  "infrastruktura",
  "kultura",
  "sport",
  "vzdelavani",
  "socialni",
  "zivotni_prostredi",
  "volby",
  "demographics",
  "population",
  "ostatni",
] as const;

export const saveKnowledgeItemsInputSchema = z.object({
  items: z
    .array(
      z.object({
        title: z.string().describe("Krátký název položky"),
        content: z.string().describe("Podrobný popis / obsah"),
        type: z
          .enum(["event", "fact", "statistic", "document_excerpt"])
          .describe(
            "Typ položky. event = událost, fact = faktický údaj, statistic = číselný údaj, document_excerpt = výňatek z dokumentu",
          ),
        category: z
          .enum(KNOWLEDGE_CATEGORIES)
          .describe(
            "Kategorie určuje sekci kroniky: zastupitelstvo/urad = Obecní záležitosti, hospodareni/finance = Hospodaření, podnikani = Průmysl a obchod, stavby/infrastruktura = Výstavba a doprava, kultura/sport/vzdelavani/socialni/zivotni_prostredi = Veřejný život, volby = Úvod-volby, demographics/population = Pohyb obyvatelstva, ostatni = Různé",
          ),
        date: z.string().optional().describe("Datum ve formátu YYYY-MM-DD"),
        sourceUrl: z
          .string()
          .url()
          .optional()
          .describe(
            "Stránka, ze které fakt pochází, když jsi ho našel na internetu",
          ),
      }),
    )
    .describe("Pole položek k uložení"),
});

export function createSaveKnowledgeItemsTool(ctx: ToolContext) {
  return tool({
    description:
      "Uloží fakta do podkladů kroniky: co řekl uživatel, nebo co jsi našel na internetu (pak vždy se stránkou v sourceUrl).",
    inputSchema: saveKnowledgeItemsInputSchema,
    execute: async ({ items }) => {
      try {
        const itemsToCreate = items.map((item) => ({
          municipalityId: ctx.municipalityId,
          title: item.title.slice(0, 200),
          content: item.content,
          type: item.type as
            | "event"
            | "fact"
            | "statistic"
            | "document_excerpt",
          category: item.category,
          sourceType: item.sourceUrl ? ("web" as const) : ("manual" as const),
          sourceId: null,
          sourceUrl: item.sourceUrl ?? null,
          contentHash: null,
          date: item.date ? new Date(item.date) : null,
          dateEnd: null,
          confidence: 0.8,
          verified: false,
          relevance: 0.8,
          tags: [item.sourceUrl ? "web" : "manual"],
          // Undated facts still count for the chronicle year they were saved for.
          metadata: { year: ctx.year },
          createdBy: ctx.userId,
        }));

        const created =
          await ctx.knowledgeItemRepository.createMany(itemsToCreate);

        return {
          success: true as const,
          created: created.length,
          ids: created.map((item) => item.id),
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
