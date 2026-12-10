import { describe, expect, it, vi } from "vitest";
import type { KnowledgeItem } from "@/domain/entities";
import { readLinkedPage } from "../read-linked-page";

const URL_ = "https://farnost.cz/pout";

const PAGE = `<html><head><title>Pouť | Farnost</title></head><body>
  <nav><li>Kontakt</li><li>Podcasty</li></nav>
  <main><h1>Pouť ke sv. Anně</h1>
  <p>${"Pouť se konala 26. července 2024 na návsi a přišlo na ni přes tři sta lidí z Račic i okolí. ".repeat(3)}</p></main>
  <footer>Mějte zprávy vždy u sebe</footer></body></html>`;

function extracted(title: string, date: string | null = "2024-07-26") {
  return {
    municipalityId: "m1",
    title,
    content: "Konala se na návsi.",
    type: "event",
    category: "kultura",
    sourceType: "upload",
    sourceId: "",
    sourceUrl: null,
    contentHash: null,
    date: date ? new Date(date) : null,
    dateEnd: null,
    confidence: 0.8,
    verified: false,
    relevance: 0.5,
    tags: [],
    metadata: { fileName: "Pouť | Farnost", year: 2024 },
    createdBy: "u1",
  } as Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">;
}

function setup(
  options: {
    page?: { html: string; httpStatus?: number } | null;
    file?: { buffer: Buffer; mimeType: string } | null;
    items?: ReturnType<typeof extracted>[];
    earlier?: Partial<KnowledgeItem>[];
  } = {},
) {
  const processDocument = vi.fn(async () => ({
    documentType: "článek",
    items: options.items ?? [extracted("Pouť ke sv. Anně")],
  }));
  const createMany = vi.fn(
    async (items: unknown[]) => items as KnowledgeItem[],
  );
  const deleteMany = vi.fn(async () => {});
  const page = options.page === undefined ? { html: PAGE } : options.page;
  const deps = {
    crawlerService: {
      fetchPage: vi.fn(async () =>
        page
          ? {
              html: page.html,
              title: null,
              contentHash: "h",
              links: [],
              documents: [],
              httpStatus: page.httpStatus ?? 200,
            }
          : null,
      ),
      fetchFile: vi.fn(async () => options.file ?? null),
      computeHash: (s: string) => `hash:${s.length}`,
    },
    documentExtractorService: {
      extractText: vi.fn(async () => ({
        text: "Zpravodaj obce Račice: v září zaplavila voda náves a sklepy domů u potoka.",
        method: "parse" as const,
      })),
      supportsMimeType: (m: string) => m === "application/pdf",
    },
    documentProcessorService: { processDocument },
    knowledgeItemRepository: {
      findByMunicipality: vi.fn(
        async () => (options.earlier ?? []) as KnowledgeItem[],
      ),
      deleteMany,
      createMany,
    },
  };
  const read = () =>
    readLinkedPage(deps, {
      municipalityId: "m1",
      userId: "u1",
      url: URL_,
      year: 2024,
    });
  return { read, deps, processDocument, createMany, deleteMany };
}

describe("readLinkedPage", () => {
  it("has the helper model read what the page says, without its menus", async () => {
    const { read, processDocument } = setup();
    await read();
    const [modelId, text, name] = processDocument.mock.calls[0] as unknown as [
      string,
      string,
      string,
    ];
    expect(modelId).toMatch(/haiku/);
    expect(text).toContain("Pouť se konala 26. července 2024");
    expect(text).not.toContain("Podcasty");
    expect(text).not.toContain("Mějte zprávy");
    expect(name).toBe("Pouť | Farnost");
  });

  it("saves what the model found as materials from the link", async () => {
    const { read, createMany } = setup();
    const result = await read();
    expect(createMany).toHaveBeenCalledWith([
      expect.objectContaining({
        title: "Pouť ke sv. Anně",
        sourceType: "external",
        sourceId: null,
        sourceUrl: URL_,
        tags: ["web-extract"],
        metadata: {
          year: 2024,
          extractedFrom: URL_,
          pageTitle: "Pouť | Farnost",
        },
      }),
    ]);
    expect(result).toEqual({
      ok: true,
      title: "Pouť | Farnost",
      saved: 1,
      items: [
        {
          title: "Pouť ke sv. Anně",
          date: "2024-07-26",
          content: "Konala se na návsi.",
        },
      ],
    });
  });

  it("replaces what an earlier reading of the same link saved", async () => {
    const { read, deleteMany } = setup({
      earlier: [
        { id: "old", sourceUrl: URL_ },
        { id: "other", sourceUrl: "https://farnost.cz/jine" },
      ],
    });
    await read();
    expect(deleteMany).toHaveBeenCalledWith("m1", ["old"]);
  });

  it("keeps what the link gave for another year", async () => {
    const { read, deleteMany } = setup({
      earlier: [
        { id: "2024", sourceUrl: URL_, metadata: { year: 2024 } },
        { id: "2023", sourceUrl: URL_, metadata: { year: 2023 } },
        { id: "old", sourceUrl: URL_, metadata: {} },
      ],
    });
    await read();
    expect(deleteMany).toHaveBeenCalledWith("m1", ["2024", "old"]);
  });

  it("reads the page for the chronicle year", async () => {
    const { read, processDocument } = setup();
    await read();
    expect((processDocument.mock.calls[0] as unknown[])[6]).toEqual({
      year: 2024,
    });
  });

  it("refuses a page that shows a bot check instead of its content", async () => {
    const { read, processDocument } = setup({
      page: {
        html: "<html><body><h1>You are unable to access wikiwand.com</h1><p>This website is using a security service to protect itself from online attacks.</p></body></html>",
        httpStatus: 403,
      },
    });
    const result = await read();
    expect(result).toEqual({
      ok: false,
      error: expect.stringContaining("nepustila"),
    });
    expect(processDocument).not.toHaveBeenCalled();
  });

  it("refuses a page that returned an error", async () => {
    const { read, processDocument } = setup({
      page: { html: PAGE, httpStatus: 404 },
    });
    const result = await read();
    expect(result).toEqual({
      ok: false,
      error: expect.stringContaining("404"),
    });
    expect(processDocument).not.toHaveBeenCalled();
  });

  it("refuses a page with hardly any text", async () => {
    const { read, processDocument } = setup({
      page: { html: "<html><body><main><p>Načítání…</p></main></body></html>" },
    });
    const result = await read();
    expect(result).toEqual({
      ok: false,
      error: expect.stringContaining("text"),
    });
    expect(processDocument).not.toHaveBeenCalled();
  });

  it("says so when the page has nothing for the chronicle", async () => {
    const { read, createMany } = setup({ items: [] });
    const result = await read();
    expect(result).toMatchObject({ ok: true, saved: 0, items: [] });
    expect(createMany).not.toHaveBeenCalled();
  });

  it("reads a linked document when the link is not a page", async () => {
    const { read, deps, processDocument } = setup({
      page: null,
      file: { buffer: Buffer.from("%PDF"), mimeType: "application/pdf" },
    });
    const result = await read();
    expect(deps.documentExtractorService.extractText).toHaveBeenCalled();
    expect(processDocument.mock.calls[0]).toContain(
      "Zpravodaj obce Račice: v září zaplavila voda náves a sklepy domů u potoka.",
    );
    expect(result).toMatchObject({ ok: true, title: "pout", saved: 1 });
  });

  it("says when the link cannot be downloaded", async () => {
    const { read } = setup({ page: null, file: null });
    expect(await read()).toEqual({
      ok: false,
      error: expect.stringContaining("stáhnout"),
    });
  });
});
