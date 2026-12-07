import { describe, it, expect, vi } from "vitest";
import type { UIMessageStreamWriter } from "ai";
import type { Container } from "@/container";
import type { ChronicleUIMessage } from "@/lib/chronicle-chat";
import { buildChronicleChatTools } from "../chronicle-chat-tools";

const INITIAL = "# Úvod\n\nStarý úvod.\n\n# Různé\n\nNic dalšího.";

function setup(
  content = INITIAL,
  draft: Promise<string> = Promise.resolve("# Úvod\n\nNový úvod."),
) {
  const entry = { id: "e1", municipalityId: "m1", content };
  const chronicleEntryRepository = {
    findById: vi.fn(async () => ({ ...entry })),
    update: vi.fn(async (_id: string, data: { content?: string }) => {
      if (data.content !== undefined) entry.content = data.content;
      return { ...entry };
    }),
  };
  const aiService = {
    streamSectionDraft: vi.fn(() => ({
      textStream: (async function* () {})(),
      finalResult: draft.then((text) => ({
        content: text,
        tokensUsed: 0,
        model: "m",
        durationMs: 0,
      })),
    })),
  };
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
    preparationId: "p1",
    writingModelId: "anthropic:claude-sonnet-5-5",
    municipalityName: "Testov",
    container: { chronicleEntryRepository, aiService } as unknown as Container,
    writer,
  });
  return { entry, tools, written, aiService };
}

const callOptions = { toolCallId: "t1", messages: [] };

describe("writeSection tool", () => {
  it("asks the writing model and replaces one section", async () => {
    const { entry, tools, written, aiService } = setup();
    const result = await tools.writeSection.execute!(
      { heading: "Úvod", instructions: "Zmiň výročí", facts: ["700 let obce"] },
      callOptions,
    );

    expect(result).toEqual({ ok: true, action: "replaced" });
    expect(aiService.streamSectionDraft).toHaveBeenCalledTimes(1);
    const [modelId, input] = aiService.streamSectionDraft.mock
      .calls[0] as unknown as [
      string,
      { sectionName: string; instructions: string; items: { title: string }[] },
    ];
    expect(modelId).toBe("anthropic:claude-sonnet-5-5");
    expect(input.sectionName).toBe("Úvod");
    expect(input.instructions).toContain("Zmiň výročí");
    expect(input.instructions).toContain("Starý úvod.");
    expect(input.items[0].title).toBe("700 let obce");

    expect(entry.content).toContain("Nový úvod.");
    expect(entry.content).not.toContain("Starý úvod.");
    expect(entry.content).toContain("# Různé\n\nNic dalšího.");
    expect(written).toContainEqual({
      type: "data-chronicle",
      data: { kind: "content-updated", content: entry.content },
      transient: true,
    });
  });

  it("appends a section that does not exist yet", async () => {
    const { entry, tools } = setup(INITIAL, Promise.resolve("Pouť."));
    const result = await tools.writeSection.execute!(
      { heading: "Kultura", instructions: "Napiš o pouti" },
      callOptions,
    );

    expect(result).toEqual({ ok: true, action: "appended" });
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
