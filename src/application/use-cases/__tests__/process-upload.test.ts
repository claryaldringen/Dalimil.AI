import { describe, it, expect, vi } from "vitest";
import { processUpload } from "../process-upload";

function deps(text: string) {
  const upload = {
    id: "up1",
    municipalityId: "m1",
    fileName: "pout.jpg",
    mimeType: "image/jpeg",
    storagePath: "x",
    uploadedBy: "user-1",
  };
  return {
    uploadRepository: {
      findById: vi.fn(async () => upload),
      update: vi.fn(async () => upload),
    },
    knowledgeItemRepository: {
      createMany: vi.fn(async () => []),
      create: vi.fn(),
    },
    municipalityRepository: {},
    documentExtractorService: {
      extractText: vi.fn(async () => ({ text, method: "vision" as const })),
    },
    documentProcessorService: {
      processDocument: vi.fn(async () => ({
        documentType: "photo",
        items: [{ title: "Pouť" }],
      })),
    },
    fileStorageService: { read: vi.fn(async () => Buffer.from("img")) },
  };
}

describe("processUpload", () => {
  it("lets the helper model read photos and scans", async () => {
    const d = deps("Pouť na návsi");
    await processUpload(d as never, "up1");

    expect(d.documentExtractorService.extractText).toHaveBeenCalledWith(
      Buffer.from("img"),
      "image/jpeg",
      "anthropic:claude-haiku-5-5",
    );
    expect(d.uploadRepository.update).toHaveBeenLastCalledWith(
      "up1",
      expect.objectContaining({ status: "completed", itemsCreated: 1 }),
    );
  });

  it("reads a file for the chronicle year", async () => {
    const d = deps("Zápis ze zastupitelstva");
    await processUpload(d as never, "up1", 2024);
    const options = d.documentProcessorService.processDocument.mock
      .calls[0] as unknown[];
    expect(options[6]).toMatchObject({ year: 2024 });
  });

  it("reads a file without a year before the chronicle has one", async () => {
    const d = deps("Zápis ze zastupitelstva");
    await processUpload(d as never, "up1");
    const options = d.documentProcessorService.processDocument.mock
      .calls[0] as unknown[];
    expect((options[6] as { year?: number | null }).year ?? null).toBeNull();
  });

  it("keeps the text of a file the helper model failed on for the chronicle year", async () => {
    const d = deps("Zápis ze zastupitelstva");
    d.documentProcessorService.processDocument.mockRejectedValueOnce(
      new Error("overloaded"),
    );
    await processUpload(d as never, "up1", 2024);
    expect(d.knowledgeItemRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        content: "Zápis ze zastupitelstva",
        metadata: expect.objectContaining({ year: 2024 }),
      }),
    );
  });
});
