import { describe, it, expect } from "vitest";
import type { Upload } from "@/domain/entities";
import { createUploadDescriber } from "../describe-uploads";

function upload(overrides: Partial<Upload>): Upload {
  return {
    id: "u1",
    municipalityId: "m1",
    fileName: "zpravodaj.pdf",
    fileSize: 1000,
    mimeType: "application/pdf",
    storagePath: "x",
    status: "processing",
    documentType: null,
    extractedText: null,
    itemsCreated: 0,
    processingStep: null,
    processingDetail: null,
    errorMessage: null,
    uploadedBy: "user-1",
    createdAt: new Date(),
    ...overrides,
  };
}

const uploads: Record<string, Upload> = {
  done: upload({
    id: "done",
    status: "completed",
    itemsCreated: 14,
    documentType: "zpravodaj",
  }),
  busy: upload({ id: "busy", fileName: "foto.jpg" }),
  bad: upload({
    id: "bad",
    fileName: "sken.pdf",
    status: "failed",
    errorMessage: "Soubor je poškozený",
  }),
  foreign: upload({ id: "foreign", municipalityId: "m2" }),
  older: upload({
    id: "older",
    fileName: "Kronika2024.pdf",
    status: "completed",
    documentType: "older_chronicle",
  }),
  olderUsed: upload({
    id: "olderUsed",
    fileName: "Kronika2024.pdf",
    status: "completed",
    documentType: "older_chronicle",
    itemsCreated: 117,
  }),
};

const deps = {
  uploadRepository: { findById: async (id: string) => uploads[id] ?? null },
};

describe("createUploadDescriber", () => {
  it("describes each upload's state for the model", async () => {
    const describe = createUploadDescriber(deps, "m1");
    const notes = await describe(["done", "busy", "bad", "foreign", "gone"]);

    expect(notes.get("done")).toBe(
      'Attachment "zpravodaj.pdf" (upload done): processed, 14 knowledge items created, document type: zpravodaj',
    );
    expect(notes.get("busy")).toBe(
      'Attachment "foto.jpg" (upload busy): still being processed',
    );
    expect(notes.get("bad")).toBe(
      'Attachment "sken.pdf" (upload bad): could not be read (Soubor je poškozený)',
    );
    expect(notes.get("foreign")).toBe(
      'Attachment "zpravodaj.pdf" (upload foreign): not available',
    );
    expect(notes.get("gone")).toBe("Attachment (upload gone): not available");
  });

  it("says an older chronicle became the template and whether its content is among the materials", async () => {
    const describe = createUploadDescriber(deps, "m1");
    const notes = await describe(["older", "olderUsed"]);
    expect(notes.get("older")).toBe(
      'Attachment "Kronika2024.pdf" (upload older): the chronicle the template was taken from; its content is not among the materials',
    );
    expect(notes.get("olderUsed")).toBe(
      'Attachment "Kronika2024.pdf" (upload olderUsed): the chronicle the template was taken from; its content is among the materials (117 items)',
    );
  });

  it("treats every upload as unavailable without a municipality", async () => {
    const describe = createUploadDescriber(deps, null);
    const notes = await describe(["done"]);
    expect(notes.get("done")).toBe(
      'Attachment "zpravodaj.pdf" (upload done): not available',
    );
  });
});
