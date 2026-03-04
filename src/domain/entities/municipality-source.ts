export interface MunicipalitySource {
  id: string;
  municipalityId: string;
  adapterId: string;
  enabled: boolean;
  config: Record<string, unknown>;
  schedule: string | null;
  lastFetchAt: Date | null;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
}
