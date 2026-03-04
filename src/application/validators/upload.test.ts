import { describe, it, expect } from "vitest";
import { uploadFileSchema, ALLOWED_MIME_TYPES, MAX_FILE_SIZE } from "./upload";

describe("uploadFileSchema", () => {
  it("should validate a valid PDF upload", () => {
    const result = uploadFileSchema.safeParse({
      fileName: "zapis.pdf",
      fileSize: 1024 * 1024,
      mimeType: "application/pdf",
    });
    expect(result.success).toBe(true);
  });

  it("should reject files that are too large", () => {
    const result = uploadFileSchema.safeParse({
      fileName: "huge.pdf",
      fileSize: MAX_FILE_SIZE + 1,
      mimeType: "application/pdf",
    });
    expect(result.success).toBe(false);
  });

  it("should reject unsupported MIME types", () => {
    const result = uploadFileSchema.safeParse({
      fileName: "virus.exe",
      fileSize: 1024,
      mimeType: "application/x-executable",
    });
    expect(result.success).toBe(false);
  });

  it("should accept all allowed MIME types", () => {
    for (const mimeType of ALLOWED_MIME_TYPES) {
      const result = uploadFileSchema.safeParse({
        fileName: "test.file",
        fileSize: 1024,
        mimeType,
      });
      expect(result.success).toBe(true);
    }
  });
});
