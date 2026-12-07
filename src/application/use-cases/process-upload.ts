import type { UploadRepository } from "@/domain/repositories/upload-repository";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { DocumentExtractorService } from "@/domain/services/document-extractor-service";
import type { DocumentProcessorService } from "@/domain/services/document-processor-service";
import type { FileStorageService } from "@/domain/services/file-storage-service";
import { getDefaultAiModelId } from "@/lib/default-ai-model";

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
    // Step 1: Extract text
    await deps.uploadRepository.update(uploadId, {
      processingStep: "extracting",
    });
    const fileBuffer = await deps.fileStorageService.read(upload.storagePath);
    const { text } = await deps.documentExtractorService.extractText(
      fileBuffer,
      upload.mimeType,
    );

    await deps.uploadRepository.update(uploadId, { extractedText: text });

    if (!text.trim()) {
      await deps.uploadRepository.update(uploadId, {
        status: "completed",
        processingStep: null,
        processingDetail: null,
        itemsCreated: 0,
      });
      return;
    }

    // Step 2: AI analysis
    await deps.uploadRepository.update(uploadId, {
      processingStep: "analyzing",
    });
    const municipality = await deps.municipalityRepository.findById(
      upload.municipalityId,
    );
    const modelId = municipality?.aiModelId ?? getDefaultAiModelId();

    try {
      const result = await deps.documentProcessorService.processDocument(
        modelId,
        text,
        upload.fileName,
        upload.municipalityId,
        uploadId,
        upload.uploadedBy,
        (current, total) => {
          deps.uploadRepository.update(uploadId, {
            processingDetail: `${current}/${total}`,
          });
        },
      );

      // Step 3: Save knowledge items
      await deps.uploadRepository.update(uploadId, {
        processingStep: "saving",
        processingDetail: null,
      });

      if (result.items.length > 0) {
        await deps.knowledgeItemRepository.createMany(result.items);
      }

      await deps.uploadRepository.update(uploadId, {
        status: "completed",
        processingStep: null,
        processingDetail: null,
        documentType: result.documentType,
        itemsCreated: result.items.length,
      });
    } catch {
      // AI processing failed — store as a single document excerpt
      const titleFromName = upload.fileName
        .replace(/\.[^.]+$/, "")
        .replace(/[-_]/g, " ");

      const truncatedContent =
        text.length > 10000 ? text.slice(0, 10000) + "\n\n[...zkráceno]" : text;

      await deps.knowledgeItemRepository.create({
        municipalityId: upload.municipalityId,
        title: titleFromName,
        content: truncatedContent,
        type: "document_excerpt",
        category: null,
        sourceType: "upload",
        sourceId: uploadId,
        sourceUrl: null,
        contentHash: null,
        date: null,
        dateEnd: null,
        confidence: 0.5,
        verified: false,
        relevance: 0.5,
        tags: [],
        metadata: { fileName: upload.fileName, aiProcessingFailed: true },
        createdBy: upload.uploadedBy,
      });

      await deps.uploadRepository.update(uploadId, {
        status: "completed",
        processingStep: null,
        processingDetail: null,
        documentType: "raw_excerpt",
        itemsCreated: 1,
      });
    }
  } catch (error) {
    await deps.uploadRepository.update(uploadId, {
      status: "failed",
      processingStep: null,
      processingDetail: null,
      errorMessage: error instanceof Error ? error.message : "Unknown error",
    });
  }
}
