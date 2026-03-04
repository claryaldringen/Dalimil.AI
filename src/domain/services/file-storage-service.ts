export interface FileStorageService {
  upload(
    file: Buffer,
    fileName: string,
    mimeType: string,
  ): Promise<{ path: string; url: string }>;
  read(path: string): Promise<Buffer>;
  getUrl(path: string): string;
  delete(path: string): Promise<void>;
}
