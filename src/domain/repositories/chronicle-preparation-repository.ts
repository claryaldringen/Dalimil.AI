import type { ChroniclePreparation } from "../entities/chronicle-preparation";

export interface ChroniclePreparationRepository {
  findById(id: string): Promise<ChroniclePreparation | null>;
  findByMunicipalityAndYear(
    municipalityId: string,
    year: number,
  ): Promise<ChroniclePreparation | null>;
  /** Find the latest preparation that has non-null curatedData (for cache reuse). */
  findLatestWithCuratedData(
    municipalityId: string,
    year: number,
  ): Promise<ChroniclePreparation | null>;
  create(
    data: Omit<ChroniclePreparation, "id" | "createdAt" | "updatedAt">,
  ): Promise<ChroniclePreparation>;
  update(
    id: string,
    data: Partial<
      Pick<
        ChroniclePreparation,
        "sectionCoverage" | "chatHistory" | "status" | "curatedData"
      >
    >,
  ): Promise<ChroniclePreparation>;
}
