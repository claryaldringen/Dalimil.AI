import { describe, it, expect } from "vitest";
import { buildSetupChatSystemPrompt } from "../setup-chat-system";

describe("buildSetupChatSystemPrompt", () => {
  it("walks a user without municipalities through location, confirmation and the chronicle", () => {
    const prompt = buildSetupChatSystemPrompt({
      currentYear: 2026,
      municipalities: [],
      settled: null,
    });
    for (const tool of [
      "requestLocation",
      "findMunicipalityByLocation",
      "searchMunicipality",
      "confirmMunicipality",
      "findWebsite",
      "setWebsite",
      "createChronicle",
      "openChronicle",
    ]) {
      expect(prompt).toContain(tool);
    }
    expect(prompt).toContain("2025");
    expect(prompt).toMatch(/formal/i);
    expect(prompt).toMatch(/no municipality yet/i);
  });

  it("offers the user's municipalities with their ids", () => {
    const prompt = buildSetupChatSystemPrompt({
      currentYear: 2026,
      municipalities: [
        { id: "m1", name: "Obec Kaliště", district: "Pelhřimov" },
        { id: "m2", name: "Testovací obec", district: null },
      ],
      settled: null,
    });
    expect(prompt).toContain("offerChoices");
    expect(prompt).toContain("useMunicipality");
    expect(prompt).toContain('"m1"');
    expect(prompt).toContain("Obec Kaliště");
    expect(prompt).toContain('"other"');
    expect(prompt).toContain("Jiná obec");
  });

  it("skips the municipality question when it is settled", () => {
    const prompt = buildSetupChatSystemPrompt({
      currentYear: 2026,
      municipalities: [
        { id: "m1", name: "Obec Kaliště", district: "Pelhřimov" },
      ],
      settled: {
        id: "m1",
        name: "Obec Kaliště",
        district: "Pelhřimov",
        websiteUrl: "https://www.kaliste.cz",
        existingYears: [2024, 2023],
      },
    });
    expect(prompt).toContain("Obec Kaliště");
    expect(prompt).toContain("Pelhřimov");
    expect(prompt).toMatch(/do not ask which municipality/i);
    expect(prompt).toContain("2024, 2023");
  });
});
