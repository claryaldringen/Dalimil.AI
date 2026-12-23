import { withUsageScope } from "@/lib/usage-scope";
import { conversationTools } from "./conversation-tools";
import type { McpContext, McpToolDef } from "./mcp-context";
import { readingTools } from "./reading-tools";
import { writingTools } from "./writing-tools";

/**
 * Every tool of the Dalimil MCP server for this caller. A call that names a
 * chronicle keeps the caller's binding to it alive (it ends after two hours
 * without a Dalimil tool call) – except close_chronicle, which ends it.
 * A model call a tool makes is the token user's, and the named chronicle's.
 */
export function buildMcpTools(ctx: McpContext): McpToolDef[] {
  return [
    ...readingTools(ctx),
    ...writingTools(ctx),
    ...conversationTools(ctx),
  ].map((tool) => ({
    ...tool,
    handler: async (args: { chronicleId?: unknown }) => {
      const result = await withUsageScope(
        {
          userId: ctx.userId,
          municipalityId: null,
          chronicleEntryId:
            typeof args?.chronicleId === "string" ? args.chronicleId : null,
        },
        () => tool.handler(args),
      );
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
