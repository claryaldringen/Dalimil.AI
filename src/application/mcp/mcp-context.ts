import type { z } from "zod";
import type { Container } from "@/container";

/** Who is calling the Dalimil MCP server. */
export interface McpContext {
  container: Container;
  tokenId: string;
  userId: string;
  /** The Claude Code plugin pushes the conversation through hooks. */
  client: "claude-code-plugin" | "generic";
}

/** What a user without any municipality gets from the tools. */
export const NO_MUNICIPALITY = "Nejdřív v aplikaci založte kroniku.";

/** A tool of the MCP server; the route registers it with the SDK. */
export interface McpToolDef {
  name: string;
  description: string;
  inputSchema: z.ZodRawShape;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handler: (args: any) => Promise<unknown>;
}
