import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Container } from "@/container";

const findYearDocuments = vi.hoisted(() => vi.fn());
const readWebsiteDocument = vi.hoisted(() => vi.fn());
const hashWebsiteDocument = vi.hoisted(() => vi.fn());
vi.mock("@/application/use-cases/website-documents", () => ({
  findYearDocuments,
  readWebsiteDocument,
  hashWebsiteDocument,
}));

const { createReadWebsiteDocumentsTool, MAX_DOCUMENTS_PER_CALL } =
  await import("../read-website-documents-tool");
const { MAX_RECHECKS_PER_CALL } =
  await import("@/application/use-cases/website-documents-memory");

const doc = (n: number) => ({
  url: `https://obec.cz/f/zapis-${n}.pdf`,
  label: `Zápis č. ${n}`,
});

const DAY = 24 * 60 * 60 * 1000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
/** Long enough ago for a recheck, and the same string in every test. */
const OLD = ago(2 * DAY);
const RECENT = ago(DAY / 2);

interface CrawlItem {
  id?: string;
  sourceUrl: string;
  date?: Date | null;
  metadata?: Record<string, unknown>;
}

function setup(
  options: {
    year?: number;
    /** The municipality's crawl items. */
    items?: CrawlItem[];
    /** The `website_documents` memory as stored. */
    memory?: Record<string, unknown>;
  } = {},
) {
  const written: { type: string; data: unknown }[] = [];
  const sources: {
    id: string;
    municipalityId: string;
    adapterId: string;
    config: Record<string, unknown>;
  }[] = options.memory
    ? [
        {
          id: "s1",
          municipalityId: "m1",
          adapterId: "website_documents",
          config: options.memory,
        },
      ]
    : [];
  const deleteMany = vi.fn(async () => {});
  const tool = createReadWebsiteDocumentsTool({
    container: {
      knowledgeItemRepository: {
        findByMunicipality: vi.fn(async () =>
          (options.items ?? []).map((item) => ({
            sourceType: "crawl",
            date: null,
            dateEnd: null,
            metadata: {},
            ...item,
          })),
        ),
        deleteMany,
      },
      municipalitySourceRepository: {
        findByMunicipalityAndAdapter: vi.fn(
          async (municipalityId: string, adapterId: string) =>
            sources.find(
              (s) =>
                s.municipalityId === municipalityId &&
                s.adapterId === adapterId,
            ) ?? null,
        ),
        create: vi.fn(async (data: Omit<(typeof sources)[0], "id">) => {
          const source = { ...data, id: `s${sources.length + 1}` };
          sources.push(source);
          return source;
        }),
        update: vi.fn(async (id: string, data: object) =>
          Object.assign(sources.find((s) => s.id === id)!, data),
        ),
      },
    } as unknown as Container,
    municipalityId: "m1",
    userId: "u1",
    year: options.year ?? 2024,
    writer: {
      write: (p) => {
        written.push(p as unknown as { type: string; data: unknown });
      },
    },
  });
  const memory = () => sources[0]?.config;
  return { tool, written, deleteMany, memory };
}

const call = { toolCallId: "t1", messages: [] };

beforeEach(() => {
  findYearDocuments.mockReset();
  readWebsiteDocument.mockReset();
  hashWebsiteDocument.mockReset();
});

describe("readWebsiteDocuments", () => {
  it("reads the year's documents it has not read yet and shows each", async () => {
    findYearDocuments.mockResolvedValue({
      read: true,
      documents: [doc(1), doc(2), doc(3)],
    });
    readWebsiteDocument.mockImplementation(async (_c, input) =>
      input.label === "Zápis č. 3"
        ? { ok: false, error: "Dokument se nepodařilo stáhnout." }
        : { ok: true, items: 4, hash: "h" },
    );
    const { tool, written } = setup({
      items: [{ sourceUrl: doc(1).url, metadata: { year: 2024 } }],
    });

    const result = await tool.execute!({}, call);

    expect(readWebsiteDocument).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      ok: true,
      found: 3,
      alreadyRead: 1,
      read: [
        { document: "Zápis č. 2", items: 4 },
        { document: "Zápis č. 3", error: "Dokument se nepodařilo stáhnout." },
      ],
      remaining: 0,
    });
    expect(written).toContainEqual(
      expect.objectContaining({
        type: "data-activity",
        data: {
          toolCallId: "t1",
          item: {
            label: "Zápis č. 2",
            href: doc(2).url,
            state: "done",
            note: "4 položky",
          },
        },
      }),
    );
  });

  it("reads a few documents at a time and says how many are left", async () => {
    readWebsiteDocument.mockResolvedValue({ ok: true, items: 1, hash: "h" });
    findYearDocuments.mockResolvedValue({
      read: true,
      documents: Array.from({ length: MAX_DOCUMENTS_PER_CALL + 3 }, (_, i) =>
        doc(i + 1),
      ),
    });
    const result = await setup().tool.execute!({}, call);
    expect(readWebsiteDocument).toHaveBeenCalledTimes(MAX_DOCUMENTS_PER_CALL);
    expect(result).toMatchObject({ remaining: 3 });
    expect((result as { note: string }).note).toMatch(
      /readWebsiteDocuments again/,
    );
  });

  it("leaves a document to a call that is reading it already", async () => {
    let finish: () => void = () => {};
    readWebsiteDocument.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ ok: true, items: 2, hash: "h" });
        }),
    );
    findYearDocuments.mockResolvedValue({ read: true, documents: [doc(1)] });

    const first = setup().tool.execute!({}, call);
    await vi.waitFor(() => expect(readWebsiteDocument).toHaveBeenCalled());
    const second = await setup().tool.execute!({}, call);
    finish();
    await first;

    expect(readWebsiteDocument).toHaveBeenCalledTimes(1);
    expect(second).toMatchObject({ read: [], inProgress: 1, remaining: 0 });
    expect((second as { note: string }).note).toMatch(/already being read/);
  });

  it("does not read again a document that gave nothing", async () => {
    readWebsiteDocument.mockResolvedValue({ ok: true, items: 0, hash: "h" });
    findYearDocuments.mockResolvedValue({ read: true, documents: [doc(1)] });
    const { tool } = setup();

    await tool.execute!({}, call);
    const again = await tool.execute!({}, call);

    expect(readWebsiteDocument).toHaveBeenCalledTimes(1);
    expect(again).toMatchObject({ alreadyRead: 1, read: [], remaining: 0 });
  });

  it("keeps the document list out of what the model reads", () => {
    const { tool } = setup();
    const forModel = tool.toModelOutput!({
      toolCallId: "t1",
      input: {},
      output: {
        ok: true,
        found: 1,
        read: [{ document: "Zápis č. 1", items: 2 }],
        activity: [{ label: "Řádek stopy", state: "done" }],
      } as never,
    });
    expect(JSON.stringify(forModel)).not.toContain("Řádek stopy");
    expect(forModel).toMatchObject({
      type: "json",
      value: { ok: true, found: 1 },
    });
  });

  it("asks for the website to be read first", async () => {
    findYearDocuments.mockResolvedValue({ read: false, documents: [] });
    expect(await setup().tool.execute!({}, call)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/readWebsite/),
    });
  });

  describe("memory by year", () => {
    it("reads for 2025 a document remembered for 2024", async () => {
      findYearDocuments.mockResolvedValue({ read: true, documents: [doc(1)] });
      readWebsiteDocument.mockResolvedValue({ ok: true, items: 2, hash: "h1" });
      const remembered = {
        url: doc(1).url,
        year: 2024,
        hash: "h1",
        checkedAt: RECENT,
      };
      const { tool, memory } = setup({
        year: 2025,
        // The 2024 reading's extracts say nothing about 2025.
        items: [{ sourceUrl: doc(1).url, metadata: { year: 2024 } }],
        memory: { read: [remembered], checkedAt: { "2024": RECENT } },
      });

      const result = await tool.execute!({}, call);

      expect(readWebsiteDocument).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ url: doc(1).url, year: 2025 }),
      );
      expect(result).toMatchObject({ alreadyRead: 0, read: [{ items: 2 }] });
      expect(memory()?.read).toEqual([
        remembered,
        {
          url: doc(1).url,
          year: 2025,
          hash: "h1",
          checkedAt: expect.any(String),
        },
      ]);
    });

    it("checks a remembered document and does not read it again unchanged", async () => {
      findYearDocuments.mockResolvedValue({ read: true, documents: [doc(1)] });
      hashWebsiteDocument.mockResolvedValue("h1");
      const { tool, written, deleteMany, memory } = setup({
        memory: {
          read: [{ url: doc(1).url, year: 2024, hash: "h1", checkedAt: OLD }],
          checkedAt: { "2024": OLD },
        },
      });

      const result = await tool.execute!({}, call);

      expect(hashWebsiteDocument).toHaveBeenCalledWith(
        expect.anything(),
        doc(1).url,
        { page: false },
      );
      expect(readWebsiteDocument).not.toHaveBeenCalled();
      expect(deleteMany).not.toHaveBeenCalled();
      expect(result).toMatchObject({ alreadyRead: 1, read: [], remaining: 0 });
      expect(written).toContainEqual(
        expect.objectContaining({
          data: expect.objectContaining({
            item: expect.objectContaining({
              href: doc(1).url,
              state: "done",
            }),
          }),
        }),
      );
      const checked = memory()?.checkedAt as Record<string, string>;
      expect(Date.now() - Date.parse(checked["2024"])).toBeLessThan(DAY);
    });

    it("reads a changed document again in place of its extracts of the year", async () => {
      findYearDocuments.mockResolvedValue({ read: true, documents: [doc(1)] });
      hashWebsiteDocument.mockResolvedValue("h2");
      readWebsiteDocument.mockResolvedValue({ ok: true, items: 3, hash: "h2" });
      const { tool, deleteMany, memory } = setup({
        items: [
          { id: "i1", sourceUrl: doc(1).url, metadata: { year: 2024 } },
          { id: "i2", sourceUrl: doc(1).url, metadata: { year: 2023 } },
          { id: "i3", sourceUrl: doc(2).url, metadata: { year: 2024 } },
          { id: "i4", sourceUrl: doc(1).url, date: new Date(2024, 5, 1) },
        ],
        memory: {
          read: [
            { url: doc(1).url, year: 2024, hash: "h1", checkedAt: OLD },
            { url: doc(1).url, year: 2023, hash: "h1", checkedAt: OLD },
          ],
          checkedAt: { "2024": OLD },
        },
      });

      const result = await tool.execute!({}, call);

      expect(readWebsiteDocument).toHaveBeenCalledTimes(1);
      expect(readWebsiteDocument).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ url: doc(1).url, year: 2024 }),
      );
      expect(deleteMany).toHaveBeenCalledTimes(1);
      expect(deleteMany).toHaveBeenCalledWith("m1", ["i1", "i4"]);
      // The old extracts go only once the new ones are saved.
      expect(deleteMany.mock.invocationCallOrder[0]).toBeGreaterThan(
        readWebsiteDocument.mock.invocationCallOrder[0],
      );
      expect(result).toMatchObject({ read: [{ items: 3 }], remaining: 0 });
      expect(memory()?.read).toEqual([
        {
          url: doc(1).url,
          year: 2024,
          hash: "h2",
          checkedAt: expect.any(String),
        },
        { url: doc(1).url, year: 2023, hash: "h1", checkedAt: OLD },
      ]);
    });

    it("hashes a document remembered as a bare address without reading it", async () => {
      findYearDocuments.mockResolvedValue({ read: true, documents: [doc(1)] });
      hashWebsiteDocument.mockResolvedValue("h1");
      const { tool, memory } = setup({ memory: { read: [doc(1).url] } });

      const result = await tool.execute!({}, call);

      expect(readWebsiteDocument).not.toHaveBeenCalled();
      expect(result).toMatchObject({ alreadyRead: 1, read: [] });
      expect(memory()?.read).toEqual([
        {
          url: doc(1).url,
          year: 2024,
          hash: "h1",
          checkedAt: expect.any(String),
        },
      ]);
    });

    it("keeps a document remembered as a bare address read when its check fails to download", async () => {
      findYearDocuments.mockResolvedValue({ read: true, documents: [doc(1)] });
      hashWebsiteDocument.mockResolvedValue(null);
      const { tool, deleteMany, memory } = setup({
        items: [{ id: "i1", sourceUrl: doc(1).url, metadata: { year: 2024 } }],
        memory: { read: [doc(1).url] },
      });

      const result = await tool.execute!({}, call);
      expect(result).toMatchObject({ alreadyRead: 1, read: [] });

      // The next day's check downloads it again; the model does not read it.
      (memory()?.checkedAt as Record<string, string>)["2024"] = OLD;
      const again = await tool.execute!({}, call);
      expect(again).toMatchObject({ alreadyRead: 1, read: [] });
      expect(hashWebsiteDocument).toHaveBeenCalledTimes(2);
      expect(readWebsiteDocument).not.toHaveBeenCalled();
      expect(deleteMany).not.toHaveBeenCalled();
      expect(memory()?.read).toEqual([
        {
          url: doc(1).url,
          year: 2024,
          hash: null,
          checkedAt: new Date(0).toISOString(),
        },
      ]);
    });

    it("replaces the year's extracts of a document read again, whatever it was remembered with", async () => {
      findYearDocuments.mockResolvedValue({ read: true, documents: [doc(1)] });
      readWebsiteDocument.mockResolvedValue({ ok: true, items: 2, hash: "h2" });
      const { tool, deleteMany } = setup({
        items: [{ id: "i1", sourceUrl: doc(1).url, metadata: { year: 2024 } }],
        memory: {
          read: [
            {
              url: doc(1).url,
              year: 2024,
              hash: null,
              checkedAt: OLD,
              readFailed: true,
            },
          ],
          checkedAt: { "2024": OLD },
        },
      });

      await tool.execute!({}, call);

      expect(readWebsiteDocument).toHaveBeenCalledTimes(1);
      expect(deleteMany).toHaveBeenCalledWith("m1", ["i1"]);
    });

    it("checks the remembered documents at most once a day", async () => {
      findYearDocuments.mockResolvedValue({ read: true, documents: [doc(1)] });
      hashWebsiteDocument.mockResolvedValue("h1");
      const { tool } = setup({
        memory: {
          read: [{ url: doc(1).url, year: 2024, hash: "h1", checkedAt: OLD }],
          checkedAt: { "2024": OLD },
        },
      });

      await tool.execute!({}, call);
      await tool.execute!({}, call);

      expect(hashWebsiteDocument).toHaveBeenCalledTimes(1);
    });

    it("counts toward the call's limit only documents it reads again", async () => {
      const remembered = Array.from(
        { length: MAX_DOCUMENTS_PER_CALL },
        (_, i) => doc(i + 1),
      );
      findYearDocuments.mockResolvedValue({
        read: true,
        documents: [...remembered, doc(99)],
      });
      hashWebsiteDocument.mockResolvedValue("h1");
      readWebsiteDocument.mockResolvedValue({ ok: true, items: 1, hash: "h9" });
      const { tool } = setup({
        memory: {
          read: remembered.map((d) => ({
            url: d.url,
            year: 2024,
            hash: "h1",
            checkedAt: OLD,
          })),
          checkedAt: { "2024": OLD },
        },
      });

      const result = await tool.execute!({}, call);

      expect(hashWebsiteDocument).toHaveBeenCalledTimes(MAX_DOCUMENTS_PER_CALL);
      expect(readWebsiteDocument).toHaveBeenCalledTimes(1);
      expect(result).toMatchObject({ remaining: 0 });
    });

    it("stops checking and reading once the call is aborted", async () => {
      findYearDocuments.mockResolvedValue({
        read: true,
        documents: [doc(1), doc(2)],
      });
      const aborted = new AbortController();
      aborted.abort();
      const { tool, memory } = setup({
        memory: {
          read: [{ url: doc(1).url, year: 2024, hash: "h1", checkedAt: OLD }],
          checkedAt: { "2024": OLD },
        },
      });

      await tool.execute!({}, { ...call, abortSignal: aborted.signal });

      expect(hashWebsiteDocument).not.toHaveBeenCalled();
      expect(readWebsiteDocument).not.toHaveBeenCalled();
      // Not checked: the next call checks again.
      expect(memory()?.checkedAt).toEqual({ "2024": OLD });
    });

    it("keeps the old extracts and hash when a changed document fails to read", async () => {
      findYearDocuments.mockResolvedValue({ read: true, documents: [doc(1)] });
      hashWebsiteDocument.mockResolvedValue("h2");
      readWebsiteDocument.mockResolvedValue({
        ok: false,
        error: "Dokument se nepodařilo přečíst.",
      });
      const entry = { url: doc(1).url, year: 2024, hash: "h1", checkedAt: OLD };
      const { tool, deleteMany, memory } = setup({
        items: [{ id: "i1", sourceUrl: doc(1).url, metadata: { year: 2024 } }],
        memory: { read: [entry], checkedAt: { "2024": OLD } },
      });

      await tool.execute!({}, call);

      expect(readWebsiteDocument).toHaveBeenCalledTimes(1);
      expect(deleteMany).not.toHaveBeenCalled();
      const [kept] = memory()?.read as (typeof entry)[];
      expect(kept).toMatchObject({ url: doc(1).url, year: 2024, hash: "h1" });
      expect(kept).not.toHaveProperty("readFailed");
      expect(Date.now() - Date.parse(kept.checkedAt)).toBeLessThan(DAY);
      // Nothing of the year is left to check until the next day.
      const gate = (memory()?.checkedAt as Record<string, string>)["2024"];
      expect(Date.now() - Date.parse(gate)).toBeLessThan(DAY);
    });

    it("reads a document whose first read failed again on the next day's check", async () => {
      findYearDocuments.mockResolvedValue({ read: true, documents: [doc(1)] });
      readWebsiteDocument.mockResolvedValueOnce({
        ok: false,
        error: "Dokument se nepodařilo stáhnout.",
      });
      const { tool, memory } = setup();

      await tool.execute!({}, call);
      const [failed] = memory()?.read as Record<string, unknown>[];
      expect(failed).toMatchObject({
        url: doc(1).url,
        year: 2024,
        hash: null,
        readFailed: true,
      });

      // The same day it waits.
      await tool.execute!({}, call);
      expect(readWebsiteDocument).toHaveBeenCalledTimes(1);

      // A day later it is read again, without a separate download to check it.
      failed.checkedAt = OLD;
      (memory()?.checkedAt as Record<string, string>)["2024"] = OLD;
      readWebsiteDocument.mockResolvedValueOnce({
        ok: true,
        items: 2,
        hash: "h1",
      });
      const result = (await tool.execute!({}, call)) as Record<string, unknown>;
      expect(readWebsiteDocument).toHaveBeenCalledTimes(2);
      expect(hashWebsiteDocument).not.toHaveBeenCalled();
      expect(result.read).toEqual([{ document: doc(1).label, items: 2 }]);
      expect(memory()?.read).toEqual([
        {
          url: doc(1).url,
          year: 2024,
          hash: "h1",
          checkedAt: expect.any(String),
        },
      ]);
    });

    it("keeps a document that fails to read again marked, and checks the year again the next day", async () => {
      findYearDocuments.mockResolvedValue({ read: true, documents: [doc(1)] });
      readWebsiteDocument.mockResolvedValue({
        ok: false,
        error: "Dokument se nepodařilo přečíst.",
      });
      const { tool, memory } = setup({
        memory: {
          read: [
            {
              url: doc(1).url,
              year: 2024,
              hash: null,
              checkedAt: OLD,
              readFailed: true,
            },
          ],
          checkedAt: { "2024": OLD },
        },
      });

      await tool.execute!({}, call);

      expect(readWebsiteDocument).toHaveBeenCalledTimes(1);
      const [kept] = memory()?.read as Record<string, unknown>[];
      expect(kept).toMatchObject({ hash: null, readFailed: true });
      expect(Date.now() - Date.parse(kept.checkedAt as string)).toBeLessThan(
        DAY,
      );
      const gate = (memory()?.checkedAt as Record<string, string>)["2024"];
      expect(Date.now() - Date.parse(gate)).toBeLessThan(DAY);
    });

    it("does not try again a document of a type it cannot read", async () => {
      findYearDocuments.mockResolvedValue({ read: true, documents: [doc(1)] });
      readWebsiteDocument.mockResolvedValue({
        ok: false,
        error: "Tento typ dokumentu neumím přečíst.",
        unsupported: true,
      });
      const { tool, memory } = setup();

      await tool.execute!({}, call);
      const [entry] = memory()?.read as Record<string, unknown>[];
      expect(entry).toMatchObject({ hash: null, unsupported: true });
      expect(entry).not.toHaveProperty("readFailed");

      entry.checkedAt = OLD;
      (memory()?.checkedAt as Record<string, string>)["2024"] = OLD;
      await tool.execute!({}, call);
      expect(readWebsiteDocument).toHaveBeenCalledTimes(1);
      expect(hashWebsiteDocument).not.toHaveBeenCalled();
    });

    it("does not read again the same day a document that failed to read", async () => {
      findYearDocuments.mockResolvedValue({ read: true, documents: [doc(1)] });
      hashWebsiteDocument.mockResolvedValue("h2");
      readWebsiteDocument.mockResolvedValue({
        ok: false,
        error: "Dokument se nepodařilo přečíst.",
      });
      const { tool, memory } = setup({
        memory: {
          read: [{ url: doc(1).url, year: 2024, hash: "h1", checkedAt: OLD }],
          checkedAt: { "2024": OLD },
        },
      });

      await tool.execute!({}, call);
      // Even when the year is due again, the document itself is not.
      (memory()?.checkedAt as Record<string, string>)["2024"] = OLD;
      await tool.execute!({}, call);

      expect(hashWebsiteDocument).toHaveBeenCalledTimes(1);
      expect(readWebsiteDocument).toHaveBeenCalledTimes(1);
    });

    it("checks a bounded number of documents per call, the rest in the next", async () => {
      const remembered = Array.from(
        { length: MAX_RECHECKS_PER_CALL + 3 },
        (_, i) => doc(i + 1),
      );
      findYearDocuments.mockResolvedValue({
        read: true,
        documents: remembered,
      });
      hashWebsiteDocument.mockResolvedValue("h1");
      const { tool, memory } = setup({
        memory: {
          read: remembered.map((d) => ({
            url: d.url,
            year: 2024,
            hash: "h1",
            checkedAt: OLD,
          })),
        },
      });

      const first = await tool.execute!({}, call);

      expect(hashWebsiteDocument).toHaveBeenCalledTimes(MAX_RECHECKS_PER_CALL);
      expect(first).toMatchObject({ remaining: 3 });
      expect((first as { note: string }).note).toMatch(
        /readWebsiteDocuments again/,
      );
      expect(memory()?.checkedAt).toEqual({});

      hashWebsiteDocument.mockClear();
      const second = await tool.execute!({}, call);

      // Only the documents still due.
      expect(hashWebsiteDocument.mock.calls.map(([, url]) => url)).toEqual(
        remembered.slice(MAX_RECHECKS_PER_CALL).map((d) => d.url),
      );
      expect(second).toMatchObject({ remaining: 0 });
      const checked = memory()?.checkedAt as Record<string, string>;
      expect(Date.now() - Date.parse(checked["2024"])).toBeLessThan(DAY);
    });

    it("does not download a document no longer listed on the website", async () => {
      findYearDocuments.mockResolvedValue({ read: true, documents: [doc(1)] });
      hashWebsiteDocument.mockResolvedValue("h1");
      const gone = { url: doc(5).url, year: 2024, hash: "h5", checkedAt: OLD };
      const { tool, deleteMany, memory } = setup({
        items: [{ id: "i5", sourceUrl: doc(5).url, metadata: { year: 2024 } }],
        memory: {
          read: [
            { url: doc(1).url, year: 2024, hash: "h1", checkedAt: OLD },
            gone,
          ],
          checkedAt: { "2024": OLD },
        },
      });

      await tool.execute!({}, call);

      expect(hashWebsiteDocument).toHaveBeenCalledTimes(1);
      expect(hashWebsiteDocument).toHaveBeenCalledWith(
        expect.anything(),
        doc(1).url,
        { page: false },
      );
      expect(deleteMany).not.toHaveBeenCalled();
      expect(memory()?.read).toContainEqual(gone);
    });

    it("does not count as already read a changed document it reads again", async () => {
      findYearDocuments.mockResolvedValue({
        read: true,
        documents: [doc(1), doc(2)],
      });
      hashWebsiteDocument.mockImplementation(async (_c, url: string) =>
        url === doc(1).url ? "h2" : "h1",
      );
      readWebsiteDocument.mockResolvedValue({ ok: true, items: 1, hash: "h2" });
      const { tool } = setup({
        memory: {
          read: [
            { url: doc(1).url, year: 2024, hash: "h1", checkedAt: OLD },
            { url: doc(2).url, year: 2024, hash: "h1", checkedAt: OLD },
          ],
        },
      });

      expect(await tool.execute!({}, call)).toMatchObject({
        found: 2,
        alreadyRead: 1,
        read: [{ document: "Zápis č. 1", items: 1 }],
      });
    });

    it("does not call the website's extracts materials to the model", async () => {
      let finish: () => void = () => {};
      readWebsiteDocument.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = () => resolve({ ok: true, items: 1, hash: "h" });
          }),
      );
      findYearDocuments.mockResolvedValue({ read: true, documents: [doc(1)] });
      const reader = setup().tool;
      expect(reader.description).not.toMatch(/material/i);

      const first = reader.execute!({}, call);
      await vi.waitFor(() => expect(readWebsiteDocument).toHaveBeenCalled());
      const second = await setup().tool.execute!({}, call);
      finish();
      await first;

      expect((second as { note: string }).note).not.toMatch(/material/i);
    });
  });
});
