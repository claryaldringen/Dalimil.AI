import { eq } from "drizzle-orm";
import type { Upload } from "@/domain/entities";
import type { UploadRepository } from "@/domain/repositories";
import type { Database } from "../client";
import { uploads } from "../schema";

export class UploadRepositoryImpl implements UploadRepository {
  constructor(private db: Database) {}

  async findById(id: string): Promise<Upload | null> {
    const [upload] = await this.db
      .select()
      .from(uploads)
      .where(eq(uploads.id, id))
      .limit(1);
    return (upload as Upload | undefined) ?? null;
  }

  async findByMunicipality(municipalityId: string): Promise<Upload[]> {
    return this.db
      .select()
      .from(uploads)
      .where(eq(uploads.municipalityId, municipalityId)) as Promise<Upload[]>;
  }

  async create(data: Omit<Upload, "id" | "createdAt">): Promise<Upload> {
    const [upload] = await this.db.insert(uploads).values(data).returning();
    return upload as Upload;
  }

  async update(id: string, data: Partial<Upload>): Promise<Upload> {
    const [upload] = await this.db
      .update(uploads)
      .set(data)
      .where(eq(uploads.id, id))
      .returning();
    return upload as Upload;
  }

  async delete(id: string): Promise<void> {
    await this.db.delete(uploads).where(eq(uploads.id, id));
  }
}
