import type { MunicipalityContext } from "@/domain/value-objects/municipality-context";

export interface ContextDiscoveryProgress {
  step: "fetching" | "analyzing" | "saving";
  detail: string | null;
}

export interface ContextDiscoveryService {
  discoverContext(
    modelId: string,
    municipalityName: string,
    region: string | null,
    district: string | null,
    onProgress?: (progress: ContextDiscoveryProgress) => void,
  ): Promise<MunicipalityContext>;
}
