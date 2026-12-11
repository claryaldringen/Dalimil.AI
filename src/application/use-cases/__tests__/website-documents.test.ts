import { createHash } from "node:crypto";
import { describe, it, expect, vi } from "vitest";
import type { WebsiteDocumentLink } from "@/domain/services/crawler-service";
import {
  findYearDocuments,
  hashWebsiteDocument,
  readWebsiteDocument,
} from "../website-documents";

const sha256 = (text: string) =>
  createHash("sha256").update(Buffer.from(text)).digest("hex");

function page(url: string, title: string | null = null) {
  return {
    id: url,
    municipalityId: "m1",
    crawlJobId: "job1",
    url,
    contentHash: "h",
    title,
    depth: 1,
    httpStatus: 200,
    contentChanged: true,
    errorMessage: null,
    crawledAt: new Date(),
    createdAt: new Date(),
  };
}

function finder(
  pages: ReturnType<typeof page>[],
  documentsOn: Record<string, WebsiteDocumentLink[]>,
) {
  const fetchPage = vi.fn(async (url: string) => ({
    html: "",
    contentHash: "h",
    title: null,
    links: [],
    documents: documentsOn[url] ?? [],
    httpStatus: 200,
  }));
  return {
    fetchPage,
    deps: {
      crawlJobRepository: {
        findLatestByMunicipality: async () => ({ id: "job1" }),
      },
      crawledPageRepository: { findByCrawlJob: async () => pages },
      crawlerService: { fetchPage },
    } as unknown as Parameters<typeof findYearDocuments>[0],
  };
}

const doc = (url: string, label: string) => ({ url, label });

describe("findYearDocuments", () => {
  it("looks for documents only on pages that list them", async () => {
    const { deps, fetchPage } = finder(
      [
        page("https://obec.cz/"),
        page("https://obec.cz/historie/", "Historie obce"),
        page("https://obec.cz/uredni-deska/", "Úřední deska"),
        page("https://obec.cz/zastupitelstvo/zapisy/", "Zápisy"),
      ],
      {},
    );
    await findYearDocuments(deps, "m1", 2024);
    expect(fetchPage.mock.calls.map(([url]) => url).sort()).toEqual([
      "https://obec.cz/uredni-deska/",
      "https://obec.cz/zastupitelstvo/zapisy/",
    ]);
  });

  it("searches a page only once when it has several addresses", async () => {
    const { deps, fetchPage } = finder(
      [
        page("https://obec.cz/deska/zapis-3.html?kshow=1", "Zápis č. 3"),
        page("https://obec.cz/deska/zapis-3.html?kshow=2", "Zápis č. 3"),
      ],
      {},
    );
    await findYearDocuments(deps, "m1", 2024);
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  it("keeps the documents of the year, the council minutes first", async () => {
    const { deps } = finder(
      [
        page("https://obec.cz/uredni-deska/", "Úřední deska"),
        page("https://obec.cz/zapisy-2024/", "Zápisy 2024"),
      ],
      {
        "https://obec.cz/uredni-deska/": [
          doc(
            "https://obec.cz/f/vyhlaska-2024.pdf",
            "Vyhláška o poplatcích 2024",
          ),
          doc("https://obec.cz/f/rozpocet-2023.pdf", "Rozpočet 2023"),
          doc(
            "https://obec.cz/f/zaverecny-ucet-2024.pdf",
            "Závěrečný účet 2024",
          ),
        ],
        "https://obec.cz/zapisy-2024/": [
          doc("https://obec.cz/f/zapis-3.pdf", "Zápis ze zasedání č. 3"),
          doc("https://obec.cz/f/zapis-2023-9.pdf", "Zápis 9/2023"),
        ],
      },
    );
    const { documents } = await findYearDocuments(deps, "m1", 2024);
    expect(documents.map((d) => d.label)).toEqual([
      "Zápis ze zasedání č. 3",
      "Závěrečný účet 2024",
      "Vyhláška o poplatcích 2024",
    ]);
  });

  it("leaves attachments and notices of publication for last", async () => {
    const { deps } = finder(
      [page("https://obec.cz/deska/ozv-1-2024.html", "OZV č. 1/2024")],
      {
        "https://obec.cz/deska/ozv-1-2024.html": [
          doc("https://obec.cz/f/p1.pdf", "Příloha č. 1 k 1_2024.pdf"),
          doc(
            "https://obec.cz/f/ozn.pdf",
            "Oznámení o vyhlášení právního předpisu 2024_1.pdf",
          ),
          doc(
            "https://obec.cz/f/ozv.pdf",
            "OZV – o místním poplatku za užívání veřejného prostranství.pdf",
          ),
          doc("https://obec.cz/f/smernice.pdf", "Směrnice 1-2024.pdf"),
        ],
      },
    );
    const { documents } = await findYearDocuments(deps, "m1", 2024);
    expect(documents.map((d) => d.label)).toEqual([
      "OZV – o místním poplatku za užívání veřejného prostranství.pdf",
      "Směrnice 1-2024.pdf",
      "Oznámení o vyhlášení právního předpisu 2024_1.pdf",
      "Příloha č. 1 k 1_2024.pdf",
    ]);
  });

  it("puts an invitation to a meeting after the documents of the year", async () => {
    const { deps } = finder(
      [page("https://obec.cz/deska-2024/", "Úřední deska 2024")],
      {
        "https://obec.cz/deska-2024/": [
          doc("https://obec.cz/f/pozvanka.pdf", "Pozvánka.pdf"),
          doc("https://obec.cz/f/smernice.pdf", "Směrnice o zakázkách.pdf"),
        ],
      },
    );
    const { documents } = await findYearDocuments(deps, "m1", 2024);
    expect(documents.map((d) => d.label)).toEqual([
      "Směrnice o zakázkách.pdf",
      "Pozvánka.pdf",
    ]);
  });

  it("finds nothing before the website has been read", async () => {
    const deps = {
      crawlJobRepository: { findLatestByMunicipality: async () => null },
    } as unknown as Parameters<typeof findYearDocuments>[0];
    expect(await findYearDocuments(deps, "m1", 2024)).toEqual({
      read: false,
      documents: [],
    });
  });
});

describe("readWebsiteDocument", () => {
  function reader(file: { buffer: Buffer; mimeType: string } | null) {
    const createMany = vi.fn(async (items: unknown[]) => items);
    const processDocument = vi.fn(async () => ({
      documentType: "Zápis",
      items: [
        {
          municipalityId: "m1",
          title: "Zasedání 15. 3. 2024",
          content: "Schválen rozpočet.",
          type: "event",
          category: "zastupitelstvo",
          sourceType: "upload",
          sourceId: "",
          sourceUrl: null,
          contentHash: null,
          date: new Date(2024, 2, 15),
          dateEnd: null,
          confidence: 1,
          verified: false,
          relevance: 0.5,
          tags: [],
          metadata: { fileName: "Zápis č. 3", year: 2024 },
          createdBy: "u1",
        },
      ],
    }));
    const extractText = vi.fn(async () => ({
      text: "Zápis ze zasedání…",
      method: "parse" as const,
    }));
    return {
      createMany,
      extractText,
      deps: {
        crawlerService: { fetchFile: async () => file },
        documentExtractorService: {
          extractText,
          supportsMimeType: (m: string) => m === "application/pdf",
        },
        documentProcessorService: { processDocument },
        knowledgeItemRepository: { createMany },
      } as unknown as Parameters<typeof readWebsiteDocument>[0],
    };
  }

  const input = {
    municipalityId: "m1",
    userId: "u1",
    url: "https://obec.cz/f/zapis-3.pdf",
    label: "Zápis ze zasedání č. 3",
    year: 2024,
  };

  it("saves what the document says as materials from the website", async () => {
    const { deps, createMany } = reader({
      buffer: Buffer.from("%PDF"),
      mimeType: "application/pdf",
    });
    expect(await readWebsiteDocument(deps, input)).toEqual({
      ok: true,
      items: 1,
      hash: sha256("%PDF"),
    });
    expect(createMany).toHaveBeenCalledWith([
      expect.objectContaining({
        title: "Zasedání 15. 3. 2024",
        sourceType: "crawl",
        sourceId: null,
        sourceUrl: "https://obec.cz/f/zapis-3.pdf",
        metadata: { fileName: "Zápis ze zasedání č. 3", year: 2024 },
      }),
    ]);
  });

  it("reads the document for the chronicle year", async () => {
    const { deps } = reader({
      buffer: Buffer.from("%PDF"),
      mimeType: "application/pdf",
    });
    await readWebsiteDocument(deps, input);
    const processDocument = (
      deps as unknown as {
        documentProcessorService: { processDocument: ReturnType<typeof vi.fn> };
      }
    ).documentProcessorService.processDocument;
    expect(processDocument.mock.calls[0][6]).toEqual({ year: 2024 });
  });

  it("tells the type by the file name when the server does not", async () => {
    const { deps, extractText } = reader({
      buffer: Buffer.from("%PDF"),
      mimeType: "application/octet-stream",
    });
    await readWebsiteDocument(deps, input);
    expect(extractText).toHaveBeenCalledWith(
      expect.any(Buffer),
      "application/pdf",
      expect.any(String),
    );
  });

  it("says when the document cannot be downloaded", async () => {
    const { deps, createMany } = reader(null);
    expect(await readWebsiteDocument(deps, input)).toEqual({
      ok: false,
      error: "Dokument se nepodařilo stáhnout.",
    });
    expect(createMany).not.toHaveBeenCalled();
  });

  it("tells the hash of a document that says nothing", async () => {
    const { deps, extractText } = reader({
      buffer: Buffer.from("%PDF-empty"),
      mimeType: "application/pdf",
    });
    extractText.mockResolvedValueOnce({ text: " ", method: "parse" });
    expect(await readWebsiteDocument(deps, input)).toEqual({
      ok: true,
      items: 0,
      hash: sha256("%PDF-empty"),
    });
  });
});

describe("hashWebsiteDocument", () => {
  it("downloads the document only to hash it", async () => {
    const fetchFile = vi.fn(async () => ({
      buffer: Buffer.from("%PDF"),
      mimeType: "application/pdf",
    }));
    expect(
      await hashWebsiteDocument(
        { crawlerService: { fetchFile } },
        "https://obec.cz/f/zapis-3.pdf",
      ),
    ).toBe(sha256("%PDF"));
    expect(fetchFile).toHaveBeenCalledWith("https://obec.cz/f/zapis-3.pdf");
  });

  it("says nothing when the document cannot be downloaded", async () => {
    expect(
      await hashWebsiteDocument(
        { crawlerService: { fetchFile: async () => null } },
        "https://obec.cz/f/zapis-3.pdf",
      ),
    ).toBeNull();
  });
});
