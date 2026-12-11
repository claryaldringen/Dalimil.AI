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
import { fakePublicDataDeps } from "@/application/public-data/__tests__/fake-public-data";
import { buildChronicleChatTools } from "../chronicle-chat-tools";

vi.mock("@/infrastructure/wikipedia/wikipedia-client", () => ({
  fetchByTitle: vi.fn(async () => null),
}));

beforeEach(() => {
  clearPublicDataCache();
});

const fetchPublicSources = vi.hoisted(() => vi.fn());
vi.mock(
  "@/application/use-cases/chronicle-sources",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    fetchPublicSources,
  }),
);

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

  const tools = buildChronicleChatTools({
    entryId: "e1",
    municipalityId: "m1",
    userId: "u1",
    year: 2025,
    period: null,
    writingModelId: "anthropic:claude-sonnet-5-5",
    municipalityName: "Testov",
    container: {
      ...fakePublicDataDeps(),
      chronicleEntryRepository,
      aiService,
      municipalityRepository,
      knowledgeItemRepository,
    } as unknown as Container,
    writer,
  });
  return { entry, tools, written, aiService, municipalityRepository };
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
    expect(written).toEqual([]);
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

  it("downloads missing public data before planning or writing", () => {
    expect(description("fetchPublicData")).toContain("not downloaded yet");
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
  it("counts the year's materials by origin", async () => {
    const item = (id: string, sourceType: string) => ({
      id,
      title: id,
      content: "obsah",
      type: "event",
      category: "kultura",
      sourceType,
      tags: [],
      date: new Date(2025, 3, 1),
    });
    const { tools } = setup(INITIAL, undefined, [
      item("a", "upload"),
      item("b", "upload"),
      item("c", "manual"),
    ]);
    expect(await tools.getSources.execute!({}, callOptions)).toMatchObject({
      ok: true,
      materials: {
        total: 3,
        byOrigin: { "nahraný soubor": 2, "od uživatele": 1 },
      },
    });
  });
});

describe("searchMaterials tool", () => {
  it("lists the year's events in the Czech Republic", async () => {
    const event = (title: string, category: string, date: Date) => ({
      id: title,
      title,
      content: null,
      type: "fact",
      category,
      sourceType: "web",
      sourceUrl: "https://cs.wikipedia.org/wiki/2025",
      metadata: {},
      tags: ["wikipedie"],
      date,
    });
    const { tools, written } = setup(INITIAL, undefined, [
      event("Otevření dálnice", "national", new Date(2025, 11, 17)),
      event("Volby do sněmovny", "national", new Date(2025, 9, 3)),
      event("Volby v Německu", "world", new Date(2025, 1, 23)),
      event("Povodeň", "national", new Date(2024, 8, 13)),
    ]);
    const result = await tools.searchMaterials.execute!(
      { events: "czech-republic" },
      callOptions,
    );
    expect(result).toMatchObject({ ok: true, total: 2 });
    expect(
      (result as { hits: { title: string }[] }).hits.map((h) => h.title),
    ).toEqual(["Volby do sněmovny", "Otevření dálnice"]);
    expect(written).toContainEqual(
      expect.objectContaining({
        type: "data-activity",
        data: {
          toolCallId: "t1",
          item: {
            label: "Události roku v Česku",
            state: "done",
            note: "2 položky",
          },
        },
      }),
    );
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

describe("fetchPublicData tool", () => {
  type Callbacks = {
    onStart?: (r: { source: string; label: string; href?: string }) => void;
    onDone?: (r: Record<string, unknown>) => void;
  };
  const weather = {
    source: "weather",
    label: "Počasí (ČHMÚ)",
    href: "https://www.chmi.cz/",
  };
  const elections = {
    source: "elections",
    label: "Výsledky voleb (ČSÚ)",
    href: "https://www.volby.cz/",
  };

  function fakeFetch() {
    fetchPublicSources.mockReset();
    fetchPublicSources.mockImplementation(
      async (_deps: unknown, _input: unknown, cb: Callbacks = {}) => {
        const results = [
          { ...weather, ok: true, created: 12 },
          { ...elections, ok: false, error: "Služba neodpovídá." },
        ];
        for (const r of results) {
          cb.onStart?.({ source: r.source, label: r.label, href: r.href });
          cb.onDone?.(r);
        }
        return results;
      },
    );
  }

  it("fetchPublicData reports each source with its page and the number of items", async () => {
    fakeFetch();
    const { tools, written } = setup();
    const result = (await tools.fetchPublicData.execute!(
      { sources: ["weather", "elections"] },
      callOptions,
    )) as { activity: unknown[] };

    expect(result.activity).toEqual([
      {
        label: "Počasí (ČHMÚ)",
        href: "https://www.chmi.cz/",
        state: "done",
        note: "12 položek",
      },
      {
        label: "Výsledky voleb (ČSÚ)",
        href: "https://www.volby.cz/",
        state: "failed",
        note: "Služba neodpovídá.",
      },
    ]);
    const activity = (written as { type: string; data: unknown }[]).filter(
      (p) => p.type === "data-activity",
    );
    expect(activity).toContainEqual(
      expect.objectContaining({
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
  });

  it("fetchPublicData waits for the municipality's data before fetching", async () => {
    vi.useFakeTimers();
    try {
      fakeFetch();
      const { tools, municipalityRepository } = setup();
      municipalityRepository.findById
        .mockResolvedValueOnce({ id: "m1", contextDiscoveryStep: "fetching" })
        .mockResolvedValueOnce({ id: "m1", contextDiscoveryStep: null });

      const pending = tools.fetchPublicData.execute!(
        { sources: ["weather"] },
        callOptions,
      ) as unknown as Promise<{ activity: { label: string; state: string }[] }>;
      await vi.advanceTimersByTimeAsync(0);
      expect(fetchPublicSources).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(2000);
      const result = await pending;

      expect(fetchPublicSources).toHaveBeenCalledTimes(1);
      expect(result.activity[0]).toEqual({
        label: "Zjišťuji údaje o obci (ČSÚ, ČHMÚ)",
        state: "done",
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
