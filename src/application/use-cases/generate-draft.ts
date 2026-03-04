import type { AiService, GenerateDraftResult } from "@/domain/services";
import type {
  ChronicleEntryRepository,
  SourceEventRepository,
  MunicipalityRepository,
  AiGenerationRepository,
} from "@/domain/repositories";
import { NotFoundError } from "@/domain/errors";

interface GenerateDraftParams {
  municipalityId: string;
  userId: string;
  year: number;
  period?: string;
  sourceEventIds: string[];
  chronicleEntryId?: string;
  instructions?: string;
}

interface Deps {
  aiService: AiService;
  municipalityRepo: MunicipalityRepository;
  sourceEventRepo: SourceEventRepository;
  chronicleEntryRepo: ChronicleEntryRepository;
  aiGenerationRepo: AiGenerationRepository;
}

export async function generateDraft(
  deps: Deps,
  params: GenerateDraftParams,
): Promise<GenerateDraftResult & { content: string }> {
  const municipality = await deps.municipalityRepo.findById(
    params.municipalityId,
  );
  if (!municipality) {
    throw new NotFoundError("Municipality", params.municipalityId);
  }

  const modelId =
    municipality.aiModelId ?? "anthropic:claude-sonnet-4-20250514";

  const sourceEvents = await Promise.all(
    params.sourceEventIds.map(async (id) => {
      const event = await deps.sourceEventRepo.findById(id);
      if (!event) throw new NotFoundError("SourceEvent", id);
      return event;
    }),
  );

  let existingContent: string | undefined;
  if (params.chronicleEntryId) {
    const entry = await deps.chronicleEntryRepo.findById(
      params.chronicleEntryId,
    );
    existingContent = entry?.content ?? undefined;
  }

  const result = await deps.aiService.generateDraft(modelId, {
    municipalityName: municipality.name,
    year: params.year,
    period: params.period ?? null,
    knowledgeItems: sourceEvents.map((e) => ({
      title: e.title,
      content: e.description,
      type: "event",
      date: e.eventDate,
      category: e.category,
    })),
    existingContent,
    instructions: params.instructions,
  });

  await deps.aiGenerationRepo.create({
    municipalityId: params.municipalityId,
    chronicleEntryId: params.chronicleEntryId ?? null,
    prompt: `Generate chronicle draft for ${municipality.name}, year ${params.year}`,
    response: result.content,
    tokensUsed: result.tokensUsed,
    model: result.model,
    durationMs: result.durationMs,
    createdBy: params.userId,
  });

  return result;
}
