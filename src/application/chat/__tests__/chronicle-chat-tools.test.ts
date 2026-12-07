import { describe, it, expect, vi } from "vitest";
import type { UIMessageStreamWriter } from "ai";
import type { Container } from "@/container";
import type { ChronicleUIMessage } from "@/lib/chronicle-chat";
import { buildChronicleChatTools } from "../chronicle-chat-tools";

const INITIAL = "# Úvod\n\nStarý úvod.\n\n# Různé\n\nNic dalšího.";

function setup(content = INITIAL) {
  const entry = { id: "e1", municipalityId: "m1", content };
  const chronicleEntryRepository = {
    findById: vi.fn(async () => ({ ...entry })),
    update: vi.fn(async (_id: string, data: { content?: string }) => {
      if (data.content !== undefined) entry.content = data.content;
      return { ...entry };
    }),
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
    container: { chronicleEntryRepository } as unknown as Container,
    writer,
  });
  return { entry, tools, written };
}

const callOptions = { toolCallId: "t1", messages: [] };

describe("writeSection tool", () => {
  it("replaces one section and keeps the rest", async () => {
    const { entry, tools, written } = setup();
    const result = await tools.writeSection.execute!(
      { heading: "Úvod", content: "# Úvod\n\nNový úvod." },
      callOptions,
    );

    expect(result).toEqual({ ok: true, action: "replaced" });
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
    const { entry, tools } = setup();
    const result = await tools.writeSection.execute!(
      { heading: "Kultura", content: "# Kultura\n\nPouť." },
      callOptions,
    );

    expect(result).toEqual({ ok: true, action: "appended" });
    expect(entry.content.endsWith("# Kultura\n\nPouť.")).toBe(true);
    expect(entry.content).toContain("Starý úvod.");
  });

  it("writes the first section into an empty chronicle", async () => {
    const { entry, tools } = setup("");
    await tools.writeSection.execute!(
      { heading: "Úvod", content: "# Úvod\n\nText." },
      callOptions,
    );
    expect(entry.content).toBe("# Úvod\n\nText.");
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
