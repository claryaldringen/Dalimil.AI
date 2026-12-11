import type { KnowledgeItemType } from "@/domain/entities";

export const PUBLIC_SOURCES = [
  "wikipedia",
  "weather",
  "hydro",
  "elections",
  "budget",
  "population",
  "munipolis",
] as const;
export type PublicSource = (typeof PUBLIC_SOURCES)[number];

export const PUBLIC_SOURCE_LABELS: Record<PublicSource, string> = {
  wikipedia: "Události v ČR a ve světě (Wikipedie)",
  weather: "Počasí (ČHMÚ)",
  hydro: "Vodní stavy (ČHMÚ)",
  elections: "Výsledky voleb (ČSÚ)",
  budget: "Rozpočet obce (Monitor státní pokladny)",
  population: "Počet obyvatel (ČSÚ)",
  munipolis: "Hlášení obce (Munipolis)",
};

/** One piece of public data as a reader returns it: never saved as such. */
export interface PublicDataEntry {
  source: PublicSource;
  title: string;
  content: string;
  type: KnowledgeItemType;
  category: string | null;
  date: Date | null;
  dateEnd: Date | null;
  sourceUrl: string | null;
  tags: string[];
}

/**
 * A reader's answer that the source has nothing for the municipality for a
 * reason that is not an outage (the municipality has no ČHMÚ station): the
 * writer gets the reason, nothing is retried or reported as failed.
 */
export class SourceUnavailableError extends Error {}
