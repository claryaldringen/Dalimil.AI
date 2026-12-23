import type { ChronicleEntry } from "@/domain/entities";
import type { ChronicleEntryRepository } from "@/domain/repositories";
import type { CreateEntryInput } from "../validators";

export async function createEntry(
  repo: ChronicleEntryRepository,
  input: CreateEntryInput & { municipalityId: string; createdBy: string },
): Promise<ChronicleEntry> {
  const entry = await repo.create({
    municipalityId: input.municipalityId,
    title: input.title,
    content: input.content ?? null,
    year: input.year,
    period: input.period ?? null,
    status: "draft",
    createdBy: input.createdBy,
    approvedBy: null,
    generatingStatus: null,
    grandfathered: false,
  });

  if (input.sourceEventIds?.length) {
    await repo.linkSourceEvents(entry.id, input.sourceEventIds);
  }

  return entry;
}
