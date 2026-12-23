import { describe, it, expect, vi, beforeEach } from "vitest";
import { fetchByTitle } from "@/infrastructure/wikipedia/wikipedia-client";
import { clearPublicDataCache } from "@/application/public-data/load-public-data";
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

vi.mock("@/infrastructure/wikipedia/wikipedia-client", () => ({
  fetchByTitle: vi.fn(),
}));

describe("MCP reading tools", () => {
  beforeEach(() => {
    vi.mocked(fetchByTitle).mockReset();
    vi.mocked(fetchByTitle).mockResolvedValue(null);
    clearPublicDataCache();
  });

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
        municipality: "Dolní Lhota",
        status: "draft",
        characters: entry().content!.length,
      },
    ]);
  });

  it("lists chronicles of all the user's municipalities with their names", async () => {
    const f = fakeContainer({ memberOf: ["m1", "m2"] });
    const result = await call(
      readingTools(context(f.container)),
      "list_chronicles",
    );
    expect(
      (
        result.chronicles as { chronicleId: string; municipality: string }[]
      ).map((c) => [c.chronicleId, c.municipality]),
    ).toEqual([
      ["e1", "Dolní Lhota"],
      ["e-other", "Horní Lhota"],
    ]);
  });

  it("tells a user without a municipality to create a chronicle in the app", async () => {
    const f = fakeContainer({ memberOf: [] });
    const result = await call(
      readingTools(context(f.container)),
      "list_chronicles",
    );
    expect(result).toEqual({
      chronicles: [],
      note: "Nejdřív v aplikaci založte kroniku.",
    });
  });

  it("refuses to open a chronicle of a municipality the user left", async () => {
    const f = fakeContainer();
    f.memberOf.splice(0);
    await expect(
      call(readingTools(context(f.container)), "open_chronicle", {
        chronicleId: "e1",
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("reads materials of the chronicle's municipality", async () => {
    const f = fakeContainer({
      memberOf: ["m1", "m2"],
      items: [
        knowledgeItem({
          id: "k1",
          municipalityId: "m1",
          title: "Pouť v Dolní",
          sourceType: "upload",
        }),
        knowledgeItem({
          id: "k2",
          municipalityId: "m2",
          title: "Pouť v Horní",
          sourceType: "upload",
        }),
      ],
      uploads: [
        {
          id: "up2",
          municipalityId: "m2",
          fileName: "zapis.pdf",
          status: "completed",
          createdAt: new Date(),
        },
      ],
    });
    const result = await call(
      readingTools(context(f.container)),
      "read_materials",
      { chronicleId: "e-other" },
    );
    expect(JSON.stringify(result)).toContain("Pouť v Horní");
    expect(JSON.stringify(result)).not.toContain("Pouť v Dolní");
    expect(result.uploads).toEqual([
      expect.objectContaining({ uploadId: "up2" }),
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
        knowledgeItem({ id: "k1", sourceType: "upload" }),
        knowledgeItem({
          id: "k-old",
          sourceType: "upload",
          date: new Date("2019-01-01"),
        }),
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
      "Úvodní sekce zasazující obec do kontextu daného roku:",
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

  it("creates a chronicle in the only municipality without naming it", async () => {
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

  it("asks which municipality when the user has two", async () => {
    const f = fakeContainer({ entries: [], memberOf: ["m1", "m2"] });
    const result = await call(
      readingTools(context(f.container)),
      "create_chronicle",
      { year: 2024 },
    );
    expect(result.ok).toBe(false);
    expect(result.error).toContain("Dolní Lhota");
    expect(result.error).toContain("Horní Lhota");
    expect(f.entries).toHaveLength(0);
  });

  it("creates a chronicle in a named municipality", async () => {
    const f = fakeContainer({ entries: [], memberOf: ["m1", "m2"] });
    const tools = readingTools(context(f.container));
    expect(
      await call(tools, "create_chronicle", {
        year: 2024,
        municipality: "Horní Lhota",
      }),
    ).toMatchObject({ ok: true, municipality: "Horní Lhota" });
    expect(
      await call(tools, "create_chronicle", { year: 2023, municipality: "m1" }),
    ).toMatchObject({ ok: true, municipality: "Dolní Lhota" });
    expect(f.entries.map((e) => [e.year, e.municipalityId])).toEqual([
      [2024, "m2"],
      [2023, "m1"],
    ]);
  });

  it("refuses a municipality the user does not belong to", async () => {
    const f = fakeContainer({ entries: [] });
    const result = await call(
      readingTools(context(f.container)),
      "create_chronicle",
      { year: 2024, municipality: "Horní Lhota" },
    );
    expect(result.ok).toBe(false);
    expect(result.error).toContain("Dolní Lhota");
    expect(f.entries).toHaveLength(0);
  });

  it("reads the user's materials, then the website, then the year's public data", async () => {
    vi.mocked(fetchByTitle).mockResolvedValue({
      url: "https://cs.wikipedia.org/wiki/2025",
      extract: `== Události ==
=== Česko ===
13. července – Tenistka vyhrála Wimbledon.
== Narození ==`,
    } as Awaited<ReturnType<typeof fetchByTitle>>);
    const f = fakeContainer({
      items: [
        knowledgeItem({ id: "k-web", title: "Z webu", sourceType: "crawl" }),
        knowledgeItem({ id: "k-up", title: "Zápis", sourceType: "upload" }),
      ],
    });
    const result = await call(
      readingTools(context(f.container)),
      "read_materials",
      { chronicleId: "e1" },
    );
    const text = result.text as string;
    expect(text).toContain("Wimbledon");
    expect(text).toContain("veřejná data");
    expect(text.indexOf("Zápis")).toBeLessThan(text.indexOf("Z webu"));
    expect(text.indexOf("Z webu")).toBeLessThan(text.indexOf("Wimbledon"));
    expect(result.total).toBe(3);
    // the fake container has no ČHMÚ service, so the weather fails
    expect(result.failedPublicSources).toEqual(["Počasí (ČHMÚ)"]);
  });

  it("names the failed public sources on every page", async () => {
    vi.mocked(fetchByTitle).mockRejectedValue(new Error("down"));
    const f = fakeContainer();
    const labels = ["Události v ČR a ve světě (Wikipedie)", "Počasí (ČHMÚ)"];
    for (const page of [1, 2]) {
      const result = await call(
        readingTools(context(f.container)),
        "read_materials",
        { chronicleId: "e1", page },
      );
      expect((result.failedPublicSources as string[]).sort()).toEqual(
        [...labels].sort(),
      );
    }
  });

  it("names the public sources with nothing for the municipality, and why, on every page", async () => {
    vi.mocked(fetchByTitle).mockResolvedValue(null);
    // No weather station, and no location to find one.
    const f = fakeContainer({ weatherStation: false });
    for (const page of [1, 2]) {
      const result = await call(
        readingTools(context(f.container)),
        "read_materials",
        { chronicleId: "e1", page },
      );
      expect(result.unavailablePublicSources).toEqual([
        {
          source: "weather",
          label: "Počasí (ČHMÚ)",
          reason: "obec nemá stanici ČHMÚ",
        },
      ]);
      expect(result).not.toHaveProperty("failedPublicSources");
    }
  });

  it("keeps the pages stable when a failed source recovers meanwhile", async () => {
    const wiki = {
      url: "https://cs.wikipedia.org/wiki/2025",
      extract: `== Události ==
=== Česko ===
13. července – Tenistka vyhrála Wimbledon.
== Narození ==`,
    } as Awaited<ReturnType<typeof fetchByTitle>>;
    // the first load tries twice and fails; later calls would succeed
    vi.mocked(fetchByTitle)
      .mockRejectedValueOnce(new Error("down"))
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValue(wiki);
    const f = fakeContainer({
      items: Array.from({ length: 40 }, (_, i) =>
        knowledgeItem({
          id: `k${i}`,
          title: `Položka ${i}`,
          content: "x".repeat(2_000),
          sourceType: "upload",
        }),
      ),
    });
    const tools = readingTools(context(f.container));
    const first = await call(tools, "read_materials", { chronicleId: "e1" });
    expect(first.pages).toBeGreaterThan(1);
    const texts = [first.text as string];
    for (let page = 2; page <= (first.pages as number); page++) {
      const next = await call(tools, "read_materials", {
        chronicleId: "e1",
        page,
      });
      expect(next.total).toBe(first.total);
      expect(next.pages).toBe(first.pages);
      texts.push(next.text as string);
    }
    const all = texts.join("\n\n");
    for (let i = 0; i < 40; i++) {
      expect(all.match(new RegExp(`Položka ${i}\\b`, "g"))).toHaveLength(1);
    }
    expect(all).not.toContain("Wimbledon");
  });

  it.each(["needs-payment", "exhausted"] as const)(
    "reads a chronicle that is %s",
    async (state) => {
      // Without a weather station, so the public data loads quietly.
      const f = fakeContainer({ billing: state, weatherStation: false });
      const tools = readingTools(context(f.container));
      expect(
        await call(tools, "open_chronicle", { chronicleId: "e1" }),
      ).toMatchObject({ chronicleId: "e1", content: entry().content });
      expect(
        await call(tools, "read_chronicle", { chronicleId: "e1" }),
      ).toMatchObject({ ok: true });
      expect(
        await call(tools, "read_materials", { chronicleId: "e1" }),
      ).toMatchObject({ page: 1 });
    },
  );
});
