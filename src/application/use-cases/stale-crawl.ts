import type { CrawlJob } from "@/domain/entities";

/**
 * A crawl moves its job on with every page it reads; one that has not moved
 * for this long has stopped (e.g. the server restarted mid-crawl).
 */
export const STALE_CRAWL_MS = 60 * 60 * 1000;

/** Whether a pending or running crawl has stopped without finishing. */
export function isStaleCrawl(
  job: Pick<CrawlJob, "status"> & { updatedAt?: Date | null },
  now = Date.now(),
): boolean {
  if (job.status !== "pending" && job.status !== "running") return false;
  if (!job.updatedAt) return false;
  return now - job.updatedAt.getTime() > STALE_CRAWL_MS;
}
