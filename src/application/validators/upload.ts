import { z } from "zod";

export const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50 MB

/** Extension → MIME type of every format the app can read. */
const FORMATS = {
  ".pdf": "application/pdf",
  ".docx":
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".odt": "application/vnd.oasis.opendocument.text",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".ods": "application/vnd.oasis.opendocument.spreadsheet",
  ".pptx":
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".txt": "text/plain",
  ".html": "text/html",
  ".htm": "text/html",
  ".csv": "text/csv",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".heic": "image/heic",
  ".heif": "image/heif",
} as const;

export const ALLOWED_MIME_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.oasis.opendocument.text",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.oasis.opendocument.spreadsheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "text/plain",
  "text/html",
  "text/csv",
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
] as const;

/** Value for `<input type="file" accept>`. */
export const ACCEPT_ATTRIBUTE = Object.keys(FORMATS).join(",");

export const UNSUPPORTED_FORMAT_MESSAGE =
  "Tento typ souboru neumím přečíst. Nahrajte prosím PDF, Word (DOCX), Excel (XLSX), OpenDocument (ODT, ODS), PowerPoint (PPTX), text (TXT, CSV) nebo obrázek (JPG, PNG, WEBP, HEIC). Starší soubory .doc uložte jako PDF nebo DOCX.";

/**
 * MIME type of an uploaded file. A type we read is kept. Browsers often send
 * an empty, generic or different type (no type for HEIC photos, an Excel
 * type for CSV on Windows with Excel installed); then the extension decides.
 */
export function resolveMimeType(fileName: string, browserType: string): string {
  if ((ALLOWED_MIME_TYPES as readonly string[]).includes(browserType)) {
    return browserType;
  }
  const dot = fileName.lastIndexOf(".");
  const ext = dot === -1 ? "" : fileName.slice(dot).toLowerCase();
  return FORMATS[ext as keyof typeof FORMATS] ?? browserType;
}

export const uploadFileSchema = z.object({
  fileName: z.string().min(1, "Název souboru je povinný"),
  fileSize: z.number().max(MAX_FILE_SIZE, "Soubor je příliš velký (max 50 MB)"),
  mimeType: z.enum(ALLOWED_MIME_TYPES, {
    message: UNSUPPORTED_FORMAT_MESSAGE,
  }),
});

export type UploadFileInput = z.infer<typeof uploadFileSchema>;
