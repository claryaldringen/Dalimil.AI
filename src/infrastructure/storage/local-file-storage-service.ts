import { writeFile, readFile, unlink, mkdir } from "fs/promises";
import { join } from "path";
import { randomUUID } from "crypto";
import type { FileStorageService } from "@/domain/services/file-storage-service";

export class LocalFileStorageService implements FileStorageService {
  private basePath: string;

  constructor(basePath = ".uploads") {
    this.basePath = basePath;
  }

  async upload(
    file: Buffer,
    fileName: string,
    _mimeType: string,
  ): Promise<{ path: string; url: string }> {
    await mkdir(this.basePath, { recursive: true });
    const ext = fileName.includes(".") ? fileName.split(".").pop() : "";
    const storedName = `${randomUUID()}${ext ? `.${ext}` : ""}`;
    const fullPath = join(this.basePath, storedName);
    await writeFile(fullPath, file);
    return { path: storedName, url: `/${this.basePath}/${storedName}` };
  }

  async read(path: string): Promise<Buffer> {
    return readFile(join(this.basePath, path));
  }

  getUrl(path: string): string {
    return `/${this.basePath}/${path}`;
  }

  async delete(path: string): Promise<void> {
    try {
      await unlink(join(this.basePath, path));
    } catch {
      // File may already be deleted
    }
  }
}
