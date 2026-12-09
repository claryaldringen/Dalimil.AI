import { ELECTION_MENTION_RE } from "@/infrastructure/csu-elections/election-types";

export interface WikiEvent {
  text: string;
  category: "world" | "national";
  month: string | null;
  day: number | null;
  isElection: boolean;
}

// Maps genitive month names (used in dates like "19. ledna") to nominative
const GENITIVE_TO_NOMINATIVE: Record<string, string> = {
  ledna: "leden",
  února: "únor",
  března: "březen",
  dubna: "duben",
  května: "květen",
  června: "červen",
  července: "červenec",
  srpna: "srpen",
  září: "září",
  října: "říjen",
  listopadu: "listopad",
  prosince: "prosinec",
};

const MONTH_NUMBERS: Record<string, number> = {
  leden: 1,
  únor: 2,
  březen: 3,
  duben: 4,
  květen: 5,
  červen: 6,
  červenec: 7,
  srpen: 8,
  září: 9,
  říjen: 10,
  listopad: 11,
  prosinec: 12,
};

// Matches "19. ledna", "1. února", "7.–18. února", "20.– 21. září". The end
// is no \b: after "září" (a non-ASCII letter) JavaScript sees no word boundary.
const DATE_RE =
  /^(\d{1,2})\.(?:\s*[–-]\s*\d{1,2}\.)?\s+(ledna|února|března|dubna|května|června|července|srpna|září|října|listopadu|prosince)(?![\p{L}])/u;

// Matches "1. ledna" without month (just day number at start)
const DAY_ONLY_RE = /^(\d{1,2})\.\s+/;

/**
 * Parse plain-text extract from a Czech Wikipedia yearly page (e.g. "2024")
 * into individual events with category (world/national).
 *
 * Expected structure:
 *   == Události ==
 *   === Česko ===
 *   19. ledna – Event text...
 *   === Svět ===
 *   1. ledna – Event text...
 */
export function parseYearlyEvents(extract: string): WikiEvent[] {
  const lines = extract.split("\n");
  const events: WikiEvent[] = [];

  let inEvents = false;
  let currentCategory: "world" | "national" | null = null;
  let lastMonth: string | null = null;
  let lastDay: number | null = null;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;

    // Track top-level headings (== ... ==)
    if (line.match(/^==\s[^=].*[^=]\s==$/)) {
      if (line.includes("Události")) {
        inEvents = true;
        currentCategory = null;
      } else {
        // Left events section (e.g. == Úmrtí ==)
        if (inEvents) break;
      }
      continue;
    }

    if (!inEvents) continue;

    // Track sub-headings (=== ... ===)
    if (line.match(/^===\s/)) {
      if (line.includes("Česko")) {
        currentCategory = "national";
      } else if (line.includes("Svět")) {
        currentCategory = "world";
      } else {
        currentCategory = null;
      }
      lastMonth = null;
      lastDay = null;
      continue;
    }

    // Skip deeper headings
    if (line.startsWith("=")) continue;

    if (!currentCategory) continue;

    // Try to extract full date (day + month)
    const dateMatch = DATE_RE.exec(line);
    let day: number | null = null;
    let month: string | null = null;
    let text = line;

    if (dateMatch) {
      day = parseInt(dateMatch[1], 10);
      month = GENITIVE_TO_NOMINATIVE[dateMatch[2]] ?? null;
      // Remove the date prefix and optional " – " separator
      text = line
        .slice(dateMatch[0].length)
        .replace(/^\s*[–—-]\s*/, "")
        .trim();
      lastMonth = month;
      lastDay = day;
    } else {
      // Check for day-only (continuation under same month)
      const dayMatch = DAY_ONLY_RE.exec(line);
      if (dayMatch) {
        day = parseInt(dayMatch[1], 10);
        month = lastMonth;
        text = line
          .slice(dayMatch[0].length)
          .replace(/^\s*[–—-]\s*/, "")
          .trim();
        lastDay = day;
      } else {
        // No date — continuation event, inherit last known date
        day = lastDay;
        month = lastMonth;
      }
    }

    // Skip very short lines (artifacts, references)
    if (text.length < 10) continue;

    events.push({
      text,
      category: currentCategory,
      month,
      day,
      isElection:
        currentCategory === "national" && ELECTION_MENTION_RE.test(text),
    });
  }

  return events;
}

/**
 * Convert Czech month name (nominative) to 1-based month number.
 */
export function monthToNumber(month: string): number {
  return MONTH_NUMBERS[month.toLowerCase()] ?? 1;
}
