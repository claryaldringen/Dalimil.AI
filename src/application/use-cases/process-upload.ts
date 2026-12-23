import type { UploadRepository } from "@/domain/repositories/upload-repository";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { DocumentExtractorService } from "@/domain/services/document-extractor-service";
import type { DocumentProcessorService } from "@/domain/services/document-processor-service";
import type { FileStorageService } from "@/domain/services/file-storage-service";
import { HELPER_MODEL_ID } from "@/lib/constants";
import { withUsageScope } from "@/lib/usage-scope";

interface ProcessUploadDeps {
  uploadRepository: UploadRepository;
  knowledgeItemRepository: KnowledgeItemRepository;
  municipalityRepository: MunicipalityRepository;
  documentExtractorService: DocumentExtractorService;
  documentProcessorService: DocumentProcessorService;
  fileStorageService: FileStorageService;
}

/**
 * Reads an attached file into materials. `year` is the chronicle year it was
 * attached for (null before the chronicle has one).
 */
export function processUpload(
  deps: ProcessUploadDeps,
  uploadId: string,
  year: number | null = null,
): Promise<void> {
  return withUsageScope({ purpose: "document" }, () =>
    readIntoMaterials(deps, uploadId, year),
  );
}

async function readIntoMaterials(
  deps: ProcessUploadDeps,
  uploadId: string,
  year: number | null,
): Promise<void> {
  const upload = await deps.uploadRepository.findById(uploadId);
  if (!upload) throw new Error("Upload not found");

  try {
    // Step 1: Extract text
    await deps.uploadRepository.update(uploadId, {
      processingStep: "extracting",
    });
    const fileBuffer = await deps.fileStorageService.read(upload.storagePath);
    // Photos and scans are read by the helper model.
    const { text } = await deps.documentExtractorService.extractText(
      fileBuffer,
      upload.mimeType,
      HELPER_MODEL_ID,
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
    const modelId = HELPER_MODEL_ID;

    try {
      const result = await deps.documentProcessorService.processDocument(
        modelId,
        text,
        upload.fileName,
        upload.municipalityId,
        uploadId,
        upload.uploadedBy,
        {
          year,
          onProgress: (current, total) => {
            deps.uploadRepository.update(uploadId, {
              processingDetail: `${current}/${total}`,
            });
          },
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
        // The file was attached for the chronicle year: its text stays
        // among that year's materials.
        metadata: {
          fileName: upload.fileName,
          aiProcessingFailed: true,
          ...(year ? { year } : {}),
        },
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
