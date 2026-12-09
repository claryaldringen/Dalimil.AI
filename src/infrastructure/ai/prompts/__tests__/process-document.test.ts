import { describe, it, expect } from "vitest";
import { buildDocumentProcessingPrompt } from "../process-document";

describe("buildDocumentProcessingPrompt", () => {
  it("asks for the type of the whole file when it reads one part", () => {
    const prompt = buildDocumentProcessingPrompt("text", "kronika.pdf", 1, 3);
    expect(prompt).toContain("Toto je část 1 z 3 dokumentu.");
    expect(prompt).toContain(
      "Typ dokumentu (documentType) popiš za celý soubor, ne za tuto část",
    );
  });

  it("keeps only what concerns the municipality from an overview of a wider area", () => {
    const prompt = buildDocumentProcessingPrompt(
      "text",
      "Toky v ČR",
      1,
      1,
      "Obec Račice",
    );
    expect(prompt).toContain("Podklady jsou pro kroniku obce Obec Račice.");
    expect(prompt).toContain(
      "vyber z něj jen to, co se týká obce Obec Račice a jejího okolí",
    );
  });

  it("says nothing about a municipality it does not know", () => {
    expect(buildDocumentProcessingPrompt("text", "a.pdf")).not.toContain(
      "Podklady jsou pro kroniku obce",
    );
  });
});
