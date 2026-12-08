import { NextResponse } from "next/server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { getContainer } from "@/container";
import { NotFoundError } from "@/domain/errors";
import { buildMcpTools } from "@/application/mcp/tools";
import {
  NO_MUNICIPALITY,
  type McpContext,
  type McpToolDef,
} from "@/application/mcp/mcp-context";
import { buildMcpInstructions } from "@/infrastructure/ai/prompts/chronicle-workflow";
import { authenticateBearer } from "../_lib/bearer";

/**
 * MCP server for Claude Code and other MCP clients (personal access token).
 * Stateless: every request gets a fresh server, nothing is kept between
 * requests.
 */

export const maxDuration = 3600;

type ToolResult = {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
};

const textResult = (text: string, isError = false): ToolResult => ({
  content: [{ type: "text", text }],
  ...(isError && { isError: true }),
});

async function runTool(tool: McpToolDef, args: unknown): Promise<ToolResult> {
  try {
    return textResult(JSON.stringify(await tool.handler(args)));
  } catch (e) {
    if (e instanceof NotFoundError) {
      return textResult("Kronika nenalezena.", true);
    }
    console.error(`[mcp] ${tool.name} failed`, e);
    return textResult("Něco se pokazilo. Zkuste to prosím znovu.", true);
  }
}

/**
 * Newer clients (Claude Code) first send `server/discover` in a protocol
 * version the SDK does not know; it answers 400 with no request id, so the
 * client waits for its probe to time out before connecting the old way.
 * Answering "method not found" to that request makes it fall back at once.
 */
async function versionProbeAnswer(request: Request): Promise<Response | null> {
  let message: unknown;
  try {
    message = await request.clone().json();
  } catch {
    return null;
  }
  if (
    !message ||
    typeof message !== "object" ||
    Array.isArray(message) ||
    (message as { method?: unknown }).method !== "server/discover" ||
    !("id" in message)
  ) {
    return null;
  }
  return NextResponse.json({
    jsonrpc: "2.0",
    id: (message as { id: unknown }).id,
    error: { code: -32601, message: "Method not found" },
  });
}

async function handle(request: Request): Promise<Response> {
  const auth = await authenticateBearer(request);
  if (!auth) {
    return NextResponse.json(
      { error: "Neplatný token." },
      { status: 401, headers: { "WWW-Authenticate": "Bearer" } },
    );
  }
  const probeAnswer = await versionProbeAnswer(request);
  if (probeAnswer) return probeAnswer;

  const client: McpContext["client"] =
    request.headers.get("x-dalimil-client") === "claude-code-plugin"
      ? "claude-code-plugin"
      : "generic";
  const container = getContainer();
  const hasMunicipality =
    (
      await container.municipalityMemberRepository.findMunicipalityIds(
        auth.userId,
      )
    ).length > 0;
  const tools = buildMcpTools({
    container,
    tokenId: auth.tokenId,
    userId: auth.userId,
    client,
  });

  const server = new McpServer(
    { name: "dalimil", version: "1.0.0" },
    {
      instructions: buildMcpInstructions({
        recordExchange: client === "generic",
      }),
    },
  );
  for (const tool of tools) {
    server.registerTool(
      tool.name,
      { description: tool.description, inputSchema: tool.inputSchema },
      async (args: unknown) =>
        hasMunicipality || tool.name === "list_chronicles"
          ? runTool(tool, args)
          : textResult(NO_MUNICIPALITY, true),
    );
  }

  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  return transport.handleRequest(request);
}

/**
 * The server is stateless: no event stream to hold open (every Claude Code
 * session with the plugin would keep one) and no session to end.
 */
async function methodNotAllowed(): Promise<Response> {
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      error: { code: -32000, message: "Method not allowed." },
      id: null,
    }),
    {
      status: 405,
      headers: { Allow: "POST", "Content-Type": "application/json" },
    },
  );
}

export const POST = handle;
export const GET = methodNotAllowed;
export const DELETE = methodNotAllowed;
