import { describe, it, expect } from "vitest";
import { buildSetupChatSystemPrompt } from "../setup-chat-system";

describe("buildSetupChatSystemPrompt", () => {
  it("walks through location, confirmation and the first chronicle", () => {
    const prompt = buildSetupChatSystemPrompt({
      currentYear: 2026,
      municipality: null,
    });
    for (const tool of [
      "requestLocation",
      "findMunicipalityByLocation",
      "searchMunicipality",
      "confirmMunicipality",
      "findWebsite",
      "setWebsite",
      "createFirstChronicle",
    ]) {
      expect(prompt).toContain(tool);
    }
    expect(prompt).toContain("2025");
    expect(prompt).toMatch(/formal/i);
  });

  it("states a confirmed municipality", () => {
    const prompt = buildSetupChatSystemPrompt({
      currentYear: 2026,
      municipality: {
        name: "Obec Kaliště",
        district: "Pelhřimov",
        websiteUrl: "https://www.kaliste.cz",
      },
    });
    expect(prompt).toContain("Obec Kaliště");
    expect(prompt).toContain("Pelhřimov");
    expect(prompt).toContain("https://www.kaliste.cz");
    expect(prompt).toMatch(/already confirmed/i);
  });
});
