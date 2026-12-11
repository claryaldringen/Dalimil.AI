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
import { normalize } from "@/lib/text-passages";

/**
 * Documents of a chronicle year on the municipality's website: council
 * minutes, the budget and its final account, newsletters. The crawl reads
 * only pages; these are found on the pages that list documents and read
 * like attached files.
 */

/** Most pages searched for documents. */
export const MAX_LISTING_PAGES = 15;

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

function weight(text: string): number {
  return DOCUMENT_WEIGHTS.reduce(
    (sum, [word, w]) => sum + (hasWord(text, word) ? w : 0),
    0,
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
  const pages = (await deps.crawledPageRepository.findByCrawlJob(job.id))
    .filter((p) => p.httpStatus !== null && p.httpStatus < 400)
    .filter((p) => {
      const key = `${new URL(p.url).pathname}|${p.title ?? ""}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((p) => {
      const text = normalize(`${safeDecode(p.url)} ${p.title ?? ""}`);
      const words = countWords(text, LISTING_WORDS);
      return {
        url: p.url,
        depth: p.depth,
        words,
        ofYear: text.includes(yearText),
      };
    })
    .filter((p) => p.words > 0)
    .sort(
      (a, b) =>
        b.words + (b.ofYear ? 2 : 0) - (a.words + (a.ofYear ? 2 : 0)) ||
        a.depth - b.depth,
    )
    .slice(0, MAX_LISTING_PAGES);

  const found = new Map<string, WebsiteDocumentLink & { score: number }>();
  for (const listing of pages) {
    const result = await deps.crawlerService.fetchPage(
      listing.url,
      new URL(listing.url).origin + "/",
    );
    for (const doc of result?.documents ?? []) {
      if (found.has(doc.url)) continue;
      const text = normalize(`${doc.label} ${safeDecode(doc.url)}`);
      const years = yearsIn(text);
      const ofYear = years.length ? years.includes(yearText) : listing.ofYear;
      if (!ofYear) continue;
      found.set(doc.url, { ...doc, score: weight(text) });
    }
  }

  const documents = [...found.values()]
    .sort((a, b) => b.score - a.score)
    .map(({ url, label }) => ({ url, label }));
  return { read: true, documents };
}

/** SHA-256 of a document's bytes: tells a document that changed on the website. */
function documentHash(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

/**
 * Downloads a document only to tell whether it changed since it was read:
 * its hash, or null when it cannot be downloaded.
 */
export async function hashWebsiteDocument(
  deps: { crawlerService: Pick<CrawlerService, "fetchFile"> },
  url: string,
): Promise<string | null> {
  const file = await deps.crawlerService.fetchFile(url);
  return file ? documentHash(file.buffer) : null;
}

/**
 * Downloads one document and saves what it says as the municipality
 * website's extracts, with the document's address as their source; returns
 * the hash of the document it read.
 */
export async function readWebsiteDocument(
  deps: {
    crawlerService: Pick<CrawlerService, "fetchFile">;
    documentExtractorService: Pick<
      DocumentExtractorService,
      "extractText" | "supportsMimeType"
    >;
    documentProcessorService: DocumentProcessorService;
    knowledgeItemRepository: Pick<KnowledgeItemRepository, "createMany">;
  },
  input: {
    municipalityId: string;
    userId: string;
    url: string;
    label: string;
    /** The chronicle year the document is read for. */
    year: number;
  },
): Promise<
  | { ok: true; items: number; hash: string }
  | { ok: false; error: string; unsupported?: true }
> {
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
    return { ok: true, items: items.length, hash };
  } catch (e) {
    console.error(
      `[website-documents] Reading ${input.url} failed:`,
      e instanceof Error ? e.message : e,
    );
    return { ok: false, error: "Dokument se nepodařilo přečíst." };
  }
}
