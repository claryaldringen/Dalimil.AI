import Link from "next/link";
import type { ChronicleEntry } from "@/domain/entities";
import {
  ENTRY_STATUS_LABELS,
  type EntryStatus,
} from "@/components/workspace/entry-status";
import { MunicipalitySection } from "./municipality-section";

type Chronicle = Pick<
  ChronicleEntry,
  "id" | "year" | "period" | "status" | "updatedAt"
>;

/** Newest year first; within a year, the most recently changed first. */
function newestFirst(a: Chronicle, b: Chronicle): number {
  if (a.year !== b.year) return b.year - a.year;
  return b.updatedAt.getTime() - a.updatedAt.getTime();
}

/** Links to the municipality's chronicles, newest year first. */
export function MunicipalityChronicles({
  chronicles,
}: {
  chronicles: Chronicle[];
}) {
  return (
    <MunicipalitySection id="chronicles" title="Kroniky">
      {chronicles.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          Obec zatím nemá žádnou kroniku.
        </p>
      ) : (
        <ul aria-label="Kroniky obce" className="-mx-2">
          {[...chronicles].sort(newestFirst).map((c) => (
            <li key={c.id}>
              <Link
                href={`/chronicle/${c.id}`}
                className="hover:bg-accent flex items-baseline gap-4 rounded-md px-2 py-1.5"
              >
                <span className="font-medium tabular-nums">
                  {c.year}
                  {c.period && ` – ${c.period}`}
                </span>
                <span className="text-muted-foreground text-sm">
                  {ENTRY_STATUS_LABELS[c.status as EntryStatus] ?? c.status}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </MunicipalitySection>
  );
}
