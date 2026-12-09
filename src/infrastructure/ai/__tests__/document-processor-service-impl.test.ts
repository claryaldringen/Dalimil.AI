import { beforeEach, describe, expect, it, vi } from "vitest";

const generateObject = vi.fn();
vi.mock("ai", () => ({
  generateObject: (...a: unknown[]) => generateObject(...a),
}));
vi.mock("../provider-registry", () => ({
  registry: { languageModel: () => ({}) },
}));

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
});
