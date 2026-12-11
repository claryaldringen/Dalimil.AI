import { after } from "next/server";

/**
 * Keeps the server function alive until `work` settles, also after the
 * response has closed: a serverless platform freezes it otherwise.
 */
export function keepAlive(work: Promise<unknown>): void {
  try {
    after(work);
  } catch {
    // Outside a request scope it simply runs on.
  }
}
