import { generateObject } from "ai";
import { z } from "zod";
import { registry } from "./provider-registry";
import type {
  DocumentProcessorService,
  DocumentProcessorResult,
} from "@/domain/services/document-processor-service";
import type { KnowledgeItem } from "@/domain/entities";
import { buildDocumentProcessingPrompt } from "./prompts/process-document";

const documentProcessingSchema = z.object({
  documentType: z.string(),
  items: z.array(
    z.object({
      title: z.string().max(200),
      content: z.string(),
      type: z.enum(["event", "fact", "statistic", "document_excerpt"]),
      category: z.string(),
      date: z.string().nullable(),
      confidence: z.number().min(0).max(1),
    }),
  ),
});

export class DocumentProcessorServiceImpl implements DocumentProcessorService {
  async processDocument(
    modelId: string,
    text: string,
    fileName: string,
    municipalityId: string,
    uploadId: string,
    uploadedBy: string,
  ): Promise<DocumentProcessorResult> {
    const { object } = await generateObject({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: registry.languageModel(modelId as any),
      prompt: buildDocumentProcessingPrompt(text, fileName),
      schema: documentProcessingSchema,
    });

    const items: Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">[] =
      object.items.map((item) => ({
        municipalityId,
        title: item.title,
        content: item.content,
        type: item.type,
        category: item.category,
        sourceType: "upload" as const,
        sourceId: uploadId,
        sourceUrl: null,
        contentHash: null,
        date: item.date ? new Date(item.date) : null,
        dateEnd: null,
        confidence: item.confidence,
        verified: false,
        relevance: 0.5,
        tags: [],
        metadata: { fileName },
        createdBy: uploadedBy,
      }));

    return {
      documentType: object.documentType,
      items,
    };
  }
}
