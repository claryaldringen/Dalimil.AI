import { tool } from "ai";
import { z } from "zod";
import type { UploadRepository } from "@/domain/repositories";
import { findPassages } from "@/lib/text-passages";

/** Most text one readUpload call returns to the model. */
export const READ_UPLOAD_MAX_CHARS = 8000;

/**
 * Chat tool that returns the text extracted from an attached file, or the
 * passages matching a query. Only uploads of the user's municipality.
 */
export function createReadUploadTool(
  deps: { uploadRepository: Pick<UploadRepository, "findById"> },
  getMunicipalityId: () => string | null,
) {
  return tool({
    description:
      "Reads the text extracted from a file the user attached (the upload id is in the attachment note). Pass a query to get only the matching passages of a long document.",
    inputSchema: z.object({
      uploadId: z.string().describe("Upload id from the attachment note."),
      query: z
        .string()
        .optional()
        .describe("Words to look for; omit to read from the start."),
    }),
    execute: async ({ uploadId, query }) => {
      const municipalityId = getMunicipalityId();
      const upload = await deps.uploadRepository.findById(uploadId);
      if (
        !upload ||
        !municipalityId ||
        upload.municipalityId !== municipalityId
      ) {
        return { ok: false as const, error: "This file is not available." };
      }
      if (upload.status === "processing") {
        return {
          ok: false as const,
          error: "The file is still being processed. Try again later.",
        };
      }
      if (upload.status === "failed") {
        return {
          ok: false as const,
          error: `The file could not be read: ${upload.errorMessage ?? "unknown error"}`,
        };
      }
      const text = upload.extractedText ?? "";
      if (!text.trim()) {
        return { ok: false as const, error: "No text was found in the file." };
      }
      return {
        ok: true as const,
        fileName: upload.fileName,
        text: findPassages(text, query ?? "", READ_UPLOAD_MAX_CHARS),
      };
    },
  });
}
