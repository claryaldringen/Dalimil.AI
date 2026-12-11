import { createHash } from "crypto";
import type { MunicipalitySourceRepository } from "@/domain/repositories/municipality-source-repository";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { UserRepository } from "@/domain/repositories/user-repository";
import type { KnowledgeItem } from "@/domain/entities";
import { fetchByTitle } from "@/infrastructure/wikipedia/wikipedia-client";
import {
  parseYearlyEvents,
  monthToNumber,
  type WikiEvent,
} from "@/infrastructure/wikipedia/parse-yearly-events";
import { fetchElectionResults } from "@/application/use-cases/fetch-election-results";
import { detectElectionTypes } from "@/infrastructure/csu-elections/election-types";
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { PublicDataEntry } from "../public-data/types";

interface FetchWikipediaEventsDeps {
  municipalitySourceRepository: MunicipalitySourceRepository;
  knowledgeItemRepository: KnowledgeItemRepository;
  userRepository: UserRepository;
  municipalityRepository: MunicipalityRepository;
}

export interface FetchWikipediaEventsResult {
  totalParsed: number;
  totalCreated: number;
  totalSkippedDuplicate: number;
  electionsFetched: number;
}

function computeWikiHash(url: string, text: string): string {
  return createHash("sha256")
    .update("wiki:" + url + ":" + text)
    .digest("hex");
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

export async function fetchWikipediaEvents(
  deps: FetchWikipediaEventsDeps,
  municipalityId: string,
  year: number,
): Promise<FetchWikipediaEventsResult> {
  // Find createdBy user
  const users = await deps.userRepository.findByMunicipality(municipalityId);
  const createdBy = users[0]?.id;
  if (!createdBy) throw new Error("No user found to attribute items to");

  // Get or create MunicipalitySource for wikipedia
  let source =
    await deps.municipalitySourceRepository.findByMunicipalityAndAdapter(
      municipalityId,
      "wikipedia",
    );

  if (!source) {
    source = await deps.municipalitySourceRepository.create({
      municipalityId,
      adapterId: "wikipedia",
      enabled: true,
      config: {},
      schedule: null,
      lastFetchAt: null,
      lastError: null,
    });
  }

  console.log(`[fetchWikipediaEvents] Fetching page "${year}"`);

  const article = await fetchByTitle(String(year));
  if (!article) {
    console.log(`[fetchWikipediaEvents] Page "${year}" not found`);
    return {
      totalParsed: 0,
      totalCreated: 0,
      totalSkippedDuplicate: 0,
      electionsFetched: 0,
    };
  }

  // Parser extracts events with category (world/national) from single page
  const events = parseYearlyEvents(article.extract);
  console.log(
    `[fetchWikipediaEvents] Parsed ${events.length} events (${events.filter((e) => e.category === "national").length} national, ${events.filter((e) => e.category === "world").length} world)`,
  );

  let totalCreated = 0;
  let totalSkippedDuplicate = 0;

  const itemsToCreate: Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">[] =
    [];

  for (const event of events) {
    const hash = computeWikiHash(article.url, event.text);

    const existing = await deps.knowledgeItemRepository.findByContentHash(
      municipalityId,
      hash,
    );

    if (existing) {
      totalSkippedDuplicate++;
      continue;
    }

    const entry = eventEntry(event, article.url, year);

    itemsToCreate.push({
      municipalityId,
      title: entry.title,
      content: entry.content,
      type: entry.type,
      category: entry.category,
      sourceType: "api" as const,
      sourceId: source.id,
      sourceUrl: entry.sourceUrl,
      contentHash: hash,
      date: entry.date,
      dateEnd: entry.dateEnd,
      confidence: 0.9,
      verified: false,
      relevance: 0.8,
      tags: entry.tags,
      metadata: { wikiMonth: event.month, wikiDay: event.day },
      createdBy,
    });
  }

  if (itemsToCreate.length > 0) {
    await deps.knowledgeItemRepository.createMany(itemsToCreate);
    totalCreated = itemsToCreate.length;
  }

  // Detect and fetch election results
  let electionsFetched = 0;
  const electionEvents = events.filter((e) => e.isElection);
  if (electionEvents.length > 0) {
    const detectedTypes = detectElectionTypes(
      electionEvents.map((e) => e.text),
      year,
    );
    if (detectedTypes.length > 0) {
      console.log(
        `[fetchWikipediaEvents] Detected elections: ${detectedTypes.map((t) => t.id).join(", ")}`,
      );
      try {
        const electionResult = await fetchElectionResults(
          {
            knowledgeItemRepository: deps.knowledgeItemRepository,
            municipalityRepository: deps.municipalityRepository,
            municipalitySourceRepository: deps.municipalitySourceRepository,
            userRepository: deps.userRepository,
          },
          municipalityId,
          year,
          detectedTypes.map((t) => t.id),
        );
        electionsFetched = electionResult.totalCreated;
      } catch (e) {
        console.error("[fetchWikipediaEvents] Election fetch failed:", e);
      }
    }
  }

  // Update lastFetchAt
  await deps.municipalitySourceRepository.update(source.id, {
    lastFetchAt: new Date(),
    lastError: null,
  });

  console.log(
    `[fetchWikipediaEvents] Done: parsed=${events.length}, created=${totalCreated}, duplicates=${totalSkippedDuplicate}`,
  );
  return {
    totalParsed: events.length,
    totalCreated,
    totalSkippedDuplicate,
    electionsFetched,
  };
}
