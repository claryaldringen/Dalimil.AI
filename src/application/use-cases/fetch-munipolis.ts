import { createHash } from "crypto";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { MunicipalitySourceRepository } from "@/domain/repositories/municipality-source-repository";
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { UserRepository } from "@/domain/repositories/user-repository";
import type {
  MunipolisPost,
  MunipolisService,
} from "@/domain/services/munipolis-service";
import type { KnowledgeItem, Municipality } from "@/domain/entities";
import type { PublicDataEntry } from "../public-data/types";

function computeMunipolisHash(guid: string): string {
  return createHash("sha256")
    .update("munipolis:" + guid)
    .digest("hex");
}

const CATEGORY_PATTERNS: [RegExp, string][] = [
  [
    /zastupitelstv|usnes[eě]|zápis|zapis|rada.?obce|rada.?města/i,
    "zastupitelstvo",
  ],
  [/uzavírk|uzavirk|silnice|oprav|stavb|komunikac/i, "infrastruktura"],
  [/odpad|svoz|popelnic|sběr|sber|třídění|trideni/i, "zivotni_prostredi"],
  [/kultur|divadl|koncert|výstav|vystav|slavnost|akce|ples/i, "kultura"],
  [/sport|turnaj|závod|zavod|utkán|utkan|fotbal/i, "sport"],
  [/škol|skol|vzdělá|vzdela|školka|skolka/i, "vzdelavani"],
  [/sociáln|socialn|senior|důchod|duchod|pomoc/i, "socialni"],
  [/uredni.?desk|úřední.?desk|vyhlášk|vyhlask|oznámen/i, "uredni_deska"],
  [/vod[ao]|kanalizac|vodovod|čist[ií]/i, "infrastruktura"],
];

function categorize(title: string, content: string): string {
  const combined = (title + " " + content).toLowerCase();
  for (const [pattern, category] of CATEGORY_PATTERNS) {
    if (pattern.test(combined)) return category;
  }
  return "ostatni";
}

function postEntry(post: MunipolisPost): PublicDataEntry {
  return {
    source: "munipolis",
    title: post.title.slice(0, 200),
    content: post.content,
    type: "event",
    category: categorize(post.title, post.content),
    date: post.date,
    dateEnd: null,
    sourceUrl: post.url,
    tags: ["munipolis"],
  };
}

/** The municipality's Munipolis posts dated in the year. */
export async function readMunipolis(
  deps: { munipolisService: MunipolisService },
  municipality: Municipality,
  year: number,
): Promise<PublicDataEntry[]> {
  if (!municipality.munipolisSlug) return [];
  const posts = await deps.munipolisService.fetchPosts(
    municipality.munipolisSlug,
  );
  return posts.filter((p) => p.date?.getFullYear() === year).map(postEntry);
}

interface FetchMunipolisDeps {
  municipalityRepository: MunicipalityRepository;
  municipalitySourceRepository: MunicipalitySourceRepository;
  knowledgeItemRepository: KnowledgeItemRepository;
  userRepository: UserRepository;
  munipolisService: MunipolisService;
}

export interface FetchMunipolisResult {
  totalFetched: number;
  totalCreated: number;
  totalSkippedDuplicate: number;
}

export async function fetchMunipolis(
  deps: FetchMunipolisDeps,
  municipalityId: string,
): Promise<FetchMunipolisResult> {
  let source =
    await deps.municipalitySourceRepository.findByMunicipalityAndAdapter(
      municipalityId,
      "munipolis",
    );

  if (!source) {
    const municipality =
      await deps.municipalityRepository.findById(municipalityId);
    const slug = municipality?.munipolisSlug;
    if (!slug) {
      return { totalFetched: 0, totalCreated: 0, totalSkippedDuplicate: 0 };
    }

    source = await deps.municipalitySourceRepository.create({
      municipalityId,
      adapterId: "munipolis",
      enabled: true,
      config: { slug },
      schedule: null,
      lastFetchAt: null,
      lastError: null,
    });
  }

  const slug = source.config.slug as string | undefined;
  if (!slug) {
    return { totalFetched: 0, totalCreated: 0, totalSkippedDuplicate: 0 };
  }

  const posts = await deps.munipolisService.fetchPosts(
    slug,
    source.lastFetchAt ?? undefined,
  );

  // Find createdBy user (same pattern as fetch-news — throw if none found)
  const users = await deps.userRepository.findByMunicipality(municipalityId);
  const createdBy = users[0]?.id;
  if (!createdBy) {
    throw new Error(
      `No user found for municipality ${municipalityId} to attribute items to`,
    );
  }

  let totalSkippedDuplicate = 0;
  const itemsToCreate: Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">[] =
    [];

  for (const post of posts) {
    if (!post.guid) continue;

    const hash = computeMunipolisHash(post.guid);

    const existing = await deps.knowledgeItemRepository.findByContentHash(
      municipalityId,
      hash,
    );
    if (existing) {
      totalSkippedDuplicate++;
      continue;
    }

    const entry = postEntry(post);

    itemsToCreate.push({
      municipalityId,
      title: entry.title,
      content: entry.content || null,
      type: entry.type,
      category: entry.category,
      sourceType: "api",
      sourceId: source.id,
      sourceUrl: entry.sourceUrl,
      contentHash: hash,
      date: entry.date,
      dateEnd: entry.dateEnd,
      confidence: 0.9,
      verified: false,
      relevance: 0.7,
      tags: entry.tags,
      metadata: { munipolisGuid: post.guid },
      createdBy,
    });
  }

  if (itemsToCreate.length > 0) {
    await deps.knowledgeItemRepository.createMany(itemsToCreate);
  }

  await deps.municipalitySourceRepository.update(source.id, {
    lastFetchAt: new Date(),
    lastError: null,
  });

  return {
    totalFetched: posts.length,
    totalCreated: itemsToCreate.length,
    totalSkippedDuplicate,
  };
}
