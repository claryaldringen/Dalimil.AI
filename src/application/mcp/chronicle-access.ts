import type { ChronicleEntry } from "@/domain/entities";
import { requireChronicleAccess } from "@/application/access/require-member";
import type { McpContext } from "./mcp-context";

/** The chronicle, if the user is a member of its municipality. */
export async function loadOwnChronicle(
  ctx: Pick<McpContext, "container" | "userId">,
  chronicleId: string,
): Promise<ChronicleEntry> {
  return requireChronicleAccess(ctx.container, ctx.userId, chronicleId);
}
