import type { MunicipalitySource } from "../entities";

export interface MunicipalitySourceRepository {
  findById(id: string): Promise<MunicipalitySource | null>;
  findByMunicipality(municipalityId: string): Promise<MunicipalitySource[]>;
  findByMunicipalityAndAdapter(
    municipalityId: string,
    adapterId: string,
  ): Promise<MunicipalitySource | null>;
  findAllEnabled(): Promise<MunicipalitySource[]>;
  create(
    data: Omit<MunicipalitySource, "id" | "createdAt" | "updatedAt">,
  ): Promise<MunicipalitySource>;
  update(
    id: string,
    data: Partial<MunicipalitySource>,
  ): Promise<MunicipalitySource>;
  delete(id: string): Promise<void>;
}
