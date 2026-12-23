import type { ChronicleEntry } from "@/domain/entities";
import type { ChronicleEntryRepository } from "@/domain/repositories/chronicle-entry-repository";
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";

interface CreateChronicleDeps {
  chronicleEntryRepository: ChronicleEntryRepository;
  municipalityRepository: MunicipalityRepository;
}

interface CreateChronicleInput {
  municipalityId: string;
  userId: string;
  year: number;
  title?: string;
}

/** Creates an empty chronicle for a year. */
export async function createChronicle(
  deps: CreateChronicleDeps,
  input: CreateChronicleInput,
): Promise<ChronicleEntry> {
  const municipality = await deps.municipalityRepository.findById(
    input.municipalityId,
  );
  if (!municipality) throw new Error("Obec nenalezena");

  return deps.chronicleEntryRepository.create({
    municipalityId: input.municipalityId,
    title:
      input.title?.trim() || `Kronika ${municipality.name} – ${input.year}`,
    content: "",
    year: input.year,
    period: null,
    status: "draft",
    generatingStatus: null,
    grandfathered: false,
    createdBy: input.userId,
    approvedBy: null,
  });
}
