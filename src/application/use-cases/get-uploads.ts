import type { UploadRepository } from "@/domain/repositories/upload-repository";

interface GetUploadsDeps {
  uploadRepository: UploadRepository;
}

export async function getUploads(deps: GetUploadsDeps, municipalityId: string) {
  return deps.uploadRepository.findByMunicipality(municipalityId);
}
