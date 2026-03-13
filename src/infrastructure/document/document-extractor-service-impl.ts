import type { DocumentExtractorService } from "@/domain/services/document-extractor-service";
import { PDFParse } from "pdf-parse";
import mammoth from "mammoth";

const SUPPORTED_MIME_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
  "text/html",
  "text/csv",
  "image/jpeg",
  "image/png",
  "image/webp",
];

const MIN_PDF_TEXT_LENGTH = 50;

export class DocumentExtractorServiceImpl implements DocumentExtractorService {
  supportsMimeType(mimeType: string): boolean {
    return SUPPORTED_MIME_TYPES.includes(mimeType);
  }

  async extractText(
    file: Buffer,
    mimeType: string,
    _modelId?: string,
  ): Promise<{ text: string; method: "parse" | "ocr" | "vision" }> {
    switch (mimeType) {
      case "application/pdf":
        return this.extractFromPdf(file);
      case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
        return this.extractFromDocx(file);
      case "text/plain":
      case "text/html":
      case "text/csv":
        return { text: file.toString("utf-8"), method: "parse" };
      case "image/jpeg":
      case "image/png":
      case "image/webp":
        // Vision model OCR — placeholder, will be implemented later
        return { text: "", method: "vision" };
      default:
        throw new Error(`Unsupported MIME type: ${mimeType}`);
    }
  }

  private async extractFromPdf(
    file: Buffer,
  ): Promise<{ text: string; method: "parse" | "ocr" | "vision" }> {
    const parser = new PDFParse({ data: new Uint8Array(file) });
    try {
      const result = await parser.getText();
      if (result.text.trim().length >= MIN_PDF_TEXT_LENGTH) {
        return { text: result.text, method: "parse" };
      }
      // Scanned PDF — too little text, needs OCR
      // Vision model fallback — placeholder for later
      return { text: result.text, method: "vision" };
    } catch (err) {
      console.error("PDF parse error:", err);
      return { text: "", method: "vision" };
    } finally {
      await parser.destroy();
    }
  }

  async extractHtml(file: Buffer, mimeType: string): Promise<string | null> {
    if (
      mimeType ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    ) {
      const result = await mammoth.convertToHtml({ buffer: file });
      return result.value;
    }
    // PDF and plain text don't have native heading structure
    return null;
  }

  private async extractFromDocx(
    file: Buffer,
  ): Promise<{ text: string; method: "parse" }> {
    const result = await mammoth.extractRawText({ buffer: file });
    return { text: result.value, method: "parse" };
  }
}
