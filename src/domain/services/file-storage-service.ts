export interface FileStorageService {
  upload(
    file: Buffer,
    fileName: string,
    mimeType: string,
  ): Promise<{ path: string; url: string }>;
  getUrl(path: string): string;
  delete(path: string): Promise<void>;
}
