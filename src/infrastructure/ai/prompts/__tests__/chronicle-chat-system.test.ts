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

  it("says the chronicle is empty when it has no text", () => {
    const app = buildChronicleChatSystemPrompt({
      ...base,
      template: describeTemplate(null),
    });
    expect(app).toContain("The chronicle is still empty.");
  });
});
