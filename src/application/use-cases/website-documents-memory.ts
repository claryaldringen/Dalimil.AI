import type { MunicipalitySourceRepository } from "@/domain/repositories/municipality-source-repository";
import type { CrawlerService } from "@/domain/services/crawler-service";
import type { ActivityItem } from "@/lib/activity";
import { mapConcurrent } from "@/lib/concurrent";
import { hashWebsiteDocument } from "./website-documents";

/**
 * What the municipality remembers about the website documents read so far
 * (source `website_documents`, `config.read`), per document and year: a
 * document often gives no extracts (a form, a map, another year) and must
 * not be read again on every call, a reading for one year says nothing
 * about another, and a document that changed on the website is read again
 * (docs/plans/2026-12-10-public-data-at-write-time-design.md).
 */

/** How often a document read for a year is checked for changes. */
export const DOCUMENT_RECHECK_MS = 24 * 60 * 60 * 1000;
/** Most documents one call downloads to check them. */
export const MAX_RECHECKS_PER_CALL = 24;
/** Documents checked at the same time. */
const CONCURRENCY = 3;

const READ_DOCUMENTS_ADAPTER = "website_documents";
const NEVER = new Date(0).toISOString();

/** A document read for a year, as the memory keeps it. */
export interface ReadDocument {
  url: string;
  year: number;
  /** SHA-256 of the file; null when read before hashes or never read. */
  hash: string | null;
  /** When it was last read or checked (ISO). */
  checkedAt: string;
  /** Its reading failed and it was never read: read again when due. */
  readFailed?: true;
  /** Its type cannot be read: never read or checked again. */
  unsupported?: true;
}

export interface DocumentsMemory {
  read: ReadDocument[];
  /** When no document of the year was left to check, by year (ISO). */
  checkedAt: Record<string, string>;
}

const documentKey = (d: Pick<ReadDocument, "url" | "year">) =>
  `${d.year} ${d.url}`;

/**
 * The memory in the source's config. A bare address, remembered before
 * years and hashes, counts as read for the year asked about and never
 * checked: it gets its hash at its next check, without the model. An entry
 * checked but without a hash, saved before failed readings were marked, is
 * one whose reading failed: it is read again when due.
 */
export function parseMemory(config: unknown, year: number): DocumentsMemory {
  const { read, checkedAt } = (config ?? {}) as {
    read?: unknown;
    checkedAt?: unknown;
  };
  const documents = new Map<string, ReadDocument>();
  for (const entry of Array.isArray(read) ? read : []) {
    if (typeof entry === "string") {
      const legacy = { url: entry, year, hash: null, checkedAt: NEVER };
      // The same document remembered with its hash wins.
      if (!documents.has(documentKey(legacy))) {
        documents.set(documentKey(legacy), legacy);
      }
      continue;
    }
    const d = entry as Partial<ReadDocument> | null;
    if (!d || typeof d.url !== "string" || typeof d.year !== "number") {
      continue;
    }
    const hash = typeof d.hash === "string" ? d.hash : null;
    const checkedAt = typeof d.checkedAt === "string" ? d.checkedAt : NEVER;
    const unsupported = d.unsupported === true;
    // A document read has a hash. One without, saved before failed readings
    // were marked, was never read – unless it is a bare address a save wrote
    // back as an entry, never checked, which counts as read.
    const readFailed =
      d.readFailed === true ||
      (hash === null && !unsupported && checkedAt !== NEVER);
    documents.set(documentKey({ url: d.url, year: d.year }), {
      url: d.url,
      year: d.year,
      hash,
      checkedAt,
      ...(readFailed && { readFailed: true }),
      ...(unsupported && { unsupported: true }),
    });
  }
  return {
    read: [...documents.values()],
    checkedAt:
      checkedAt && typeof checkedAt === "object" && !Array.isArray(checkedAt)
        ? (checkedAt as Record<string, string>)
        : {},
  };
}

/** Whether the document was read, not only tried. */
export function wasRead(d: ReadDocument): boolean {
  return !d.readFailed && !d.unsupported;
}

/** Whether a check made at `checkedAt` is a day old, or unknown. */
export function isDue(checkedAt: string | undefined, now: Date): boolean {
  const at = Date.parse(checkedAt ?? NEVER);
  return Number.isNaN(at) || now.getTime() - at >= DOCUMENT_RECHECK_MS;
}

type MemoryDeps = {
  municipalitySourceRepository: Pick<
    MunicipalitySourceRepository,
    "findByMunicipalityAndAdapter" | "create" | "update"
  >;
};

function findMemorySource(deps: MemoryDeps, municipalityId: string) {
  return deps.municipalitySourceRepository.findByMunicipalityAndAdapter(
    municipalityId,
    READ_DOCUMENTS_ADAPTER,
  );
}

export async function loadMemory(
  deps: MemoryDeps,
  municipalityId: string,
  year: number,
): Promise<DocumentsMemory> {
  return parseMemory(
    (await findMemorySource(deps, municipalityId))?.config,
    year,
  );
}

/**
 * Saves the documents a call read or checked and, when no document of the
 * year is left to check, when that was. The memory is read again just
 * before it is written and merged by document and year: a call for another
 * chronicle at the same time keeps what it saved.
 */
export async function rememberDocuments(
  deps: MemoryDeps,
  municipalityId: string,
  year: number,
  documents: ReadDocument[],
  checkedAt: string | null,
): Promise<void> {
  if (!documents.length && !checkedAt) return;
  const source = await findMemorySource(deps, municipalityId);
  const config = (source?.config ?? {}) as Record<string, unknown>;
  const memory = parseMemory(config, year);
  const read = new Map(memory.read.map((d) => [documentKey(d), d]));
  for (const d of documents) read.set(documentKey(d), d);
  const next = {
    ...config,
    read: [...read.values()],
    checkedAt: checkedAt
      ? { ...memory.checkedAt, [year]: checkedAt }
      : memory.checkedAt,
  };
  if (source) {
    await deps.municipalitySourceRepository.update(source.id, {
      config: next,
    });
  } else {
    await deps.municipalitySourceRepository.create({
      municipalityId,
      adapterId: READ_DOCUMENTS_ADAPTER,
      enabled: false,
      config: next,
      schedule: null,
      lastFetchAt: null,
      lastError: null,
    });
  }
}

type RecheckOutcome =
  /** Unchanged, or hashed for the first time. */
  | { outcome: "checked"; document: ReadDocument }
  /**
   * Could not be downloaded: keeps its extracts, checked again in a day
   * (one read before hashes stays read and never checked).
   */
  | { outcome: "failed"; document: ReadDocument }
  /**
   * Changed on the website, or never read because its reading failed: the
   * entry as it was, for the caller to read.
   */
  | { outcome: "changed"; document: ReadDocument }
  | { outcome: "aborted" };

/**
 * Downloads the remembered documents that are due – still listed on the
 * website, checked a day ago or never, and not being read by another call –
 * at most MAX_RECHECKS_PER_CALL of them, and tells which changed, without
 * the model. A checked document gets a new `checkedAt`; a changed one keeps
 * its old one and stays due until the caller reads it again (or tries to,
 * when the reading fails). A due document whose reading failed is given to
 * be read again without a download; one whose type cannot be read is never
 * checked. `left` is how many due documents this call did not get to.
 */
export async function recheckDocuments(
  deps: { crawlerService: Pick<CrawlerService, "fetchFile" | "fetchPage"> },
  remembered: ReadDocument[],
  options: {
    now: Date;
    /** Labels of the documents listed on the website now, by address. */
    listed: ReadonlyMap<string, string>;
    /** Which of them are pages of the website, not files. */
    pages?: ReadonlySet<string>;
    busy: (url: string) => boolean;
    report: (item: ActivityItem) => void;
    abortSignal?: AbortSignal;
  },
): Promise<{ checked: ReadDocument[]; changed: ReadDocument[]; left: number }> {
  const now = options.now.toISOString();
  const due = remembered.filter(
    (d) =>
      !d.unsupported &&
      options.listed.has(d.url) &&
      isDue(d.checkedAt, options.now) &&
      !options.busy(d.url),
  );
  const outcomes = await mapConcurrent(
    due.slice(0, MAX_RECHECKS_PER_CALL),
    async (d): Promise<RecheckOutcome> => {
      // The crawler cannot stop a download: none starts once aborted.
      if (options.abortSignal?.aborted) return { outcome: "aborted" };
      // Never read: the reading downloads it anyway.
      if (d.readFailed) return { outcome: "changed", document: d };
      // One row per document once it is checked: a changed one shows up
      // when it is read again.
      const row = { label: options.listed.get(d.url) ?? d.url, href: d.url };
      const hash = await hashWebsiteDocument(deps, d.url, {
        page: options.pages?.has(d.url),
      });
      if (!hash) {
        options.report({
          ...row,
          state: "failed",
          note: "Dokument se nepodařilo stáhnout.",
        });
        // One read before hashes keeps its never-checked date: with a date
        // and no hash it would read as a failed first reading. The year's
        // next check tries it again.
        const document = d.hash === null ? d : { ...d, checkedAt: now };
        return { outcome: "failed", document };
      }
      if (d.hash !== null && d.hash !== hash) {
        return { outcome: "changed", document: d };
      }
      options.report({ ...row, state: "done", note: "zkontrolováno" });
      return { outcome: "checked", document: { ...d, hash, checkedAt: now } };
    },
    CONCURRENCY,
  );

  const checked: ReadDocument[] = [];
  const changed: ReadDocument[] = [];
  let unchecked = due.length - outcomes.length;
  for (const o of outcomes) {
    if (o.outcome === "aborted") unchecked++;
    else if (o.outcome === "changed") changed.push(o.document);
    else checked.push(o.document);
  }
  return { checked, changed, left: unchecked };
}
