import { describe, expect, it } from "vitest";
import type { ModelMessage } from "ai";
import { buildChapterMessages, buildPlanMessages } from "../chronicle-writer";

const prefix = {
  guide: "GUIDE",
  materials: "[a] 2025-03-01 | event | kultura | web obce\nPouť",
  municipalityContext: "Obec u řeky.",
};

type Part = { type: "text"; text: string; providerOptions?: unknown };
const parts = (message: ModelMessage) => message.content as Part[];

describe("chronicle writer messages", () => {
  it("marks the materials for prompt caching and puts the task after them", () => {
    const msgs = buildChapterMessages({
      ...prefix,
      outline: ["# Úvod"],
      currentText: "# Úvod",
      chapter: "Úvod",
    });
    expect(msgs[0]).toMatchObject({ role: "system" });
    expect(msgs[0].content).toContain("GUIDE");
    const [materials, task] = parts(msgs[1]);
    expect(materials.text).toContain("[a] 2025-03-01");
    expect(materials.text).toContain("Obec u řeky.");
    expect(materials.providerOptions).toEqual({
      anthropic: { cacheControl: { type: "ephemeral" } },
    });
    expect(task.text).toContain('"# Úvod"');
    expect(task.text).not.toContain("[a] 2025-03-01");
  });

  it("writes a subchapter under its own heading, with the user's wishes", () => {
    const msgs = buildChapterMessages({
      ...prefix,
      outline: ["# Úvod", "## Události v Česku"],
      currentText: "# Úvod\n\n## Události v Česku\n\nVolby.",
      chapter: "Události v Česku",
      level: 2,
      instructions: "Doplň celostátní události roku.",
    });
    const task = parts(msgs[1])[1].text;
    expect(task).toContain('starts with "## Události v Česku"');
    expect(task).not.toContain('"# Události v Česku"');
    expect(task).toContain("Doplň celostátní události roku.");
  });

  it("keeps the cached prefix identical across chapters and the plan", () => {
    const a = buildChapterMessages({
      ...prefix,
      outline: ["# Úvod"],
      currentText: "x",
      chapter: "Úvod",
    });
    const b = buildChapterMessages({
      ...prefix,
      outline: ["# Úvod", "# Školství"],
      currentText: "y",
      chapter: "Školství",
    });
    const p = buildPlanMessages({ ...prefix, outline: ["# Úvod"] });
    for (const other of [b, p]) {
      expect(other[0]).toEqual(a[0]);
      expect(parts(other[1])[0]).toEqual(parts(a[1])[0]);
    }
  });

  it("passes the user's wishes to the chapter task", () => {
    const msgs = buildChapterMessages({
      ...prefix,
      outline: [],
      currentText: "",
      chapter: "Úvod",
      instructions: "Kratší.",
    });
    expect(parts(msgs[1])[1].text).toContain("Kratší.");
  });

  it("leaves out the municipality when nothing is known about it", () => {
    const msgs = buildPlanMessages({
      ...prefix,
      municipalityContext: null,
      outline: [],
    });
    expect(parts(msgs[1])[0].text).not.toContain("O OBCI");
  });
});
