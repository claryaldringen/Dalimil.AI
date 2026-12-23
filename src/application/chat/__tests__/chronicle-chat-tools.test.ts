import { buildChronicleChatSystemPrompt } from "@/infrastructure/ai/prompts/chronicle-chat-system";
import {
  CHRONICLE_WORKFLOW,
  WORKFLOW_RULES,
} from "@/infrastructure/ai/prompts/chronicle-workflow";
import { describeTemplate } from "@/application/chronicle/template";
import { CHAT_TOOL_LABELS } from "@/lib/chronicle-chat";
import { beforeEach, describe, it, expect, vi } from "vitest";
import type { UIMessageStreamWriter } from "ai";
import type { Container } from "@/container";
import type { ChronicleUIMessage } from "@/lib/chronicle-chat";
import { clearPublicDataCache } from "@/application/public-data/load-public-data";
import { DISCOVERY_STALE_MS } from "../chat-public-sources";
import { fakePublicDataDeps } from "@/application/public-data/__tests__/fake-public-data";
import { fetchByTitle } from "@/infrastructure/wikipedia/wikipedia-client";
import {
  FAILED_SOURCES,
  PAYMENT_REQUIRED,
  buildChronicleChatTools,
} from "../chronicle-chat-tools";
import { chronicleAccess } from "@/application/billing/chronicle-access";
import {
  PAYMENTS_OFF,
  billingIn,
} from "@/application/billing/__tests__/fake-billing";
import {
  CHRONICLE_PRICE_HALER,
  EXTRA_PART_PRICE_HALER,
  FREE_ALLOWANCE_HALER,
  PAID_ALLOWANCE_HALER,
} from "@/lib/pricing";

vi.mock("@/infrastructure/wikipedia/wikipedia-client", () => ({
  fetchByTitle: vi.fn(),
}));

beforeEach(() => {
  clearPublicDataCache();
  vi.mocked(fetchByTitle).mockReset();
  vi.mocked(fetchByTitle).mockResolvedValue(null);
});

type ReviewResult = {
  fixes: { quote: string; replacement: string; reason: string }[];
  questions: { question: string }[];
};
type ReviewCall = [
  string,
  {
    chronicleText: string;
    chapterText: string;
    instructions?: string;
    facts?: string[];
  },
];

const INITIAL = "# Úvod\n\nStarý úvod.\n\n# Různé\n\nNic dalšího.";

function setup(
  content = INITIAL,
  /** What the writer writes for writeSection; writeChronicle gets "Napsáno." */
  draft?: Promise<string>,
  items: unknown[] = [],
) {
  const entry = { id: "e1", municipalityId: "m1", year: 2025, content };
  const chronicleEntryRepository = {
    findById: vi.fn(async () => ({ ...entry })),
    update: vi.fn(async (_id: string, data: { content?: string }) => {
      if (data.content !== undefined) entry.content = data.content;
      return { ...entry };
    }),
  };
  const aiService = {};
  const municipalityRepository = {
    findById: vi.fn(
      async (): Promise<Record<string, unknown>> => ({
        id: "m1",
        name: "Testov",
        aiModelId: null,
        chronicleStyleText: null,
        context: null,
      }),
    ),
    update: vi.fn(async () => ({})),
  };
  const knowledgeItemRepository = {
    findByMunicipality: vi.fn(async () => items),
    delete: vi.fn(async () => {}),
  };
  Object.assign(aiService, {
    planChronicle: vi.fn(async () => ({ extraChapters: [], missing: [] })),
    readChronicle: vi.fn(async () => ({ fixes: [] })),
    assignTopics: vi.fn(async () => ({ topics: [] })),
    reviewChapter: vi.fn(
      async (): Promise<ReviewResult> => ({
        fixes: [],
        questions: [],
      }),
    ),
    streamChapter: vi.fn((_model: string, input: { chapter: string }) => {
      const text = draft ?? Promise.resolve(`# ${input.chapter}\n\nNapsáno.`);
      return {
        textStream: (async function* () {})(),
        finalResult: text.then((content) => ({
          content,
          tokensUsed: 0,
          model: "m",
          durationMs: 0,
        })),
      };
    }),
  });
  const written: unknown[] = [];
  const writer = {
    write: (part: unknown) => written.push(part),
    merge: () => {},
    onError: undefined,
  } as unknown as UIMessageStreamWriter<ChronicleUIMessage>;

  const publicData = fakePublicDataDeps();
  // Payments are off unless a test puts the billing of a state in.
  const container: Record<string, unknown> = {
    ...publicData,
    ...PAYMENTS_OFF,
    chronicleEntryRepository,
    aiService,
    municipalityRepository,
    knowledgeItemRepository,
  };
  const tools = buildChronicleChatTools({
    entryId: "e1",
    municipalityId: "m1",
    userId: "u1",
    year: 2025,
    period: null,
    writingModelId: "anthropic:claude-sonnet-5-5",
    municipalityName: "Testov",
    container: container as unknown as Container,
    writer,
  });
  return {
    entry,
    tools,
    written,
    aiService,
    municipalityRepository,
    publicData,
    container,
  };
}

/** No public service, Wikipedia included, was asked for anything. */
function expectNoDownload(publicData: ReturnType<typeof fakePublicDataDeps>) {
  expect(fetchByTitle).not.toHaveBeenCalled();
  expect(publicData.chmuService.fetchDailyWeather).not.toHaveBeenCalled();
  expect(publicData.budgetService.fetchBudgetsForIcos).not.toHaveBeenCalled();
  expect(
    publicData.populationService.fetchPopulationData,
  ).not.toHaveBeenCalled();
  expect(publicData.munipolisService.fetchPosts).not.toHaveBeenCalled();
}

const callOptions = { toolCallId: "t1", messages: [] };

const MATERIAL = {
  id: "k1",
  municipalityId: "m1",
  title: "Mistrovství světa v hokeji v Praze a Ostravě",
  content: null,
  type: "fact",
  category: "national",
  sourceType: "web",
  sourceId: null,
  sourceUrl: null,
  contentHash: null,
  date: new Date(2025, 4, 10),
  dateEnd: null,
  confidence: 1,
  verified: false,
  relevance: 1,
  tags: ["wikipedie", "republika"],
  metadata: {},
  createdBy: null,
};

type ChapterCall = [
  string,
  {
    chapter: string;
    level?: number;
    instructions?: string;
    currentText: string;
    materials: string;
  },
];

describe("writeSection tool", () => {
  it("rewrites a section from all the year's materials and returns it", async () => {
    const { entry, tools, written, aiService } = setup(
      INITIAL,
      Promise.resolve("# Úvod\n\nNový úvod."),
      [MATERIAL],
    );
    const result = await tools.writeSection.execute!(
      { heading: "Úvod", instructions: "Zmiň výročí", facts: ["700 let obce"] },
      callOptions,
    );
    expect(result).toMatchObject({
      ok: true,
      action: "replaced",
      text: "# Úvod\n\nNový úvod.",
      reviewed: true,
      fixes: [],
      questions: [],
    });
    // Every public source answered.
    expect(result).not.toHaveProperty("failedSources");
    const chapterCalls = (
      aiService as unknown as {
        streamChapter: { mock: { calls: ChapterCall[] } };
      }
    ).streamChapter.mock.calls;
    expect(chapterCalls).toHaveLength(1);
    const [, input] = chapterCalls[0];
    expect(input.chapter).toBe("Úvod");
    expect(input.level).toBe(1);
    expect(input.materials).toContain(
      "Mistrovství světa v hokeji v Praze a Ostravě",
    );
    expect(input.currentText).toContain("Starý úvod.");
    expect(input.instructions).toContain("Zmiň výročí");
    expect(input.instructions).toContain("700 let obce");
    expect(entry.content).toContain("Nový úvod.");
    expect(entry.content).not.toContain("Starý úvod.");
    expect(entry.content).toContain("# Různé\n\nNic dalšího.");
    expect(written).toContainEqual({
      type: "data-chronicle",
      data: { kind: "content-updated", content: entry.content },
      transient: true,
    });
  });

  it("rewrites a subchapter at its own level", async () => {
    const { entry, tools, aiService } = setup(
      "# Úvod\n\nObec.\n\n## Události v Česku\n\nVolby.\n\n# Různé\n\nNic.",
      Promise.resolve("# Události v Česku\n\nVolby a hokej."),
    );
    const result = await tools.writeSection.execute!(
      { heading: "Události v Česku", instructions: "Doplň události" },
      callOptions,
    );
    const [, input] = (
      aiService as unknown as {
        streamChapter: { mock: { calls: ChapterCall[] } };
      }
    ).streamChapter.mock.calls[0];
    expect(input.level).toBe(2);
    expect(result).toMatchObject({
      action: "replaced",
      text: "## Události v Česku\n\nVolby a hokej.",
    });
    expect(entry.content).toBe(
      "# Úvod\n\nObec.\n\n## Události v Česku\n\nVolby a hokej.\n\n# Různé\n\nNic.",
    );
  });

  it("appends a section that does not exist yet", async () => {
    const { entry, tools } = setup(INITIAL, Promise.resolve("Pouť."));
    const result = await tools.writeSection.execute!(
      { heading: "Kultura", instructions: "Napiš o pouti" },
      callOptions,
    );
    expect(result).toMatchObject({ ok: true, action: "appended" });
    expect(entry.content.endsWith("# Kultura\n\nPouť.")).toBe(true);
    expect(entry.content).toContain("Starý úvod.");
  });

  it("writes the first section into an empty chronicle", async () => {
    const { entry, tools } = setup("", Promise.resolve("# Úvod\n\nText."));
    await tools.writeSection.execute!(
      { heading: "Úvod", instructions: "Napiš úvod" },
      callOptions,
    );
    expect(entry.content).toBe("# Úvod\n\nText.");
  });

  it("keeps edits made elsewhere while the writer works", async () => {
    let edit = () => {};
    const draft = new Promise<string>((resolve) => {
      edit = () => resolve("# Úvod\n\nNový úvod.");
    });
    const { entry, tools } = setup(INITIAL, draft);
    const done = tools.writeSection.execute!(
      { heading: "Úvod", instructions: "Zkrať" },
      callOptions,
    );
    await new Promise((r) => setTimeout(r, 0));
    entry.content = entry.content.replace("Nic dalšího.", "Opravený překlep.");
    edit();
    await done;
    expect(entry.content).toBe(
      "# Úvod\n\nNový úvod.\n\n# Různé\n\nOpravený překlep.",
    );
  });

  it("leaves the chronicle unchanged when the writing model fails", async () => {
    const failing = Promise.reject(new Error("overloaded"));
    failing.catch(() => {});
    const { entry, tools, written } = setup(INITIAL, failing);
    const result = await tools.writeSection.execute!(
      { heading: "Úvod", instructions: "Zkrať" },
      callOptions,
    );
    expect(result).toMatchObject({ ok: false });
    expect(entry.content).toBe(INITIAL);
    expect(events(written)).toEqual([]);
  });

  it("says which public source did not answer", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { tools, publicData } = setup(
      INITIAL,
      Promise.resolve("# Úvod\n\nNový úvod."),
    );
    publicData.chmuService.fetchDailyWeather.mockRejectedValue(
      new Error("ČHMÚ neodpovídá"),
    );
    const result = await tools.writeSection.execute!(
      { heading: "Úvod", instructions: "Zkrať" },
      callOptions,
    );
    warn.mockRestore();
    expect(result).toMatchObject({
      ok: true,
      failedSources: ["Počasí (ČHMÚ)"],
    });
    // The user sees the sources being read too.
    expect((result as { activity: unknown[] }).activity).toContainEqual({
      label: "Počasí (ČHMÚ)",
      href: "https://www.chmi.cz/",
      state: "failed",
      note: "ČHMÚ teď nevrací data",
    });
  });
});

describe("writeSection review", () => {
  type Mocked = { reviewChapter: ReturnType<typeof vi.fn> };
  const reviewOf = (aiService: unknown) => (aiService as Mocked).reviewChapter;
  const drafted = Promise.resolve("# Úvod\n\nNový úvod.");

  it("saves the section as the reviewer corrected it", async () => {
    const { entry, tools, aiService } = setup(INITIAL, drafted);
    reviewOf(aiService).mockResolvedValue({
      fixes: [
        {
          quote: "Nový úvod.",
          replacement: "Nový úvod obce.",
          reason: "Chyběla obec",
        },
      ],
      questions: [],
    });
    const result = await tools.writeSection.execute!(
      { heading: "Úvod", instructions: "Zkrať" },
      callOptions,
    );
    expect(result).toMatchObject({
      reviewed: true,
      text: "# Úvod\n\nNový úvod obce.",
      fixes: ["Chyběla obec"],
    });
    expect(entry.content).toContain("Nový úvod obce.");
  });

  it("returns the reviewer's questions", async () => {
    const { tools, aiService } = setup(INITIAL, drafted);
    reviewOf(aiService).mockResolvedValue({
      fixes: [],
      questions: [{ question: "Kolik měla obec obyvatel?" }],
    });
    const result = await tools.writeSection.execute!(
      { heading: "Úvod", instructions: "Zkrať" },
      callOptions,
    );
    expect(result).toMatchObject({ questions: ["Kolik měla obec obyvatel?"] });
  });

  it("gives the reviewer the chronicle with the new section in place", async () => {
    const { tools, aiService } = setup(INITIAL, drafted);
    await tools.writeSection.execute!(
      { heading: "Úvod", instructions: "Zkrať" },
      callOptions,
    );
    const [, input] = reviewOf(aiService).mock.calls[0] as ReviewCall;
    expect(input.chronicleText).toContain("Nový úvod.");
    expect(input.chronicleText).not.toContain("Starý úvod.");
    expect(input.chronicleText).toContain("# Různé");
    expect(input.chapterText).toBe("# Úvod\n\nNový úvod.");
  });

  it("gives the reviewer a new section at the end of the chronicle", async () => {
    const { tools, aiService } = setup(INITIAL, Promise.resolve("Pouť."));
    await tools.writeSection.execute!(
      { heading: "Kultura", instructions: "Napiš o pouti" },
      callOptions,
    );
    const [, input] = reviewOf(aiService).mock.calls[0] as ReviewCall;
    expect(input.chronicleText.endsWith("# Kultura\n\nPouť.")).toBe(true);
    expect(input.chronicleText).toContain("Starý úvod.");
  });

  it("gives the reviewer the user's facts and wishes", async () => {
    const { tools, aiService } = setup(INITIAL, drafted);
    await tools.writeSection.execute!(
      { heading: "Úvod", instructions: "Zmiň výročí", facts: ["700 let obce"] },
      callOptions,
    );
    const [, input] = reviewOf(aiService).mock.calls[0] as ReviewCall;
    expect(input.instructions).toBe("Zmiň výročí");
    expect(input.facts).toEqual(["700 let obce"]);
  });

  it("saves the writer's text when the review fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { entry, tools, aiService } = setup(INITIAL, drafted);
    reviewOf(aiService).mockRejectedValue(new Error("overloaded"));
    const result = await tools.writeSection.execute!(
      { heading: "Úvod", instructions: "Zkrať" },
      callOptions,
    );
    warn.mockRestore();
    expect(result).toMatchObject({
      ok: true,
      reviewed: false,
      text: "# Úvod\n\nNový úvod.",
    });
    expect(entry.content).toContain("Nový úvod.");
  });

  it("shows the review in the chat", async () => {
    const { tools, written } = setup(INITIAL, drafted);
    const result = await tools.writeSection.execute!(
      { heading: "Úvod", instructions: "Zkrať" },
      callOptions,
    );
    expect(written).toContainEqual(
      expect.objectContaining({
        type: "data-activity",
        data: {
          toolCallId: "t1",
          item: expect.objectContaining({ label: "Kontrola: Úvod" }),
        },
      }),
    );
    const modelOutput = tools.writeSection.toModelOutput!({
      toolCallId: "t1",
      input: {},
      output: result,
    } as never) as { value: Record<string, unknown> };
    expect(modelOutput.value).not.toHaveProperty("activity");
    expect(modelOutput.value).toHaveProperty("reviewed", true);
  });
});

describe("readChronicle tool", () => {
  it("returns the outline without a heading", async () => {
    const { tools } = setup();
    const result = await tools.readChronicle.execute!({}, callOptions);
    expect(result).toMatchObject({
      ok: true,
      empty: false,
      outline: ["# Úvod", "# Různé"],
    });
  });

  it("returns one section with a heading", async () => {
    const { tools } = setup();
    const result = await tools.readChronicle.execute!(
      { heading: "Různé" },
      callOptions,
    );
    expect(result).toEqual({
      ok: true,
      heading: "Různé",
      text: "# Různé\n\nNic dalšího.",
    });
  });

  it("reports a missing section together with the outline", async () => {
    const { tools } = setup();
    const result = await tools.readChronicle.execute!(
      { heading: "Sport" },
      callOptions,
    );
    expect(result).toMatchObject({ ok: false, outline: ["# Úvod", "# Různé"] });
  });

  it("reports an empty chronicle", async () => {
    const { tools } = setup("");
    const result = await tools.readChronicle.execute!({}, callOptions);
    expect(result).toEqual({ ok: true, empty: true, outline: [] });
  });
});

const events = (written: unknown[]) =>
  written
    .filter((p) => (p as { type: string }).type === "data-chronicle")
    .map((p) => (p as { data: { kind: string; ok?: boolean } }).data);

describe("writeChronicle tool", () => {
  it("writes the empty chapters and reports them", async () => {
    const { tools, entry, written } = setup("# Úvod\n\nHotovo.\n\n# Různé\n");
    const result = await tools.writeChronicle.execute!({}, callOptions);
    expect(result).toMatchObject({
      written: ["Různé"],
      skippedWithText: ["Úvod"],
    });
    expect(entry.content).toContain("# Různé\n\nNapsáno.");
    expect(events(written)).toContainEqual(
      expect.objectContaining({ kind: "generation-finished", ok: true }),
    );
  });

  it("writeChronicle shows the reviews in the chat and keeps them from the model", async () => {
    const { tools, written } = setup("# Úvod\n");
    const result = await tools.writeChronicle.execute!({}, callOptions);
    expect(written).toContainEqual(
      expect.objectContaining({
        type: "data-activity",
        data: {
          toolCallId: "t1",
          item: expect.objectContaining({ label: "Kontrola: Úvod" }),
        },
      }),
    );
    const modelOutput = tools.writeChronicle.toModelOutput!({
      toolCallId: "t1",
      input: {},
      output: result,
    } as never) as { value: Record<string, unknown> };
    expect(modelOutput.value).not.toHaveProperty("activity");
    expect(modelOutput.value).toHaveProperty("reviews", [
      { chapter: "Úvod", reviewed: true, fixes: [], questions: [] },
    ]);
    expect(modelOutput.value).not.toHaveProperty("failedSources");
  });

  it("writeChronicle shows the public sources it reads", async () => {
    const { tools } = setup("# Úvod\n");
    const result = (await tools.writeChronicle.execute!({}, callOptions)) as {
      activity: unknown[];
    };
    expect(result.activity).toContainEqual({
      label: "Počasí (ČHMÚ)",
      href: "https://www.chmi.cz/",
      state: "done",
      note: "0 položek",
    });
  });
});

describe("setChapters tool", () => {
  it("lays out the agreed chapters and keeps text", async () => {
    const { tools, entry, written } = setup();
    const result = await tools.setChapters.execute!(
      {
        outline: [
          { heading: "Úvod" },
          { heading: "Povodeň" },
          { heading: "Různé" },
        ],
      },
      callOptions,
    );
    expect(result).toMatchObject({ ok: true });
    expect(entry.content).toContain("# Povodeň");
    expect(entry.content).toContain("Starý úvod.");
    expect(events(written)).toContainEqual(
      expect.objectContaining({ kind: "content-updated" }),
    );
  });
});

describe("useOlderChronicle tool", () => {
  it("needs exactly one of a file or a link", () => {
    const { tools } = setup();
    const schema = tools.useOlderChronicle.inputSchema as unknown as {
      safeParse: (v: unknown) => { success: boolean };
    };
    expect(schema.safeParse({ replaceExisting: false }).success).toBe(false);
    expect(
      schema.safeParse({
        uploadId: "u1",
        url: "https://x.cz/k.pdf",
        replaceExisting: false,
      }).success,
    ).toBe(false);
    expect(
      schema.safeParse({
        uploadId: "u1",
        replaceExisting: false,
        take: "chapters-and-style",
        keepMaterials: false,
      }).success,
    ).toBe(true);
  });

  it("asks what to take from the chronicle and whether its content stays", () => {
    const { tools } = setup();
    const schema = tools.useOlderChronicle.inputSchema as unknown as {
      safeParse: (v: unknown) => { success: boolean };
    };
    const base = { uploadId: "u1", replaceExisting: false };
    expect(schema.safeParse(base).success).toBe(false);
    expect(
      schema.safeParse({ ...base, take: "style", keepMaterials: true }).success,
    ).toBe(true);
    expect(
      schema.safeParse({ ...base, take: "everything", keepMaterials: true })
        .success,
    ).toBe(false);
  });
});

describe("guidance in the tools", () => {
  const description = (name: string) => {
    const { tools } = setup();
    return (tools as Record<string, { description?: string }>)[name]
      .description!;
  };

  it("says every shared rule in the prompt or where the tool is used", () => {
    const { tools } = setup();
    const said = [
      buildChronicleChatSystemPrompt({
        municipalityName: "Testov",
        year: 2025,
        period: null,
        hasTemplate: true,
        template: describeTemplate(null),
        outline: [],
        municipalitySummary: null,
      }),
      ...Object.values(tools).map(
        (t) => (t as { description?: string }).description ?? "",
      ),
    ].join("\n");
    for (const rule of Object.values(WORKFLOW_RULES)) {
      expect(said).toContain(rule);
      expect(CHRONICLE_WORKFLOW).toContain(rule);
    }
  });

  it("asks before writing when the plan's questions are open", () => {
    const text = description("writeChronicle");
    expect(text).toContain(WORKFLOW_RULES.writeOnlyWhenAsked);
    expect(text).toContain(WORKFLOW_RULES.fillEmptyChapters);
    expect(text).toContain("offerChoices");
    expect(text).toContain("Nejdřív se zeptejte");
    expect(text).toContain("Napište to s tím, co je");
  });

  it("does not teach the chat the word for materials", () => {
    const { tools } = setup();
    for (const t of Object.values(tools)) {
      expect((t as { description?: string }).description ?? "").not.toContain(
        "(podklady)",
      );
    }
  });

  it("offers answers it can name as buttons, not as text", () => {
    const text = description("offerChoices");
    expect(text).toContain(
      "Whenever you offer the user a choice between answers you can name",
    );
    expect(text).toContain("instead of writing the options in your reply");
    expect(text).toContain(
      "Ask in the text only what the user has to tell you in their own words",
    );
  });

  it("tells about the second reader alike after a chapter or a section", () => {
    for (const name of ["writeChronicle", "writeSection"]) {
      expect(description(name)).toContain(
        "Say in one sentence what was corrected, in the user's terms, then ask the questions one at a time, the most important first – also when one is about something a source states implausibly",
      );
    }
    for (const name of ["writeChronicle", "writeSection"]) {
      expect(description(name)).toContain(
        "ask one whose answers you can name, such as which of two years, with offerChoices",
      );
    }
    expect(description("writeChronicle")).toContain(
      "After writing the whole chronicle ask at most three and offer the rest. Say nothing about the reader for a chapter whose `reviewed` is false.",
    );
    expect(description("writeSection")).toContain(
      "Say nothing about the reader when `reviewed` is false.",
    );
  });

  it("lets the writer take names and numbers from the materials, not the old text", () => {
    expect(description("writeSection")).toContain(
      "never tell it to keep or copy names, numbers or dates from the current text",
    );
  });

  it("presents the plan and asks one question at a time", () => {
    const text = description("planChronicle");
    expect(text).toContain(WORKFLOW_RULES.extraChaptersThisYearOnly);
    expect(text).toContain("one question at a time");
    expect(text).toContain("setChapters");
  });

  it("looks at the year's events among the materials before the internet", () => {
    expect(description("searchMaterials")).toContain(
      "before you write about them or look for them on the internet",
    );
  });

  it("says what to tell when a public source does not answer", () => {
    expect(FAILED_SOURCES).toContain("When `failedSources` is not empty");
    expect(FAILED_SOURCES).toContain(
      "never ask the user for what a public source gives",
    );
    for (const name of ["writeChronicle", "writeSection", "planChronicle"]) {
      expect(description(name)).toContain(FAILED_SOURCES);
    }
  });

  it("says the plan may take a few minutes, as it downloads public data", () => {
    expect(description("planChronicle")).toContain(
      "Takes up to a few minutes.",
    );
    expect(description("planChronicle")).not.toContain("up to a minute");
  });

  it("says a search may take a few minutes while public data loads", () => {
    expect(description("searchMaterials")).toContain(
      "Takes up to a few minutes when the public data is not loaded yet.",
    );
    expect(description("searchMaterials")).toContain("failedSources");
  });

  it("searches what the writer sees, public data included", () => {
    expect(description("searchMaterials")).toContain(
      "Searches everything the writer sees for the year: what the user gave, the municipality's website and the public data (events, weather, water levels, elections, population, budget)",
    );
  });

  it("does not offer to remove public data", () => {
    expect(description("removeFacts")).not.toContain("public data");
  });

  it("reads the website's documents until none are left", () => {
    expect(description("readWebsiteDocuments")).toContain("again");
    expect(description("readWebsite")).toContain("finished: false");
  });
});

describe("useChronicleContent tool", () => {
  it("puts a chronicle's content among the materials or takes it out", () => {
    const { tools } = setup();
    const schema = tools.useChronicleContent.inputSchema as unknown as {
      safeParse: (v: unknown) => { success: boolean };
    };
    expect(schema.safeParse({ uploadId: "u1" }).success).toBe(false);
    expect(schema.safeParse({ uploadId: "u1", use: true }).success).toBe(true);
    expect(CHAT_TOOL_LABELS.useChronicleContent.done).toBeTruthy();
  });
});

describe("getSources tool", () => {
  const item = (id: string, sourceType: string) => ({
    id,
    title: id,
    content: "obsah",
    type: "event",
    category: "kultura",
    sourceType,
    tags: [],
    metadata: {},
    date: new Date(2025, 3, 1),
  });

  it("counts the user's materials by origin and the website apart", async () => {
    const { tools } = setup(INITIAL, undefined, [
      item("a", "upload"),
      item("b", "upload"),
      item("c", "manual"),
      item("d", "crawl"),
      item("e", "crawl"),
    ]);
    expect(await tools.getSources.execute!({}, callOptions)).toMatchObject({
      ok: true,
      materials: {
        total: 3,
        byOrigin: { "nahraný soubor": 2, "od uživatele": 1 },
      },
      website: { items: 2 },
    });
  });

  it("lists the public sources and why one does not apply, without downloading", async () => {
    const { tools, publicData } = setup();
    const result = (await tools.getSources.execute!({}, callOptions)) as {
      publicData: { label: string; applies: boolean; reason?: string }[];
    };
    expect(result.publicData).toContainEqual({
      label: "Rozpočet obce (Monitor státní pokladny)",
      applies: false,
      reason: "chybí IČO obce",
    });
    expect(result.publicData).toContainEqual({
      label: "Počasí (ČHMÚ)",
      applies: true,
    });
    expect(result).not.toHaveProperty("missingPublicSources");
    expectNoDownload(publicData);
  });

  it("applies the water levels when the municipality has a water station", async () => {
    const { tools, publicData } = setup();
    const label = "Vodní stavy (ČHMÚ)";
    const statusOfHydro = async () =>
      (
        (await tools.getSources.execute!({}, callOptions)) as {
          publicData: { label: string; applies: boolean; reason?: string }[];
        }
      ).publicData.find((s) => s.label === label);

    expect(await statusOfHydro()).toEqual({
      label,
      applies: false,
      reason: "obec nemá vybranou vodoměrnou stanici",
    });
    publicData.municipalitySourceRepository.findByMunicipalityAndAdapter.mockImplementation(
      async (_m: string, adapterId: string) =>
        adapterId === "chmu_hydro"
          ? {
              id: "s2",
              config: {
                stations: [
                  {
                    stationId: "H1",
                    stationName: "Zbečno",
                    streamName: "Berounka",
                  },
                ],
              },
            }
          : { id: "s1", config: { stationId: "ST1" } },
    );
    expect(await statusOfHydro()).toEqual({ label, applies: true });
  });

  it("does not call the ČSÚ code missing while the municipality's data is still found out", async () => {
    const { tools, municipalityRepository } = setup();
    municipalityRepository.findById.mockResolvedValue({
      id: "m1",
      name: "Testov",
      context: null,
      contextDiscoveryStep: "fetching",
      updatedAt: new Date(),
    });
    const result = (await tools.getSources.execute!({}, callOptions)) as {
      publicData: { label: string; applies: boolean; reason?: string }[];
    };
    expect(result.publicData).toContainEqual({
      label: "Počet obyvatel (ČSÚ)",
      applies: true,
    });
    expect(result.publicData).toContainEqual({
      label: "Výsledky voleb (ČSÚ)",
      applies: true,
    });
    // The IČO comes with the municipality, not from the discovery.
    expect(result.publicData).toContainEqual({
      label: "Rozpočet obce (Monitor státní pokladny)",
      applies: false,
      reason: "chybí IČO obce",
    });
  });
});

describe("searchMaterials tool", () => {
  const WIKIPEDIA_2025 = {
    url: "https://cs.wikipedia.org/wiki/2025",
    extract: `== Události ==
=== Česko ===
3. října – Konaly se volby do Poslanecké sněmovny.
=== Svět ===
23. února – V Německu se konaly předčasné volby do Spolkového sněmu.
20. ledna – Donald Trump se ujal úřadu prezidenta USA.
== Narození ==`,
  } as Awaited<ReturnType<typeof fetchByTitle>>;

  it("lists the year's events in the world from Wikipedia", async () => {
    vi.mocked(fetchByTitle).mockResolvedValue(WIKIPEDIA_2025);
    const { tools, written } = setup();
    const result = await tools.searchMaterials.execute!(
      { events: "world" },
      callOptions,
    );
    expect(result).toMatchObject({ ok: true, total: 2 });
    expect(
      (result as { hits: { content: string; date: string }[] }).hits.map(
        (h) => [h.date, h.content],
      ),
    ).toEqual([
      ["2025-01-20", "Donald Trump se ujal úřadu prezidenta USA."],
      [
        "2025-02-23",
        "V Německu se konaly předčasné volby do Spolkového sněmu.",
      ],
    ]);
    expect(written).toContainEqual(
      expect.objectContaining({
        type: "data-activity",
        data: {
          toolCallId: "t1",
          item: {
            label: "Události roku ve světě",
            state: "done",
            note: "2 položky",
          },
        },
      }),
    );
  });

  it("finds the budget among the public data", async () => {
    const { tools, municipalityRepository, publicData } = setup();
    municipalityRepository.findById.mockResolvedValue({
      id: "m1",
      name: "Testov",
      ico: "00240001",
      context: null,
    });
    publicData.budgetService.fetchBudgetsForIcos.mockResolvedValue(
      new Map([
        [
          "00240001",
          {
            ico: "00240001",
            year: 2025,
            revenue: [
              {
                code: "0000",
                name: "Daně, dotace a další příjmy bez odvětví",
                amount: 8_000_000,
              },
            ],
            expenditure: [{ code: "2212", name: "Silnice", amount: 3_000_000 }],
            approved: {
              revenue: 11_000_000,
              expenditure: 11_000_000,
              beforeConsolidation: {
                revenue: 11_000_000,
                expenditure: 11_000_000,
              },
            },
            adjusted: {
              revenue: 12_000_000,
              expenditure: 12_000_000,
              beforeConsolidation: {
                revenue: 12_000_000,
                expenditure: 12_000_000,
              },
            },
            totalRevenue: 12_000_000,
            totalExpenditure: 11_000_000,
            consolidated: { revenue: 0, expenditure: 0, cityDistricts: false },
            ownIncomeTax: null,
            balance: 1_000_000,
          },
        ],
      ]),
    );
    const result = (await tools.searchMaterials.execute!(
      { query: "rozpočet" },
      callOptions,
    )) as { total: number; hits: { title: string; content: string }[] };
    expect(publicData.budgetService.fetchBudgetsForIcos).toHaveBeenCalledWith(
      ["00240001"],
      2025,
    );
    expect(result.hits).toContainEqual(
      expect.objectContaining({ title: "Rozpočet obce 2025 – souhrn" }),
    );
    // A hit's first 500 characters: the budget's totals.
    expect(result.hits[0].content).toContain(
      "Schválený rozpočet: příjmy 11 000 000,00 Kč, výdaje 11 000 000,00 Kč (vyrovnaný)",
    );
    expect(result.hits[0].content).toContain(
      "Celkové příjmy: 12 000 000,00 Kč",
    );
  });

  it("searches the municipality's website too", async () => {
    const { tools } = setup(INITIAL, undefined, [
      {
        id: "w1",
        title: "Oprava hasičské zbrojnice",
        content: null,
        type: "event",
        category: null,
        sourceType: "crawl",
        sourceUrl: "https://obec.cz/zpravy/",
        metadata: {},
        tags: [],
        date: new Date(2025, 4, 1),
      },
    ]);
    const result = await tools.searchMaterials.execute!(
      { query: "zbrojnice" },
      callOptions,
    );
    expect(result).toMatchObject({
      total: 1,
      hits: [{ title: "Oprava hasičské zbrojnice" }],
    });
  });

  it("reads only Wikipedia for the year's events", async () => {
    vi.mocked(fetchByTitle).mockResolvedValue(WIKIPEDIA_2025);
    const { tools, publicData } = setup();
    await tools.searchMaterials.execute!(
      { events: "czech-republic" },
      callOptions,
    );
    expect(fetchByTitle).toHaveBeenCalledTimes(1);
    expect(publicData.chmuService.fetchDailyWeather).not.toHaveBeenCalled();
    expect(publicData.budgetService.fetchBudgetsForIcos).not.toHaveBeenCalled();
    expect(
      publicData.populationService.fetchPopulationData,
    ).not.toHaveBeenCalled();
    expect(publicData.munipolisService.fetchPosts).not.toHaveBeenCalled();
  });

  it("says which public source did not answer", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { tools, publicData } = setup();
    publicData.chmuService.fetchDailyWeather.mockRejectedValue(
      new Error("ČHMÚ neodpovídá"),
    );
    const result = await tools.searchMaterials.execute!(
      { query: "počasí" },
      callOptions,
    );
    warn.mockRestore();
    expect(result).toMatchObject({
      ok: true,
      failedSources: ["Počasí (ČHMÚ)"],
    });
    const modelOutput = tools.searchMaterials.toModelOutput!({
      toolCallId: "t1",
      input: {},
      output: result,
    } as never) as { value: Record<string, unknown> };
    expect(modelOutput.value).toHaveProperty("failedSources", [
      "Počasí (ČHMÚ)",
    ]);
  });

  it("says nothing about public sources when all answered", async () => {
    const { tools } = setup();
    const result = await tools.searchMaterials.execute!(
      { query: "pouť" },
      callOptions,
    );
    expect(result).not.toHaveProperty("failedSources");
  });

  it("shows only the public sources it really downloads", async () => {
    const { tools, written } = setup();
    await tools.searchMaterials.execute!({ query: "pouť" }, callOptions);
    const shown = () =>
      (written as { type: string; data: { item: { label: string } } }[])
        .filter((p) => p.type === "data-activity")
        .map((p) => p.data.item.label);
    expect(shown()).toContain("Počasí (ČHMÚ)");

    written.length = 0;
    await tools.searchMaterials.execute!({ query: "pouť" }, callOptions);
    // From the cache: only the search itself.
    expect(shown()).toEqual(["„pouť“"]);
  });

  it("finds the year's materials that mention the words", async () => {
    const item = (title: string, year = 2025) => ({
      id: title,
      title,
      content: null,
      type: "event",
      category: null,
      sourceType: "web",
      sourceUrl: "https://obec.cz/dotace/",
      metadata: {},
      tags: [],
      date: new Date(year, 5, 1),
    });
    const { tools, written } = setup(INITIAL, undefined, [
      item("Dětské hřiště v tábořišti"),
      item("Pouť na návsi"),
      item("Hřiště z minulých let", 2019),
    ]);
    const result = await tools.searchMaterials.execute!(
      { query: "hřiště" },
      callOptions,
    );
    expect(result).toMatchObject({
      ok: true,
      total: 1,
      hits: [
        {
          title: "Dětské hřiště v tábořišti",
          date: "2025-06-01",
          source: "z internetu – obec.cz/dotace/",
        },
      ],
    });
    expect(written).toContainEqual(
      expect.objectContaining({
        type: "data-activity",
        data: {
          toolCallId: "t1",
          item: { label: "„hřiště“", state: "done", note: "1 položka" },
        },
      }),
    );
  });
});

describe("tool set", () => {
  it("offers no generateChronicle tool", () => {
    const { tools } = setup();
    expect(Object.keys(tools)).not.toContain("generateChronicle");
    // Public data is loaded when the writer writes, never downloaded ahead.
    expect(Object.keys(tools)).not.toContain("fetchPublicData");
    // …but past conversations still show what it did.
    expect(CHAT_TOOL_LABELS.fetchPublicData.done).toBe("Veřejná data stažena");
    expect(Object.keys(tools)).toEqual(
      expect.arrayContaining([
        "useOlderChronicle",
        "saveTemplate",
        "planChronicle",
        "setChapters",
        "writeChronicle",
        "searchMaterials",
        "readWebsiteDocuments",
        "removeFacts",
      ]),
    );
  });
});

describe("offerChoices tool", () => {
  it("is answered in the browser", () => {
    const { tools } = setup();
    const offer = (tools as Record<string, { execute?: unknown }>).offerChoices;
    expect(offer).toBeDefined();
    expect(offer.execute).toBeUndefined();
  });
});

describe("planChronicle tool", () => {
  it("shows the public sources it reads and keeps them from the model", async () => {
    const { tools, written } = setup();
    const result = (await tools.planChronicle.execute!({}, callOptions)) as {
      ok: boolean;
      activity: unknown[];
    };
    expect(result.ok).toBe(true);
    expect(result.activity).toContainEqual({
      label: "Počasí (ČHMÚ)",
      href: "https://www.chmi.cz/",
      state: "done",
      note: "0 položek",
    });
    expect(written).toContainEqual(
      expect.objectContaining({
        type: "data-activity",
        transient: true,
        data: {
          toolCallId: "t1",
          item: {
            label: "Počasí (ČHMÚ)",
            href: "https://www.chmi.cz/",
            state: "running",
          },
        },
      }),
    );
    const modelOutput = tools.planChronicle.toModelOutput!({
      toolCallId: "t1",
      input: {},
      output: result,
    } as never) as { value: Record<string, unknown> };
    expect(modelOutput.value).not.toHaveProperty("activity");
    expect(modelOutput.value).toHaveProperty("extraChapters", []);
    expect(modelOutput.value).not.toHaveProperty("failedSources");
  });

  it("says which public source did not answer", async () => {
    const { tools, publicData } = setup();
    vi.mocked(fetchByTitle).mockRejectedValue(new Error("Wikipedie mlčí"));
    publicData.chmuService.fetchDailyWeather.mockResolvedValue([]);
    const result = await tools.planChronicle.execute!({}, callOptions);
    expect(result).toMatchObject({
      ok: true,
      failedSources: ["Události v ČR a ve světě (Wikipedie)"],
    });
  });

  it("waits for the municipality's data before planning", async () => {
    vi.useFakeTimers();
    try {
      const { tools, municipalityRepository, aiService } = setup();
      const planned = (aiService as { planChronicle: ReturnType<typeof vi.fn> })
        .planChronicle;
      municipalityRepository.findById
        .mockResolvedValueOnce({
          id: "m1",
          contextDiscoveryStep: "fetching",
          updatedAt: new Date(),
        })
        .mockResolvedValueOnce({ id: "m1", contextDiscoveryStep: null });

      const pending = tools.planChronicle.execute!(
        {},
        callOptions,
      ) as unknown as Promise<{ activity: { label: string; state: string }[] }>;
      await vi.advanceTimersByTimeAsync(0);
      expect(planned).not.toHaveBeenCalled();
      expect(fetchByTitle).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(2000);
      const result = await pending;

      expect(planned).toHaveBeenCalledTimes(1);
      expect(result.activity[0]).toEqual({
        label: "Zjišťuji údaje o obci (ČSÚ, ČHMÚ)",
        state: "done",
      });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("waiting for the municipality's data", () => {
  const DISCOVERY = "Zjišťuji údaje o obci (ČSÚ, ČHMÚ)";

  it("does not wait for a discovery that stopped long ago", async () => {
    vi.useFakeTimers();
    try {
      const { tools, municipalityRepository, aiService } = setup();
      const planned = (aiService as { planChronicle: ReturnType<typeof vi.fn> })
        .planChronicle;
      municipalityRepository.findById.mockResolvedValue({
        id: "m1",
        name: "Testov",
        context: null,
        contextDiscoveryStep: "analyzing",
        updatedAt: new Date(Date.now() - DISCOVERY_STALE_MS - 1000),
      });
      const pending = tools.planChronicle.execute!(
        {},
        callOptions,
      ) as unknown as Promise<{ activity: { label: string }[] }>;
      await vi.advanceTimersByTimeAsync(0);
      const result = await pending;
      expect(planned).toHaveBeenCalledTimes(1);
      expect(result.activity.map((i) => i.label)).not.toContain(DISCOVERY);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops waiting when the turn is aborted", async () => {
    vi.useFakeTimers();
    try {
      const { tools, municipalityRepository, aiService } = setup();
      const planned = (aiService as { planChronicle: ReturnType<typeof vi.fn> })
        .planChronicle;
      municipalityRepository.findById.mockImplementation(async () => ({
        id: "m1",
        contextDiscoveryStep: "fetching",
        updatedAt: new Date(),
      }));
      const controller = new AbortController();
      const pending = tools.planChronicle.execute!(
        {},
        { ...callOptions, abortSignal: controller.signal },
      ) as unknown as Promise<{
        ok: boolean;
        activity: { label: string; state: string; note?: string }[];
      }>;
      await vi.advanceTimersByTimeAsync(10);
      controller.abort(new Error("zrušeno"));
      await vi.advanceTimersByTimeAsync(0);
      const result = await pending;
      expect(result.ok).toBe(false);
      expect(planned).not.toHaveBeenCalled();
      expect(result.activity).toContainEqual({
        label: DISCOVERY,
        state: "failed",
        note: "přerušeno",
      });
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("searchMaterials waits for it before searching the public data", async () => {
    vi.useFakeTimers();
    try {
      const { tools, municipalityRepository } = setup();
      municipalityRepository.findById
        .mockResolvedValueOnce({
          id: "m1",
          contextDiscoveryStep: "fetching",
          updatedAt: new Date(),
        })
        .mockResolvedValueOnce({ id: "m1", contextDiscoveryStep: null });
      const pending = tools.searchMaterials.execute!(
        { query: "pouť" },
        callOptions,
      ) as unknown as Promise<{ activity: { label: string; state: string }[] }>;
      await vi.advanceTimersByTimeAsync(0);
      expect(fetchByTitle).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(2000);
      const result = await pending;
      expect(fetchByTitle).toHaveBeenCalled();
      expect(result.activity[0]).toEqual({ label: DISCOVERY, state: "done" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("searchMaterials lists the year's events without waiting", async () => {
    const { tools, municipalityRepository } = setup();
    municipalityRepository.findById.mockResolvedValue({
      id: "m1",
      name: "Testov",
      context: null,
      contextDiscoveryStep: "fetching",
      updatedAt: new Date(),
    });
    const result = (await tools.searchMaterials.execute!(
      { events: "world" },
      callOptions,
    )) as { activity: { label: string }[] };
    expect(result.activity.map((i) => i.label)).not.toContain(DISCOVERY);
  });
});

describe("writing waits for the municipality's data", () => {
  it.each(["writeChronicle", "writeSection"] as const)(
    "%s waits for the municipality's data before writing",
    async (name) => {
      vi.useFakeTimers();
      try {
        const { tools, municipalityRepository, aiService } = setup(
          "# Úvod\n",
          Promise.resolve("# Úvod\n\nText."),
        );
        const streamChapter = (
          aiService as { streamChapter: ReturnType<typeof vi.fn> }
        ).streamChapter;
        municipalityRepository.findById
          .mockResolvedValueOnce({
            id: "m1",
            contextDiscoveryStep: "fetching",
            updatedAt: new Date(),
          })
          .mockResolvedValueOnce({ id: "m1", contextDiscoveryStep: null });
        const input =
          name === "writeSection"
            ? { heading: "Úvod", instructions: "Napiš úvod" }
            : {};

        const pending = (
          tools[name].execute as unknown as (
            input: unknown,
            options: unknown,
          ) => Promise<{ activity: { label: string; state: string }[] }>
        )(input, callOptions);
        await vi.advanceTimersByTimeAsync(0);
        expect(fetchByTitle).not.toHaveBeenCalled();
        expect(streamChapter).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(2000);
        const result = await pending;

        expect(streamChapter).toHaveBeenCalledTimes(1);
        expect(result.activity[0]).toEqual({
          label: "Zjišťuji údaje o obci (ČSÚ, ČHMÚ)",
          state: "done",
        });
      } finally {
        vi.useRealTimers();
      }
    },
  );
});

describe("writing a chronicle that is not paid", () => {
  type Fn = ReturnType<typeof vi.fn>;
  const MODEL_CALLS = [
    "streamChapter",
    "reviewChapter",
    "assignTopics",
    "readChronicle",
    "planChronicle",
  ];
  const expectNoModelCall = (aiService: unknown) => {
    for (const name of MODEL_CALLS) {
      expect((aiService as Record<string, Fn>)[name]).not.toHaveBeenCalled();
    }
  };
  const writeSection = { heading: "Úvod", instructions: "Napiš úvod" };

  it("writes nothing and asks for the price while the chronicle is unpaid", async () => {
    // Even with free allowance left: writing needs a paid chronicle.
    for (const state of ["free", "needs-payment"] as const) {
      const { tools, entry, written, aiService, container } = setup(
        "# Úvod\n\n# Různé\n",
      );
      Object.assign(container, billingIn(state));
      const due = {
        paymentRequired: true,
        reason: "unpaid",
        priceHaler: CHRONICLE_PRICE_HALER,
      };
      expect(await tools.writeChronicle.execute!({}, callOptions)).toEqual(due);
      expect(
        await tools.writeSection.execute!(writeSection, callOptions),
      ).toEqual(due);
      expectNoModelCall(aiService);
      expect(entry.content).toBe("# Úvod\n\n# Různé\n");
      // The chronicle column shows no writing.
      expect(written).toEqual([]);
    }
  });

  it("asks for another part once the paid part is spent", async () => {
    const { tools, aiService, container } = setup("# Úvod\n");
    Object.assign(container, billingIn("exhausted"));
    const due = {
      paymentRequired: true,
      reason: "exhausted",
      priceHaler: EXTRA_PART_PRICE_HALER,
    };
    expect(await tools.writeChronicle.execute!({}, callOptions)).toEqual(due);
    expect(
      await tools.writeSection.execute!(writeSection, callOptions),
    ).toEqual(due);
    expectNoModelCall(aiService);
  });

  it("finishes writing when its own spending passes the cap, and the next writing asks for another part", async () => {
    const { tools, entry, aiService, container } = setup("# Úvod\n\n# Různé\n");
    const cap = FREE_ALLOWANCE_HALER + PAID_ALLOWANCE_HALER;
    let spent = cap - 100;
    const billing = billingIn("paid");
    billing.aiUsageRepository.spentHaler.mockImplementation(async () => spent);
    Object.assign(container, billing);
    // Every chapter written costs more than what was left.
    const streamChapter = (aiService as { streamChapter: Fn }).streamChapter;
    const write = streamChapter.getMockImplementation() as (
      ...args: unknown[]
    ) => unknown;
    streamChapter.mockImplementation((...args: unknown[]) => {
      spent += 1000;
      return write(...args);
    });

    const result = await tools.writeChronicle.execute!({}, callOptions);

    expect(result).toMatchObject({ written: ["Úvod", "Různé"] });
    expect(entry.content).toContain("# Úvod\n\nNapsáno.");
    expect(entry.content).toContain("# Různé\n\nNapsáno.");
    // Asked once, before writing; never in the middle.
    expect(billing.aiUsageRepository.spentHaler).toHaveBeenCalledTimes(1);
    expect(
      (await chronicleAccess(container as never, "e1", "production")).state,
    ).toBe("exhausted");
    expect(
      await tools.writeSection.execute!(writeSection, callOptions),
    ).toMatchObject({ paymentRequired: true, reason: "exhausted" });
  });

  it("writes with payments off", async () => {
    const { tools, entry } = setup("# Úvod\n");
    expect(await tools.writeChronicle.execute!({}, callOptions)).toMatchObject({
      written: ["Úvod"],
    });
    expect(entry.content).toContain("Napsáno.");
  });

  it("tells Dalimil to say in one sentence that writing is paid", async () => {
    const { tools } = setup();
    expect(PAYMENT_REQUIRED).toContain("`paymentRequired`");
    expect(PAYMENT_REQUIRED).toContain("ready to be written");
    expect(PAYMENT_REQUIRED).toMatch(/one sentence/);
    // Dalimil never talks about what the models cost.
    expect(PAYMENT_REQUIRED).not.toMatch(/token|budget|limit|cost/i);
    for (const name of ["writeChronicle", "writeSection"] as const) {
      expect(tools[name].description).toContain(PAYMENT_REQUIRED);
    }
  });
});
