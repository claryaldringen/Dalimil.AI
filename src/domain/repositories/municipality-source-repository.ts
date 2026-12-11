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
  /**
   * Merges `patch` into the config of the municipality's source of the
   * adapter in one statement, only while the config's `key` is `value`: a
   * config replaced meanwhile stays as it is. Whether it was merged.
   */
  mergeConfigIf(
    municipalityId: string,
    adapterId: string,
    condition: { key: string; value: string },
    patch: Record<string, unknown>,
  ): Promise<boolean>;
  delete(id: string): Promise<void>;
}
