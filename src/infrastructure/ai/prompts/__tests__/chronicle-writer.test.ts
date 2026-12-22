import { describe, expect, it } from "vitest";
import type { ModelMessage } from "ai";
import { ORIGIN_LABELS } from "@/application/chronicle/materials";
import {
  buildAssignTopicsMessages,
  buildChapterMessages,
  buildReadChronicleMessages,
  topicAssignmentSchema,
  buildPlanMessages,
  buildReviewMessages,
  chapterReviewSchema,
  chroniclePlanSchema,
} from "../chronicle-writer";

const prefix = {
  guide: "GUIDE",
  materials: "[a] 2025-03-01 | event | kultura | nahraný soubor\nPouť",
  website: "[w] 2025-05-01 | event | kultura | web obce\nHasičské cvičení",
  municipalityContext: "Obec u řeky.",
  publicData: "## Počasí (ČHMÚ): teď se nepodařilo stáhnout (výpadek)",
};

type Part = { type: "text"; text: string; providerOptions?: unknown };
const parts = (message: ModelMessage) => message.content as Part[];

describe("the cached first part", () => {
  const builders = {
    chapter: () =>
      buildChapterMessages({
        ...prefix,
        outline: [],
        currentText: "",
        chapter: "Úvod",
      }),
    plan: () => buildPlanMessages({ ...prefix, outline: [] }),
    review: () =>
      buildReviewMessages({
        ...prefix,
        chapter: "Úvod",
        chapterText: "# Úvod\n\nText.",
        chronicleText: "# Úvod\n\nText.",
        pass: "edit",
      }),
  };

  it.each(Object.entries(builders))(
    "%s: what the user gave, the website, the municipality and the public data, in this order",
    (_name, build) => {
      const cached = parts(build()[1])[0].text;
      const order = [
        "OD UŽIVATELE:\n[a] 2025-03-01",
        "WEB OBCE:\n[w] 2025-05-01",
        "O OBCI:\nObec u řeky.",
        "VEŘEJNÁ DATA:\n## Počasí (ČHMÚ)",
      ].map((block) => cached.indexOf(block));
      expect(order.every((at) => at >= 0)).toBe(true);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
      expect(cached).not.toContain("PODKLADY:");
    },
  );

  it("says when the website gave nothing", () => {
    const cached = parts(
      buildPlanMessages({ ...prefix, website: "", outline: [] })[1],
    )[0].text;
    expect(cached).toContain("WEB OBCE:\n(nic)\n\nO OBCI:");
  });

  it.each(Object.entries(builders))(
    "%s: every table is a Markdown pipe table, whatever the template shows",
    (_name, build) => {
      // A template read from an older chronicle's PDF shows its tables as
      // lines with tabs (Račice 2024): what the text extraction left of them.
      const system = build()[0].content as string;
      expect(system).toContain(
        "Write every table as a Markdown pipe table with a header row (`| Pořadí | Strana | Počet hlasů | Procento |`, then `|---|---|---|---|`)",
      );
      expect(system).toContain(
        "a template read from an older chronicle's file (PDF, Word) may show tables as lines with tabs or spaces: take from it only the columns and their order.",
      );
    },
  );

  it("tells the writer to use only facts from the three sources", () => {
    const system = builders.chapter()[0].content as string;
    expect(system).toContain(
      "Use only facts from these sources and from the user",
    );
    for (const source of ["OD UŽIVATELE", "WEB OBCE", "VEŘEJNÁ DATA"]) {
      expect(system).toContain(source);
    }
  });
});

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

  it("takes names, numbers and dates from the materials, not from the current text", () => {
    const task = parts(
      buildChapterMessages({
        ...prefix,
        outline: ["# Hospodaření"],
        currentText: "# Hospodaření\n\nPříjmy 5 000 000 Kč.",
        chapter: "Hospodaření",
        instructions: "Částky přepiš přesně, jak jsou v současném textu.",
      })[1],
    )[1].text;
    expect(task).toContain(
      "Take every name, number and date from the materials or the user's facts, never from the current text",
    );
    expect(task).toContain(
      "the materials are right – also when the wishes say to keep the text's own",
    );
  });

  it("leaves out the municipality when nothing is known about it", () => {
    const msgs = buildPlanMessages({
      ...prefix,
      municipalityContext: null,
      outline: [],
    });
    expect(parts(msgs[1])[0].text).not.toContain("O OBCI");
  });

  it("never turns a public source that failed into a question", () => {
    const task = parts(buildPlanMessages({ ...prefix, outline: [] })[1])[1]
      .text;
    expect(task).toContain(
      "A public source that could not be downloaded is never a question for the user",
    );
  });

  it("asks for what no public source says: people's year, how events went, village life", () => {
    const task = parts(buildPlanMessages({ ...prefix, outline: [] })[1])[1]
      .text;
    expect(task).toContain("společenská kronika");
    expect(task).toContain("how the year's events went");
  });

  it("asks for the plan as a JSON object in plain text", () => {
    const task = parts(buildPlanMessages({ ...prefix, outline: [] })[1])[1]
      .text;
    expect(task).toContain("only the JSON object, no other text");
    expect(task.trimEnd().endsWith("characters.")).toBe(true);
    for (const key of ["extraChapters", "after", "missing", "questions"]) {
      expect(task).toContain(`"${key}"`);
    }
  });
});

describe("chroniclePlanSchema", () => {
  const chapter = { name: "Povodeň", reason: "Září 2025", after: null };
  const long = "x".repeat(301);

  it("keeps the first 8 chapters and 20 chapters with questions", () => {
    const plan = chroniclePlanSchema.parse({
      extraChapters: Array(9).fill(chapter),
      missing: Array(21).fill({ chapter: "Školství", questions: ["Kolik?"] }),
    });
    expect(plan.extraChapters).toHaveLength(8);
    expect(plan.missing).toHaveLength(20);
  });

  it("drops an over-long entry, not the whole plan", () => {
    const plan = chroniclePlanSchema.parse({
      extraChapters: [{ ...chapter, reason: long }, chapter],
      missing: [
        { chapter: long, questions: ["Kolik?"] },
        {
          chapter: "Školství",
          questions: [long, "1?", "2?", "3?", "4?", "5?", "6?"],
        },
      ],
    });
    expect(plan).toEqual({
      extraChapters: [chapter],
      missing: [
        { chapter: "Školství", questions: ["1?", "2?", "3?", "4?", "5?"] },
      ],
    });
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
    pass: "read" as const,
  };
  const task = () => parts(buildReviewMessages(input)[1])[1].text;
  const editTask = () =>
    parts(buildReviewMessages({ ...input, pass: "edit" })[1])[1].text;

  it("gives the editor only the cutting and the reader only the reading", () => {
    expect(
      editTask().startsWith("You are now the editor of this chronicle"),
    ).toBe(true);
    expect(editTask()).toContain("the register of contracts");
    expect(editTask()).toContain("Removing is the rule");
    expect(editTask()).not.toContain("Czech spelling, grammar");
    expect(task()).toContain("Czech spelling, grammar");
    expect(task()).not.toContain("the register of contracts");
    for (const t of [task(), editTask()]) {
      expect(t).toContain(chapterText);
      expect(t).toContain("Never make a sentence less certain");
      expect(t).toContain('{"fixes": [');
    }
  });

  it("tells the reader what the editor cut and asked", () => {
    const read = parts(
      buildReviewMessages({
        ...input,
        edited: { cut: ["Obec prodala parcelu 12/3. "], asked: ["Kdy?"] },
      })[1],
    )[1].text;
    expect(read).toContain(
      "Do not put any of it back, in other words either:\n- Obec prodala parcelu 12/3.",
    );
    expect(read).toContain("do not ask the same thing again:\n- Kdy?");
    expect(task()).not.toContain("THE EDITOR");
  });

  it("leaves what the chapter lacks to the reader", () => {
    const topics = [
      { topic: "Znak a vlajka obce", chapter: "Obecní záležitosti" },
    ];
    const edit = parts(
      buildReviewMessages({ ...input, topics, pass: "edit" })[1],
    )[1].text;
    expect(edit).not.toContain("read it for what it lacks");
  });

  it("has the reader add what the chapter's own matters lack", () => {
    const withTopics = parts(
      buildReviewMessages({
        ...input,
        topics: [
          { topic: "Znak a vlajka obce", chapter: "Obecní záležitosti" },
          { topic: "Oprava lávky", chapter: "Výstavba, doprava, spoje" },
        ],
      })[1],
    )[1].text;
    expect(withTopics).toContain("read it for what it lacks");
    expect(withTopics).toContain("- Znak a vlajka obce");
    expect(withTopics).not.toContain("- Oprava lávky");
    expect(task()).not.toContain("read it for what it lacks");
  });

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

  it("treats what the user told as true, by each item's origin", () => {
    expect(task()).toContain(
      `An item whose origin is "${ORIGIN_LABELS.manual}" or "${ORIGIN_LABELS.question}" is what the user told: true by definition. Never change a passage that says what such an item says.`,
    );
    // The origin is the last field of the item's first line.
    expect(task()).toContain(
      "An item's origin is the last field of its first line (`[id] date | type | category | origin`).",
    );
    // The block heading is not such a mark: the block also holds files,
    // Claude Code documents and facts from the internet.
    expect(task()).toContain(
      "The heading OD UŽIVATELE does not make an item the user's words",
    );
    expect(task()).not.toContain('Materials marked "od uživatele"');
  });

  it("keeps a table a pipe table and turns lines with tabs into one", () => {
    // Its fixes are exact replacements: one that follows a template showing
    // tables as lines with tabs would take the table apart again.
    expect(task()).toContain(
      "Tables stay Markdown pipe tables: a fix inside a table quotes and replaces whole rows, pipes included, and never turns a table into lines.",
    );
    expect(task()).toContain(
      "A table written as lines of values separated by tabs or spaces is a clear fix: replace those lines with the pipe table.",
    );
  });

  it("names a source by what it is, never as materials", () => {
    expect(task()).toContain('"zápis ze zastupitelstva"');
    expect(task()).toContain('never use the words "podklady" or "materiály"');
  });

  it("has the editor take out what a chronicle leaves out", () => {
    expect(editTask()).toContain("a matter told meeting by meeting");
    expect(editTask()).toContain(
      "what was only announced, ordered or approved",
    );
    expect(editTask()).toContain(
      "do not remove a work, a purchase or an event because its end is missing",
    );
  });

  it("keeps both from hedging and the editor from leaving broken sentences", () => {
    expect(task()).toContain(
      "Never make a sentence less certain than the writer wrote it",
    );
    expect(editTask()).toContain("Cut whole sentences");
  });

  it("asks for the review as a JSON object in plain text", () => {
    expect(task()).toContain("Give at most 12 fixes and 3 questions");
    expect(task()).toContain("only the JSON object, no other text");
    expect(
      task()
        .trimEnd()
        .endsWith(
          '{"fixes": [{"quote": "…", "replacement": "…", "reason": "…"}], "questions": [{"quote": "…", "question": "…"}]}',
        ),
    ).toBe(true);
  });
});

describe("chapterReviewSchema", () => {
  const fix = { quote: "a", replacement: "b", reason: "c" };
  const question = { quote: "a", question: "b?" };

  it("keeps the first 12 fixes and 3 questions", () => {
    const review = chapterReviewSchema.parse({
      fixes: Array.from({ length: 13 }, (_, i) => ({ ...fix, reason: `${i}` })),
      questions: Array(4).fill(question),
    });
    expect(review.fixes.map((f) => f.reason)).toEqual(
      Array.from({ length: 12 }, (_, i) => `${i}`),
    );
    expect(review.questions).toHaveLength(3);
    expect(chapterReviewSchema.parse({ fixes: [], questions: [] })).toEqual({
      fixes: [],
      questions: [],
    });
  });

  it("drops an over-long entry, not the whole review", () => {
    const review = chapterReviewSchema.parse({
      fixes: [
        { ...fix, quote: "x".repeat(1501) },
        { ...fix, replacement: "x".repeat(3001) },
        { ...fix, reason: "x".repeat(301) },
        { ...fix, quote: "x".repeat(1500), replacement: "y".repeat(3000) },
      ],
      questions: [
        { ...question, quote: "x".repeat(1501) },
        { ...question, question: "x".repeat(301) },
        question,
      ],
    });
    expect(review).toEqual({
      fixes: [
        { ...fix, quote: "x".repeat(1500), replacement: "y".repeat(3000) },
      ],
      questions: [question],
    });
  });

  it("rejects an answer without the lists", () => {
    expect(chapterReviewSchema.safeParse({ fixes: [] }).success).toBe(false);
  });
});

describe("the year's matters given to chapters", () => {
  const topics = [
    { topic: "Oprava mostu", chapter: "Výstavba" },
    { topic: "Pouť", chapter: "Veřejný život" },
  ];
  const last = (messages: ModelMessage[]) => parts(messages[1])[1].text;

  it("asks with the chapters and the current text", () => {
    const task = last(
      buildAssignTopicsMessages({
        ...prefix,
        chapters: ["Úvod", "Výstavba"],
        currentText: "# Úvod\n\nText.",
      }),
    );
    expect(task).toContain('CHAPTERS: "Úvod", "Výstavba".');
    expect(task).toContain("# Úvod\n\nText.");
    expect(task).toContain('{"topics": [');
  });

  it("tells the chapter's writer where each matter is told", () => {
    const base = { ...prefix, outline: [], currentText: "", chapter: "Úvod" };
    expect(last(buildChapterMessages({ ...base, topics }))).toContain(
      "- Oprava mostu → Výstavba\n- Pouť → Veřejný život",
    );
    expect(last(buildChapterMessages(base))).not.toContain("MATTERS");
    expect(last(buildChapterMessages({ ...base, topics: [] }))).not.toContain(
      "MATTERS",
    );
  });

  it("tells the reader of the whole chronicle which chapter keeps a matter", () => {
    const base = { ...prefix, chronicleText: "# Úvod", chapters: ["Úvod"] };
    expect(last(buildReadChronicleMessages({ ...base, topics }))).toContain(
      "- Oprava mostu → Výstavba",
    );
    expect(last(buildReadChronicleMessages(base))).not.toContain("→");
  });

  it("drops an over-long topic and keeps at most thirty", () => {
    const many = Array.from({ length: 40 }, (_, i) => ({
      topic: `T${i}`,
      chapter: "A",
    }));
    const parsed = topicAssignmentSchema.parse({
      topics: [{ topic: "x".repeat(301), chapter: "A" }, ...many],
    });
    expect(parsed.topics).toHaveLength(30);
    expect(parsed.topics[0].topic).toBe("T0");
  });
});
