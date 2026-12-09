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
});
