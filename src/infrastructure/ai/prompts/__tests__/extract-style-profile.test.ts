import { describe, expect, it } from "vitest";
import { buildStyleProfilePrompt } from "../extract-style-profile";

describe("buildStyleProfilePrompt", () => {
  it("asks for chapter descriptions that hold for any year, without that year's events", () => {
    // The template is reused for later years: a description that retells the
    // old chronicle ("a new bus stop by the playground") leaks its content
    // into the next chronicle.
    const prompt = buildStyleProfilePrompt("Úvod\n\nRok 2019 …");
    expect(prompt).toContain(
      "description popisuje, JAKÝ obsah do sekce patří v každém ročníku",
    );
    expect(prompt).toContain(
      "nikdy konkrétní události, data, čísla ani jména z tohoto ročníku",
    );
  });

  it("keeps lasting entities only in keyTerms", () => {
    const prompt = buildStyleProfilePrompt("Úvod");
    expect(prompt).toContain(
      "jen trvalé entity (místa, organizace, instituce) – žádná čísla, data ani jednorázové události",
    );
  });
});
