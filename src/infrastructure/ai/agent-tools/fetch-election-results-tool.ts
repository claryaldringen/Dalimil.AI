import { tool } from "ai";
import { z } from "zod";
import { fetchElectionResults } from "@/application/use-cases/fetch-election-results";
import type { ToolContext } from "./index";

export function createFetchElectionResultsTool(ctx: ToolContext) {
  return tool({
    description:
      "Stáhne výsledky voleb z ČSÚ pro daný rok a obec. Volej po stažení Wikipedie, pokud byly ve sledovaném roce volby.",
    inputSchema: z.object({}),
    execute: async () => {
      try {
        const result = await fetchElectionResults(
          {
            knowledgeItemRepository: ctx.knowledgeItemRepository,
            municipalityRepository: ctx.municipalityRepository,
            municipalitySourceRepository: ctx.municipalitySourceRepository,
            userRepository: ctx.userRepository,
          },
          ctx.municipalityId,
          ctx.year,
        );
        return {
          success: true as const,
          totalCreated: result.totalCreated,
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
