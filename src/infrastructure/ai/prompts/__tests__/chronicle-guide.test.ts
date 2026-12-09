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
      "fetch_public_data",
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
