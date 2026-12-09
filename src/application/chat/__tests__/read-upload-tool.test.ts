import { describe, it, expect } from "vitest";
import type { Upload } from "@/domain/entities";
import {
  createReadUploadTool,
  READ_UPLOAD_MAX_CHARS,
} from "../read-upload-tool";

function upload(overrides: Partial<Upload>): Upload {
  return {
    id: "up1",
    municipalityId: "m1",
    fileName: "zpravodaj.pdf",
    fileSize: 1,
    mimeType: "application/pdf",
    storagePath: "x",
    status: "completed",
    documentType: null,
    extractedText:
      "Úvodník starosty.\n\nKanalizace v ulici Polní bude dokončena na podzim.",
    itemsCreated: 3,
    processingStep: null,
    processingDetail: null,
    errorMessage: null,
    uploadedBy: "u",
    createdAt: new Date(),
    ...overrides,
  };
}

function toolFor(u: Upload | null, municipalityId: string | null = "m1") {
  return createReadUploadTool(
    { uploadRepository: { findById: async () => u } },
    (id) => id === municipalityId,
  );
}

const call = { toolCallId: "t", messages: [] };

describe("readUpload", () => {
  it("refuses another municipality's upload", async () => {
    const result = await toolFor(upload({ municipalityId: "m2" })).execute!(
      { uploadId: "up1" },
      call,
    );
    expect(result).toMatchObject({ ok: false });
  });

  it("refuses before the user has a municipality", async () => {
    const result = await toolFor(upload({}), null).execute!(
      { uploadId: "up1" },
      call,
    );
    expect(result).toMatchObject({ ok: false });
  });

  it("says when the file is still being processed", async () => {
    const result = await toolFor(
      upload({ status: "processing", extractedText: null }),
    ).execute!({ uploadId: "up1" }, call);
    expect(result).toMatchObject({ ok: false });
    expect((result as { error: string }).error).toMatch(/processed/);
  });

  it("says the file goes on and where to read on", async () => {
    const long = "a".repeat(READ_UPLOAD_MAX_CHARS) + "Konec kroniky.";
    const result = await toolFor(upload({ extractedText: long })).execute!(
      { uploadId: "up1" },
      call,
    );
    expect(result).toMatchObject({
      ok: true,
      text: "a".repeat(READ_UPLOAD_MAX_CHARS),
      next: READ_UPLOAD_MAX_CHARS,
    });
    expect((result as { note: string }).note).toMatch(
      `1–${READ_UPLOAD_MAX_CHARS} of ${long.length}`,
    );
  });

  it("reads on from where the previous call stopped", async () => {
    const long = "a".repeat(READ_UPLOAD_MAX_CHARS) + "Konec kroniky.";
    const result = await toolFor(upload({ extractedText: long })).execute!(
      { uploadId: "up1", from: READ_UPLOAD_MAX_CHARS },
      call,
    );
    expect(result).toEqual({
      ok: true,
      fileName: "zpravodaj.pdf",
      text: "Konec kroniky.",
    });
  });

  it("returns the passage that matches the query", async () => {
    const result = await toolFor(upload({})).execute!(
      { uploadId: "up1", query: "kanalizace" },
      call,
    );
    expect(result).toEqual({
      ok: true,
      fileName: "zpravodaj.pdf",
      text: "Kanalizace v ulici Polní bude dokončena na podzim.",
    });
  });
});
