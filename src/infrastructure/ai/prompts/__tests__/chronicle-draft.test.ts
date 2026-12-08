import { describe, it, expect } from "vitest";
import { buildSectionDraftPrompt } from "../chronicle-draft";

// ---------------------------------------------------------------------------
// buildSectionDraftPrompt — organizeByMonths
// ---------------------------------------------------------------------------

describe("buildSectionDraftPrompt organizeByMonths", () => {
  const baseInput = {
    municipalityName: "Testovice",
    year: 2024,
    period: null,
    sectionName: "Počasí",
    sectionDescription: "Přehled počasí",
    items: [
      {
        title: "Teplo",
        content: "Bylo teplo",
        type: "weather",
        date: null,
        category: null,
      },
    ],
  };

  it("includes month organization instruction when organizeByMonths is true", () => {
    const prompt = buildSectionDraftPrompt({
      ...baseInput,
      organizeByMonths: true,
    });
    expect(prompt).toContain("chronologicky po měsících");
  });

  it("does not include month instruction when organizeByMonths is false/undefined", () => {
    const prompt = buildSectionDraftPrompt({ ...baseInput });
    expect(prompt).not.toContain("chronologicky po měsících");

    const prompt2 = buildSectionDraftPrompt({
      ...baseInput,
      organizeByMonths: false,
    });
    expect(prompt2).not.toContain("chronologicky po měsících");
  });
});
