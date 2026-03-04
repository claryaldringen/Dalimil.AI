import { z } from "zod";

export const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50 MB

export const ALLOWED_MIME_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
  "text/html",
  "text/csv",
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export const uploadFileSchema = z.object({
  fileName: z.string().min(1, "Název souboru je povinný"),
  fileSize: z.number().max(MAX_FILE_SIZE, "Soubor je příliš velký (max 50 MB)"),
  mimeType: z.enum(ALLOWED_MIME_TYPES, {
    message: "Nepodporovaný formát souboru",
  }),
});

export type UploadFileInput = z.infer<typeof uploadFileSchema>;
