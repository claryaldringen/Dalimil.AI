import { describe, it, expect } from "vitest";
import { templateToStyleText } from "@/application/chronicle/template";
import { buildChronicleGuide } from "../chronicle-guide";
import {
  CHRONICLE_WORKFLOW,
  WORKFLOW_RULES,
  buildMcpInstructions,
} from "../chronicle-workflow";

const styleText = templateToStyleText({
  chapters: [
    { name: "Úvod", description: "Rok v obci a ve světě." },
    {
      name: "Obecní samospráva",
      description: "Zastupitelstvo a úřad.",
      lengthGuidance: "2–3 odstavce",
    },
    { name: "Spolky", description: "Hasiči, sokol, myslivci." },
    { name: "Počasí", description: "Počasí po měsících." },
  ],
  style: { tone: "věcný a vlídný", tense: "minulý čas" },
});

describe("buildChronicleGuide", () => {
  const guide = buildChronicleGuide({
    municipalityName: "Dolní Lhota",
    year: 2025,
    styleText,
  });

  it("names the municipality, the year and every chapter", () => {
    expect(guide).toContain("Dolní Lhota");
    expect(guide).toContain("2025");
    for (const name of ["Úvod", "Obecní samospráva", "Spolky", "Počasí"]) {
      expect(guide).toContain(`# ${name}`);
    }
    expect(guide).toContain("Zastupitelstvo a úřad.");
    expect(guide).toContain("2–3 odstavce");
  });

  it("carries the template's style", () => {
    expect(guide).toContain("věcný a vlídný");
  });

  it("states the truthfulness rules and the format", () => {
    expect(guide).toContain("nikdy nevymýšlej");
    expect(guide).toContain(
      "Jména, čísla a data ber z podkladů, webu obce a veřejných dat, ne ze současného textu kroniky",
    );
    expect(guide).toContain("Markdown");
    expect(guide).toContain("##");
  });

  it("uses the default chapters and style without a template", () => {
    const fallback = buildChronicleGuide({
      municipalityName: "Dolní Lhota",
      year: 2025,
      styleText: null,
    });
    expect(fallback).toContain("# Úvod");
    expect(fallback).toContain("# Hospodaření obce");
    expect(fallback).toContain("Formální kronikářský jazyk");
  });

  it("passes a plain-text style profile through", () => {
    const plain = buildChronicleGuide({
      municipalityName: "Dolní Lhota",
      year: 2025,
      styleText: "Píše se stručně, s důrazem na spolkový život.",
    });
    expect(plain).toContain("Píše se stručně, s důrazem na spolkový život.");
  });
});

describe("tables", () => {
  it("are Markdown pipe tables with a header row, whatever the style shows", () => {
    // The style of an older chronicle read from a PDF describes its tables
    // as lines with tabs (Račice 2024): what the text extraction left.
    const guide = buildChronicleGuide({
      municipalityName: "Račice",
      year: 2024,
      styleText: templateToStyleText({
        chapters: [
          { name: "Úvod", description: "Rok v obci." },
          { name: "Volby", description: "Výsledky voleb v obci." },
          { name: "Hospodaření obce", description: "Rozpočet." },
          { name: "Počasí", description: "Počasí po měsících." },
        ],
        style: {
          paragraphStyle:
            "Tabulky (výsledky voleb, rozpočet, pohyb obyvatel) jsou řádky s pořadím a hodnotami oddělenými tabulátorem.",
        },
      }),
    });
    expect(guide).toContain(
      "- Tabulka je vždy markdownová tabulka se svislítky a řádkem záhlaví: „| Pořadí | Strana | Počet hlasů | Procento |“, pod ním „|---|---|---|---|“, před ní i za ní prázdný řádek.",
    );
    expect(guide).toContain(
      "Nikdy ji nepiš jako řádky s hodnotami oddělenými tabulátorem nebo mezerami, ani když to tak ukazuje styl: vzor přečtený ze souboru starší kroniky (PDF, Word) může tabulky ukazovat jako řádky – ber z něj jen sloupce a jejich pořadí.",
    );
    // The rule follows the style, under FORMÁT.
    expect(guide.indexOf("svislítky")).toBeGreaterThan(
      guide.indexOf("tabulátorem."),
    );
  });
});

describe("chapter descriptions", () => {
  it("says the descriptions are no facts about this year", () => {
    const guide = buildChronicleGuide({
      municipalityName: "Dolní Lhota",
      year: 2025,
      styleText: null,
    });
    expect(guide).toContain(
      "Popisy pod kapitolami říkají jen, jaký obsah do kapitoly patří; nejsou to fakta o tomto roce.",
    );
  });
});

describe("what a chronicle is", () => {
  const guide = buildChronicleGuide({
    municipalityName: "Dolní Lhota",
    year: 2025,
    styleText: null,
  });

  it("asks for what changed the municipality, not the office's routine", () => {
    expect(guide).toContain("Vybírej.");
    expect(guide).toContain("Co se nestalo");
  });

  it("asks for how a matter ended, not for what was announced or ordered", () => {
    expect(guide).toContain("Zadání není provedení");
    expect(guide).toContain("jak to dopadlo, a napiš výsledek");
  });

  it("keeps the source out of the text, but says whose the statistics are", () => {
    expect(guide).toContain("Do textu nepatří ani stopa zdroje");
    expect(guide).toContain("řekni jednou a krátce, čí jsou");
  });

  it("describes an event by what happened at it, not by how it was announced", () => {
    expect(guide).toContain("Akce se popisuje tím, co se na ní dělo");
  });
});

describe("personal data and older chronicles", () => {
  const guide = buildChronicleGuide({
    municipalityName: "Dolní Lhota",
    year: 2025,
    styleText: null,
  });

  it("keeps lists of living people out without their consent", () => {
    expect(guide).toContain("bez jejich souhlasu");
    expect(guide).toContain("jubilant");
    expect(guide).toContain("se jménem a funkcí");
  });

  it("takes an older chronicle's content only when it is among the materials", () => {
    expect(guide).not.toContain("nikdy její obsah");
    expect(guide).toContain("jen když je mezi podklady");
  });
});

describe("buildMcpInstructions", () => {
  it("leaves to the user how an older chronicle is used", () => {
    expect(CHRONICLE_WORKFLOW).toContain(WORKFLOW_RULES.userDecides);
    expect(CHRONICLE_WORKFLOW).not.toContain("never its content");
  });

  it("keeps personal data of living people out of the chronicle", () => {
    expect(CHRONICLE_WORKFLOW).toContain(WORKFLOW_RULES.personalData);
  });

  it("contains the workflow", () => {
    expect(buildMcpInstructions({ recordExchange: false })).toContain(
      CHRONICLE_WORKFLOW,
    );
  });

  it("asks clients without the plugin to record the conversation", () => {
    expect(buildMcpInstructions({ recordExchange: true })).toContain(
      "record_exchange",
    );
    expect(buildMcpInstructions({ recordExchange: false })).not.toContain(
      "record_exchange",
    );
  });

  it("names the steps of the workflow with the tools", () => {
    for (const tool of [
      "open_chronicle",
      "read_materials",
      "save_template",
      "save_facts",
      "set_chapters",
      "save_section",
      "add_document",
      "close_chronicle",
    ]) {
      expect(CHRONICLE_WORKFLOW).toContain(tool);
    }
  });
});

describe("the guide of a town", () => {
  it("is titled and chaptered as a town's chronicle", () => {
    const guide = buildChronicleGuide({
      municipalityName: "Město Štíty",
      year: 2023,
      styleText: null,
    });
    expect(guide).toContain("KRONIKA MĚSTA Štíty ZA ROK 2023");
    expect(guide).toContain("Městský úřad");
    expect(guide).not.toContain("Obecní úřad");
  });

  it("keeps a village's guide as it was", () => {
    const guide = buildChronicleGuide({
      municipalityName: "Obec Oslavice",
      year: 2022,
      styleText: null,
    });
    expect(guide).toContain("KRONIKA OBCE Oslavice ZA ROK 2022");
    expect(guide).toContain("Obecní úřad");
  });
});
