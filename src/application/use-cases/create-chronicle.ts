import type { ChronicleEntry } from "@/domain/entities";
import type { ChronicleEntryRepository } from "@/domain/repositories/chronicle-entry-repository";
import type { ChroniclePreparationRepository } from "@/domain/repositories/chronicle-preparation-repository";
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";

interface CreateChronicleDeps {
  chronicleEntryRepository: ChronicleEntryRepository;
  chroniclePreparationRepository: ChroniclePreparationRepository;
  municipalityRepository: MunicipalityRepository;
}

interface CreateChronicleInput {
  municipalityId: string;
  userId: string;
  year: number;
  title?: string;
}

/** Creates an empty chronicle for a year together with its preparation. */
export async function createChronicle(
  deps: CreateChronicleDeps,
  input: CreateChronicleInput,
): Promise<ChronicleEntry> {
  const municipality = await deps.municipalityRepository.findById(
    input.municipalityId,
  );
  if (!municipality) throw new Error("Obec nenalezena");

  const preparation = await deps.chroniclePreparationRepository.create({
    municipalityId: input.municipalityId,
    year: input.year,
    userId: input.userId,
    sectionCoverage: null,
    chatHistory: null,
    curatedData: null,
    status: "in_progress",
  });

  return deps.chronicleEntryRepository.create({
    municipalityId: input.municipalityId,
    title:
      input.title?.trim() || `Kronika ${municipality.name} – ${input.year}`,
    content: "",
    year: input.year,
    period: null,
    status: "draft",
    generatingStatus: null,
    createdBy: input.userId,
    approvedBy: null,
    preparationId: preparation.id,
  });
}
