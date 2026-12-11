import { describe, expect, it } from "vitest";
import {
  describeTemplate,
  templateToStyleText,
  type TemplateInput,
} from "@/application/chronicle/template";
import { buildChronicleChatSystemPrompt } from "../chronicle-chat-system";
import { CHRONICLE_WORKFLOW, WORKFLOW_RULES } from "../chronicle-workflow";

const ch = (name: string, children: string[] = []) => ({
  name,
  description: `Co patří do kapitoly ${name}.`,
  ...(children.length
    ? {
        children: children.map((c) => ({
          name: c,
          description: "Podkapitola.",
        })),
      }
    : {}),
});

const TEMPLATE: TemplateInput = {
  chapters: [
    ch("Úvod", ["Volby"]),
    ch("Obecní záležitosti"),
    ch("Školství", ["Mateřská škola"]),
    ch("Různé"),
  ],
  style: { tone: "Tón: věcný, úřední" },
};

const base = {
  municipalityName: "Testov",
  year: 2025,
  period: null,
  outline: [] as string[],
  municipalitySummary: null as string | null,
  hasTemplate: true,
  template: describeTemplate(templateToStyleText(TEMPLATE)),
};

const prompt = (over: Partial<typeof base> & Record<string, unknown> = {}) =>
  buildChronicleChatSystemPrompt({ ...base, ...over });

describe("buildChronicleChatSystemPrompt", () => {
  it("keeps the instructions short", () => {
    const instructions = prompt().split("## Chapters")[0];
    expect(instructions.length).toBeLessThan(2600);
  });

  it("says the rules of the conversation word for word, as the MCP instructions do", () => {
    const app = prompt();
    for (const rule of [
      WORKFLOW_RULES.narrate,
      WORKFLOW_RULES.guide,
      WORKFLOW_RULES.onlyTrueFacts,
      WORKFLOW_RULES.searchTheWeb,
      WORKFLOW_RULES.talkAboutTheYear,
      WORKFLOW_RULES.userDecides,
      WORKFLOW_RULES.personalData,
    ]) {
      expect(app).toContain(rule);
      expect(CHRONICLE_WORKFLOW).toContain(rule);
    }
  });

  it("leaves the style to the writer", () => {
    expect(prompt()).not.toContain("věcný, úřední");
  });

  it("lists the template's chapters while the chronicle is empty", () => {
    const app = prompt();
    expect(app).toContain("- Školství\n   - Mateřská škola");
    expect(app).toContain("The chronicle is still empty");
  });

  it("lists the chronicle's own outline once it has text", () => {
    const app = prompt({ outline: ["# Úvod", "## Povodeň", "# Různé"] });
    expect(app).toContain("# Úvod\n## Povodeň\n# Různé");
    expect(app).not.toContain("Mateřská škola");
    expect(app).not.toContain("still empty");
  });

  it("gathers the sources that make sense before asking, in an empty chronicle", () => {
    const app = prompt();
    expect(app).toMatch(/gather the sources that make sense for the year/);
    expect(app).toContain("need no permission");
    expect(prompt({ outline: ["# Úvod"] })).not.toMatch(/gather the sources/);
  });

  it("asks how to write the chronicle when the municipality has no template", () => {
    const app = prompt({
      hasTemplate: false,
      template: describeTemplate(null),
    });
    expect(app).toContain("no template yet");
    expect(app).toContain("useOlderChronicle");
    expect(app).toContain("saveTemplate");
    expect(app).toMatch(/default chapters/);
    expect(app).toMatch(/samples/);
  });

  it("keeps the template the municipality has unless the user wants otherwise", () => {
    const app = prompt();
    expect(app).not.toContain("no template yet");
    expect(app).toContain("keep its chapters and style");
  });

  it("names the public data the writer cannot get, and why", () => {
    const app = prompt({
      unavailablePublicData: [
        "Rozpočet obce (Monitor státní pokladny): chybí IČO obce",
      ],
    });
    expect(app).toContain(
      "Public data the writer cannot get: Rozpočet obce (Monitor státní pokladny): chybí IČO obce",
    );
    expect(app).not.toContain("not downloaded yet");
  });

  it("says nothing about public data when the writer gets all of it", () => {
    const app = prompt({ unavailablePublicData: [] });
    expect(app).not.toContain("Public data the writer cannot get");
    expect(prompt()).not.toContain("Public data the writer cannot get");
  });

  it("names the municipality's website, or says there is none", () => {
    expect(prompt({ websiteUrl: "https://www.kaliste.cz" })).toContain(
      "https://www.kaliste.cz",
    );
    expect(prompt({ websiteUrl: null })).toMatch(/no website saved/i);
  });

  it("reads a page before it uses it, and searches with the app's tools", () => {
    const app = prompt();
    expect(app).toContain("webSearch");
    expect(app).toContain("webFetch");
    expect(app).toContain("sourceUrl");
  });

  it("names a source by what it is, never as materials", () => {
    const app = prompt();
    expect(app).toContain(
      'name a source by what it is, such as "zápis ze zastupitelstva" – never "podklady" or "materiály"',
    );
    expect(app).not.toMatch(/say "podklady"/);
  });

  it("offers answers it can name as buttons", () => {
    expect(prompt()).toContain(
      "When the user picks from answers you can name, offer them as buttons with offerChoices.",
    );
  });

  it("leaves the chronicle text to the writer", () => {
    const app = prompt();
    expect(app).toContain("writeChronicle");
    expect(app).toContain("writeSection");
    expect(app).toMatch(/never write the chronicle text yourself/);
  });

  it("tells about the municipality when there is a summary", () => {
    expect(prompt({ municipalitySummary: "Obec leží u řeky." })).toContain(
      "Obec leží u řeky.",
    );
  });
});

describe("CHRONICLE_WORKFLOW public data", () => {
  it("does not send Claude Code to download public data", () => {
    expect(CHRONICLE_WORKFLOW).not.toContain("fetch_public_data");
    expect(CHRONICLE_WORKFLOW).toContain("they include the year's public data");
  });
});
