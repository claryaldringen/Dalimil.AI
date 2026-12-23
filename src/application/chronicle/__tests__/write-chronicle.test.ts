import { beforeEach, describe, expect, it, vi } from "vitest";
import type { KnowledgeItem } from "@/domain/entities";
import type {
  ChapterReview,
  AssignTopicsInput,
  ChronicleRead,
  TopicAssignment,
  ReadChronicleInput,
  ReviewChapterInput,
  WriteChapterInput,
} from "@/domain/services/ai-service";
import { NotFoundError } from "@/domain/errors";
import type { ChronicleEvent } from "@/lib/chronicle-chat";
import { currentUsageScope, withUsageScope } from "@/lib/usage-scope";
import { DEFAULT_CHRONICLE_SECTIONS } from "@/infrastructure/ai/prompts/chronicle-draft";
import { fetchByTitle } from "@/infrastructure/wikipedia/wikipedia-client";
import { clearPublicDataCache } from "../../public-data/load-public-data";
import { MATERIALS_BUDGET_CHARS } from "../materials";
import { PUBLIC_SOURCE_LABELS } from "../../public-data/types";
import { fakePublicDataDeps } from "../../public-data/__tests__/fake-public-data";
import { writeChronicle, type WriteChronicleInput } from "../write-chronicle";

vi.mock("@/infrastructure/wikipedia/wikipedia-client", () => ({
  fetchByTitle: vi.fn(async () => null),
}));

beforeEach(() => {
  clearPublicDataCache();
  vi.mocked(fetchByTitle).mockReset().mockResolvedValue(null);
});

/** What the fake model does for a chapter: text, an error, or a function. */
type Step = string | Error | Promise<string> | (() => string);

const EMPTY_REVIEW: ChapterReview = { fixes: [], questions: [] };

/** The second reader's fix of "Napsáno." in chapter text. */
const FIX: ChapterReview = {
  fixes: [
    { quote: "Napsáno.", replacement: "Napsáno správně.", reason: "Upřesnění" },
  ],
  questions: [],
};

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

/** Lets every pending promise callback run. */
const nextTurn = () => new Promise<void>((r) => setTimeout(r, 0));

function material(
  id: string,
  year: number,
  chars = 20,
  sourceType: KnowledgeItem["sourceType"] = "upload",
): KnowledgeItem {
  return {
    id,
    municipalityId: "m1",
    title: `Podklad ${id}`,
    content: "x".repeat(chars),
    type: "event",
    category: "kultura",
    sourceType,
    sourceId: null,
    sourceUrl: null,
    contentHash: null,
    date: new Date(year, 4, 1),
    dateEnd: null,
    confidence: 1,
    verified: false,
    relevance: 1,
    tags: [],
    metadata: {},
    createdBy: "u1",
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function setup(
  content: string,
  script: Record<string, Step | Step[]>,
  items: KnowledgeItem[] = [],
  budgetChars?: number,
) {
  const entry = {
    id: "e1",
    municipalityId: "m1",
    title: "Kronika 2025",
    content,
    year: 2025,
    period: null,
  };
  const calls: WriteChapterInput[] = [];
  const attempts: Record<string, number> = {};
  const publicData = fakePublicDataDeps();
  const deps = {
    ...publicData,
    budgetChars,
    chronicleEntryRepository: {
      findById: vi.fn(async () => ({ ...entry })),
      update: vi.fn(async (_id: string, data: { content?: string }) => {
        if (data.content !== undefined) entry.content = data.content;
        return { ...entry };
      }),
    },
    municipalityRepository: {
      findById: vi.fn(async () => ({
        id: "m1",
        name: "Testov",
        aiModelId: null,
        chronicleStyleText: null,
        context: null,
      })),
    },
    knowledgeItemRepository: {
      findByMunicipality: vi.fn(async () => items),
    },
    aiService: {
      streamChapter: vi.fn((_modelId: string, input: WriteChapterInput) => {
        calls.push(input);
        const steps = script[input.chapter];
        const n = (attempts[input.chapter] =
          (attempts[input.chapter] ?? 0) + 1);
        const step = Array.isArray(steps) ? steps[n - 1] : steps;
        let result: Promise<string>;
        try {
          const value = typeof step === "function" ? step() : (step ?? "");
          result =
            value instanceof Error
              ? Promise.reject(value)
              : Promise.resolve(value);
        } catch (e) {
          result = Promise.reject(e);
        }
        result.catch(() => {});
        return {
          textStream: (async function* () {
            const text = await result.catch(() => "");
            if (text) yield text;
          })(),
          finalResult: result.then((text) => ({
            content: text,
            tokensUsed: 0,
            model: "m",
            durationMs: 0,
          })),
        };
      }),
      reviewChapter: vi.fn(
        async (
          _modelId: string,
          _input: ReviewChapterInput,
          _signal?: AbortSignal,
        ): Promise<ChapterReview> => EMPTY_REVIEW,
      ),
      readChronicle: vi.fn(
        async (
          _modelId: string,
          _input: ReadChronicleInput,
          _signal?: AbortSignal,
        ): Promise<ChronicleRead> => ({ fixes: [] }),
      ),
      assignTopics: vi.fn(
        async (
          _modelId: string,
          _input: AssignTopicsInput,
          _signal?: AbortSignal,
        ): Promise<TopicAssignment> => ({ topics: [] }),
      ),
    },
  };
  return {
    deps: deps as never,
    entry,
    calls,
    reviewChapter: deps.aiService.reviewChapter,
    readChronicle: deps.aiService.readChronicle,
    assignTopics: deps.aiService.assignTopics,
    streamChapter: deps.aiService.streamChapter,
    update: deps.chronicleEntryRepository.update,
    publicData,
  };
}

const input = (
  overrides: Partial<WriteChronicleInput> = {},
): WriteChronicleInput => ({
  entryId: "e1",
  municipalityId: "m1",
  abortSignal: new AbortController().signal,
  ...overrides,
});

const noop = () => {};

describe("writeChronicle", () => {
  it("writes only chapters without text, in order", async () => {
    const { deps, entry, calls } = setup(
      "# Úvod\n\nHotový text.\n\n# Školství\n\n# Různé\n",
      { Školství: "# Školství\n\nŠkola.", Různé: "# Různé\n\nJiné." },
    );
    const r = await writeChronicle(deps, input(), noop);
    expect(calls.map((c) => c.chapter)).toEqual(["Školství", "Různé"]);
    expect(r.written).toEqual(["Školství", "Různé"]);
    expect(r.skippedWithText).toEqual(["Úvod"]);
    expect(entry.content).toContain("Hotový text.");
    expect(entry.content).toContain("Škola.");
    expect(entry.content).toContain("Jiné.");
  });

  it("rewrites a chapter with text when the user names it", async () => {
    const { deps, entry, calls } = setup("# Úvod\n\nStarý.\n\n# Různé\n", {
      Úvod: "# Úvod\n\nNový.",
    });
    await writeChronicle(deps, input({ chapters: ["úvod"] }), noop);
    expect(calls.map((c) => c.chapter)).toEqual(["Úvod"]);
    expect(entry.content).toContain("Nový.");
    expect(entry.content).not.toContain("Starý.");
  });

  it("reports a named chapter that the text does not have", async () => {
    const { deps, calls } = setup("# Úvod\n", {});
    const r = await writeChronicle(
      deps,
      input({ chapters: ["Povodeň"] }),
      noop,
    );
    expect(calls).toHaveLength(0);
    expect(r.failed).toEqual([
      {
        chapter: "Povodeň",
        error:
          "Kapitola „Povodeň“ v textu není – nejdřív ji přidejte do osnovy.",
      },
    ]);
  });

  it("passes all materials and the same guide to every chapter", async () => {
    const items = [
      material("a1", 2025),
      material("a2", 2025),
      material("old1", 2019),
    ];
    const { deps, calls } = setup(
      "# A\n\n# B\n",
      { A: "# A\n\nx", B: "# B\n\ny" },
      items,
    );
    await writeChronicle(deps, input(), noop);
    expect(calls[0].materials).toBe(calls[1].materials);
    expect(calls[0].guide).toBe(calls[1].guide);
    expect(calls[0].guide).toContain("Testov");
    expect(calls[0].materials).toContain("[a1]");
    expect(calls[0].materials).toContain("[a2]");
    expect(calls[0].materials).not.toContain("[old1]");
    expect(calls[1].currentText).toContain("# A\n\nx");
  });

  it("retries a failed chapter once and goes on with the next", async () => {
    const { deps, entry } = setup("# A\n\n# B\n\n# C\n", {
      A: [new Error("x"), "# A\n\nAA"],
      B: [new Error("y"), new Error("z")],
      C: "# C\n\nCC",
    });
    const events: ChronicleEvent[] = [];
    const r = await writeChronicle(deps, input(), (e) => events.push(e));
    expect(r.written).toEqual(["A", "C"]);
    expect(r.failed).toEqual([{ chapter: "B", error: "z" }]);
    expect(entry.content).toContain("AA");
    expect(entry.content).toContain("CC");
    expect(events.at(-1)).toMatchObject({
      kind: "generation-finished",
      ok: false,
    });
  });

  it("keeps edits made elsewhere while writing", async () => {
    const { deps, entry } = setup("# A\n\n# B\n\n# C\n\nRuční text.", {
      A: "# A\n\nAA",
      B: () => {
        entry.content = entry.content.replace("Ruční text.", "Ručně upraveno.");
        return "# B\n\nBB";
      },
    });
    await writeChronicle(deps, input({ chapters: ["A", "B"] }), noop);
    expect(entry.content).toContain("Ručně upraveno.");
    expect(entry.content).toContain("AA");
    expect(entry.content).toContain("BB");
  });

  it("saves a chapter in its place, not over a subchapter of the same name", async () => {
    const { deps, entry } = setup(
      "# Úvod\n\n## Volby\n\nStarý text.\n\n# Volby\n",
      { Volby: "# Volby\n\nNový text." },
    );
    const r = await writeChronicle(deps, input(), noop);
    expect(r.written).toEqual(["Volby"]);
    expect(entry.content).toBe(
      "# Úvod\n\n## Volby\n\nStarý text.\n\n# Volby\n\nNový text.",
    );
  });

  it("stops when aborted and saves no partial chapter", async () => {
    const controller = new AbortController();
    const { deps, entry, calls } = setup("# A\n\n# B\n", {
      A: () => {
        controller.abort();
        throw Object.assign(new Error("aborted"), { name: "AbortError" });
      },
      B: "# B\n\nBB",
    });
    const r = await writeChronicle(
      deps,
      input({ abortSignal: controller.signal }),
      noop,
    );
    expect(calls).toHaveLength(1);
    expect(r.aborted).toBe(true);
    expect(entry.content).toBe("# A\n\n# B\n");
  });

  it("applies the template chapters to a text without chapters", async () => {
    const { deps, entry, calls } = setup("Ručně psaný úvod.", {});
    const r = await writeChronicle(deps, input(), noop);
    expect(entry.content.startsWith("Ručně psaný úvod.")).toBe(true);
    expect(entry.content).toContain(`# ${DEFAULT_CHRONICLE_SECTIONS[0].name}`);
    expect(calls[0].chapter).toBe(DEFAULT_CHRONICLE_SECTIONS[0].name);
    expect(r.empty).toHaveLength(DEFAULT_CHRONICLE_SECTIONS.length);
  });

  it("leaves a chapter empty when the model writes no text", async () => {
    const { deps, entry } = setup("# A\n", { A: "# A\n\n" });
    const r = await writeChronicle(deps, input(), noop);
    expect(r.empty).toEqual(["A"]);
    expect(entry.content).toBe("# A\n");
  });

  it("tells the result what was shortened", async () => {
    const items = Array.from({ length: 100 }, (_, i) =>
      material(`m${i}`, 2025, 5000),
    );
    const { deps } = setup("# A\n", { A: "# A\n\nx" }, items, 50_000);
    const r = await writeChronicle(deps, input(), noop);
    expect(r.materialsNote).toMatch(
      /^Note: 100 of 100 materials were shortened/,
    );
  });

  it("shows its progress in the chronicle column", async () => {
    const { deps } = setup("# A\n", { A: "# A\n\nAA" });
    const events: ChronicleEvent[] = [];
    await writeChronicle(deps, input(), (e) => events.push(e));
    expect(events.map((e) => e.kind)).toEqual([
      "generation-started",
      "generation-step",
      "generation-text",
      "content-updated",
      "generation-finished",
    ]);
    expect(events[1]).toMatchObject({ chapter: "A", totalSteps: 1 });
  });

  it("announces the chapter again when it tries it once more", async () => {
    const { deps } = setup("# A\n", { A: [new Error("timeout"), "# A\n\nAA"] });
    const events: ChronicleEvent[] = [];
    await writeChronicle(deps, input(), (e) => events.push(e));
    expect(events.filter((e) => e.kind === "generation-step")).toEqual([
      { kind: "generation-step", chapter: "A", totalSteps: 1 },
      { kind: "generation-step", chapter: "A", totalSteps: 1 },
    ]);
  });

  it("refuses another municipality's chronicle", async () => {
    const { deps, publicData } = setup("# A\n", {});
    await expect(
      writeChronicle(deps, input({ municipalityId: "other" }), noop),
    ).rejects.toThrow(NotFoundError);
    expect(fetchByTitle).not.toHaveBeenCalled();
    expect(publicData.chmuService.fetchDailyWeather).not.toHaveBeenCalled();
  });
});

describe("writeChronicle sources", () => {
  it("gives the writer the website and the public data next to what the user gave", async () => {
    const items = [
      material("u1", 2025),
      material("w1", 2025, 20, "crawl"),
      material("api1", 2025, 20, "api"),
    ];
    const { deps, calls } = setup("# A\n", { A: "# A\n\nx" }, items);
    await writeChronicle(deps, input(), noop);
    expect(calls[0].materials).toContain("[u1]");
    expect(calls[0].materials).not.toContain("[w1]");
    expect(calls[0].website).toContain("[w1]");
    expect(calls[0].website).not.toContain("[u1]");
    // Public data is downloaded, never read from stored items.
    expect(JSON.stringify(calls[0])).not.toContain("[api1]");
    expect(calls[0].publicData).toContain(
      `## ${PUBLIC_SOURCE_LABELS.weather}: pro rok 2025 nic`,
    );
  });

  /** The user's materials and the website as the writer got them. */
  const blocks = (call: WriteChapterInput) => ({
    materials: call.materials.split("\n\nNote: ")[0],
    website: call.website.split("\n\nNote: ")[0],
  });
  const uploads = (n: number) =>
    Array.from({ length: n }, (_, i) => material(`u${i}`, 2025, 5000));
  const pages = (n: number, chars = 5000) =>
    Array.from({ length: n }, (_, i) =>
      material(`w${i}`, 2025, chars, "crawl"),
    );

  it("gives the user's materials the whole budget without a website", async () => {
    const { deps, calls } = setup("# A\n", { A: "# A\n\nx" }, uploads(60));
    const r = await writeChronicle(deps, input(), noop);
    const { materials } = blocks(calls[0]);
    expect(materials.length).toBeLessThanOrEqual(MATERIALS_BUDGET_CHARS);
    expect(materials.length).toBeGreaterThan(230_000);
    expect(calls[0].website).toBe("");
    expect(r.materialsNote).toMatch(/^Note: 60 of 60 materials were shortened/);
  });

  it("caps the website at a third and gives the user's materials the rest", async () => {
    const { deps, calls } = setup("# A\n", { A: "# A\n\nx" }, [
      ...uploads(60),
      ...pages(20),
    ]);
    const r = await writeChronicle(deps, input(), noop);
    const { materials, website } = blocks(calls[0]);
    expect(website.length).toBeLessThanOrEqual(80_000);
    expect(website.length).toBeGreaterThan(75_000);
    // The notes come on top, as they always did.
    expect(materials.length + website.length).toBeLessThanOrEqual(
      MATERIALS_BUDGET_CHARS,
    );
    expect(materials.length).toBeGreaterThan(155_000);
    expect(r.materialsNote).toMatch(/60 of 60 materials were shortened/);
    expect(r.materialsNote).toMatch(/20 of 20 website extracts were shortened/);
  });

  it("gives the website what the user's materials leave free", async () => {
    // Nothing from the user: the website is not held to a third.
    const { deps, calls } = setup("# A\n", { A: "# A\n\nx" }, pages(30));
    const r = await writeChronicle(deps, input(), noop);
    const { website } = blocks(calls[0]);
    expect(website.length).toBeGreaterThan(150_000);
    expect(website.length).toBeLessThanOrEqual(MATERIALS_BUDGET_CHARS);
    expect(r.materialsNote).toBeNull();
  });

  it("gives the user's materials what a small website leaves", async () => {
    const { deps, calls } = setup("# A\n", { A: "# A\n\nx" }, [
      ...uploads(60),
      ...pages(2, 1000),
    ]);
    await writeChronicle(deps, input(), noop);
    const { materials, website } = blocks(calls[0]);
    expect(calls[0].website).toBe(website);
    expect(materials.length + website.length).toBeLessThanOrEqual(
      MATERIALS_BUDGET_CHARS,
    );
    expect(materials.length).toBeGreaterThan(230_000);
  });

  it("downloads the public data once for all chapters and their reviews", async () => {
    // A failed download is never cached: a second load would ask again.
    vi.mocked(fetchByTitle).mockRejectedValue(new Error("Wikipedie mlčí"));
    const { deps, calls, reviewChapter } = setup("# A\n\n# B\n", {
      A: "# A\n\nAA",
      B: "# B\n\nBB",
    });
    await writeChronicle(deps, input(), noop);
    expect(calls).toHaveLength(2);
    expect(reviewChapter).toHaveBeenCalledTimes(4);
    // One load: an attempt and its one retry.
    expect(fetchByTitle).toHaveBeenCalledTimes(2);
    const reviewed = reviewChapter.mock.calls.map(([, review]) => review);
    for (const call of [calls[1], ...reviewed]) {
      expect(call.publicData).toBe(calls[0].publicData);
    }
  });

  it("names the public sources it could not download", async () => {
    vi.mocked(fetchByTitle).mockRejectedValue(new Error("Wikipedie mlčí"));
    const { deps, calls } = setup("# A\n", { A: "# A\n\nAA" });
    const r = await writeChronicle(deps, input(), noop);
    expect(r.failedSources).toEqual([PUBLIC_SOURCE_LABELS.wikipedia]);
    expect(r.written).toEqual(["A"]);
    expect(calls[0].publicData).toContain(
      `## ${PUBLIC_SOURCE_LABELS.wikipedia}: teď se nepodařilo stáhnout (Wikipedie mlčí)`,
    );
  });

  it("reports no failed source when every source answers", async () => {
    const { deps } = setup("# A\n", { A: "# A\n\nAA" });
    const r = await writeChronicle(deps, input(), noop);
    expect(r.failedSources).toEqual([]);
  });

  it("ends aborted, writing and reviewing nothing, when aborted while the public data loads", async () => {
    const controller = new AbortController();
    const loading = deferred();
    const { deps, streamChapter, reviewChapter, update, publicData } = setup(
      "Bez kapitol.",
      { A: "# A\n\nAA" },
    );
    publicData.chmuService.fetchDailyWeather.mockImplementation(() => {
      loading.resolve();
      return new Promise(() => {});
    });
    const events: ChronicleEvent[] = [];
    const run = writeChronicle(
      deps,
      input({ abortSignal: controller.signal }),
      (e) => events.push(e),
    );
    await loading.promise;
    controller.abort();
    const r = await run;
    expect(r).toMatchObject({ aborted: true, written: [], reviews: [] });
    expect(streamChapter).not.toHaveBeenCalled();
    expect(reviewChapter).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    // The same end as an abort later in the run.
    expect(events).toEqual([
      {
        kind: "generation-finished",
        ok: false,
        error: "Psaní bylo přerušeno.",
      },
    ]);
  });
});

describe("writeChronicle review", () => {
  it("reviews every written chapter", async () => {
    const { deps, calls, reviewChapter } = setup("# A\n\n# B\n", {
      A: "# A\n\nAA",
      B: "# B\n\nBB",
    });
    const r = await writeChronicle(
      deps,
      input({ instructions: "Stručně" }),
      noop,
    );
    expect(reviewChapter).toHaveBeenCalledTimes(4);
    const [, first] = reviewChapter.mock.calls[0];
    expect(first).toMatchObject({
      chapter: "A",
      chapterText: "# A\n\nAA",
      instructions: "Stručně",
      // The writer's prefix: the review reads the materials from its cache.
      guide: calls[0].guide,
      materials: calls[0].materials,
    });
    expect(first.chronicleText).toContain("# A\n\nAA");
    expect(r.reviews).toEqual([
      { chapter: "A", reviewed: true, fixes: [], questions: [] },
      { chapter: "B", reviewed: true, fixes: [], questions: [] },
    ]);
  });

  it("applies a chapter's fixes and emits content-revised", async () => {
    const { deps, entry, reviewChapter } = setup("# A\n", {
      A: "# A\n\nNapsáno.",
    });
    reviewChapter.mockResolvedValue({
      ...FIX,
      questions: [{ quote: "Napsáno.", question: "Kdy to bylo?" }],
    });
    const events: ChronicleEvent[] = [];
    const r = await writeChronicle(deps, input(), (e) => events.push(e));
    expect(entry.content).toBe("# A\n\nNapsáno správně.");
    expect(events.slice(-2)).toEqual([
      { kind: "content-revised", content: "# A\n\nNapsáno správně." },
      { kind: "generation-finished", ok: true },
    ]);
    expect(r.reviews).toEqual([
      {
        chapter: "A",
        reviewed: true,
        fixes: ["Upřesnění"],
        questions: ["Kdy to bylo?"],
      },
    ]);
  });

  it("writes the next chapter while the previous one is reviewed", async () => {
    const reviewA = deferred<ChapterReview>();
    const { deps, entry, reviewChapter } = setup("# A\n\n# B\n", {
      A: "# A\n\nNapsáno.",
      B: () => {
        reviewA.resolve(FIX);
        return "# B\n\nBB";
      },
    });
    reviewChapter.mockImplementation(async (_m, review) =>
      review.chapter === "A" ? reviewA.promise : EMPTY_REVIEW,
    );
    await writeChronicle(deps, input(), noop);
    expect(entry.content).toBe("# A\n\nNapsáno správně.\n\n# B\n\nBB");
  });

  it("saves a chapter's fixes and the next chapter one at a time", async () => {
    const textB = deferred<string>();
    const { deps, entry, reviewChapter, update } = setup("# A\n\n# B\n", {
      A: "# A\n\nNapsáno.",
      B: textB.promise,
    });
    reviewChapter.mockImplementation(async (_m, review) =>
      review.chapter === "A" ? FIX : EMPTY_REVIEW,
    );
    // The save of A's fixes hangs until the test lets it go.
    const fixSaving = deferred();
    const gate = deferred();
    const save = update.getMockImplementation()!;
    update.mockImplementation(async (id, data) => {
      if (data.content?.includes("správně")) {
        fixSaving.resolve();
        await gate.promise;
      }
      return save(id, data);
    });

    const run = writeChronicle(deps, input(), noop);
    await fixSaving.promise;
    textB.resolve("# B\n\nBB");
    await nextTurn();
    expect(update.mock.calls.map(([, d]) => d.content)).not.toContainEqual(
      expect.stringContaining("BB"),
    );
    gate.resolve();
    await run;
    expect(entry.content).toBe("# A\n\nNapsáno správně.\n\n# B\n\nBB");
  });

  it("keeps saving after a chapter's fixes fail to save", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fixFailed = deferred();
    const { deps, entry, reviewChapter, update } = setup("# A\n\n# B\n", {
      A: "# A\n\nNapsáno.",
      B: fixFailed.promise.then(() => "# B\n\nBB"),
    });
    reviewChapter.mockImplementation(async (_m, review) =>
      review.chapter === "A" ? FIX : EMPTY_REVIEW,
    );
    const save = update.getMockImplementation()!;
    update.mockImplementation(async (id, data) => {
      if (data.content?.includes("správně")) {
        fixFailed.resolve();
        throw new Error("database down");
      }
      return save(id, data);
    });
    const events: ChronicleEvent[] = [];
    const r = await writeChronicle(deps, input(), (e) => events.push(e));
    warn.mockRestore();
    expect(entry.content).toBe("# A\n\nNapsáno.\n\n# B\n\nBB");
    expect(r.written).toEqual(["A", "B"]);
    expect(r.reviews[0]).toMatchObject({ chapter: "A", fixes: [] });
    expect(events.at(-1)).toEqual({ kind: "generation-finished", ok: true });
  });

  it("keeps the user's edit made during the review", async () => {
    const { deps, entry, reviewChapter } = setup("# A\n", {
      A: "# A\n\nNapsáno.",
    });
    reviewChapter.mockImplementation(async () => {
      entry.content = "# A\n\nNapsáno. Doplněno uživatelem.";
      return FIX;
    });
    await writeChronicle(deps, input(), noop);
    expect(entry.content).toBe("# A\n\nNapsáno správně. Doplněno uživatelem.");
  });

  it("drops the fixes of a chapter removed during the review", async () => {
    const { deps, entry, reviewChapter } = setup("# A\n\n# B\n\nBB", {
      A: "# A\n\nNapsáno.",
    });
    reviewChapter.mockImplementation(async () => {
      entry.content = "# B\n\nBB";
      return FIX;
    });
    const events: ChronicleEvent[] = [];
    const r = await writeChronicle(deps, input(), (e) => events.push(e));
    expect(entry.content).toBe("# B\n\nBB");
    expect(events.map((e) => e.kind)).not.toContain("content-revised");
    expect(r.reviews).toEqual([
      { chapter: "A", reviewed: true, fixes: [], questions: [] },
    ]);
  });

  it("fixes the chapter, not a subchapter of the same name", async () => {
    const { deps, entry, reviewChapter } = setup(
      "# Úvod\n\n## Volby\n\nNapsáno.\n\n# Volby\n",
      { Volby: "# Volby\n\nNapsáno." },
    );
    reviewChapter.mockResolvedValue(FIX);
    await writeChronicle(deps, input(), noop);
    expect(entry.content).toBe(
      "# Úvod\n\n## Volby\n\nNapsáno.\n\n# Volby\n\nNapsáno správně.",
    );
  });

  it("does not wait for reviews after an abort", async () => {
    const controller = new AbortController();
    const reviewA = deferred<ChapterReview>();
    const reviewBStarted = deferred();
    const releaseB = deferred();
    const { deps, entry, reviewChapter } = setup("# A\n\n# B\n", {
      A: "# A\n\nNapsáno.",
      B: "# B\n\nBB",
    });
    reviewChapter.mockImplementation((_m, review, signal) => {
      if (review.chapter === "A") return reviewA.promise;
      // The last review never ends; it rejects on the abort, but late.
      reviewBStarted.resolve();
      return new Promise((_, reject) => {
        signal?.addEventListener("abort", () => {
          void releaseB.promise.then(() => reject(signal.reason));
        });
      });
    });
    const events: ChronicleEvent[] = [];
    const run = writeChronicle(
      deps,
      input({ abortSignal: controller.signal }),
      (e) => events.push(e),
    );
    await reviewBStarted.promise;
    controller.abort();
    const r = await run;

    expect(r.aborted).toBe(true);
    expect(events.filter((e) => e.kind === "generation-finished")).toEqual([
      {
        kind: "generation-finished",
        ok: false,
        error: "Psaní bylo přerušeno.",
      },
    ]);
    reviewA.resolve(FIX);
    releaseB.resolve();
    await nextTurn();
    expect(events.at(-1)?.kind).toBe("generation-finished");
    expect(entry.content).toBe("# A\n\nNapsáno.\n\n# B\n\nBB");
  });

  it("starts no review when the writing is aborted while a chapter is saved", async () => {
    const controller = new AbortController();
    const { deps, entry, reviewChapter, update } = setup("# A\n\n# B\n", {
      A: "# A\n\nAA",
      B: "# B\n\nBB",
    });
    const save = update.getMockImplementation()!;
    update.mockImplementation(async (id, data) => {
      const saved = await save(id, data);
      controller.abort();
      return saved;
    });
    const report = vi.fn();
    const r = await writeChronicle(
      deps,
      input({ abortSignal: controller.signal, report }),
      noop,
    );
    expect(entry.content).toBe("# A\n\nAA\n\n# B");
    expect(r).toMatchObject({ written: ["A"], aborted: true, reviews: [] });
    expect(reviewChapter).not.toHaveBeenCalled();
    // No "Kontrola: A" left running in the chat (the public sources are shown).
    expect(report).not.toHaveBeenCalledWith(
      expect.objectContaining({ label: "Kontrola: A" }),
    );
  });

  it("keeps writing when a review fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { deps, entry, reviewChapter } = setup("# A\n", {
      A: "# A\n\nNapsáno.",
    });
    reviewChapter.mockRejectedValue(new Error("overloaded"));
    const events: ChronicleEvent[] = [];
    const r = await writeChronicle(deps, input(), (e) => events.push(e));
    warn.mockRestore();
    expect(entry.content).toBe("# A\n\nNapsáno.");
    expect(r.reviews).toEqual([
      { chapter: "A", reviewed: false, fixes: [], questions: [] },
    ]);
    expect(events.at(-1)).toEqual({ kind: "generation-finished", ok: true });
  });

  describe("the read of the whole chronicle", () => {
    const TWO = {
      A: "# A\n\nMost byl opraven. Obec má znak.",
      B: "# B\n\n## Stavby\n\nMost byl opraven.\n\n## Spolky\n\nHasiči cvičili.",
    };

    it("removes what another chapter tells, from the written chapters", async () => {
      const { deps, entry, readChronicle } = setup("# A\n\n# B\n", TWO);
      readChronicle.mockResolvedValue({
        fixes: [
          {
            chapter: "A",
            quote: "Most byl opraven. ",
            replacement: "",
            reason: "Oprava mostu je v kapitole B.",
          },
        ],
      });
      const events: ChronicleEvent[] = [];
      const r = await writeChronicle(deps, input(), (e) => events.push(e));
      expect(entry.content).toBe(
        "# A\n\nObec má znak.\n\n# B\n\n## Stavby\n\nMost byl opraven.\n\n## Spolky\n\nHasiči cvičili.",
      );
      expect(r.wholeRead).toEqual({
        fixes: [{ chapter: "A", reason: "Oprava mostu je v kapitole B." }],
      });
      expect(events.at(-2)?.kind).toBe("content-revised");
      const [, read] = readChronicle.mock.calls[0];
      expect(read.chapters).toEqual(["A", "B"]);
      expect(read.chronicleText).toContain("Hasiči cvičili.");
    });

    it("drops a subchapter the read left without text", async () => {
      const { deps, entry, readChronicle } = setup("# A\n\n# B\n", TWO);
      readChronicle.mockResolvedValue({
        fixes: [
          {
            chapter: "B",
            quote: "Most byl opraven.",
            replacement: "",
            reason: "Je v kapitole A.",
          },
        ],
      });
      await writeChronicle(deps, input(), () => {});
      expect(entry.content).toBe(
        "# A\n\nMost byl opraven. Obec má znak.\n\n# B\n\n## Spolky\n\nHasiči cvičili.",
      );
    });

    it("leaves chapters it did not write as they are", async () => {
      const { deps, entry, readChronicle } = setup(
        "# A\n\n# B\n\n# C\n\nMost byl opraven. Starý text.\n",
        TWO,
      );
      readChronicle.mockResolvedValue({
        fixes: [
          {
            chapter: "C",
            quote: "Most byl opraven. ",
            replacement: "",
            reason: "Je v kapitole A.",
          },
        ],
      });
      const r = await writeChronicle(deps, input(), () => {});
      expect(entry.content).toContain("Most byl opraven. Starý text.");
      expect(r.wholeRead).toEqual({ fixes: [] });
    });

    it("is skipped when one chapter was written", async () => {
      const { deps, readChronicle } = setup("# A\n", {
        A: "# A\n\nNapsáno.",
      });
      const r = await writeChronicle(deps, input(), () => {});
      expect(readChronicle).not.toHaveBeenCalled();
      expect(r.wholeRead).toBeNull();
    });

    it("tells the read which chapter was to tell which matter", async () => {
      const { deps, readChronicle, assignTopics } = setup("# A\n\n# B\n", TWO);
      assignTopics.mockResolvedValue({
        topics: [{ topic: "Oprava mostu", chapter: "B" }],
      });
      await writeChronicle(deps, input(), () => {});
      expect(readChronicle.mock.calls[0][1].topics).toEqual([
        { topic: "Oprava mostu", chapter: "B" },
      ]);
    });

    it("keeps the chronicle as written when the read fails", async () => {
      const { deps, entry, readChronicle } = setup("# A\n\n# B\n", TWO);
      readChronicle.mockRejectedValue(new Error("boom"));
      const events: ChronicleEvent[] = [];
      const r = await writeChronicle(deps, input(), (e) => events.push(e));
      expect(r.wholeRead).toBeNull();
      expect(entry.content).toContain("Most byl opraven. Obec má znak.");
      expect(events.at(-1)).toEqual({ kind: "generation-finished", ok: true });
    });
  });

  describe("the year's matters given to chapters", () => {
    const TWO = { A: "# A\n\nAA", B: "# B\n\nBB" };

    it("asks once before the writing and tells every chapter's writer", async () => {
      const { deps, calls, assignTopics } = setup(
        "# A\n\n# B\n\n# C\n\nHotovo.",
        TWO,
      );
      assignTopics.mockResolvedValue({
        topics: [
          { topic: "Oprava mostu", chapter: "b" },
          { topic: "Nová škola", chapter: "Není" },
          { topic: "Pouť", chapter: "C" },
        ],
      });
      await writeChronicle(deps, input(), () => {});
      expect(assignTopics).toHaveBeenCalledTimes(1);
      const [, asked] = assignTopics.mock.calls[0];
      // All chapters, also the one that keeps its text.
      expect(asked.chapters).toEqual(["A", "B", "C"]);
      expect(asked.currentText).toContain("Hotovo.");
      // Under the chronicle's own headings; an unknown chapter is dropped.
      const topics = [
        { topic: "Oprava mostu", chapter: "B" },
        { topic: "Pouť", chapter: "C" },
      ];
      expect(calls.map((c) => c.topics)).toEqual([topics, topics]);
    });

    it("is skipped when one chapter is written", async () => {
      const { deps, calls, assignTopics } = setup("# A\n", { A: "# A\n\nAA" });
      await writeChronicle(deps, input(), () => {});
      expect(assignTopics).not.toHaveBeenCalled();
      expect(calls[0].topics).toEqual([]);
    });

    it("writes the chapters without the list when the call fails", async () => {
      const { deps, entry, calls, assignTopics } = setup("# A\n\n# B\n", TWO);
      assignTopics.mockRejectedValue(new Error("boom"));
      const r = await writeChronicle(deps, input(), () => {});
      expect(r.written).toEqual(["A", "B"]);
      expect(calls.map((c) => c.topics)).toEqual([[], []]);
      expect(entry.content).toContain("BB");
    });

    it("writes nothing when aborted during the call", async () => {
      const controller = new AbortController();
      const { deps, streamChapter, assignTopics } = setup("# A\n\n# B\n", TWO);
      assignTopics.mockImplementation(async () => {
        controller.abort();
        throw new Error("aborted");
      });
      const r = await writeChronicle(
        deps,
        input({ abortSignal: controller.signal }),
        () => {},
      );
      expect(streamChapter).not.toHaveBeenCalled();
      expect(r.aborted).toBe(true);
    });
  });
});

describe("writeChronicle usage", () => {
  it("records the writer as write, the readings as review, the whole read as read-whole, for the chronicle", async () => {
    const { deps } = setup("# A\n\n# B\n", { A: "# A\n\nAA", B: "# B\n\nBB" });
    // Which scope each model call starts in.
    const calls: {
      call: string;
      scope: ReturnType<typeof currentUsageScope>;
    }[] = [];
    const ai = (
      deps as { aiService: Record<string, (...a: never[]) => unknown> }
    ).aiService;
    for (const name of Object.keys(ai)) {
      const real = ai[name];
      ai[name] = (...args: never[]) => {
        calls.push({ call: name, scope: currentUsageScope() });
        return real(...args);
      };
    }
    const chat = {
      userId: "u1",
      municipalityId: "m1",
      chronicleEntryId: "e1",
      purpose: "chat" as const,
    };

    await withUsageScope(chat, () => writeChronicle(deps, input(), noop));

    // A chapter is reviewed while the next one is written: in any order.
    expect(calls.map((c) => `${c.call}: ${c.scope.purpose}`).sort()).toEqual([
      "assignTopics: assign-topics",
      "readChronicle: read-whole",
      "reviewChapter: review",
      "reviewChapter: review",
      "reviewChapter: review",
      "reviewChapter: review",
      "streamChapter: write",
      "streamChapter: write",
    ]);
    for (const { scope } of calls) {
      expect(scope).toMatchObject({
        userId: "u1",
        municipalityId: "m1",
        chronicleEntryId: "e1",
      });
    }
  });
});
