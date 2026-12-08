import type { ChronicleEntry } from "@/domain/entities";
import { NotFoundError } from "@/domain/errors";
import type { McpContext } from "./mcp-context";

/** The chronicle, if it belongs to the token's municipality. */
export async function loadOwnChronicle(
  ctx: Pick<McpContext, "container" | "municipalityId">,
  chronicleId: string,
): Promise<ChronicleEntry> {
  const entry =
    await ctx.container.chronicleEntryRepository.findById(chronicleId);
  if (!entry || entry.municipalityId !== ctx.municipalityId) {
    throw new NotFoundError("Chronicle", chronicleId);
  }
  return entry;
}
