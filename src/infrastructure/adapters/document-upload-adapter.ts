import type { SourceAdapter } from "@/domain/services/source-adapter";
import type { KnowledgeItem } from "@/domain/entities";

export class DocumentUploadAdapter implements SourceAdapter {
  readonly id = "document_upload";
  readonly name = "Nahrání dokumentu";
  readonly description = "Ruční nahrání dokumentů (PDF, DOCX, obrázky)";
  readonly supportsScheduled = false;
  readonly supportsOnDemand = true;
  readonly requiresConfig = false;

  async fetch(
    _municipalityId: string,
    _config: Record<string, unknown>,
    _since?: Date,
  ): Promise<Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">[]> {
    // Document upload is user-initiated via the upload API.
    // Processing happens in process-upload use case.
    // This adapter exists for registry/metadata purposes.
    return [];
  }

  async validate(_config: Record<string, unknown>): Promise<boolean> {
    return true;
  }
}
