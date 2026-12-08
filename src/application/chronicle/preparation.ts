import type { Container } from "@/container";

/** Makes sure the chronicle has a preparation row (used as curator cache). */
export async function ensurePreparation(
  container: Pick<
    Container,
    "chroniclePreparationRepository" | "chronicleEntryRepository"
  >,
  entry: {
    id: string;
    municipalityId: string;
    year: number;
    preparationId?: string | null;
  },
  userId: string,
): Promise<string> {
  if (entry.preparationId) return entry.preparationId;
  const prep = await container.chroniclePreparationRepository.create({
    municipalityId: entry.municipalityId,
    year: entry.year,
    userId,
    sectionCoverage: null,
    chatHistory: null,
    curatedData: null,
    status: "in_progress",
  });
  await container.chronicleEntryRepository.update(entry.id, {
    preparationId: prep.id,
  });
  return prep.id;
}
