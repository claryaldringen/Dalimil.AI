import { tool } from "ai";
import { z } from "zod";
import { readLinkedPage } from "@/application/chronicle/read-linked-page";
import type { ToolContext } from "./index";

export function createExtractFromUrlTool(ctx: ToolContext) {
  return tool({
    description:
      "Reads a web page or document the user gave you as a link, the way an attached file is read, and saves what it says about the municipality into the materials; returns what it saved. Only for links from the user – a page you found yourself read with webFetch and save what the chronicle should use with saveFacts.",
    inputSchema: z.object({
      url: z.string().url().describe("The link the user gave."),
    }),
    execute: async ({ url }) => {
      try {
        const result = await readLinkedPage(ctx, {
          municipalityId: ctx.municipalityId,
          userId: ctx.userId,
          url,
          year: ctx.year,
        });
        if (!result.ok) {
          return { success: false as const, error: result.error };
        }
        return {
          success: true as const,
          title: result.title,
          itemsCreated: result.saved,
          items: result.items,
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
