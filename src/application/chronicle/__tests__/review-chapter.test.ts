import { describe, it, expect, vi, afterEach } from "vitest";
import { applyReviewFixes, reviewChapter } from "../review-chapter";
import type { ChapterReview } from "@/domain/services/ai-service";
import type { ActivityItem } from "@/lib/activity";
import { currentUsageScope, withUsageScope } from "@/lib/usage-scope";

const prefix = {
  guide: "guide",
  materials: "materials",
  website: "website",
  municipalityContext: "ctx",
  publicData: "public data",
};
const chapterText = "# K\n\nRozpočet 2024 schválen.";

function input(extra: Record<string, unknown> = {}) {
  return {
    prefix,
    chapter: "K",
    chapterText,
    chronicleText: `# Kronika\n\n${chapterText}`,
    instructions: "stručně",
    facts: ["fakt"],
    ...extra,
  };
}

function deps(result: ChapterReview | Error) {
  const fn = vi.fn(async () => {
    if (result instanceof Error) throw result;
    return result;
  });
  return { aiService: { reviewChapter: fn }, fn };
}

afterEach(() => vi.restoreAllMocks());

describe("applyReviewFixes", () => {
  it("replaces a passage found once", () => {
    const fix = {
      quote: "Rozpočet 2024",
      replacement: "Rozpočet 2025",
      reason: "r",
    };
    const out = applyReviewFixes(chapterText, [fix]);
    expect(out.text).toBe("# K\n\nRozpočet 2025 schválen.");
    expect(out.applied).toEqual([fix]);
  });

  it("leaves no hanging comma or double space where a passage was removed", () => {
    const text =
      "# K\n\nTřetí se na zkoušky připravovala, a v lednu začaly tréninky. Pak přišel ples a zábava.";
    const out = applyReviewFixes(text, [
      { quote: "a v lednu začaly tréninky", replacement: "", reason: "r" },
      { quote: "přišel ples a", replacement: "", reason: "r" },
    ]);
    expect(out.text).toBe(
      "# K\n\nTřetí se na zkoušky připravovala. Pak zábava.",
    );
  });

  it("applies a fix whose quote was cut with the line break after it", () => {
    const out = applyReviewFixes("# K\n\nPrvní. Druhá.", [
      { quote: "První. Druhá.\n", replacement: "První.", reason: "r" },
    ]);
    expect(out.text).toBe("# K\n\nPrvní.");
  });

  it("leaves no run of empty lines where a paragraph was removed", () => {
    const out = applyReviewFixes("# K\n\nPrvní.\n\nDruhý.\n\nTřetí.", [
      { quote: "Druhý.", replacement: "", reason: "r" },
    ]);
    expect(out.text).toBe("# K\n\nPrvní.\n\nTřetí.");
  });

  it("skips a passage that is missing or found twice", () => {
    const text = "# K\n\nA a A.";
    const out = applyReviewFixes(text, [
      { quote: "A", replacement: "B", reason: "r" },
      { quote: "nic", replacement: "B", reason: "r" },
    ]);
    expect(out.text).toBe(text);
    expect(out.applied).toEqual([]);
  });

  it("skips an empty passage and one that does not change", () => {
    const out = applyReviewFixes(chapterText, [
      { quote: "", replacement: "x", reason: "r" },
      { quote: "schválen", replacement: "schválen", reason: "r" },
    ]);
    expect(out.text).toBe(chapterText);
    expect(out.applied).toEqual([]);
  });

  it("skips a fix that changes the heading line", () => {
    const out = applyReviewFixes(chapterText, [
      { quote: "# K\n\nRozpočet", replacement: "# L\n\nRozpočet", reason: "r" },
    ]);
    expect(out.text).toBe(chapterText);
    expect(out.applied).toEqual([]);
  });

  it("skips a fix that starts at the heading's line break", () => {
    const out = applyReviewFixes(chapterText, [
      { quote: "\n\nRozpočet 2024", replacement: "Rozpočet 2025", reason: "r" },
    ]);
    expect(out.text).toBe(chapterText);
    expect(out.applied).toEqual([]);
  });

  it("applies the fixes in order on the text left by the previous ones", () => {
    const out = applyReviewFixes(chapterText, [
      { quote: "2024", replacement: "2025", reason: "a" },
      { quote: "2025 schválen", replacement: "2025 přijat", reason: "b" },
    ]);
    expect(out.text).toBe("# K\n\nRozpočet 2025 přijat.");
    expect(out.applied).toHaveLength(2);
  });
});

describe("applyReviewFixes in a table", () => {
  // The reviewer's fixes are exact replacements: one that follows a template
  // showing tables as lines would take a table apart.
  const table = [
    "| Pořadí | Strana | Počet hlasů |",
    "|---|---|---|",
    "| 1. | ANO 2011 | 17 |",
    "| 2. | SPOLU | 12 |",
  ].join("\n");
  const text = `# Volby\n\nÚčast byla 67 osob.\n\n${table}\n\nVolby proběhly klidně.`;
  const fix = (quote: string, replacement: string) => ({
    quote,
    replacement,
    reason: "r",
  });

  it("fixes a row or a cell's text", () => {
    const fixes = [
      fix("| 2. | SPOLU | 12 |", "| 2. | SPOLU | 13 |"),
      fix("ANO 2011 | 17", "ANO 2011 | 18"),
    ];
    const out = applyReviewFixes(text, fixes);
    expect(out.applied).toEqual(fixes);
    expect(out.text).toContain("| 1. | ANO 2011 | 18 |\n| 2. | SPOLU | 13 |");
  });

  it("skips a fix that turns table rows into lines", () => {
    const out = applyReviewFixes(text, [
      fix(
        "| 1. | ANO 2011 | 17 |\n| 2. | SPOLU | 12 |",
        "1.\tANO 2011\t17\n2.\tSPOLU\t12",
      ),
    ]);
    expect(out.text).toBe(text);
    expect(out.applied).toEqual([]);
  });

  it("skips a fix that drops a row, a column or splits the table", () => {
    const out = applyReviewFixes(text, [
      fix(
        "| 1. | ANO 2011 | 17 |\n| 2. | SPOLU | 12 |",
        "| 1. | ANO 2011 | 17 |",
      ),
      fix("ANO 2011 | 17", "ANO 2011 17"),
      fix("| 1. | ANO 2011 | 17 |\n", "| 1. | ANO 2011 | 17 |\n\n"),
    ]);
    expect(out.text).toBe(text);
    expect(out.applied).toEqual([]);
  });

  it("skips a fix that takes away the blank line around the table", () => {
    const out = applyReviewFixes(text, [
      fix("67 osob.\n\n| Pořadí", "67 osob.\n| Pořadí"),
      fix("| 12 |\n\nVolby", "| 12 |\nVolby"),
    ]);
    expect(out.text).toBe(text);
    expect(out.applied).toEqual([]);
  });

  it("turns lines with tabs into a table", () => {
    const lines = "1.\t1211\t1 883 773 Kč\n2.\t1121\t940 520 Kč";
    const budget = `# Hospodaření obce\n\nHlavní příjmy:\n\n${lines}\n\nKonec.`;
    const pipeTable =
      "| Pořadí | Položka | Částka |\n|---|---|---|\n| 1. | 1211 | 1 883 773 Kč |\n| 2. | 1121 | 940 520 Kč |";
    const out = applyReviewFixes(budget, [fix(lines, pipeTable)]);
    expect(out.text).toBe(
      `# Hospodaření obce\n\nHlavní příjmy:\n\n${pipeTable}\n\nKonec.`,
    );
  });
});

describe("reviewChapter", () => {
  it("has Sonnet read the chapter as its editor, then as its reader", async () => {
    const d = deps({ fixes: [], questions: [] });
    await reviewChapter(d, input());
    expect(d.fn).toHaveBeenCalledTimes(2);
    expect(
      d.fn.mock.calls.map(
        (c) => (c as unknown as [string, { pass: string }])[1].pass,
      ),
    ).toEqual(["edit", "read"]);
    const [model, arg] = d.fn.mock.calls[0] as unknown as [
      string,
      Record<string, unknown>,
    ];
    expect(model).toBe("anthropic:claude-sonnet-5-5");
    expect(arg).toMatchObject({
      ...prefix,
      chapter: "K",
      chapterText,
      chronicleText: `# Kronika\n\n${chapterText}`,
      instructions: "stručně",
      facts: ["fakt"],
    });
  });

  it("records both readings as review, for the chronicle being written", async () => {
    const scopes: ReturnType<typeof currentUsageScope>[] = [];
    const d = {
      aiService: {
        reviewChapter: vi.fn(async () => {
          scopes.push(currentUsageScope());
          return { fixes: [], questions: [] };
        }),
      },
    };
    const writing = {
      userId: "u1",
      municipalityId: "m1",
      chronicleEntryId: "e1",
      purpose: "write" as const,
    };
    await withUsageScope(writing, () => reviewChapter(d, input()));
    expect(scopes).toEqual([
      { ...writing, purpose: "review" },
      { ...writing, purpose: "review" },
    ]);
  });

  it("returns the corrected chapter, the reasons and the questions", async () => {
    const d = deps({
      fixes: [
        { quote: "2024", replacement: "2025", reason: "Špatný rok" },
        { quote: "nenalezeno", replacement: "x", reason: "Přeskočeno" },
      ],
      questions: [{ quote: "schválen", question: "Kdy?" }],
    });
    const out = await reviewChapter(d, input());
    expect(out).toEqual({
      chapter: "K",
      reviewed: true,
      text: "# K\n\nRozpočet 2025 schválen.",
      applied: [{ quote: "2024", replacement: "2025", reason: "Špatný rok" }],
      fixes: ["Špatný rok"],
      questions: ["Kdy?"],
    });
  });

  it("keeps the chapter when the review fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const d = deps(new Error("boom"));
    const out = await reviewChapter(d, input());
    expect(d.fn).toHaveBeenCalledTimes(2);
    expect(out).toMatchObject({
      reviewed: false,
      text: chapterText,
      applied: [],
      fixes: [],
      questions: [],
    });
  });

  it("gives the reader the chapter as the editor left it", async () => {
    const text = "# K\n\nObec prodala parcelu 12/3. Hasiči slavily výročí.";
    const fn = vi.fn(async (_m: string, i: { pass: string }) =>
      i.pass === "edit"
        ? {
            fixes: [
              {
                quote: "Obec prodala parcelu 12/3. ",
                replacement: "",
                reason: "e",
              },
            ],
            questions: [{ quote: "a", question: "Jak to dopadlo?" }],
          }
        : {
            fixes: [{ quote: "slavily", replacement: "slavili", reason: "r" }],
            questions: [
              { quote: "a", question: "Jak to dopadlo?" },
              { quote: "b", question: "Kdy?" },
            ],
          },
    );
    const out = await reviewChapter(
      { aiService: { reviewChapter: fn } },
      input({ chapterText: text, chronicleText: `# Úvod\n\n${text}` }),
    );
    const read = fn.mock.calls[1][1] as unknown as Record<string, string>;
    expect(read.chapterText).toBe("# K\n\nHasiči slavily výročí.");
    // What the editor cut and asked, so that the reader does not undo it.
    expect(read.edited).toEqual({
      cut: ["Obec prodala parcelu 12/3. "],
      asked: ["Jak to dopadlo?"],
    });
    expect(fn.mock.calls[0][1]).not.toHaveProperty("edited");
    expect(read.chronicleText).toBe("# Úvod\n\n# K\n\nHasiči slavily výročí.");
    expect(out.text).toBe("# K\n\nHasiči slavili výročí.");
    expect(out.fixes).toEqual(["e", "r"]);
    expect(out.questions).toEqual(["Jak to dopadlo?", "Kdy?"]);
    // Applied again in order, they give the same text.
    expect(applyReviewFixes(text, out.applied).text).toBe(out.text);
  });

  it("keeps one reading's fixes when the other fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const failing of ["edit", "read"]) {
      const fn = vi.fn(async (_m: string, i: { pass: string }) => {
        if (i.pass === failing) throw new Error("boom");
        return {
          fixes: [{ quote: "2024", replacement: "2025", reason: i.pass }],
          questions: [],
        };
      });
      const out = await reviewChapter(
        { aiService: { reviewChapter: fn } },
        input(),
      );
      expect(fn).toHaveBeenCalledTimes(2);
      expect(out.reviewed).toBe(true);
      expect(out.text).toBe("# K\n\nRozpočet 2025 schválen.");
      expect(out.fixes).toEqual([failing === "edit" ? "read" : "edit"]);
    }
  });

  it("gives up after the time limit", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const aiService = {
      reviewChapter: vi.fn(
        (_m: string, _i: unknown, signal?: AbortSignal) =>
          new Promise<ChapterReview>((_, reject) => {
            signal?.addEventListener("abort", () => reject(signal.reason));
          }),
      ),
    };
    const out = await reviewChapter({ aiService }, input({ timeoutMs: 10 }));
    expect(out.reviewed).toBe(false);
    expect(out.text).toBe(chapterText);
  });

  it("throws when the writing was aborted", async () => {
    const controller = new AbortController();
    const aiService = {
      reviewChapter: vi.fn(
        (_m: string, _i: unknown, signal?: AbortSignal) =>
          new Promise<ChapterReview>((_, reject) => {
            signal?.addEventListener("abort", () => reject(signal.reason));
          }),
      ),
    };
    const promise = reviewChapter(
      { aiService },
      input({ abortSignal: controller.signal }),
    );
    controller.abort(new Error("stop"));
    await expect(promise).rejects.toThrow("stop");
  });

  it("reports the review", async () => {
    const items: ActivityItem[] = [];
    const report = (i: ActivityItem) => items.push(i);
    await reviewChapter(
      deps({
        fixes: [{ quote: "2024", replacement: "2025", reason: "r" }],
        questions: [{ quote: "a", question: "q" }],
      }),
      input({ report }),
    );
    expect(items).toEqual([
      { label: "Kontrola: K", state: "running" },
      { label: "Kontrola: K", state: "done", note: "1 oprava, 1 otázka" },
    ]);

    items.length = 0;
    await reviewChapter(deps({ fixes: [], questions: [] }), input({ report }));
    expect(items[1]).toEqual({
      label: "Kontrola: K",
      state: "done",
      note: "bez připomínek",
    });

    items.length = 0;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await reviewChapter(deps(new Error("x")), input({ report }));
    expect(items[1]).toEqual({
      label: "Kontrola: K",
      state: "failed",
      note: "nepodařilo se",
    });
  });
});
