import type { UploadRepository } from "@/domain/repositories/upload-repository";
import type { FileStorageService } from "@/domain/services/file-storage-service";

interface InitiateUploadDeps {
  uploadRepository: UploadRepository;
  fileStorageService: FileStorageService;
}

export async function initiateUpload(
  deps: InitiateUploadDeps,
  municipalityId: string,
  userId: string,
  file: Buffer,
  fileName: string,
  mimeType: string,
) {
  const { path } = await deps.fileStorageService.upload(
    file,
    fileName,
    mimeType,
  );

  return deps.uploadRepository.create({
    municipalityId,
    fileName,
    fileSize: file.length,
    mimeType,
    storagePath: path,
    status: "processing",
    documentType: null,
    extractedText: null,
    itemsCreated: 0,
    processingStep: null,
    processingDetail: null,
    errorMessage: null,
    uploadedBy: userId,
  });
}
