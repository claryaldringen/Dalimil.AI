import { describe, it, expect } from "vitest";
import { contentVersion } from "@/lib/content-version";
import { NotFoundError } from "@/domain/errors";
import { readingTools } from "../reading-tools";
import { loadOwnChronicle } from "../chronicle-access";
import {
  call,
  context,
  entry,
  fakeContainer,
  knowledgeItem,
} from "./fake-container";

describe("MCP reading tools", () => {
  it("lists the chronicles of the token's municipality only", async () => {
    const f = fakeContainer();
    const result = await call(
      readingTools(context(f.container)),
      "list_chronicles",
    );
    expect(result.chronicles).toEqual([
      {
        chronicleId: "e1",
        year: 2025,
        title: "Kronika Dolní Lhota – 2025",
        status: "draft",
        characters: entry().content!.length,
      },
    ]);
  });

  it("foreign chronicle is not found", async () => {
    const f = fakeContainer();
    await expect(
      loadOwnChronicle(context(f.container), "e-other"),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      call(readingTools(context(f.container)), "open_chronicle", {
        chronicleId: "e-other",
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("opens a chronicle with its version, guide, template and conversation", async () => {
    const f = fakeContainer({
      messages: [
        {
          id: "m1",
          role: "user",
          parts: [{ type: "text", text: "Přidej pouť." }],
        },
      ],
    });
    const result = await call(
      readingTools(context(f.container)),
      "open_chronicle",
      { chronicleId: "e1" },
    );
    expect(result.version).toBe(contentVersion(entry().content));
    expect(result.content).toBe(entry().content);
    expect(result.outline).toEqual(["# Úvod", "# Počasí"]);
    expect(result.guide).toContain("Dolní Lhota");
    expect((result.template as { isDefault: boolean }).isDefault).toBe(true);
    expect(result.conversation).toBe("Uživatel: Přidej pouť.");
  });

  it("starts the record of a client without the plugin at the last message", async () => {
    const f = fakeContainer({
      messages: [
        { id: "m1", role: "user", parts: [{ type: "text", text: "Ahoj" }] },
      ],
    });
    await call(
      readingTools(context(f.container, "generic")),
      "open_chronicle",
      {
        chronicleId: "e1",
      },
    );
    expect(f.links).toHaveLength(1);
    expect(f.links[0].cursorMessageId).toBe("m1");

    const plugin = fakeContainer();
    await call(
      readingTools(context(plugin.container, "claude-code-plugin")),
      "open_chronicle",
      { chronicleId: "e1" },
    );
    expect(plugin.links).toHaveLength(0);
  });

  it("leaves a long text out of open_chronicle", async () => {
    const long = `# Úvod\n\n${"Text. ".repeat(10_000)}`;
    const f = fakeContainer({ entries: [entry({ content: long })] });
    const result = await call(
      readingTools(context(f.container)),
      "open_chronicle",
      { chronicleId: "e1" },
    );
    expect(result.content).toBeNull();
    expect(result.characters).toBe(long.length);
    expect(result.version).toBe(contentVersion(long));
  });

  it("pages the materials of the year and lists uploaded files", async () => {
    const f = fakeContainer({
      items: [
        knowledgeItem({ id: "k1" }),
        knowledgeItem({ id: "k-old", date: new Date("2019-01-01") }),
      ],
      uploads: [
        {
          id: "up1",
          municipalityId: "m1",
          fileName: "zpravodaj.pdf",
          status: "completed",
          documentType: "zpravodaj",
          extractedText: "Zpravodaj obce, jaro 2025.",
        },
        {
          id: "up2",
          municipalityId: "m1",
          fileName: "rozpracovane.pdf",
          status: "processing",
        },
      ],
    });
    const result = await call(
      readingTools(context(f.container)),
      "read_materials",
      { chronicleId: "e1" },
    );
    expect(result.page).toBe(1);
    expect(result.pages).toBe(1);
    expect(result.total).toBe(1);
    expect(result.text).toContain("[k1]");
    expect(result.text).not.toContain("[k-old]");
    expect(result.uploads).toEqual([
      {
        uploadId: "up1",
        fileName: "zpravodaj.pdf",
        note: "zpravodaj: Zpravodaj obce, jaro 2025.",
      },
    ]);

    const second = await call(
      readingTools(context(f.container)),
      "read_materials",
      { chronicleId: "e1", page: 2 },
    );
    expect(second.text).toBe("");
    expect(second.uploads).toBeUndefined();
  });

  it("lists only the newest uploaded files and says how many more there are", async () => {
    const uploads = Array.from({ length: 80 }, (_, i) => ({
      id: `up${i}`,
      municipalityId: "m1",
      fileName: `soubor-${i}.jpg`,
      status: "completed" as const,
      documentType: "fotografie",
      extractedText: "Popis fotografie. ".repeat(30),
      createdAt: new Date(2025, 0, 1 + i),
    }));
    const f = fakeContainer({ uploads });
    const result = (await call(
      readingTools(context(f.container)),
      "read_materials",
      { chronicleId: "e1" },
    )) as { uploads: { uploadId: string }[]; uploadsNotListed?: number };
    expect(result.uploads).toHaveLength(50);
    expect(result.uploads[0].uploadId).toBe("up79");
    expect(result.uploadsNotListed).toBe(30);
  });

  it("keeps the chapter descriptions only in the guide", async () => {
    const f = fakeContainer();
    const result = (await call(
      readingTools(context(f.container)),
      "open_chronicle",
      { chronicleId: "e1" },
    )) as {
      template: { chapters: Record<string, unknown>[] };
      guide: string;
    };
    expect(result.template.chapters[0]).not.toHaveProperty("description");
    expect(result.guide).toContain(
      "Úvodní sekce zasazující obec do kontextu daného roku.",
    );
  });

  it("reads a chapter with the version", async () => {
    const f = fakeContainer();
    const tools = readingTools(context(f.container));
    const outline = await call(tools, "read_chronicle", { chronicleId: "e1" });
    expect(outline.outline).toEqual(["# Úvod", "# Počasí"]);
    expect(outline.version).toBe(contentVersion(entry().content));
    const chapter = await call(tools, "read_chronicle", {
      chronicleId: "e1",
      heading: "Úvod",
    });
    expect(chapter.text).toBe("# Úvod\n\nRok začal mrazem.");
  });

  it("creates a chronicle for the token's municipality", async () => {
    const f = fakeContainer({ entries: [] });
    const result = await call(
      readingTools(context(f.container)),
      "create_chronicle",
      { year: 2024 },
    );
    expect(result).toMatchObject({ ok: true, year: 2024 });
    expect(f.entries[0].municipalityId).toBe("m1");
    expect(f.entries[0].year).toBe(2024);
  });

  it("does not create a second chronicle for the same year", async () => {
    const f = fakeContainer();
    const result = await call(
      readingTools(context(f.container)),
      "create_chronicle",
      { year: 2025 },
    );
    expect(result).toMatchObject({ ok: false, chronicleId: "e1" });
    expect(f.entries.filter((e) => e.municipalityId === "m1")).toHaveLength(1);
  });
});
