import type {
  MunipolisPost,
  MunipolisService,
} from "@/domain/services/munipolis-service";
import type { Municipality } from "@/domain/entities";
import type { PublicDataEntry } from "../public-data/types";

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
