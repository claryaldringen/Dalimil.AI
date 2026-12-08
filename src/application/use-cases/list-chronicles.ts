import type { ChronicleEntry } from "@/domain/entities";
import type {
  ChronicleEntryRepository,
  MunicipalityMemberRepository,
  MunicipalityRepository,
} from "@/domain/repositories";

/** Lightweight chronicle row for the sidebar (no content). */
export type ChronicleListItem = Pick<
  ChronicleEntry,
  "id" | "title" | "year" | "period" | "status" | "generatingStatus"
> & { updatedAt: string; municipalityId: string; municipalityName: string };

/**
 * Chronicles of every municipality the user belongs to, most recently
 * changed first (like recent chats).
 */
export async function listChronicles(
  deps: {
    chronicleEntryRepository: Pick<
      ChronicleEntryRepository,
      "findByMunicipality"
    >;
    municipalityRepository: Pick<MunicipalityRepository, "findByIds">;
    municipalityMemberRepository: Pick<
      MunicipalityMemberRepository,
      "findMunicipalityIds"
    >;
  },
  userId: string,
): Promise<ChronicleListItem[]> {
  const ids =
    await deps.municipalityMemberRepository.findMunicipalityIds(userId);
  if (ids.length === 0) return [];
  const [municipalities, ...entryLists] = await Promise.all([
    deps.municipalityRepository.findByIds(ids),
    ...ids.map((id) => deps.chronicleEntryRepository.findByMunicipality(id)),
  ]);
  const names = new Map(municipalities.map((m) => [m.id, m.name]));
  return entryLists
    .flat()
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
    .map((e) => ({
      id: e.id,
      title: e.title,
      year: e.year,
      period: e.period,
      status: e.status,
      generatingStatus: e.generatingStatus,
      updatedAt: e.updatedAt.toISOString(),
      municipalityId: e.municipalityId,
      municipalityName: names.get(e.municipalityId) ?? "",
    }));
}
