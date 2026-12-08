import type { McpContext, McpToolDef } from "./mcp-context";
import { readingTools } from "./reading-tools";
import { writingTools } from "./writing-tools";

/** Every tool of the Dalimil MCP server for this caller. */
export function buildMcpTools(ctx: McpContext): McpToolDef[] {
  return [...readingTools(ctx), ...writingTools(ctx)];
}
