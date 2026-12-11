import type { Municipality } from "@/domain/entities";
import {
  lacksCsuCode,
  publicSourcesFor,
  type PublicSourceStatus,
} from "@/application/public-data/load-public-data";

/** Steps of the municipality's context discovery that may still set its codes. */
const DISCOVERY_BUSY = new Set(["fetching", "analyzing", "saving"]);

/** Whether the municipality's context discovery is still running. */
export function isDiscoveringContext(
  m: Pick<Municipality, "contextDiscoveryStep"> | null,
): boolean {
  return Boolean(
    m?.contextDiscoveryStep && DISCOVERY_BUSY.has(m.contextDiscoveryStep),
  );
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
    "ico" | "cisObce" | "nutsOkres" | "munipolisSlug" | "contextDiscoveryStep"
  >,
  year: number,
): PublicSourceStatus[] {
  const statuses = publicSourcesFor(m, year);
  if (!isDiscoveringContext(m)) return statuses;
  return statuses.map((s) =>
    lacksCsuCode(s) ? { source: s.source, label: s.label, applies: true } : s,
  );
}
