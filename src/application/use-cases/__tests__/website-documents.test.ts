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
    contentHash: url,
    title,
    depth: 1,
    httpStatus: 200,
    contentChanged: true,
    errorMessage: null,
    yearMentions: null as Record<string, number> | null,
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

const noPage = async () => null;

describe("findYearDocuments", () => {
  it("reads the next spring's issue for the end of the year", async () => {
    const listing = page("https://obec.cz/zpravodaj/", "Zpravodaj");
    const { deps } = finder([listing], {
      "https://obec.cz/zpravodaj/": [
        doc("https://obec.cz/z/jaro23.pdf", "Oslavický zpravodaj jaro 2023"),
        doc("https://obec.cz/z/leto23.pdf", "Oslavický zpravodaj léto 2023"),
        doc("https://obec.cz/z/zima22.pdf", "Oslavický zpravodaj zima 2022"),
      ],
    });
    const { documents } = await findYearDocuments(deps, "m1", 2022);
    expect(documents.map((d) => d.url).sort()).toEqual([
      "https://obec.cz/z/jaro23.pdf",
      "https://obec.cz/z/zima22.pdf",
    ]);
  });

  it("finds the year's issues of a periodical on a page that names the year", async () => {
    const periodical = {
      ...page("https://mesto.cz/zivot/stitecky-list/", "Štítecký list"),
      yearMentions: { "2023": 4 },
    };
    const { deps } = finder([page("https://mesto.cz/"), periodical], {
      "https://mesto.cz/zivot/stitecky-list/": [
        doc("https://mesto.cz/up/sl224.pdf", "Štítecký list č. 2/2024"),
        doc("https://mesto.cz/up/sl423.pdf", "Štítecký list č. 4/2023"),
        doc("https://mesto.cz/up/sl124.pdf", "Štítecký list č. 1/2024"),
        // Uploaded in 2023, but an issue of 2022.
        doc("https://mesto.cz/up/2023/12/sl422.pdf", "Štítecký list č. 4/2022"),
        doc("https://mesto.cz/up/2023/12/rad.pdf", "Knihovní řád"),
        doc("https://mesto.cz/up/inzerce.xls", "Objednávkový formulář"),
      ],
    });
    const { documents } = await findYearDocuments(deps, "m1", 2023);
    // The issue is read before the page that lists it.
    expect(documents.map((d) => d.url)).toEqual([
      "https://mesto.cz/up/sl423.pdf",
      // December of 2023 is told in the first issue of 2024.
      "https://mesto.cz/up/sl124.pdf",
      "https://mesto.cz/zivot/stitecky-list/",
    ]);
  });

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

  it("looks at the website's sections before single notices, and not at another year's", async () => {
    // Twenty notices of other years on the official board, each naming two
    // listing words, must not push out the newsletters' page.
    const notices = Array.from({ length: 20 }, (_, i) =>
      page(
        `https://obec.cz/uredni-deska/${i}-navrh-rozpoctu-na-rok-2027`,
        "Návrh rozpočtu na rok 2027",
      ),
    ).map((p) => ({ ...p, depth: 2 }));
    const { deps, fetchPage } = finder(
      [...notices, page("https://obec.cz/zpravodaj", "Obecní zpravodaj")],
      {
        "https://obec.cz/zpravodaj": [
          doc(
            "https://obec.cz/z/2023-1.pdf",
            "Obecní zpravodaj 2023 – číslo 1",
          ),
        ],
      },
    );
    const { documents } = await findYearDocuments(deps, "m1", 2023);
    expect(documents.map((d) => d.url)).toEqual([
      "https://obec.cz/z/2023-1.pdf",
    ]);
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  it("lists the website's pages that name the year, the ones naming it most first", async () => {
    const news = {
      ...page("https://obec.cz/aktuality", "Aktuality"),
      yearMentions: { "2023": 12, "2024": 30 },
    };
    const firemen = {
      ...page("https://obec.cz/hasici", "Hasiči"),
      yearMentions: { "2023": 3 },
    };
    const contact = {
      ...page("https://obec.cz/kontakt", "Kontakt"),
      yearMentions: { "2026": 1 },
    };
    const minutes = page("https://obec.cz/zapisy", "Zápisy");
    const { deps } = finder([firemen, contact, news, minutes], {
      "https://obec.cz/zapisy": [
        doc("https://obec.cz/f/zapis-2023.pdf", "Zápis 2023"),
        doc("https://obec.cz/f/mapa-2023.pdf", "Příloha 2023"),
      ],
    });
    const { documents } = await findYearDocuments(deps, "m1", 2023);
    // Minutes first, then the pages, then what says little.
    expect(documents).toEqual([
      { url: "https://obec.cz/f/zapis-2023.pdf", label: "Zápis 2023" },
      { url: "https://obec.cz/aktuality", label: "Aktuality", page: true },
      { url: "https://obec.cz/hasici", label: "Hasiči", page: true },
      { url: "https://obec.cz/f/mapa-2023.pdf", label: "Příloha 2023" },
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
        { crawlerService: { fetchFile, fetchPage: noPage } },
        "https://obec.cz/f/zapis-3.pdf",
      ),
    ).toBe(sha256("%PDF"));
    expect(fetchFile).toHaveBeenCalledWith("https://obec.cz/f/zapis-3.pdf");
  });

  it("says nothing when the document cannot be downloaded", async () => {
    expect(
      await hashWebsiteDocument(
        { crawlerService: { fetchFile: async () => null, fetchPage: noPage } },
        "https://obec.cz/f/zapis-3.pdf",
      ),
    ).toBeNull();
  });

  const article = (text: string) =>
    `<html><head><title>Aktuality</title></head><body><nav>Menu 2021</nav><main><p>${text}</p></main></body></html>`;

  function pageReader(html: string | null) {
    const createMany = vi.fn(async () => []);
    const processDocument = vi.fn(async () => ({
      items: [{ title: "Dětský den", content: "…", metadata: { year: 2023 } }],
      documentType: "",
    }));
    const fetchPage = vi.fn(async () =>
      html === null
        ? null
        : {
            html,
            contentHash: "raw",
            title: "Aktuality",
            links: [],
            documents: [],
            httpStatus: 200,
          },
    );
    return {
      createMany,
      processDocument,
      deps: {
        crawlerService: { fetchPage, fetchFile: vi.fn() },
        documentExtractorService: {},
        documentProcessorService: { processDocument },
        knowledgeItemRepository: { createMany },
      } as unknown as Parameters<typeof readWebsiteDocument>[0],
    };
  }

  const input = {
    municipalityId: "m1",
    userId: "u1",
    url: "https://obec.cz/aktuality",
    label: "Aktuality",
    year: 2023,
    page: true,
  };

  it("reads a page of the website for the year, without its menu", async () => {
    const text = `Dne 3. 6. 2023 se konal dětský den. ${"Přišlo mnoho dětí. ".repeat(20)}`;
    const { deps, processDocument, createMany } = pageReader(article(text));

    const result = await readWebsiteDocument(deps, input);

    expect(result).toEqual({
      ok: true,
      items: 1,
      hash: createHash("sha256").update(text.trim()).digest("hex"),
    });
    expect(processDocument).toHaveBeenCalledWith(
      expect.anything(),
      text.trim(),
      "Aktuality",
      "m1",
      "",
      "u1",
      { year: 2023 },
    );
    expect(createMany).toHaveBeenCalledWith([
      expect.objectContaining({
        sourceType: "crawl",
        sourceUrl: "https://obec.cz/aktuality",
        metadata: { year: 2023, fileName: "Aktuality" },
      }),
    ]);
  });

  it("does not ask the model about a page with next to no text", async () => {
    const { deps, processDocument } = pageReader(article("Připravujeme."));
    expect(await readWebsiteDocument(deps, input)).toMatchObject({
      ok: true,
      items: 0,
    });
    expect(processDocument).not.toHaveBeenCalled();
  });

  it("says when the page cannot be read", async () => {
    const { deps } = pageReader(null);
    expect(await readWebsiteDocument(deps, input)).toEqual({
      ok: false,
      error: "Stránku se nepodařilo přečíst.",
    });
  });

  it("hashes a page by its text, not its code", async () => {
    const one = pageReader(article("Text stránky.") + "<!-- token 1 -->");
    const two = pageReader(article("Text stránky.") + "<!-- token 2 -->");
    const hash = (r: ReturnType<typeof pageReader>) =>
      hashWebsiteDocument(r.deps, input.url, { page: true });
    expect(await hash(one)).toBe(await hash(two));
    expect(await hash(one)).not.toBeNull();
  });
});
