import type { ChronicleEntry } from "@/domain/entities";
import type { ChronicleEntryRepository } from "@/domain/repositories";
import { NotFoundError, ValidationError } from "@/domain/errors";

export async function approveEntry(
  repo: ChronicleEntryRepository,
  entryId: string,
  approvedBy: string,
): Promise<ChronicleEntry> {
  const entry = await repo.findById(entryId);
  if (!entry) {
    throw new NotFoundError("ChronicleEntry", entryId);
  }

  if (entry.status !== "review") {
    throw new ValidationError("Only entries in review can be approved");
  }

  return repo.update(entryId, {
    status: "approved",
    approvedBy,
  });
}
