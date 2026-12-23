import { createHash } from "node:crypto";
import type { CrawlJobRepository } from "@/domain/repositories/crawl-job-repository";
import type { CrawledPageRepository } from "@/domain/repositories/crawled-page-repository";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type {
  CrawlerService,
  WebsiteDocumentLink,
} from "@/domain/services/crawler-service";
import type { DocumentExtractorService } from "@/domain/services/document-extractor-service";
import type { DocumentProcessorService } from "@/domain/services/document-processor-service";
import { HELPER_MODEL_ID } from "@/lib/constants";
import { isBlockedPage, pageText } from "@/lib/page-text";
import { normalize } from "@/lib/text-passages";
import { withUsageScope } from "@/lib/usage-scope";

/**
 * What the municipality's website says about a chronicle year: its documents
 * (council minutes, the budget and its final account, newsletters), found on
 * the pages that list documents, and its own pages that name the year (news,
 * events, the fire brigade's reports). Both are read like attached files, by
 * the helper model, for the year.
 */

/** Most pages searched for documents. */
export const MAX_LISTING_PAGES = 15;
/** Most pages of the website read for a year. */
export const MAX_YEAR_PAGES = 40;
/** A page with less text than this has nothing to read. */
const MIN_PAGE_TEXT = 200;
/** A document worth this much is read before the website's pages. */
const BEFORE_PAGES = 2;

/** Words (normalized) of pages that list documents. */
const LISTING_WORDS = [
  "deska",
  "dokument",
  "zapis",
  "usnesen",
  "zasedan",
  "zastupitel",
  "rozpoc",
  "zaverecn",
  "zpravodaj",
  "hospodar",
  "financ",
  "povinn",
  "vyhlas",
  "vyrocni",
];

/** How much a document says about the year, by words of its name. */
const DOCUMENT_WEIGHTS: [string, number][] = [
  ["zapis", 3],
  ["usnesen", 3],
  ["zasedan", 3],
  ["zaverecn", 3],
  ["rozpoc", 2],
  ["zpravodaj", 2],
  ["vyrocni", 2],
  ["zprava", 1],
  ["vyhlask", 1],
  ["ozv", 1],
  // A notice that a decree was published says little the decree does not,
  // an invitation little the minutes will not.
  ["oznameni o vyhlaseni", -2],
  ["pozvank", -2],
  // A budget amendment moves amounts between lines; the final account says
  // how the year came out.
  // A draft says what the approved document says later and better.
  ["navrh", -2],
  ["rozpoctova opatreni", -5],
  ["rozpoctove opatreni", -5],
  // Attachments are mostly maps and lists of plots.
  ["priloh", -3],
];

const YEAR = /\b(?:19|20)\d{2}\b/g;

export const MIME_BY_EXTENSION: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  odt: "application/vnd.oasis.opendocument.text",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
};

function safeDecode(url: string): string {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
}

function yearsIn(text: string): string[] {
  return text.match(YEAR) ?? [];
}

function countWords(text: string, words: string[]): number {
  return words.filter((w) => text.includes(w)).length;
}

/** Whether a word starts at a word boundary in the text ("ozv", not "pozvánka"). */
function hasWord(text: string, word: string): boolean {
  let at = text.indexOf(word);
  while (at !== -1) {
    if (at === 0 || !/[a-z0-9]/.test(text[at - 1])) return true;
    at = text.indexOf(word, at + 1);
  }
  return false;
}

/** An issue of a periodical, whatever it is called: "č. 4/2023". */
const ISSUE = /(?:^|[^\d/.])\d{1,2}\s?\/\s?(?:19|20)\d{2}(?![\d/])/;
/** The first issue of a year, by its number. */
const FIRST_ISSUE = /(?:^|[^\d/.])0?1\s?\/\s?((?:19|20)\d{2})(?![\d/])/;
/** The first issue of a year, by its season or month ("jaro 2023"). */
const FIRST_SEASON = /\b(?:jaro|leden|unor)\s+((?:19|20)\d{2})\b/;
/** What an issue of the municipality's own periodical is worth. */
const ISSUE_WEIGHT = 2;

function weight(text: string): number {
  return DOCUMENT_WEIGHTS.reduce(
    (sum, [word, w]) => sum + (hasWord(text, word) ? w : 0),
    ISSUE.test(text) ? ISSUE_WEIGHT : 0,
  );
}

/**
 * The years a document is of: those its label names, and only without any
 * the years in its address – where a folder by the month of upload
 * ("/uploads/2023/12/") says when the file was put there, not what it is of.
 */
function documentYears(doc: WebsiteDocumentLink): string[] {
  const label = normalize(doc.label);
  const named = yearsIn(label);
  if (named.length > 0) {
    // The first issue of a periodical tells the end of the year before it:
    // December is in "č. 1/2024".
    const first = FIRST_ISSUE.exec(label) ?? FIRST_SEASON.exec(label);
    return first ? [...named, String(Number(first[1]) - 1)] : named;
  }
  return yearsIn(
    normalize(safeDecode(doc.url)).replace(/\/(?:19|20)\d{2}\/\d{1,2}\//g, "/"),
  );
}

export async function findYearDocuments(
  deps: {
    crawlJobRepository: Pick<CrawlJobRepository, "findLatestByMunicipality">;
    crawledPageRepository: Pick<CrawledPageRepository, "findByCrawlJob">;
    crawlerService: Pick<CrawlerService, "fetchPage">;
  },
  municipalityId: string,
  year: number,
): Promise<{ read: boolean; documents: WebsiteDocumentLink[] }> {
  const job =
    await deps.crawlJobRepository.findLatestByMunicipality(municipalityId);
  if (!job) return { read: false, documents: [] };

  const yearText = String(year);
  // One page often has several addresses ("…/zapis.html?kshow=1726").
  const seen = new Set<string>();
  const crawled = (await deps.crawledPageRepository.findByCrawlJob(job.id))
    .filter((p) => p.httpStatus !== null && p.httpStatus < 400)
    .filter((p) => {
      const key = `${new URL(p.url).pathname}|${p.title ?? ""}`;
      if (seen.has(key) || (p.contentHash && seen.has(p.contentHash))) {
        return false;
      }
      seen.add(key);
      if (p.contentHash) seen.add(p.contentHash);
      return true;
    });
  const pages = crawled
    .map((p) => {
      const text = normalize(`${safeDecode(p.url)} ${p.title ?? ""}`);
      const years = yearsIn(text);
      return {
        url: p.url,
        depth: p.depth,
        words: countWords(text, LISTING_WORDS),
        ofYear: years.includes(yearText),
        // A notice or a budget of another year lists that year's documents.
        ofAnotherYear: years.length > 0 && !years.includes(yearText),
      };
    })
    .filter((p) => p.words > 0 && !p.ofAnotherYear)
    // The year's own pages first, then the website's sections (near its
    // home page) before single notices deep in it.
    .sort(
      (a, b) =>
        Number(b.ofYear) - Number(a.ofYear) ||
        a.depth - b.depth ||
        b.words - a.words,
    )
    .slice(0, MAX_LISTING_PAGES);

  // A page that names the year may list its documents under any name – a
  // periodical is called after the place, not "zpravodaj".
  const listed = new Set(pages.map((p) => p.url));
  const namingYear = crawled
    .map((p) => ({ page: p, mentions: p.yearMentions?.[yearText] ?? 0 }))
    .filter((p) => p.mentions > 0 && !listed.has(p.page.url))
    .sort((a, b) => b.mentions - a.mentions || a.page.depth - b.page.depth)
    .slice(0, MAX_YEAR_PAGES)
    .map(({ page }) => ({ url: page.url, ofYear: false }));

  const found = new Map<string, WebsiteDocumentLink & { score: number }>();
  for (const listing of [...pages, ...namingYear]) {
    const result = await deps.crawlerService.fetchPage(
      listing.url,
      new URL(listing.url).origin + "/",
    );
    for (const doc of result?.documents ?? []) {
      if (found.has(doc.url)) continue;
      const text = normalize(`${doc.label} ${safeDecode(doc.url)}`);
      const years = documentYears(doc);
      const ofYear = years.length ? years.includes(yearText) : listing.ofYear;
      if (!ofYear) continue;
      found.set(doc.url, { ...doc, score: weight(text) });
    }
  }

  const sorted = [...found.values()].sort((a, b) => b.score - a.score);
  const link = ({ url, label }: WebsiteDocumentLink) => ({ url, label });
  // The pages that name the year most are its news and reports.
  const yearPages = crawled
    .map((p) => ({ page: p, mentions: p.yearMentions?.[yearText] ?? 0 }))
    .filter((p) => p.mentions > 0)
    .sort((a, b) => b.mentions - a.mentions || a.page.depth - b.page.depth)
    .slice(0, MAX_YEAR_PAGES)
    .map(({ page }) => ({
      url: page.url,
      label: page.title ?? page.url,
      page: true as const,
    }));
  const documents = [
    ...sorted.filter((d) => d.score >= BEFORE_PAGES).map(link),
    ...yearPages,
    ...sorted.filter((d) => d.score < BEFORE_PAGES).map(link),
  ];
  return { read: true, documents };
}

/** SHA-256 of a document's bytes: tells a document that changed on the website. */
function documentHash(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

/**
 * A page's text without its menus, and its hash: of the text, as the
 * page's code can differ with every download.
 */
async function readPage(
  deps: { crawlerService: Pick<CrawlerService, "fetchPage"> },
  url: string,
): Promise<{ text: string; hash: string } | null> {
  const page = await deps.crawlerService.fetchPage(
    url,
    new URL(url).origin + "/",
  );
  if (!page || page.httpStatus >= 400) return null;
  const { text } = pageText(page.html);
  if (isBlockedPage(text)) return null;
  return { text, hash: createHash("sha256").update(text).digest("hex") };
}

/**
 * Downloads a document (or a page of the website) only to tell whether it
 * changed since it was read: its hash, or null when it cannot be downloaded.
 */
export async function hashWebsiteDocument(
  deps: { crawlerService: Pick<CrawlerService, "fetchFile" | "fetchPage"> },
  url: string,
  options: { page?: boolean } = {},
): Promise<string | null> {
  if (options.page) return (await readPage(deps, url))?.hash ?? null;
  const file = await deps.crawlerService.fetchFile(url);
  return file ? documentHash(file.buffer) : null;
}

type ReadDeps = {
  documentProcessorService: DocumentProcessorService;
  knowledgeItemRepository: Pick<KnowledgeItemRepository, "createMany">;
};

/** Saves what a text says about the year as the website's extracts. */
async function saveExtracts(
  deps: ReadDeps,
  input: {
    municipalityId: string;
    userId: string;
    url: string;
    label: string;
    year: number;
  },
  text: string,
): Promise<number> {
  const { items } = await deps.documentProcessorService.processDocument(
    HELPER_MODEL_ID,
    text,
    input.label,
    input.municipalityId,
    "",
    input.userId,
    { year: input.year },
  );
  await deps.knowledgeItemRepository.createMany(
    items.map((item) => ({
      ...item,
      sourceType: "crawl" as const,
      sourceId: null,
      sourceUrl: input.url,
      metadata: { ...item.metadata, fileName: input.label },
    })),
  );
  return items.length;
}

type ReadDocumentDeps = ReadDeps & {
  crawlerService: Pick<CrawlerService, "fetchFile" | "fetchPage">;
  documentExtractorService: Pick<
    DocumentExtractorService,
    "extractText" | "supportsMimeType"
  >;
};

type ReadDocumentInput = {
  municipalityId: string;
  userId: string;
  url: string;
  label: string;
  /** The chronicle year the document is read for. */
  year: number;
  /** A page of the website, not a file. */
  page?: boolean;
};

type ReadDocumentResult =
  | { ok: true; items: number; hash: string }
  | { ok: false; error: string; unsupported?: true };

/**
 * Downloads one document (or page of the website) and saves what it says as
 * the municipality website's extracts, with its address as their source;
 * returns the hash of what it read.
 */
export function readWebsiteDocument(
  deps: ReadDocumentDeps,
  input: ReadDocumentInput,
): Promise<ReadDocumentResult> {
  return withUsageScope({ purpose: "website" }, () =>
    readDocument(deps, input),
  );
}

async function readDocument(
  deps: ReadDocumentDeps,
  input: ReadDocumentInput,
): Promise<ReadDocumentResult> {
  if (input.page) {
    const page = await readPage(deps, input.url);
    if (!page) return { ok: false, error: "Stránku se nepodařilo přečíst." };
    if (page.text.length < MIN_PAGE_TEXT) {
      return { ok: true, items: 0, hash: page.hash };
    }
    try {
      const items = await saveExtracts(deps, input, page.text);
      return { ok: true, items, hash: page.hash };
    } catch (e) {
      console.error(
        `[website-documents] Reading ${input.url} failed:`,
        e instanceof Error ? e.message : e,
      );
      return { ok: false, error: "Stránku se nepodařilo přečíst." };
    }
  }

  const file = await deps.crawlerService.fetchFile(input.url);
  if (!file) return { ok: false, error: "Dokument se nepodařilo stáhnout." };
  const hash = documentHash(file.buffer);

  const extension =
    new URL(input.url).pathname.split(".").pop()?.toLowerCase() ?? "";
  const mimeType = deps.documentExtractorService.supportsMimeType(file.mimeType)
    ? file.mimeType
    : MIME_BY_EXTENSION[extension];
  if (!mimeType) {
    return {
      ok: false,
      error: "Tento typ dokumentu neumím přečíst.",
      unsupported: true,
    };
  }

  try {
    const { text } = await deps.documentExtractorService.extractText(
      file.buffer,
      mimeType,
      HELPER_MODEL_ID,
    );
    if (!text.trim()) return { ok: true, items: 0, hash };

    const items = await saveExtracts(deps, input, text);
    return { ok: true, items, hash };
  } catch (e) {
    console.error(
      `[website-documents] Reading ${input.url} failed:`,
      e instanceof Error ? e.message : e,
    );
    return { ok: false, error: "Dokument se nepodařilo přečíst." };
  }
}
