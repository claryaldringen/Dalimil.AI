import { fetchByTitle } from "@/infrastructure/wikipedia/wikipedia-client";
import {
  parseYearlyEvents,
  monthToNumber,
  type WikiEvent,
} from "@/infrastructure/wikipedia/parse-yearly-events";
import type { PublicDataEntry } from "../public-data/types";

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
    title: event.text.slice(0, 200),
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
