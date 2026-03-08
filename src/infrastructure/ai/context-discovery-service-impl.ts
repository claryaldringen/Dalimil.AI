import { generateObject, generateText } from "ai";
import { z } from "zod";
import { registry } from "./provider-registry";
import { buildMunicipalityContextPrompt } from "./prompts/extract-municipality-context";
import { fetchWikipediaArticle } from "@/infrastructure/wikipedia/wikipedia-client";
import type {
  ContextDiscoveryService,
  ContextDiscoveryProgress,
} from "@/domain/services/context-discovery-service";
import type { MunicipalityContext } from "@/domain/value-objects/municipality-context";

const MAX_ARTICLE_LENGTH = 15_000;

const municipalityContextSchema = z.object({
  summary: z.string().nullable(),
  elevation: z.string().nullable(),
  geomorphologicalUnits: z.array(z.string()),
  transportRoutes: z.array(
    z.object({
      type: z.enum([
        "highway",
        "railway",
        "road_first_class",
        "road_second_class",
        "cycleway",
        "waterway",
      ]),
      name: z.string(),
      description: z.string().nullable(),
    }),
  ),
  waterBodies: z.array(
    z.object({
      type: z.enum(["river", "stream", "pond", "lake", "reservoir", "dam"]),
      name: z.string(),
      description: z.string().nullable(),
    }),
  ),
  natureAreas: z.array(
    z.object({
      type: z.enum([
        "chko",
        "national_park",
        "nature_reserve",
        "nature_monument",
        "landscape_park",
      ]),
      name: z.string(),
      relation: z.enum(["within", "bordering", "nearby"]),
    }),
  ),
  landmarks: z.array(
    z.object({
      name: z.string(),
      type: z.string(),
      description: z.string().nullable(),
    }),
  ),
  additionalFacts: z.array(z.string()),
});

function emptyContext(): MunicipalityContext {
  return {
    sourceUrl: null,
    lat: null,
    lon: null,
    summary: null,
    elevation: null,
    geomorphologicalUnits: [],
    transportRoutes: [],
    waterBodies: [],
    natureAreas: [],
    landmarks: [],
    additionalFacts: [],
    discoveredAt: new Date().toISOString(),
  };
}

type ContextSchema = z.infer<typeof municipalityContextSchema>;

/**
 * Try generateObject first (works with models supporting structured output / tool use).
 * Fall back to generateText + manual JSON parse for models like Ollama that don't.
 */
async function extractWithStructuredOutput(
  model: ReturnType<typeof registry.languageModel>,
  prompt: string,
): Promise<ContextSchema> {
  try {
    const { object } = await generateObject({
      model,
      prompt,
      schema: municipalityContextSchema,
    });
    return object;
  } catch {
    // Fallback: generateText + parse JSON from response
    const { text } = await generateText({ model, prompt });
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error("AI did not return a JSON object");
    const parsed = JSON.parse(jsonMatch[0]);
    return municipalityContextSchema.parse(parsed);
  }
}

export class ContextDiscoveryServiceImpl implements ContextDiscoveryService {
  async discoverContext(
    modelId: string,
    municipalityName: string,
    region: string | null,
    district: string | null,
    onProgress?: (progress: ContextDiscoveryProgress) => void,
  ): Promise<MunicipalityContext> {
    // Step 1: Fetch Wikipedia article
    onProgress?.({ step: "fetching", detail: "Stahování článku z Wikipedie" });

    const article = await fetchWikipediaArticle(
      municipalityName,
      region,
      district,
    );

    if (!article) {
      return emptyContext();
    }

    // Step 2: AI extraction
    onProgress?.({ step: "analyzing", detail: "AI analýza článku" });

    const articleText =
      article.extract.length > MAX_ARTICLE_LENGTH
        ? article.extract.slice(0, MAX_ARTICLE_LENGTH)
        : article.extract;

    const prompt = buildMunicipalityContextPrompt(
      municipalityName,
      articleText,
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const model = registry.languageModel(modelId as any);

    const object = await extractWithStructuredOutput(model, prompt);

    return {
      sourceUrl: article.url,
      lat: article.lat,
      lon: article.lon,
      summary: object.summary,
      elevation: object.elevation,
      geomorphologicalUnits: object.geomorphologicalUnits,
      transportRoutes: object.transportRoutes,
      waterBodies: object.waterBodies,
      natureAreas: object.natureAreas,
      landmarks: object.landmarks,
      additionalFacts: object.additionalFacts,
      discoveredAt: new Date().toISOString(),
    };
  }
}
