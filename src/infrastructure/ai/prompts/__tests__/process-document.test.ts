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

  describe("a chronicler's notes", () => {
    const prompt = buildDocumentProcessingPrompt(
      "text",
      "vyhlaska.pdf",
      1,
      1,
      "Račice",
      2024,
    );

    it("asks for a chronicler's notes about the year", () => {
      expect(prompt).toContain("roku 2024");
      expect(prompt).toContain("Račice");
      expect(prompt).not.toContain("VŠECHNY informace");
      expect(prompt).not.toContain("Neslučuj");
    });

    it("keeps names, numbers and dates inside an item", () => {
      expect(prompt).toContain("jména, čísla, data");
    });

    it("makes one item of a regulation", () => {
      expect(prompt).toContain("vyhláška");
      expect(prompt).toContain("jedna položka");
    });

    it("leaves out lists, contacts, opening hours and other years", () => {
      expect(prompt).toContain("kontakty");
      expect(prompt).toContain("otevírací doby");
      expect(prompt).toContain("jiných let");
    });

    it("allows no items", () => {
      expect(prompt).toContain("žádnou položku");
    });

    it("without a year it does not name one", () => {
      expect(
        buildDocumentProcessingPrompt("text", "a.pdf", 1, 1, "Račice"),
      ).not.toContain("roku ");
    });
  });
});
