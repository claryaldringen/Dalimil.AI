import type { Container } from "@/container";

export interface ToolContext {
  municipalityId: string;
  year: number;
  userId: string;
  knowledgeItemRepository: Container["knowledgeItemRepository"];
  municipalityRepository: Container["municipalityRepository"];
  municipalitySourceRepository: Container["municipalitySourceRepository"];
  userRepository: Container["userRepository"];
  crawlerService: Container["crawlerService"];
  contentExtractorService: Container["contentExtractorService"];
  categorizerService: Container["categorizerService"];
  documentExtractorService: Container["documentExtractorService"];
  documentProcessorService: Container["documentProcessorService"];
  fileStorageService: Container["fileStorageService"];
  aiService: Container["aiService"];
}

// Re-export all tool creators
export { createExtractFromUrlTool } from "./extract-from-url-tool";
export { createSaveKnowledgeItemsTool } from "./save-knowledge-items-tool";
