import type { MunicipalityContext } from "@/domain/value-objects/municipality-context";

export type StyleProcessingStep =
  | "extracting"
  | "sections"
  | "analyzing"
  | "merging"
  | "saving"
  | "error";

export type ContextDiscoveryStep =
  | "fetching"
  | "analyzing"
  | "saving"
  | "error";

export interface Municipality {
  id: string;
  name: string;
  region: string | null;
  district: string | null;
  ico: string | null;
  cisObce: string | null;
  nutsOkres: string | null;
  websiteUrl: string | null;
  aiModelId: string | null;
  aiConfig: Record<string, unknown> | null;
  chronicleStyleText: string | null;
  styleProcessingStep: StyleProcessingStep | null;
  styleProcessingDetail: string | null;
  context: MunicipalityContext | null;
  contextDiscoveryStep: ContextDiscoveryStep | null;
  contextDiscoveryDetail: string | null;
  munipolisSlug: string | null;
  createdAt: Date;
  updatedAt: Date;
}
