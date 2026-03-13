import type { Container } from "@/container";

export interface ToolContext {
  municipalityId: string;
  year: number;
  userId: string;
  preparationId: string;
  knowledgeItemRepository: Container["knowledgeItemRepository"];
  municipalityRepository: Container["municipalityRepository"];
  municipalitySourceRepository: Container["municipalitySourceRepository"];
  userRepository: Container["userRepository"];
  chroniclePreparationRepository: Container["chroniclePreparationRepository"];
  crawlerService: Container["crawlerService"];
  contentExtractorService: Container["contentExtractorService"];
  categorizerService: Container["categorizerService"];
  chmuService: Container["chmuService"];
  documentExtractorService: Container["documentExtractorService"];
  documentProcessorService: Container["documentProcessorService"];
  fileStorageService: Container["fileStorageService"];
  aiService: Container["aiService"];
  budgetService: Container["budgetService"];
}

// Re-export all tool creators
export { createFetchWikipediaEventsTool } from "./fetch-wikipedia-events-tool";
export { createFetchWeatherTool } from "./fetch-weather-tool";
export { createFetchElectionResultsTool } from "./fetch-election-results-tool";
export { createAnalyzeCrawledDataTool } from "./analyze-crawled-data-tool";
export { createExtractFromUrlTool } from "./extract-from-url-tool";
export { createSaveKnowledgeItemsTool } from "./save-knowledge-items-tool";
export { createGetSectionCoverageTool } from "./get-section-coverage-tool";
export { createFetchBudgetTool } from "./fetch-budget-tool";
