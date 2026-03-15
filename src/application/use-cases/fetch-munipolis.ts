import { createHash } from "crypto";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { MunicipalitySourceRepository } from "@/domain/repositories/municipality-source-repository";
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { UserRepository } from "@/domain/repositories/user-repository";
import type { MunipolisService } from "@/domain/services/munipolis-service";
import type { KnowledgeItem } from "@/domain/entities";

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

    const category = categorize(post.title, post.content);

    itemsToCreate.push({
      municipalityId,
      title: post.title.slice(0, 200),
      content: post.content || null,
      type: "event",
      category,
      sourceType: "api",
      sourceId: source.id,
      sourceUrl: post.url,
      contentHash: hash,
      date: post.date,
      dateEnd: null,
      confidence: 0.9,
      verified: false,
      relevance: 0.7,
      tags: ["munipolis"],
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
