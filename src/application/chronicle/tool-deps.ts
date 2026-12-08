import type { Container } from "@/container";
import type { ToolContext } from "@/infrastructure/ai/agent-tools";
import type { ChronicleSourcesDeps } from "@/application/use-cases/chronicle-sources";

/** Dependencies of the shared agent tools (facts, web pages). */
export function buildLegacyToolContext(
  c: Container,
  input: {
    municipalityId: string;
    year: number;
    userId: string;
    preparationId: string;
  },
): ToolContext {
  return {
    ...input,
    knowledgeItemRepository: c.knowledgeItemRepository,
    municipalityRepository: c.municipalityRepository,
    municipalitySourceRepository: c.municipalitySourceRepository,
    userRepository: c.userRepository,
    chroniclePreparationRepository: c.chroniclePreparationRepository,
    crawlerService: c.crawlerService,
    contentExtractorService: c.contentExtractorService,
    categorizerService: c.categorizerService,
    chmuService: c.chmuService,
    documentExtractorService: c.documentExtractorService,
    documentProcessorService: c.documentProcessorService,
    fileStorageService: c.fileStorageService,
    aiService: c.aiService,
    budgetService: c.budgetService,
  };
}

/** Dependencies of the public data download. */
export function buildSourcesDeps(c: Container): ChronicleSourcesDeps {
  return {
    knowledgeItemRepository: c.knowledgeItemRepository,
    municipalityRepository: c.municipalityRepository,
    municipalitySourceRepository: c.municipalitySourceRepository,
    userRepository: c.userRepository,
    chmuService: c.chmuService,
    budgetService: c.budgetService,
    populationService: c.populationService,
    munipolisService: c.munipolisService,
  };
}
