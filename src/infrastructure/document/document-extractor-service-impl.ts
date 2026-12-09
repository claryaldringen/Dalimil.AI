import type { DocumentExtractorService } from "@/domain/services/document-extractor-service";
import { PDFParse } from "pdf-parse";
import mammoth from "mammoth";
import heicConvert from "heic-convert";
import { parseOffice } from "officeparser";
import { generateText } from "ai";
import { registry } from "@/infrastructure/ai/provider-registry";

const DOCX =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** Office formats read by officeparser, with its file-type hint. */
const OFFICE_TYPES: Record<string, "xlsx" | "ods" | "odt" | "pptx"> = {
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.oasis.opendocument.spreadsheet": "ods",
  "application/vnd.oasis.opendocument.text": "odt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation":
    "pptx",
};

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const HEIC_TYPES = ["image/heic", "image/heif"];

const SUPPORTED_MIME_TYPES = [
  "application/pdf",
  DOCX,
  ...Object.keys(OFFICE_TYPES),
  "text/plain",
  "text/html",
  "text/csv",
  ...IMAGE_TYPES,
  ...HEIC_TYPES,
];

const VISION_PROMPT = `This file was uploaded as source material for a Czech municipal chronicle.
1. Transcribe all readable text exactly as written (signs, captions, posters, printed or handwritten pages).
2. If it is a photo, describe what it shows that matters for a chronicle: the event, the place, what people are doing (do not guess names), and any clues to the date.
Write in Czech. Output only the transcription and the description, nothing else.`;

const MIN_PDF_TEXT_LENGTH = 50;

export class DocumentExtractorServiceImpl implements DocumentExtractorService {
  supportsMimeType(mimeType: string): boolean {
    return SUPPORTED_MIME_TYPES.includes(mimeType);
  }

  async extractText(
    file: Buffer,
    mimeType: string,
    modelId?: string,
  ): Promise<{ text: string; method: "parse" | "ocr" | "vision" }> {
    if (mimeType in OFFICE_TYPES) {
      return this.extractFromOffice(file, OFFICE_TYPES[mimeType]);
    }
    switch (mimeType) {
      case "application/pdf":
        return this.extractFromPdf(file, modelId);
      case DOCX:
        return this.extractFromDocx(file);
      case "text/plain":
      case "text/html":
      case "text/csv":
        return { text: file.toString("utf-8"), method: "parse" };
      case "image/jpeg":
      case "image/png":
      case "image/webp":
        return this.readWithModel(file, mimeType, modelId);
      case "image/heic":
      case "image/heif": {
        const jpeg = await heicConvert({
          buffer: new Uint8Array(file),
          format: "JPEG",
          quality: 0.9,
        });
        return this.readWithModel(Buffer.from(jpeg), "image/jpeg", modelId);
      }
      default:
        throw new Error(`Unsupported MIME type: ${mimeType}`);
    }
  }

  /**
   * Reads a photo or a scanned page with a vision-capable model. Without a
   * model id there is nothing to read with, so the text stays empty.
   */
  private async readWithModel(
    file: Buffer,
    mediaType: string,
    modelId: string | undefined,
  ): Promise<{ text: string; method: "vision" }> {
    if (!modelId) return { text: "", method: "vision" };
    const { text } = await generateText({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: registry.languageModel(modelId as any),
      messages: [
        {
          role: "user",
          content: [
            { type: "file", data: new Uint8Array(file), mediaType },
            { type: "text", text: VISION_PROMPT },
          ],
        },
      ],
      maxRetries: 2,
    });
    return { text: text.trim(), method: "vision" };
  }

  private async extractFromOffice(
    file: Buffer,
    fileType: "xlsx" | "ods" | "odt" | "pptx",
  ): Promise<{ text: string; method: "parse" }> {
    const ast = await parseOffice(file, { fileType } as never);
    const { value } = await ast.to("text");
    return { text: String(value), method: "parse" };
  }

  private async extractFromPdf(
    file: Buffer,
    modelId?: string,
  ): Promise<{ text: string; method: "parse" | "ocr" | "vision" }> {
    const parser = new PDFParse({ data: new Uint8Array(file) });
    let parsed = "";
    try {
      // No "-- 1 of 15 --" after each page: the markers end up in the
      // materials and in what Dalimil learns from an older chronicle.
      const result = await parser.getText({ pageJoiner: "" });
      parsed = result.text;
    } catch (err) {
      console.error("PDF parse error:", err);
    } finally {
      await parser.destroy();
    }
    if (parsed.trim().length >= MIN_PDF_TEXT_LENGTH) {
      return { text: parsed, method: "parse" };
    }
    // A scan: almost no text layer. Let the model read the pages.
    try {
      const read = await this.readWithModel(file, "application/pdf", modelId);
      return read.text ? read : { text: parsed, method: "vision" };
    } catch (err) {
      console.error("PDF vision read failed:", err);
      return { text: parsed, method: "vision" };
    }
  }

  async extractHtml(file: Buffer, mimeType: string): Promise<string | null> {
    if (mimeType === DOCX) {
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
