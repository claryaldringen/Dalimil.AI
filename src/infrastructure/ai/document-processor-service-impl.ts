import { generateObject } from "ai";
import { z } from "zod";
import { registry } from "./provider-registry";
import type {
  DocumentProcessingOptions,
  DocumentProcessorService,
  DocumentProcessorResult,
} from "@/domain/services/document-processor-service";
import type { KnowledgeItem } from "@/domain/entities";
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import { buildDocumentProcessingPrompt } from "./prompts/process-document";

const CHUNK_SIZE = 12000;

/**
 * National events from a document go with the ones from public data
 * ("national"), so listing the year's events and writing Úvod find them too.
 */
function fileCategory(category: string): string {
  return category === "celorepublikove" ? "national" : category;
}

const documentProcessingSchema = z.object({
  documentType: z
    .string()
    .describe("What kind of document the whole file is, never which part."),
  items: z.array(
    z.object({
      title: z.string().max(200),
      content: z.string(),
      type: z.enum([
        "event",
        "fact",
        "statistic",
        "document_excerpt",
        "weather",
        "transport",
      ]),
      category: z.string(),
      date: z.string().nullable(),
      confidence: z.number().min(0).max(1),
    }),
  ),
});

function splitIntoChunks(text: string): string[] {
  if (text.length <= CHUNK_SIZE) return [text];

  const chunks: string[] = [];
  let remaining = text;

  while (remaining.length > 0) {
    if (remaining.length <= CHUNK_SIZE) {
      chunks.push(remaining);
      break;
    }

    // Find a paragraph break near the chunk boundary
    let splitAt = remaining.lastIndexOf("\n\n", CHUNK_SIZE);
    if (splitAt < CHUNK_SIZE * 0.5) {
      // No good paragraph break — try single newline
      splitAt = remaining.lastIndexOf("\n", CHUNK_SIZE);
    }
    if (splitAt < CHUNK_SIZE * 0.5) {
      // No good newline — hard split
      splitAt = CHUNK_SIZE;
    }

    chunks.push(remaining.slice(0, splitAt));
    remaining = remaining.slice(splitAt).trimStart();
  }

  return chunks;
}

export class DocumentProcessorServiceImpl implements DocumentProcessorService {
  /** Gives the helper model the municipality the materials are for. */
  constructor(
    private municipalities?: Pick<MunicipalityRepository, "findById">,
  ) {}

  async processDocument(
    modelId: string,
    text: string,
    fileName: string,
    municipalityId: string,
    uploadId: string,
    uploadedBy: string,
    { year = null, onProgress }: DocumentProcessingOptions = {},
  ): Promise<DocumentProcessorResult> {
    const chunks = splitIntoChunks(text);
    const municipalityName =
      (await this.municipalities?.findById(municipalityId))?.name ?? null;
    const totalChunks = chunks.length;

    let documentType = "";
    const allItems: Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">[] =
      [];

    for (let i = 0; i < totalChunks; i++) {
      onProgress?.(i + 1, totalChunks);

      const { object } = await generateObject({
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        model: registry.languageModel(modelId as any),
        prompt: buildDocumentProcessingPrompt(
          chunks[i],
          fileName,
          i + 1,
          totalChunks,
          municipalityName,
          year,
        ),
        schema: documentProcessingSchema,
      });

      if (i === 0) {
        documentType = object.documentType;
      }

      const items = object.items.map((item) => ({
        municipalityId,
        title: item.title,
        content: item.content,
        type: item.type as KnowledgeItem["type"],
        category: fileCategory(item.category),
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
        metadata: year ? { fileName, year } : { fileName },
        createdBy: uploadedBy,
      }));

      allItems.push(...items);
    }

    return { documentType, items: allItems };
  }
}
