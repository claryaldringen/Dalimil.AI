import { describe, it, expect } from "vitest";
import { findPassages } from "../text-passages";

const TEXT = [
  "Obecní zpravodaj, číslo 3/2025.",
  "Zastupitelstvo schválilo rozpočet obce na rok 2025 ve výši 12 milionů korun.",
  "Hasiči uspořádali tradiční bál v sokolovně.",
  "Kanalizace v ulici Polní bude dokončena na podzim.",
  "Poděkování patří všem dobrovolníkům.",
].join("\n\n");

describe("findPassages", () => {
  it("finds the paragraph that matches the query", () => {
    const result = findPassages(TEXT, "kanalizace", 8000);
    expect(result).toContain("Kanalizace v ulici Polní");
    expect(result).not.toContain("Hasiči");
  });

  it("ignores case and diacritics", () => {
    const result = findPassages(TEXT, "zastupitelstvo rozpocet", 8000);
    expect(result).toContain("Zastupitelstvo schválilo rozpočet");
  });

  it("keeps the original order and marks gaps", () => {
    const result = findPassages(TEXT, "rozpočet kanalizace", 8000);
    expect(result).toBe(
      "Zastupitelstvo schválilo rozpočet obce na rok 2025 ve výši 12 milionů korun.\n\n…\n\nKanalizace v ulici Polní bude dokončena na podzim.",
    );
  });

  it("never returns more than maxChars", () => {
    const long = Array.from({ length: 200 }, (_, i) => `Kanalizace ${i}.`).join(
      "\n\n",
    );
    expect(findPassages(long, "kanalizace", 300).length).toBeLessThanOrEqual(
      300,
    );
  });

  it("returns the start of the text for an empty query", () => {
    expect(findPassages(TEXT, "", 20)).toBe(TEXT.slice(0, 20));
    expect(findPassages(TEXT, "  ", 20)).toBe(TEXT.slice(0, 20));
  });

  it("returns the start of the text when nothing matches", () => {
    expect(findPassages(TEXT, "fotbal", 20)).toBe(TEXT.slice(0, 20));
  });
});
