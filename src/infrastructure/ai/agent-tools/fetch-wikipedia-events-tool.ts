import { tool } from "ai";
import { z } from "zod";
import { fetchWikipediaEvents } from "@/application/use-cases/fetch-wikipedia-events";
import type { ToolContext } from "./index";

export function createFetchWikipediaEventsTool(ctx: ToolContext) {
  return tool({
    description:
      "Stáhne světové a národní události z Wikipedie pro daný rok. Volej automaticky na začátku přípravy.",
    inputSchema: z.object({}),
    execute: async () => {
      try {
        const result = await fetchWikipediaEvents(
          {
            municipalitySourceRepository: ctx.municipalitySourceRepository,
            knowledgeItemRepository: ctx.knowledgeItemRepository,
            userRepository: ctx.userRepository,
            municipalityRepository: ctx.municipalityRepository,
          },
          ctx.municipalityId,
          ctx.year,
        );
        return {
          success: true as const,
          totalCreated: result.totalCreated,
          totalSkippedDuplicate: result.totalSkippedDuplicate,
          electionsFetched: result.electionsFetched,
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
