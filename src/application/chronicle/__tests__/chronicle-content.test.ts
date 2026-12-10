import { describe, expect, it, vi } from "vitest";
import { HELPER_MODEL_ID } from "@/lib/constants";
import { chronicleContentAsMaterials } from "../chronicle-content";

function setup(
  items: { id: string; sourceId: string; metadata?: object }[] = [],
) {
  const uploads: Record<string, object> = {
    u1: {
      id: "u1",
      municipalityId: "m1",
      fileName: "Kronika2024.pdf",
      status: "completed",
      documentType: "older_chronicle",
      extractedText: "Zastupitelstvo obce: starosta Bc. Tomáš Kohout …",
    },
    uFile: {
      id: "uFile",
      municipalityId: "m1",
      fileName: "zapis.pdf",
      status: "completed",
      documentType: "meeting_minutes",
      extractedText: "Zápis",
    },
    uOther: {
      id: "uOther",
      municipalityId: "m2",
      status: "completed",
      documentType: "older_chronicle",
      extractedText: "Cizí",
    },
  };
  const stored = items.map((i) => ({ ...i, sourceType: "upload" }));
  return {
    uploadRepository: {
      findById: vi.fn(async (id: string) => uploads[id] ?? null),
      update: vi.fn(async () => ({})),
    },
    knowledgeItemRepository: {
      findByMunicipality: vi.fn(async () => stored),
      createMany: vi.fn(async (list: unknown[]) => list),
      delete: vi.fn(async (_id: string) => {}),
    },
    documentProcessorService: {
      processDocument: vi.fn(async () => ({
        documentType: "chronicle",
        items: [{ title: "Starosta" }, { title: "Místostarosta" }],
      })),
    },
  };
}

const input = (use: boolean, uploadId = "u1") => ({
  municipalityId: "m1",
  userId: "user1",
  uploadId,
  use,
  year: 2024,
});

describe("chronicleContentAsMaterials", () => {
  it("turns the chronicle's content into materials", async () => {
    const deps = setup();
    const r = await chronicleContentAsMaterials(deps as never, input(true));
    expect(r).toEqual({ ok: true, materials: 2, removed: 0 });
    expect(deps.documentProcessorService.processDocument).toHaveBeenCalledWith(
      HELPER_MODEL_ID,
      "Zastupitelstvo obce: starosta Bc. Tomáš Kohout …",
      "Kronika2024.pdf",
      "m1",
      "u1",
      "user1",
      { year: 2024 },
    );
    expect(deps.knowledgeItemRepository.createMany).toHaveBeenCalled();
    // It stays the template's chronicle, now with materials.
    expect(deps.uploadRepository.update).toHaveBeenCalledWith("u1", {
      itemsCreated: 2,
    });
  });

  it("does not read the chronicle again when its content is among the materials", async () => {
    const deps = setup([
      { id: "k1", sourceId: "u1", metadata: { year: 2024 } },
      { id: "k2", sourceId: "u2", metadata: { year: 2024 } },
    ]);
    const r = await chronicleContentAsMaterials(deps as never, input(true));
    expect(r).toEqual({ ok: true, materials: 1, removed: 0 });
    expect(
      deps.documentProcessorService.processDocument,
    ).not.toHaveBeenCalled();
  });

  it("reads the chronicle again for the year when its content was read without one", async () => {
    const deps = setup([
      { id: "k1", sourceId: "u1", metadata: { fileName: "Kronika2024.pdf" } },
      { id: "k3", sourceId: "u1", metadata: { year: 2023 } },
    ]);
    const r = await chronicleContentAsMaterials(deps as never, input(true));
    expect(r).toEqual({ ok: true, materials: 2, removed: 0 });
    expect(deps.documentProcessorService.processDocument).toHaveBeenCalled();
    expect(deps.knowledgeItemRepository.delete).toHaveBeenCalledWith("k1");
    expect(deps.knowledgeItemRepository.delete).not.toHaveBeenCalledWith("k3");
  });

  it("takes the chronicle's content out of the materials", async () => {
    const deps = setup([
      { id: "k1", sourceId: "u1" },
      { id: "k2", sourceId: "u1" },
      { id: "k3", sourceId: "u2" },
    ]);
    const r = await chronicleContentAsMaterials(deps as never, input(false));
    expect(r).toEqual({ ok: true, materials: 0, removed: 2 });
    expect(
      deps.knowledgeItemRepository.delete.mock.calls.map((c) => c[0]),
    ).toEqual(["k1", "k2"]);
    expect(deps.uploadRepository.update).toHaveBeenCalledWith("u1", {
      itemsCreated: 0,
    });
  });

  it("says that a file which is no older chronicle is among the materials already", async () => {
    const deps = setup();
    const r = await chronicleContentAsMaterials(
      deps as never,
      input(true, "uFile"),
    );
    expect(r.ok).toBe(false);
    expect(
      deps.documentProcessorService.processDocument,
    ).not.toHaveBeenCalled();
  });

  it("refuses a file of another municipality", async () => {
    const deps = setup();
    expect(
      await chronicleContentAsMaterials(deps as never, input(true, "uOther")),
    ).toEqual({ ok: false, error: "Soubor nenalezen." });
  });
});
