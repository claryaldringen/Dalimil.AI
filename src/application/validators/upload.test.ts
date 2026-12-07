import { describe, it, expect } from "vitest";
import {
  uploadFileSchema,
  ALLOWED_MIME_TYPES,
  ACCEPT_ATTRIBUTE,
  MAX_FILE_SIZE,
  UNSUPPORTED_FORMAT_MESSAGE,
  resolveMimeType,
} from "./upload";

const XLSX =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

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

describe("new formats", () => {
  it.each([
    ["image/heic"],
    ["image/heif"],
    [XLSX],
    ["application/vnd.oasis.opendocument.spreadsheet"],
    ["application/vnd.oasis.opendocument.text"],
    [
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ],
  ])("accepts %s", (mimeType) => {
    expect(ALLOWED_MIME_TYPES).toContain(mimeType);
  });

  it("refuses an old .doc with a message that says what works", () => {
    const result = uploadFileSchema.safeParse({
      fileName: "kronika.doc",
      fileSize: 1024,
      mimeType: "application/msword",
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].message).toBe(UNSUPPORTED_FORMAT_MESSAGE);
    expect(UNSUPPORTED_FORMAT_MESSAGE).toBe(
      "Tento typ souboru neumím přečíst. Nahrajte prosím PDF, Word (DOCX), Excel (XLSX), OpenDocument (ODT, ODS), PowerPoint (PPTX), text (TXT, CSV) nebo obrázek (JPG, PNG, WEBP, HEIC). Starší soubory .doc uložte jako PDF nebo DOCX.",
    );
  });

  it("lists every accepted extension for the file picker", () => {
    for (const ext of [".pdf", ".docx", ".xlsx", ".ods", ".odt", ".pptx"]) {
      expect(ACCEPT_ATTRIBUTE.split(",")).toContain(ext);
    }
    for (const ext of [".heic", ".heif", ".jpg", ".jpeg", ".png", ".webp"]) {
      expect(ACCEPT_ATTRIBUTE.split(",")).toContain(ext);
    }
  });
});

describe("resolveMimeType", () => {
  it("uses the extension when the browser sends no type", () => {
    expect(resolveMimeType("IMG_0001.HEIC", "")).toBe("image/heic");
  });

  it("uses the extension when the browser sends a generic type", () => {
    expect(resolveMimeType("tabulka.xlsx", "application/octet-stream")).toBe(
      XLSX,
    );
  });

  it("keeps a specific type from the browser", () => {
    expect(resolveMimeType("zapis.pdf", "application/pdf")).toBe(
      "application/pdf",
    );
  });

  it("keeps an unknown extension's empty type so validation refuses it", () => {
    expect(resolveMimeType("archiv.zip", "")).toBe("");
  });

  it("uses the extension when the browser's type is not one we read", () => {
    // Windows with Excel installed labels CSV files as Excel files.
    expect(resolveMimeType("obyvatele.csv", "application/vnd.ms-excel")).toBe(
      "text/csv",
    );
    expect(resolveMimeType("foto.heic", "image/heic-sequence")).toBe(
      "image/heic",
    );
  });

  it("keeps a type we read even when the extension says otherwise", () => {
    expect(resolveMimeType("sken.jpg", "image/png")).toBe("image/png");
  });
});
