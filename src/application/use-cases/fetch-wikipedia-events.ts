import { fetchByTitle } from "@/infrastructure/wikipedia/wikipedia-client";
import {
  parseYearlyEvents,
  monthToNumber,
  type WikiEvent,
} from "@/infrastructure/wikipedia/parse-yearly-events";
import type { PublicDataEntry } from "../public-data/types";

const TITLE_MAX_CHARS = 200;

/**
 * The start of the event's text as its title, cut at a word: the writer
 * then sees it only once, as the start of the content.
 */
function eventTitle(text: string): string {
  if (text.length <= TITLE_MAX_CHARS) return text;
  const head = text.slice(0, TITLE_MAX_CHARS + 1);
  const end = head.search(/\s+\S*$/);
  return end > 0 ? head.slice(0, end) : text.slice(0, TITLE_MAX_CHARS);
}

function eventEntry(
  event: WikiEvent,
  url: string,
  year: number,
): PublicDataEntry {
  const monthNum = event.month ? monthToNumber(event.month) : 1;
  const day = event.day ?? 1;
  const tags =
    event.category === "national"
      ? ["wikipedie", "republika"]
      : ["wikipedie", "svet"];
  if (event.isElection) {
    tags.push("volby");
  }
  return {
    source: "wikipedia",
    title: eventTitle(event.text),
    content: event.text,
    type: "fact",
    category: event.category,
    date: new Date(year, monthNum - 1, day),
    dateEnd: null,
    sourceUrl: url,
    tags,
  };
}

/** The events of the year on Wikipedia, in the Czech Republic and the world. */
export async function readWikipediaEvents(
  year: number,
): Promise<PublicDataEntry[]> {
  const article = await fetchByTitle(String(year));
  if (!article) return [];
  return parseYearlyEvents(article.extract).map((e) =>
    eventEntry(e, article.url, year),
  );
}
