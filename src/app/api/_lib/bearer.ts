import { getContainer } from "@/container";
import { resolveApiToken } from "@/application/use-cases/api-tokens";

/**
 * Authenticates a request from Claude Code or another MCP client by its
 * personal access token (`Authorization: Bearer dlm_…`).
 */
export async function authenticateBearer(request: Request): Promise<{
  tokenId: string;
  userId: string;
  municipalityId: string | null;
} | null> {
  const header = request.headers.get("authorization")?.trim() ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  if (!match) return null;
  return resolveApiToken(getContainer(), match[1]);
}
