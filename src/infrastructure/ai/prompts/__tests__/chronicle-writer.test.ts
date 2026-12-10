import { describe, expect, it } from "vitest";
import type { ModelMessage } from "ai";
import {
  buildChapterMessages,
  buildPlanMessages,
  buildReviewMessages,
  chapterReviewSchema,
} from "../chronicle-writer";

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

describe("buildReviewMessages", () => {
  const chapterText = "# Obecní záležitosti\n\nZastupitelstvo se sešlo 5x.";
  const chronicleText = "# Úvod\n\nRok začal.\n\n" + chapterText;
  const input = {
    ...prefix,
    chapter: "Obecní záležitosti",
    chapterText,
    chronicleText,
    facts: ["Pavla Pichlerová byla zastupitelkou."],
    instructions: "Doplň zastupitele.",
  };
  const task = () => parts(buildReviewMessages(input)[1])[1].text;

  it("starts exactly like the writer, so the materials stay cached", () => {
    const writer = buildChapterMessages({
      ...prefix,
      outline: [],
      currentText: "",
      chapter: "Obecní záležitosti",
    });
    const review = buildReviewMessages(input);
    expect(review[0]).toEqual(writer[0]);
    expect(parts(review[1])[0]).toEqual(parts(writer[1])[0]);
  });

  it("gives the reviewer its role after the materials", () => {
    expect(
      task().startsWith(
        "You are now the second reader of this chronicle, not its writer.",
      ),
    ).toBe(true);
  });

  it("shows the chapter and the whole chronicle", () => {
    expect(task()).toContain(chapterText);
    expect(task()).toContain(chronicleText);
  });

  it("keeps the user's facts and wishes", () => {
    expect(task()).toContain("Pavla Pichlerová byla zastupitelkou.");
    expect(task()).toContain("Doplň zastupitele.");
    expect(task()).toContain(
      "Never change what the user's facts or wishes say.",
    );
  });

  it("does not check every claim against the materials", () => {
    expect(task()).toContain("Do not check every claim against the materials.");
  });

  it("limits the findings", () => {
    const fix = { quote: "a", replacement: "b", reason: "c" };
    const question = { quote: "a", question: "b?" };
    expect(
      chapterReviewSchema.safeParse({
        fixes: Array(8).fill(fix),
        questions: [],
      }).success,
    ).toBe(false);
    expect(
      chapterReviewSchema.safeParse({
        fixes: [],
        questions: Array(4).fill(question),
      }).success,
    ).toBe(false);
    expect(
      chapterReviewSchema.safeParse({ fixes: [], questions: [] }).success,
    ).toBe(true);
  });
});
