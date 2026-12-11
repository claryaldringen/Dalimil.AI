import type { Container } from "@/container";
import type { ToolContext } from "@/infrastructure/ai/agent-tools";

/** Dependencies of the shared agent tools (facts, web pages). */
export function buildLegacyToolContext(
  c: Container,
  input: {
    municipalityId: string;
    year: number;
    userId: string;
  },
): ToolContext {
  return {
    ...input,
    knowledgeItemRepository: c.knowledgeItemRepository,
    municipalityRepository: c.municipalityRepository,
    municipalitySourceRepository: c.municipalitySourceRepository,
    userRepository: c.userRepository,
    crawlerService: c.crawlerService,
    contentExtractorService: c.contentExtractorService,
    categorizerService: c.categorizerService,
    documentExtractorService: c.documentExtractorService,
    documentProcessorService: c.documentProcessorService,
    fileStorageService: c.fileStorageService,
    aiService: c.aiService,
  };
}
