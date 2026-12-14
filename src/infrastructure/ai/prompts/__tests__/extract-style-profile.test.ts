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

  it("describes tables by their columns, not by what the file's text left of them", () => {
    // Račice 2024: "Tabulky … jsou řádky s pořadím a hodnotami oddělenými
    // tabulátorem" – the writer copied the extraction's lines as the style.
    const prompt = buildStyleProfilePrompt("Volby\n\n1. \tANO 2011 \t17");
    expect(prompt).toContain(
      "Tabulky popiš jejich sloupci a pořadím sloupců (např. „rozpočet jako tabulka se sloupci Položka a Částka“), nikdy tabulátory, mezerami mezi hodnotami ani zalomením řádků: text je vytažený ze souboru (PDF, Word), kde se tabulky rozpadly na řádky – to je vada převodu, ne styl kroniky.",
    );
  });

  it("keeps lasting entities only in keyTerms", () => {
    const prompt = buildStyleProfilePrompt("Úvod");
    expect(prompt).toContain(
      "jen trvalé entity (místa, organizace, instituce) – žádná čísla, data ani jednorázové události",
    );
  });
});
