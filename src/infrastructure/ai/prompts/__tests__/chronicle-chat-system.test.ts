import { describe, expect, it } from "vitest";
import {
  describeTemplate,
  templateToStyleText,
  type TemplateInput,
} from "@/application/chronicle/template";
import { buildChronicleChatSystemPrompt } from "../chronicle-chat-system";
import { CHRONICLE_WORKFLOW, WORKFLOW_RULES } from "../chronicle-workflow";

const base = {
  municipalityName: "Testov",
  year: 2025,
  period: null,
  style: "Tón: věcný",
  outline: [] as string[],
  municipalitySummary: null,
};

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

describe("buildChronicleChatSystemPrompt", () => {
  it("says every shared workflow rule, as the MCP instructions do", () => {
    const app = buildChronicleChatSystemPrompt({
      ...base,
      template: describeTemplate(null),
    });
    for (const rule of Object.values(WORKFLOW_RULES)) {
      expect(app).toContain(rule);
      expect(CHRONICLE_WORKFLOW).toContain(rule);
    }
  });

  it("asks for an older chronicle when the municipality has no template", () => {
    const app = buildChronicleChatSystemPrompt({
      ...base,
      template: describeTemplate(null),
    });
    expect(app).toContain("no template yet");
    expect(app).toContain("useOlderChronicle");
  });

  it("lists the template chapters, the style and the current outline", () => {
    const styleText = templateToStyleText({
      chapters: [
        ch("Úvod"),
        ch("Školství", ["Mateřská škola"]),
        ch("Kultura"),
        ch("Různé"),
      ],
      style: { tone: "věcný" },
    } as TemplateInput);
    const app = buildChronicleChatSystemPrompt({
      ...base,
      template: describeTemplate(styleText),
      outline: ["# Úvod"],
    });
    expect(app).toContain("Mateřská škola");
    expect(app).toContain("Tón: věcný");
    expect(app).toContain("# Úvod");
    expect(app).not.toContain("no template yet");
  });

  it("names the workflow tools of the app and none of the old pipeline", () => {
    const app = buildChronicleChatSystemPrompt({
      ...base,
      template: describeTemplate(null),
    });
    for (const tool of [
      "fetchPublicData",
      "getSources",
      "useOlderChronicle",
      "saveTemplate",
      "planChronicle",
      "saveFacts",
      "setChapters",
      "writeChronicle",
      "writeSection",
    ]) {
      expect(app).toContain(tool);
    }
    expect(app).not.toContain("generateChronicle");
  });

  it("searches the materials before asking the user", () => {
    const app = buildChronicleChatSystemPrompt({
      ...base,
      template: describeTemplate(null),
    });
    expect(app).toContain(
      "Before asking the user about something, call searchMaterials",
    );
  });

  it("searches the internet for what the materials cannot know", () => {
    const app = buildChronicleChatSystemPrompt({
      ...base,
      template: describeTemplate(null),
    });
    expect(app).toContain("webSearch");
    expect(app).toContain("sourceUrl");
  });

  it("reads a page before it saves what the page says", () => {
    const app = buildChronicleChatSystemPrompt({
      ...base,
      template: describeTemplate(null),
    });
    expect(app).toContain("read it with webFetch");
    expect(app).toContain("a search result alone is not enough");
  });

  it("looks at the year's events among the materials before the internet", () => {
    const app = buildChronicleChatSystemPrompt({
      ...base,
      template: describeTemplate(null),
    });
    expect(app).toContain("call searchMaterials with events");
    expect(app).toContain("before you write about them");
  });

  it("downloads public data that is still missing, whenever it is", () => {
    const app = buildChronicleChatSystemPrompt({
      ...base,
      outline: ["# Úvod"],
      template: describeTemplate(null),
      missingPublicData: ["Události v ČR a ve světě (Wikipedie)"],
    });
    expect(app).toContain(
      "Public data not downloaded yet: Události v ČR a ve světě (Wikipedie).",
    );
    expect(app).toContain(
      "When the current state lists public data not downloaded yet",
    );
  });

  it("talks with the user about the year, not about the materials", () => {
    const app = buildChronicleChatSystemPrompt({
      ...base,
      template: describeTemplate(null),
    });
    expect(app).toContain(
      "Talk with the user about the municipality's year and the chronicle, not about your materials",
    );
    expect(CHRONICLE_WORKFLOW).toContain(
      "Talk with the user about the municipality's year and the chronicle, not about your materials",
    );
    expect(app).not.toContain("what you found and what is missing");
    expect(app).not.toContain("because there were no materials");
  });

  it("looks after the materials itself and leaves the user out of it", () => {
    const app = buildChronicleChatSystemPrompt({
      ...base,
      template: describeTemplate(null),
    });
    expect(app).toContain("removeFacts");
    expect(app).toContain(
      "Never ask the user to check, approve, edit or delete materials",
    );
    expect(app).not.toContain("Podklady → Fakta");
  });

  it("says the chronicle is empty when it has no text", () => {
    const app = buildChronicleChatSystemPrompt({
      ...base,
      template: describeTemplate(null),
    });
    expect(app).toContain("The chronicle is still empty.");
  });

  it("tells Dalimil to say what he does before and after each step", () => {
    const app = buildChronicleChatSystemPrompt({
      ...base,
      template: describeTemplate(null),
    });
    expect(app).toContain(WORKFLOW_RULES.narrate);
    expect(app).toContain(WORKFLOW_RULES.guide);
    expect(CHRONICLE_WORKFLOW).toContain(WORKFLOW_RULES.narrate);
  });

  it("starts a new chronicle by gathering the sources before asking", () => {
    const app = buildChronicleChatSystemPrompt({
      ...base,
      template: describeTemplate(null),
    });
    const start = app.indexOf("fetchPublicData");
    expect(start).toBeGreaterThan(-1);
    expect(app.indexOf("getSources", start)).toBeGreaterThan(start);
    expect(app).toMatch(/chronicle-created/);
  });

  it("moves on with the default chapters when there is no older chronicle", () => {
    const app = buildChronicleChatSystemPrompt({
      ...base,
      template: describeTemplate(null),
    });
    expect(app).toMatch(/no older chronicle/i);
    expect(app).toMatch(/default chapters/i);
    expect(app).toMatch(/do not ask (for it )?again/i);
  });

  it("asks before writing when the plan's questions are open", () => {
    const app = buildChronicleChatSystemPrompt({
      ...base,
      template: describeTemplate(null),
    });
    expect(app).toContain("offerChoices");
    expect(app).toContain("Nejdřív se zeptejte");
    expect(app).toContain("Napište to s tím, co je");
  });

  it("reads the website after the public data when the municipality has one", () => {
    const app = buildChronicleChatSystemPrompt({
      ...base,
      websiteUrl: "https://www.kaliste.cz",
      template: describeTemplate(null),
    });
    const fetch = app.indexOf("fetchPublicData");
    const read = app.indexOf("readWebsite", fetch);
    expect(read).toBeGreaterThan(fetch);
    expect(app.indexOf("getSources", read)).toBeGreaterThan(read);
    expect(app).toContain("https://www.kaliste.cz");
  });

  it("reads the year's documents on the website after its pages", () => {
    const app = buildChronicleChatSystemPrompt({
      ...base,
      websiteUrl: "https://www.kaliste.cz",
      template: describeTemplate(null),
    });
    const read = app.indexOf("readWebsite");
    const documents = app.indexOf("readWebsiteDocuments", read + 1);
    expect(documents).toBeGreaterThan(read);
    expect(app.indexOf("getSources", documents)).toBeGreaterThan(documents);
  });

  it("skips the website when the municipality has none", () => {
    const app = buildChronicleChatSystemPrompt({
      ...base,
      websiteUrl: null,
      template: describeTemplate(null),
    });
    expect(app).toMatch(/no website saved/i);
  });

  it("says what the website added once it has been read", () => {
    const app = buildChronicleChatSystemPrompt({
      ...base,
      template: describeTemplate(null),
    });
    expect(app).toMatch(/website has (now )?been read/i);
  });
});
