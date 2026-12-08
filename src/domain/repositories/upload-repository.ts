import type { Upload } from "../entities";

export interface UploadRepository {
  findById(id: string): Promise<Upload | null>;
  findByMunicipality(municipalityId: string): Promise<Upload[]>;
  create(data: Omit<Upload, "id" | "createdAt">): Promise<Upload>;
  update(id: string, data: Partial<Upload>): Promise<Upload>;
  delete(id: string): Promise<void>;
}
