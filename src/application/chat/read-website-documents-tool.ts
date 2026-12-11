import { tool, type UIMessage, type UIMessageStreamWriter } from "ai";
import { z } from "zod";
import type { Container } from "@/container";
import { isMaterialOfYear } from "@/application/chronicle/materials";
import {
  findYearDocuments,
  hashWebsiteDocument,
  readWebsiteDocument,
} from "@/application/use-cases/website-documents";
import { mapConcurrent } from "@/lib/concurrent";
import {
  createActivityReporter,
  itemCount,
  shortUrl,
  type ActivityReporter,
} from "./activity-reporter";

/** Most documents one call reads (each takes the helper model a while). */
export const MAX_DOCUMENTS_PER_CALL = 8;
/** Documents read at the same time. */
const CONCURRENCY = 3;
/** How often the documents read for a year are checked for changes. */
export const DOCUMENT_RECHECK_MS = 24 * 60 * 60 * 1000;

/**
 * Documents being read right now, by municipality, year and address, so
 * that two calls at once (two turns, two people) do not read – and save –
 * one twice. Per server process, which is where the app runs.
 */
const reading = new Set<string>();
const readingKey = (municipalityId: string, year: number, url: string) =>
  `${municipalityId} ${year} ${url}`;

/**
 * The municipality's source that remembers the website documents read so
 * far, per year: a document often gives no extracts (a form, a map, another
 * year) and must not be read again on every call, and a reading for one
 * year says nothing about another.
 */
const READ_DOCUMENTS_ADAPTER = "website_documents";

/** A document read for a year, as the memory keeps it (`config.read`). */
interface ReadDocument {
  url: string;
  year: number;
  /** SHA-256 of the file; null when read before hashes or when it failed. */
  hash: string | null;
  /** When it was last read or checked (ISO). */
  checkedAt: string;
}

interface DocumentsMemory {
  read: ReadDocument[];
  /** When the year's documents were last checked, by year (ISO). */
  checkedAt: Record<string, string>;
}

const NEVER = new Date(0).toISOString();
const documentKey = (d: Pick<ReadDocument, "url" | "year">) =>
  `${d.year} ${d.url}`;

/**
 * The memory in the source's config. A bare address, remembered before
 * years and hashes, counts as read for the year asked about and never
 * checked: it gets its hash at the next check, without the model.
 */
function parseMemory(config: unknown, year: number): DocumentsMemory {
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
    documents.set(documentKey({ url: d.url, year: d.year }), {
      url: d.url,
      year: d.year,
      hash: typeof d.hash === "string" ? d.hash : null,
      checkedAt: typeof d.checkedAt === "string" ? d.checkedAt : NEVER,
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

function findMemorySource(c: Container, municipalityId: string) {
  return c.municipalitySourceRepository.findByMunicipalityAndAdapter(
    municipalityId,
    READ_DOCUMENTS_ADAPTER,
  );
}

/**
 * Saves the documents this call read or checked and, when it checked all of
 * the year's, when it did. The memory is read again just before it is
 * written and merged by document and year: a call for another chronicle at
 * the same time keeps what it saved.
 */
async function rememberDocuments(
  c: Container,
  municipalityId: string,
  year: number,
  documents: ReadDocument[],
  checkedAt: string | null,
): Promise<void> {
  if (!documents.length && !checkedAt) return;
  const source = await findMemorySource(c, municipalityId);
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
    await c.municipalitySourceRepository.update(source.id, { config: next });
  } else {
    await c.municipalitySourceRepository.create({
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

/**
 * Downloads the documents read for the year and tells which changed on the
 * website, without the model: an unchanged one, or one remembered before
 * hashes, only gets its hash and the time of the check. A document another
 * call is reading now is left to it; one that cannot be downloaded keeps
 * its extracts and is checked again next time.
 */
async function recheckDocuments(
  c: Container,
  remembered: ReadDocument[],
  options: {
    now: string;
    label: (url: string) => string;
    busy: (url: string) => boolean;
    activity: ActivityReporter;
    abortSignal?: AbortSignal;
  },
): Promise<{
  checked: ReadDocument[];
  changed: ReadDocument[];
  complete: boolean;
}> {
  const outcomes = await mapConcurrent(
    remembered,
    async (d) => {
      if (options.abortSignal?.aborted) return { d, outcome: "aborted" };
      if (options.busy(d.url)) return { d, outcome: "busy" };
      // One row per document once it is checked: a changed one shows up
      // when it is read again.
      const row = { label: options.label(d.url), href: d.url };
      const hash = await hashWebsiteDocument(c, d.url);
      if (!hash) {
        options.activity.report({
          ...row,
          state: "failed",
          note: "Dokument se nepodařilo stáhnout.",
        });
        return { d, outcome: "failed" };
      }
      if (d.hash !== null && d.hash !== hash) return { d, outcome: "changed" };
      options.activity.report({ ...row, state: "done", note: "zkontrolováno" });
      return {
        d: { ...d, hash, checkedAt: options.now },
        outcome: "checked",
      };
    },
    CONCURRENCY,
  );
  const of = (outcome: string) =>
    outcomes.filter((o) => o.outcome === outcome).map((o) => o.d);
  return {
    checked: of("checked"),
    changed: of("changed"),
    complete: !outcomes.some((o) => o.outcome === "aborted"),
  };
}

export interface ReadWebsiteDocumentsContext {
  container: Container;
  municipalityId: string;
  userId: string;
  year: number;
  writer: Pick<UIMessageStreamWriter<UIMessage>, "write">;
}

/**
 * Reads the chronicle year's documents on the municipality's website
 * (council minutes, the budget, newsletters) into the website's extracts, a
 * few at a time, and shows each document as it is read. Once a day per
 * year it checks the documents read before and reads a changed one again.
 */
export function createReadWebsiteDocumentsTool(
  ctx: ReadWebsiteDocumentsContext,
) {
  const c = ctx.container;
  return tool({
    description: `Reads this year's documents on the municipality's website – council minutes and resolutions, the budget and its final account, newsletters – into materials. Call it after readWebsite. Reads up to ${MAX_DOCUMENTS_PER_CALL} documents per call and says how many are left – call it again until none are left; takes a few minutes.`,
    inputSchema: z.object({}),
    execute: async (_input, { toolCallId, abortSignal }) => {
      const { read, documents } = await findYearDocuments(
        c,
        ctx.municipalityId,
        ctx.year,
      );
      if (!read) {
        return {
          ok: false as const,
          error: "The website has not been read yet: call readWebsite first.",
        };
      }

      const now = new Date();
      const memory = parseMemory(
        (await findMemorySource(c, ctx.municipalityId))?.config,
        ctx.year,
      );
      const remembered = memory.read.filter((d) => d.year === ctx.year);
      // The website's extracts of the year, with their document.
      const yearItems = (
        await c.knowledgeItemRepository.findByMunicipality(ctx.municipalityId, {
          sourceType: "crawl",
        })
      ).filter((item) => item.sourceUrl && isMaterialOfYear(item, ctx.year));
      const known = new Set([
        ...remembered.map((d) => d.url),
        // Documents read before they were remembered: by their extracts.
        ...yearItems.map((item) => item.sourceUrl),
      ]);
      const unread = documents.filter((d) => !known.has(d.url));
      const busy = (url: string) =>
        reading.has(readingKey(ctx.municipalityId, ctx.year, url));
      const labels = new Map(documents.map((d) => [d.url, d.label]));
      const label = (url: string) => labels.get(url) ?? shortUrl(url);
      const activity = createActivityReporter(ctx.writer, toolCallId);

      const lastCheck = Date.parse(memory.checkedAt[ctx.year] ?? NEVER);
      const recheck =
        now.getTime() - lastCheck >= DOCUMENT_RECHECK_MS
          ? await recheckDocuments(c, remembered, {
              now: now.toISOString(),
              label,
              busy,
              activity,
              abortSignal,
            })
          : null;

      const inProgress = unread.filter((d) => busy(d.url)).length;
      const toRead = [
        // A changed document first: its extracts are out of date.
        ...(recheck?.changed ?? []).map((d) => ({
          url: d.url,
          label: label(d.url),
          again: true,
        })),
        ...unread.map((d) => ({ ...d, again: false })),
      ].filter((d) => !busy(d.url));
      const batch = abortSignal?.aborted
        ? []
        : toRead.slice(0, MAX_DOCUMENTS_PER_CALL);
      for (const d of batch) {
        reading.add(readingKey(ctx.municipalityId, ctx.year, d.url));
      }

      for (const d of batch) {
        activity.report({ label: d.label, href: d.url, state: "running" });
      }
      const outcomes = await mapConcurrent(
        batch,
        async (d) => {
          let r: Awaited<ReturnType<typeof readWebsiteDocument>>;
          try {
            r = await readWebsiteDocument(c, {
              municipalityId: ctx.municipalityId,
              userId: ctx.userId,
              url: d.url,
              label: d.label,
              year: ctx.year,
            });
            // The new extracts replace the year's old ones, once they are
            // saved; the document's extracts for other years stay.
            if (r.ok && d.again) {
              await c.knowledgeItemRepository.deleteMany(
                ctx.municipalityId,
                yearItems
                  .filter((item) => item.sourceUrl === d.url)
                  .map((item) => item.id),
              );
            }
          } finally {
            reading.delete(readingKey(ctx.municipalityId, ctx.year, d.url));
          }
          activity.report({
            label: d.label,
            href: d.url,
            state: r.ok ? "done" : "failed",
            note: r.ok ? itemCount(r.items) : r.error,
          });
          return { d, r };
        },
        CONCURRENCY,
      );

      // A failed document is remembered too: it would fail again and keep
      // the documents after it unread. A changed one that failed keeps its
      // old hash, so the next check reads it again.
      const readDocuments = outcomes
        .filter(({ d, r }) => r.ok || !d.again)
        .map(({ d, r }) => ({
          url: d.url,
          year: ctx.year,
          hash: r.ok ? r.hash : null,
          checkedAt: now.toISOString(),
        }));
      // The year counts as checked once every changed document was read.
      const deferred = toRead.slice(batch.length).some((d) => d.again);
      await rememberDocuments(
        c,
        ctx.municipalityId,
        ctx.year,
        [...(recheck?.checked ?? []), ...readDocuments],
        recheck?.complete && !deferred ? now.toISOString() : null,
      );

      const remaining = toRead.length - batch.length;
      const notes = [
        documents.length === 0
          ? "No documents of this year were found on the website."
          : null,
        inProgress > 0
          ? `${inProgress} documents are already being read by another call; they will be in the materials once it is done.`
          : null,
        remaining > 0
          ? `${remaining} more documents of this year are left; call readWebsiteDocuments again to read them.`
          : null,
      ].filter(Boolean);
      const note = notes.length ? notes.join(" ") : undefined;
      return {
        ok: true as const,
        found: documents.length,
        alreadyRead: documents.length - unread.length,
        read: outcomes.map(({ d, r }) =>
          r.ok
            ? { document: d.label, items: r.items }
            : { document: d.label, error: r.error },
        ),
        inProgress,
        remaining,
        ...(note ? { note } : {}),
        activity: activity.items(),
      };
    },
    // The document list is for the user; the model needs the outcome.
    toModelOutput: ({ output }) => {
      const { activity: _activity, ...rest } = output as Record<
        string,
        unknown
      >;
      void _activity;
      return { type: "json", value: rest as never };
    },
  });
}
