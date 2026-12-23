import { after } from "next/server";
import { getContainer } from "@/container";

/**
 * `work`, settled only once the usage of the model calls made so far is
 * written too: a usage row is written after its call, and a platform that
 * freezes the function when `work` settles would lose it.
 */
function withUsageWritten<T>(work: Promise<T>): Promise<T> {
  return work.finally(() => getContainer().usageRecorded());
}

/**
 * Keeps the server function alive until `work` settles, also after the
 * response has closed: a serverless platform freezes it otherwise.
 */
export function keepAlive(work: Promise<unknown>): void {
  const kept = withUsageWritten(work);
  try {
    after(kept);
  } catch {
    // Outside a request scope it simply runs on.
  }
}

/**
 * Runs `task` after the response has been sent and keeps the server
 * function alive until it is done (`after(task)`), its usage rows included.
 */
export function afterResponse(task: () => Promise<unknown>): void {
  after(() => withUsageWritten(task()));
}
