import { tool } from "ai";
import { z } from "zod";
import {
  resolveSections,
  mapItemsToSections,
} from "@/infrastructure/ai/prompts/chronicle-draft";
import type { ToolContext } from "./index";

export function createAnalyzeCrawledDataTool(ctx: ToolContext) {
  return tool({
    description:
      "Analyzuje dostupná data a vrátí pokrytí jednotlivých sekcí kroniky. Volej po stažení všech externích zdrojů.",
    inputSchema: z.object({}),
    execute: async () => {
      try {
        // Load all items for the municipality
        const allItems = await ctx.knowledgeItemRepository.findByMunicipality(
          ctx.municipalityId,
        );

        // Filter by year (±2 window as done elsewhere in the codebase)
        const items = allItems.filter((i) => {
          if (!i.date) return true;
          const y = i.date.getFullYear();
          return Math.abs(y - ctx.year) <= 2;
        });

        // Get municipality for style reference
        const municipality = await ctx.municipalityRepository.findById(
          ctx.municipalityId,
        );
        const styleReference = municipality?.chronicleStyleText ?? undefined;

        // Resolve sections and map items
        const sections = resolveSections(styleReference);
        const sectionMap = mapItemsToSections(items, sections);

        // Build coverage data
        const coverageSections = sections.map((s) => {
          const sectionItems = sectionMap.get(s.id) ?? [];
          const itemCount = sectionItems.length;
          let status: "complete" | "partial" | "empty";
          if (itemCount > 3) status = "complete";
          else if (itemCount >= 1) status = "partial";
          else status = "empty";
          return { id: s.id, name: s.name, status, itemCount };
        });

        // Update preparation's sectionCoverage
        await ctx.chroniclePreparationRepository.update(ctx.preparationId, {
          sectionCoverage: { sections: coverageSections },
        });

        return {
          success: true as const,
          sections: coverageSections,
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
