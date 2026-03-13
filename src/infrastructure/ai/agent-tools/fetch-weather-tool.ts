import { tool } from "ai";
import { z } from "zod";
import { fetchWeather } from "@/application/use-cases/fetch-weather";
import type { ToolContext } from "./index";

export function createFetchWeatherTool(ctx: ToolContext) {
  return tool({
    description:
      "Stáhne měsíční meteorologická data z ČHMÚ pro daný rok. Volej automaticky na začátku přípravy.",
    inputSchema: z.object({}),
    execute: async () => {
      try {
        const result = await fetchWeather(
          {
            municipalityRepository: ctx.municipalityRepository,
            municipalitySourceRepository: ctx.municipalitySourceRepository,
            knowledgeItemRepository: ctx.knowledgeItemRepository,
            userRepository: ctx.userRepository,
            chmuService: ctx.chmuService,
          },
          ctx.municipalityId,
          ctx.year,
        );
        return {
          success: true as const,
          created: result.created,
          skipped: result.skipped,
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
