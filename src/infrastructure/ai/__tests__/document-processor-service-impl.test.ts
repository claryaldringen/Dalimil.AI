import { beforeEach, describe, expect, it, vi } from "vitest";

const generateObject = vi.fn();
vi.mock("ai", () => ({
  generateObject: (...a: unknown[]) => generateObject(...a),
}));
vi.mock("../provider-registry", () => ({
  registry: { languageModel: () => ({}) },
}));

import type { Municipality } from "@/domain/entities";
import { DocumentProcessorServiceImpl } from "../document-processor-service-impl";

const item = (category: string) => ({
  title: `Položka ${category}`,
  content: "Obsah.",
  type: "event",
  category,
  date: "2024-08-27",
  confidence: 1,
});

describe("DocumentProcessorServiceImpl", () => {
  beforeEach(() => generateObject.mockReset());

  it("files national events from a document with the ones from public data", async () => {
    generateObject.mockResolvedValue({
      object: {
        documentType: "kronika",
        items: [item("celorepublikove"), item("spolecensky_zivot")],
      },
    });
    const { items } = await new DocumentProcessorServiceImpl().processDocument(
      "anthropic:test",
      "Text kroniky.",
      "Kronika2024.pdf",
      "m1",
      "u1",
      "user1",
    );
    expect(items.map((i) => i.category)).toEqual([
      "national",
      "spolecensky_zivot",
    ]);
  });

  it("tells the helper model which municipality the materials are for", async () => {
    generateObject.mockResolvedValue({
      object: { documentType: "přehled", items: [] },
    });
    const municipalities = {
      findById: vi.fn(async () => ({ name: "Obec Račice" }) as Municipality),
    };
    await new DocumentProcessorServiceImpl(municipalities).processDocument(
      "anthropic:test",
      "Berounka 6,36 m³/s",
      "Toky v ČR",
      "m1",
      "",
      "user1",
    );
    expect(municipalities.findById).toHaveBeenCalledWith("m1");
    expect(generateObject.mock.calls[0][0].prompt).toContain(
      "Podklady jsou pro kroniku obce Obec Račice.",
    );
  });

  it("tells the helper model the year", async () => {
    generateObject.mockResolvedValue({
      object: { documentType: "vyhláška", items: [] },
    });
    await new DocumentProcessorServiceImpl().processDocument(
      "anthropic:test",
      "Text.",
      "x.pdf",
      "m1",
      "",
      "user1",
      { year: 2024 },
    );
    expect(generateObject.mock.calls[0][0].prompt).toContain("roku 2024");
  });

  it("marks the items with the year", async () => {
    generateObject.mockResolvedValue({
      object: { documentType: "vyhláška", items: [item("zastupitelstvo")] },
    });
    const { items } = await new DocumentProcessorServiceImpl().processDocument(
      "anthropic:test",
      "Text.",
      "x.pdf",
      "m1",
      "",
      "user1",
      { year: 2024 },
    );
    expect(items[0].metadata).toEqual({ fileName: "x.pdf", year: 2024 });
  });

  it("reports progress through the options", async () => {
    generateObject.mockResolvedValue({
      object: { documentType: "vyhláška", items: [] },
    });
    const onProgress = vi.fn();
    await new DocumentProcessorServiceImpl().processDocument(
      "anthropic:test",
      "Text.",
      "x.pdf",
      "m1",
      "",
      "user1",
      { onProgress },
    );
    expect(onProgress).toHaveBeenCalledWith(1, 1);
  });
});
