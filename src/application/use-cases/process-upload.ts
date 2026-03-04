import type { UploadRepository } from "@/domain/repositories/upload-repository";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { DocumentExtractorService } from "@/domain/services/document-extractor-service";
import type { DocumentProcessorService } from "@/domain/services/document-processor-service";
import type { FileStorageService } from "@/domain/services/file-storage-service";
import { readFile } from "fs/promises";
import { join } from "path";
import { DEFAULT_AI_MODEL_ID } from "@/lib/constants";

interface ProcessUploadDeps {
  uploadRepository: UploadRepository;
  knowledgeItemRepository: KnowledgeItemRepository;
  municipalityRepository: MunicipalityRepository;
  documentExtractorService: DocumentExtractorService;
  documentProcessorService: DocumentProcessorService;
  fileStorageService: FileStorageService;
}

export async function processUpload(
  deps: ProcessUploadDeps,
  uploadId: string,
): Promise<void> {
  const upload = await deps.uploadRepository.findById(uploadId);
  if (!upload) throw new Error("Upload not found");

  try {
    // Step 1: Load file from storage
    // For local storage, read from filesystem
    // For cloud storage, this would download from blob store
    const filePath = join(".uploads", upload.storagePath);
    const fileBuffer = await readFile(filePath);

    // Step 2: Extract text
    const { text } = await deps.documentExtractorService.extractText(
      fileBuffer,
      upload.mimeType,
    );

    await deps.uploadRepository.update(uploadId, { extractedText: text });

    if (!text.trim()) {
      await deps.uploadRepository.update(uploadId, {
        status: "completed",
        itemsCreated: 0,
      });
      return;
    }

    // Step 3: AI processing
    const municipality = await deps.municipalityRepository.findById(
      upload.municipalityId,
    );
    const modelId = municipality?.aiModelId ?? DEFAULT_AI_MODEL_ID;

    const result = await deps.documentProcessorService.processDocument(
      modelId,
      text,
      upload.fileName,
      upload.municipalityId,
      uploadId,
      upload.uploadedBy,
    );

    // Step 4: Store knowledge items
    if (result.items.length > 0) {
      await deps.knowledgeItemRepository.createMany(result.items);
    }

    await deps.uploadRepository.update(uploadId, {
      status: "completed",
      documentType: result.documentType,
      itemsCreated: result.items.length,
    });
  } catch (error) {
    await deps.uploadRepository.update(uploadId, {
      status: "failed",
      errorMessage: error instanceof Error ? error.message : "Unknown error",
    });
  }
}
