import type { Municipality } from "@/domain/entities";
import {
  lacksCsuCode,
  publicSourcesFor,
  type PublicSourceStatus,
} from "@/application/public-data/load-public-data";

/** Steps of the municipality's context discovery that may still set its codes. */
const DISCOVERY_BUSY = new Set(["fetching", "analyzing", "saving"]);

/**
 * A busy step saved longer ago than this is left over from a discovery that
 * died with its process. Every step saves the municipality, which sets its
 * `updatedAt`.
 */
export const DISCOVERY_STALE_MS = 10 * 60 * 1000;

/** Whether the municipality's context discovery is still running. */
export function isDiscoveringContext(
  m: Pick<Municipality, "contextDiscoveryStep" | "updatedAt"> | null,
  now: Date = new Date(),
): boolean {
  if (!m?.contextDiscoveryStep || !DISCOVERY_BUSY.has(m.contextDiscoveryStep)) {
    return false;
  }
  return now.getTime() - m.updatedAt.getTime() < DISCOVERY_STALE_MS;
}

/**
 * The public sources as the chat tells about them. While context discovery
 * runs it may still find the ČSÚ code (a new municipality has none yet), so a
 * source that lacks only that code counts as applicable for now: Dalimil
 * must not call it missing or ask the user for it.
 */
export function publicSourcesForChat(
  m: Pick<
    Municipality,
    | "ico"
    | "cisObce"
    | "nutsOkres"
    | "munipolisSlug"
    | "contextDiscoveryStep"
    | "updatedAt"
  >,
  year: number,
  now: Date = new Date(),
): PublicSourceStatus[] {
  const statuses = publicSourcesFor(m, year, now);
  if (!isDiscoveringContext(m, now)) return statuses;
  return statuses.map((s) =>
    lacksCsuCode(s) ? { source: s.source, label: s.label, applies: true } : s,
  );
}
