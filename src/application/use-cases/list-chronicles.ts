import type { ChronicleEntry } from "@/domain/entities";
import type { ChronicleEntryRepository } from "@/domain/repositories/chronicle-entry-repository";

/** Lightweight chronicle row for the sidebar (no content). */
export type ChronicleListItem = Pick<
  ChronicleEntry,
  "id" | "title" | "year" | "period" | "status" | "generatingStatus"
> & { updatedAt: string };

/** Chronicles of a municipality, newest year first. */
export async function listChronicles(
  deps: { chronicleEntryRepository: ChronicleEntryRepository },
  municipalityId: string,
): Promise<ChronicleListItem[]> {
  const entries =
    await deps.chronicleEntryRepository.findByMunicipality(municipalityId);
  return entries
    .sort(
      (a, b) =>
        b.year - a.year || b.updatedAt.getTime() - a.updatedAt.getTime(),
    )
    .map((e) => ({
      id: e.id,
      title: e.title,
      year: e.year,
      period: e.period,
      status: e.status,
      generatingStatus: e.generatingStatus,
      updatedAt: e.updatedAt.toISOString(),
    }));
}
