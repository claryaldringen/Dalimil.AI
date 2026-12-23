import type { KnowledgeItem } from "@/domain/entities";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { CrawlerService } from "@/domain/services/crawler-service";
import type { DocumentExtractorService } from "@/domain/services/document-extractor-service";
import type { DocumentProcessorService } from "@/domain/services/document-processor-service";
import { HELPER_MODEL_ID } from "@/lib/constants";
import { isBlockedPage, pageText } from "@/lib/page-text";
import { MIME_BY_EXTENSION } from "@/application/use-cases/website-documents";
import { formatDate } from "./search-materials";
import { withUsageScope } from "@/lib/usage-scope";

/** A page with less text than this has nothing to read (a loader, a login). */
const MIN_PAGE_TEXT = 200;
/** How many of the saved items the model sees right away. */
const ITEMS_SHOWN = 20;
const CONTENT_SHOWN = 300;

export type LinkedPageResult =
  | {
      ok: true;
      title: string;
      saved: number;
      items: { title: string; date: string | null; content: string }[];
    }
  | { ok: false; error: string };

type Deps = {
  crawlerService: Pick<
    CrawlerService,
    "fetchPage" | "fetchFile" | "computeHash"
  >;
  documentExtractorService: Pick<
    DocumentExtractorService,
    "extractText" | "supportsMimeType"
  >;
  documentProcessorService: DocumentProcessorService;
  knowledgeItemRepository: Pick<
    KnowledgeItemRepository,
    "findByMunicipality" | "deleteMany" | "createMany"
  >;
};

type PageText =
  | { ok: true; title: string; text: string }
  | { ok: false; error: string };

/**
 * What a web page says, without its menus; null when the link is not a web
 * page (a document, or nothing at all).
 */
export async function readPageText(
  deps: { crawlerService: Pick<CrawlerService, "fetchPage"> },
  url: string,
): Promise<PageText | null> {
  const page = await deps.crawlerService.fetchPage(url, url);
  if (!page) return null;
  const { title, text } = pageText(page.html);
  if (isBlockedPage(text)) {
    return {
      ok: false,
      error:
        "Stránka nás nepustila – místo obsahu ukázala ochranu proti robotům.",
    };
  }
  if (page.httpStatus >= 400) {
    return { ok: false, error: `Stránka vrátila chybu ${page.httpStatus}.` };
  }
  if (text.length < MIN_PAGE_TEXT) {
    return { ok: false, error: "Na stránce není skoro žádný text." };
  }
  return { ok: true, title: title ?? url, text };
}

/** The text of a page, or of a document the link leads to. */
async function linkedText(deps: Deps, url: string): Promise<PageText> {
  const page = await readPageText(deps, url);
  if (page) return page;

  const file = await deps.crawlerService.fetchFile(url);
  if (!file) return { ok: false, error: "Odkaz se nepodařilo stáhnout." };
  const extension = new URL(url).pathname.split(".").pop()?.toLowerCase() ?? "";
  const mimeType = deps.documentExtractorService.supportsMimeType(file.mimeType)
    ? file.mimeType
    : MIME_BY_EXTENSION[extension];
  if (!mimeType) {
    return { ok: false, error: "Tento typ dokumentu neumím přečíst." };
  }
  const { text } = await deps.documentExtractorService.extractText(
    file.buffer,
    mimeType,
    HELPER_MODEL_ID,
  );
  if (!text.trim()) {
    return { ok: false, error: "V dokumentu není žádný text." };
  }
  const name = decodeURIComponent(new URL(url).pathname.split("/").pop() ?? "");
  return { ok: true, title: name.replace(/\.[^.]+$/, "") || url, text };
}

type LinkedPageInput = {
  municipalityId: string;
  userId: string;
  url: string;
  /** The chronicle year the link is read for. */
  year: number;
};

/**
 * Reads a page (or document) the user gave as a link the way an attached
 * file is read: the helper model picks out what it says about the
 * municipality, and that is saved as materials from the link – replacing
 * what an earlier reading of the same link saved.
 */
export function readLinkedPage(
  deps: Deps,
  input: LinkedPageInput,
): Promise<LinkedPageResult> {
  return withUsageScope({ purpose: "document" }, () =>
    readIntoMaterials(deps, input),
  );
}

async function readIntoMaterials(
  deps: Deps,
  input: LinkedPageInput,
): Promise<LinkedPageResult> {
  let page;
  try {
    page = await linkedText(deps, input.url);
  } catch {
    return { ok: false, error: "Odkaz se nepodařilo přečíst." };
  }
  if (!page.ok) return page;

  const { items } = await deps.documentProcessorService.processDocument(
    HELPER_MODEL_ID,
    page.text,
    page.title,
    input.municipalityId,
    "",
    input.userId,
    { year: input.year },
  );

  const earlier = await deps.knowledgeItemRepository.findByMunicipality(
    input.municipalityId,
    { sourceType: "external" },
  );
  // What the link gave for another year stays that year's material.
  const replaced = earlier
    .filter(
      (i) =>
        i.sourceUrl === input.url &&
        (i.metadata?.year === undefined || i.metadata.year === input.year),
    )
    .map((i) => i.id);
  if (replaced.length) {
    await deps.knowledgeItemRepository.deleteMany(
      input.municipalityId,
      replaced,
    );
  }
  if (!items.length) {
    return { ok: true, title: page.title, saved: 0, items: [] };
  }

  const toSave: Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">[] =
    items.map((item) => ({
      ...item,
      sourceType: "external" as const,
      sourceId: null,
      sourceUrl: input.url,
      contentHash: deps.crawlerService.computeHash(
        item.title + (item.content ?? ""),
      ),
      tags: ["web-extract"],
      metadata: {
        year: input.year,
        extractedFrom: input.url,
        pageTitle: page.title,
      },
    }));
  await deps.knowledgeItemRepository.createMany(toSave);

  return {
    ok: true,
    title: page.title,
    saved: toSave.length,
    items: toSave.slice(0, ITEMS_SHOWN).map((item) => ({
      title: item.title,
      date: formatDate(item.date),
      content: (item.content ?? "").slice(0, CONTENT_SHOWN),
    })),
  };
}
