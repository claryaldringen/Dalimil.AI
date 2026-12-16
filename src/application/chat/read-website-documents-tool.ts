import { tool, type UIMessage, type UIMessageStreamWriter } from "ai";
import { z } from "zod";
import type { Container } from "@/container";
import { isMaterialOfYear } from "@/application/chronicle/materials";
import {
  findYearDocuments,
  readWebsiteDocument,
} from "@/application/use-cases/website-documents";
import {
  isDue,
  loadMemory,
  recheckDocuments,
  rememberDocuments,
  type ReadDocument,
} from "@/application/use-cases/website-documents-memory";
import { mapConcurrent } from "@/lib/concurrent";
import {
  createActivityReporter,
  itemCount,
  withoutActivity,
} from "./activity-reporter";

/** Most documents one call reads (each takes the helper model a while). */
export const MAX_DOCUMENTS_PER_CALL = 8;
/** Documents read at the same time. */
const CONCURRENCY = 3;

/**
 * Documents being read right now, by municipality, year and address, so
 * that two calls at once (two turns, two people) do not read – and save –
 * one twice. Per server process, which is where the app runs.
 */
const reading = new Set<string>();
const readingKey = (municipalityId: string, year: number, url: string) =>
  `${municipalityId} ${year} ${url}`;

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
 * few at a time, and shows each document as it is read. A document read
 * before is checked once a day and read again when it changed
 * (src/application/use-cases/website-documents-memory.ts).
 */
export function createReadWebsiteDocumentsTool(
  ctx: ReadWebsiteDocumentsContext,
) {
  const c = ctx.container;
  return tool({
    description: `Reads what the municipality's website says about this year – its documents (council minutes and resolutions, the budget and its final account, newsletters) and its pages that name the year (news, events, clubs) – so the writer has it. Call it after readWebsite. Reads up to ${MAX_DOCUMENTS_PER_CALL} documents per call and says how many are left – call it again until none are left; takes a few minutes.`,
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
      const memory = await loadMemory(c, ctx.municipalityId, ctx.year);
      const remembered = memory.read.filter((d) => d.year === ctx.year);
      // The website's extracts of the year, with their document.
      const yearItems = (
        await c.knowledgeItemRepository.findByMunicipality(ctx.municipalityId, {
          sourceType: "crawl",
        })
      ).filter((item) => item.sourceUrl && isMaterialOfYear(item, ctx.year));
      const known = new Set([
        ...remembered.map((d) => d.url),
        // Documents read before they were remembered: by their extracts
        // (a reading carries its year; the crawl's own extracts of a page
        // do not, and do not make the page read).
        ...yearItems
          .filter((item) => typeof item.metadata?.year === "number")
          .map((item) => item.sourceUrl),
      ]);
      const unread = documents.filter((d) => !known.has(d.url));
      const busy = (url: string) =>
        reading.has(readingKey(ctx.municipalityId, ctx.year, url));
      const listed = new Map(documents.map((d) => [d.url, d.label]));
      const pages = new Set(documents.filter((d) => d.page).map((d) => d.url));
      const activity = createActivityReporter(ctx.writer, toolCallId);

      // The year was left with nothing to check less than a day ago.
      const recheck = isDue(memory.checkedAt[ctx.year], now)
        ? await recheckDocuments(c, remembered, {
            now,
            listed,
            pages,
            busy,
            report: activity.report,
            abortSignal,
          })
        : null;

      const inProgress = unread.filter((d) => busy(d.url)).length;
      const toRead = [
        // A changed document first: its extracts are out of date.
        ...(recheck?.changed ?? []).map((d) => ({
          url: d.url,
          label: listed.get(d.url) ?? d.url,
          again: true,
          hash: d.hash,
          page: pages.has(d.url),
        })),
        ...unread.map((d) => ({
          url: d.url,
          label: d.label,
          again: false,
          hash: null,
          page: pages.has(d.url),
        })),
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
              page: d.page,
            });
            // The new extracts replace the year's old ones, once they are
            // saved, whatever the document was remembered with; its
            // extracts for other years stay.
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
      // old hash (and extracts), so it is read again the next day; one never
      // read is marked so, and read again the next day too – unless its
      // type cannot be read.
      const readDocuments = outcomes.map(({ r, d }): ReadDocument => {
        const entry = {
          url: d.url,
          year: ctx.year,
          checkedAt: now.toISOString(),
        };
        if (r.ok) return { ...entry, hash: r.hash };
        if (d.hash !== null) return { ...entry, hash: d.hash };
        return r.unsupported
          ? { ...entry, hash: null, unsupported: true }
          : { ...entry, hash: null, readFailed: true };
      });
      const readAgain = outcomes.filter(({ d }) => d.again).length;
      // Nothing of the year is due once every due document was checked and
      // every changed one read again (or tried).
      const stillDue = recheck
        ? recheck.left + recheck.changed.length - readAgain
        : 0;
      await rememberDocuments(
        c,
        ctx.municipalityId,
        ctx.year,
        [...(recheck?.checked ?? []), ...readDocuments],
        recheck && stillDue === 0 ? now.toISOString() : null,
      );

      const remaining =
        toRead.length - batch.length + (recheck ? recheck.left : 0);
      const notes = [
        documents.length === 0
          ? "No documents of this year were found on the website."
          : null,
        inProgress > 0
          ? `${inProgress} documents are already being read by another call; the writer will have them once it is done.`
          : null,
        remaining > 0
          ? `${remaining} more documents of this year are left to read or check; call readWebsiteDocuments again.`
          : null,
      ].filter(Boolean);
      const note = notes.length ? notes.join(" ") : undefined;
      return {
        ok: true as const,
        found: documents.length,
        // A changed document read again in this call is in `read`.
        alreadyRead:
          documents.length -
          unread.length -
          batch.filter((d) => d.again).length,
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
    toModelOutput: withoutActivity,
  });
}
