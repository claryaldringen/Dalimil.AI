import { conversationTools } from "./conversation-tools";
import type { McpContext, McpToolDef } from "./mcp-context";
import { readingTools } from "./reading-tools";
import { writingTools } from "./writing-tools";

/**
 * Every tool of the Dalimil MCP server for this caller. A call that names a
 * chronicle keeps the caller's binding to it alive (it ends after two hours
 * without a Dalimil tool call) – except close_chronicle, which ends it.
 */
export function buildMcpTools(ctx: McpContext): McpToolDef[] {
  return [
    ...readingTools(ctx),
    ...writingTools(ctx),
    ...conversationTools(ctx),
  ].map((tool) => ({
    ...tool,
    handler: async (args: { chronicleId?: unknown }) => {
      const result = await tool.handler(args);
      if (
        typeof args?.chronicleId === "string" &&
        tool.name !== "close_chronicle"
      ) {
        await ctx.container.externalLinkRepository.touchEntry(
          ctx.tokenId,
          args.chronicleId,
        );
      }
      return result;
    },
  }));
}
