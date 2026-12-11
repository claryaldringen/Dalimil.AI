import { tool, type UIMessage, type UIMessageStreamWriter } from "ai";
import { z } from "zod";
import type { Container } from "@/container";
import { startWebsiteCrawl } from "@/application/use-cases/start-municipality-background-work";
import { isStaleCrawl } from "@/application/use-cases/stale-crawl";
import { createActivityReporter, withoutActivity } from "./activity-reporter";

/** How long readWebsite waits for the crawl before Dalimil goes on. */
export const READ_WEBSITE_LIMIT_MS = 300_000;
/** How often readWebsite looks at the crawl. */
export const READ_WEBSITE_POLL_MS = 3_000;

const STILL_READING =
  "The website is still being read in the background. Go on; when it is done you will be told, and then say briefly what it added.";

export interface ReadWebsiteContext {
  container: Pick<
    Container,
    "municipalityRepository" | "crawlJobRepository" | "crawledPageRepository"
  > &
    Partial<Container>;
  municipalityId: string;
  userId: string;
  writer: Pick<UIMessageStreamWriter<UIMessage>, "write">;
  /** Runs the crawl outside the request's turn. */
  scheduleBackground: (task: () => Promise<void>) => void;
}

/** Splits "Site - Page" or "Page | Site" into its parts. */
const TITLE_SEPARATOR = /\s+[-|–—]\s+/;

/**
 * Labels pages by their own name: once a title's first or last part has been
 * the first or last part of an earlier title too, it is the site's name and is
 * left out ("Obec Kaliště - Historie obce" → "Historie obce").
 */
function createPageLabeler() {
  const edges = new Set<string>();
  return (page: { url: string; title: string | null }): string => {
    const title = page.title?.trim();
    if (!title) {
      try {
        return new URL(page.url).pathname || page.url;
      } catch {
        return page.url;
      }
    }
    const parts = title.split(TITLE_SEPARATOR);
    if (parts.length < 2) return title;
    const [first, last] = [parts[0], parts[parts.length - 1]];
    const label = edges.has(first)
      ? parts.slice(1).join(" – ")
      : edges.has(last)
        ? parts.slice(0, -1).join(" – ")
        : title;
    edges.add(first);
    edges.add(last);
    return label;
  };
}

/** Waits `ms`, or less when the turn is stopped meanwhile. */
function pauseUnlessStopped(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}

/**
 * Reads the municipality's website: starts a crawl when none has run (or the
 * last one failed or stopped), then
 * shows each page as it is read. Gives up waiting after a limit (or when the
 * user stops the turn); the crawl goes on and the chat tells Dalimil when it
 * is done (website-read).
 */
export function createReadWebsiteTool(
  ctx: ReadWebsiteContext,
  timing: { pollMs?: number; limitMs?: number } = {},
) {
  const pollMs = timing.pollMs ?? READ_WEBSITE_POLL_MS;
  const limitMs = timing.limitMs ?? READ_WEBSITE_LIMIT_MS;
  const c = ctx.container;

  return tool({
    description:
      "Reads the municipality's website (its pages become materials); then read its documents with readWebsiteDocuments. Waits up to a few minutes; when it returns finished: false, the website is still being read in the background – say so and go on; you are told when it is done.",
    inputSchema: z.object({}),
    execute: async (_input, { toolCallId, abortSignal }) => {
      const municipality = await c.municipalityRepository.findById(
        ctx.municipalityId,
      );
      if (!municipality?.websiteUrl) {
        return { ok: false as const, error: "no website" };
      }

      let job =
        (await c.crawlJobRepository.findRunningByMunicipality(
          ctx.municipalityId,
        )) ??
        (await c.crawlJobRepository.findLatestByMunicipality(
          ctx.municipalityId,
        ));
      // A reading that failed or stopped long ago is done again.
      if (!job || job.status === "failed" || isStaleCrawl(job)) {
        await startWebsiteCrawl(
          c as Container,
          ctx.municipalityId,
          ctx.userId,
          ctx.scheduleBackground,
        );
        // The new job is still pending, so not "running" yet.
        job = await c.crawlJobRepository.findLatestByMunicipality(
          ctx.municipalityId,
        );
      }
      if (!job) {
        return {
          ok: false as const,
          error: "The website could not be read now.",
        };
      }

      const activity = createActivityReporter(ctx.writer, toolCallId);
      const pageLabel = createPageLabeler();
      const seen = new Set<string>();
      const reportNewPages = async (jobId: string) => {
        for (const page of await c.crawledPageRepository.findByCrawlJob(
          jobId,
        )) {
          if (seen.has(page.id)) continue;
          seen.add(page.id);
          activity.report({
            label: pageLabel(page),
            href: page.url,
            state: "done",
          });
        }
      };

      const started = Date.now();
      let status = job.status;
      await reportNewPages(job.id);
      // The user's Stop ends the wait; the reading goes on in the background.
      while (
        status !== "completed" &&
        status !== "failed" &&
        Date.now() - started < limitMs &&
        !abortSignal?.aborted
      ) {
        await pauseUnlessStopped(pollMs, abortSignal);
        if (abortSignal?.aborted) break;
        status =
          (await c.crawlJobRepository.findById(job.id))?.status ?? "failed";
        await reportNewPages(job.id);
      }

      const finished = status === "completed" || status === "failed";
      return {
        ok: true as const,
        finished,
        pages: seen.size,
        ...(finished ? {} : { note: STILL_READING }),
        activity: activity.items(),
      };
    },
    // The page list is for the user; the model needs only the count.
    toModelOutput: withoutActivity,
  });
}
