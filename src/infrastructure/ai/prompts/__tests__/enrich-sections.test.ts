import { describe, expect, it } from "vitest";
import { buildEnrichSectionPrompt } from "../enrich-sections";

describe("buildEnrichSectionPrompt", () => {
  // Račice 2024: the section's text came from a PDF, its table as lines with
  // tabs, and the template quoted those lines as the section's style.
  const prompt = buildEnrichSectionPrompt({
    level: 2,
    name: "Výsledky voleb do Evropského parlamentu",
    content:
      "Volební účast byla 67 osob tj. 47,52% oprávněných voličů.\nPořadí Strana/Kandidátka \tPočet hlasů Procento hlasů\n1. \tANO 2011 \t17 \t25,4 %",
  });

  it("describes a table by its columns and their order", () => {
    expect(prompt).toContain(
      "Tabulku popiš v description jejími sloupci a jejich pořadím (např. „tabulka se sloupci Pořadí, Strana, Počet hlasů, Procento“), nikdy tabulátory, mezerami ani zalomením řádků: text je vytažený ze souboru (PDF, Word), kde se tabulky rozpadly na řádky – to je vada převodu, ne styl kroniky.",
    );
  });

  it("quotes no table rows as the section's style", () => {
    expect(prompt).toContain(
      "Řádky a záhlaví tabulek necituj v exemplars ani v typicalPhrases.",
    );
  });
});
