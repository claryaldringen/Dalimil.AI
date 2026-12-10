import { tool, type UIMessage, type UIMessageStreamWriter } from "ai";
import { z } from "zod";
import type { Container } from "@/container";
import {
  findYearDocuments,
  readWebsiteDocument,
} from "@/application/use-cases/website-documents";
import { mapConcurrent } from "@/lib/concurrent";
import { createActivityReporter, itemCount } from "./activity-reporter";

/** Most documents one call reads (each takes the helper model a while). */
export const MAX_DOCUMENTS_PER_CALL = 8;
/** Documents read at the same time. */
const CONCURRENCY = 3;

/**
 * Documents being read right now, by municipality and address, so that two
 * calls at once (two turns, two people) do not read – and save – one twice.
 * Per server process, which is where the app runs.
 */
const reading = new Set<string>();
const readingKey = (municipalityId: string, url: string) =>
  `${municipalityId} ${url}`;

export interface ReadWebsiteDocumentsContext {
  container: Container;
  municipalityId: string;
  userId: string;
  year: number;
  writer: Pick<UIMessageStreamWriter<UIMessage>, "write">;
}

/**
 * Reads the chronicle year's documents on the municipality's website
 * (council minutes, the budget, newsletters) into materials, a few at a
 * time, and shows each document as it is read.
 */
export function createReadWebsiteDocumentsTool(
  ctx: ReadWebsiteDocumentsContext,
) {
  const c = ctx.container;
  return tool({
    description: `Reads this year's documents on the municipality's website – council minutes and resolutions, the budget and its final account, newsletters – into materials. Call it after readWebsite. Reads up to ${MAX_DOCUMENTS_PER_CALL} documents per call and says how many are left – call it again until none are left; takes a few minutes.`,
    inputSchema: z.object({}),
    execute: async (_input, { toolCallId }) => {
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

      const known = new Set(
        (
          await c.knowledgeItemRepository.findByMunicipality(
            ctx.municipalityId,
            { sourceType: "crawl" },
          )
        ).map((item) => item.sourceUrl),
      );
      const unread = documents.filter((d) => !known.has(d.url));
      const busy = (d: { url: string }) =>
        reading.has(readingKey(ctx.municipalityId, d.url));
      const inProgress = unread.filter(busy).length;
      const batch = unread
        .filter((d) => !busy(d))
        .slice(0, MAX_DOCUMENTS_PER_CALL);
      for (const d of batch) reading.add(readingKey(ctx.municipalityId, d.url));

      const activity = createActivityReporter(ctx.writer, toolCallId);
      for (const d of batch) {
        activity.report({ label: d.label, href: d.url, state: "running" });
      }
      const results = await mapConcurrent(
        batch,
        async (d) => {
          const r = await readWebsiteDocument(c, {
            municipalityId: ctx.municipalityId,
            userId: ctx.userId,
            url: d.url,
            label: d.label,
            year: ctx.year,
          }).finally(() =>
            reading.delete(readingKey(ctx.municipalityId, d.url)),
          );
          activity.report({
            label: d.label,
            href: d.url,
            state: r.ok ? "done" : "failed",
            note: r.ok ? itemCount(r.items) : r.error,
          });
          return r.ok
            ? { document: d.label, items: r.items }
            : { document: d.label, error: r.error };
        },
        CONCURRENCY,
      );

      const remaining = unread.length - inProgress - batch.length;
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
        read: results,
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
