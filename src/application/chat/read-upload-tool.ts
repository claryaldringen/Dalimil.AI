import { tool } from "ai";
import { z } from "zod";
import type { UploadRepository } from "@/domain/repositories";
import { findPassages } from "@/lib/text-passages";

/** Most text one readUpload call returns to the model. */
export const READ_UPLOAD_MAX_CHARS = 8000;

/**
 * Chat tool that returns the text extracted from an attached file, or the
 * passages matching a query. Only uploads of a municipality `canRead` allows.
 */
export function createReadUploadTool(
  deps: { uploadRepository: Pick<UploadRepository, "findById"> },
  canRead: (municipalityId: string) => boolean | Promise<boolean>,
) {
  return tool({
    description:
      "Reads the text extracted from a file the user attached (the upload id is in the attachment note). A long file comes in parts: the result says when the file goes on and from where to read on. Pass a query to get only the matching passages of a long document.",
    inputSchema: z.object({
      uploadId: z.string().describe("Upload id from the attachment note."),
      query: z
        .string()
        .optional()
        .describe("Words to look for; omit to read the file in order."),
      from: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe(
          "Character to read on from: the `next` of the previous call. Without a query only.",
        ),
    }),
    execute: async ({ uploadId, query, from = 0 }) => {
      const upload = await deps.uploadRepository.findById(uploadId);
      if (!upload || !(await canRead(upload.municipalityId))) {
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
      if (query?.trim()) {
        return {
          ok: true as const,
          fileName: upload.fileName,
          text: findPassages(text, query, READ_UPLOAD_MAX_CHARS),
        };
      }
      const end = Math.min(from + READ_UPLOAD_MAX_CHARS, text.length);
      const part = {
        ok: true as const,
        fileName: upload.fileName,
        text: text.slice(from, end),
      };
      if (end >= text.length) return part;
      return {
        ...part,
        next: end,
        note: `This is characters ${from + 1}–${end} of ${text.length}; the file goes on. Read on with from: ${end}, or pass a query.`,
      };
    },
  });
}
