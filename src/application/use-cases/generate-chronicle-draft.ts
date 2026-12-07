import type { ChronicleEntryRepository } from "@/domain/repositories/chronicle-entry-repository";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { AiGenerationRepository } from "@/domain/repositories/ai-generation-repository";
import type { AiService } from "@/domain/services/ai-service";
import type { GenerateDraftInput as AiDraftInput } from "@/domain/services/ai-service";
import { getDefaultAiModelId } from "@/lib/default-ai-model";

interface GenerateDraftDeps {
  chronicleEntryRepository: ChronicleEntryRepository;
  knowledgeItemRepository: KnowledgeItemRepository;
  municipalityRepository: MunicipalityRepository;
  aiGenerationRepository: AiGenerationRepository;
  aiService: AiService;
}

interface GenerateDraftInput {
  municipalityId: string;
  userId: string;
  year: number;
  period?: string;
  knowledgeItemIds: string[];
  instructions?: string;
  chronicleEntryId?: string;
}

export async function generateChronicleDraft(
  deps: GenerateDraftDeps,
  input: GenerateDraftInput,
) {
  const municipality = await deps.municipalityRepository.findById(
    input.municipalityId,
  );
  if (!municipality) throw new Error("Municipality not found");

  // Fetch selected knowledge items
  const allItems = await deps.knowledgeItemRepository.findByMunicipality(
    input.municipalityId,
  );
  const selectedItems = allItems.filter((item) =>
    input.knowledgeItemIds.includes(item.id),
  );

  if (selectedItems.length === 0) {
    throw new Error("No knowledge items selected");
  }

  const modelId = municipality.aiModelId ?? getDefaultAiModelId();

  // Get existing content if editing — also verify the entry belongs to this municipality
  let existingContent: string | undefined;
  if (input.chronicleEntryId) {
    const entry = await deps.chronicleEntryRepository.findById(
      input.chronicleEntryId,
    );
    if (entry && entry.municipalityId !== input.municipalityId) {
      throw new Error("Chronicle entry does not belong to this municipality");
    }
    existingContent = entry?.content ?? undefined;
  }

  const aiInput: AiDraftInput = {
    municipalityName: municipality.name,
    year: input.year,
    period: input.period ?? null,
    knowledgeItems: selectedItems.map((item) => ({
      title: item.title,
      content: item.content,
      type: item.type,
      date: item.date,
      category: item.category,
    })),
    existingContent,
    instructions: input.instructions,
  };

  // Generate draft
  const result = await deps.aiService.generateDraft(modelId, aiInput);

  // Save AI generation record
  await deps.aiGenerationRepository.create({
    municipalityId: input.municipalityId,
    chronicleEntryId: input.chronicleEntryId ?? null,
    prompt: `Chronicle draft: ${input.year} ${input.period ?? ""}`,
    response: result.content,
    tokensUsed: result.tokensUsed,
    model: result.model,
    durationMs: result.durationMs,
    createdBy: input.userId,
  });

  // Create or update chronicle entry
  let entryId = input.chronicleEntryId;
  if (entryId) {
    await deps.chronicleEntryRepository.update(entryId, {
      content: result.content,
    });
  } else {
    const entry = await deps.chronicleEntryRepository.create({
      municipalityId: input.municipalityId,
      title: `Kronika ${municipality.name} — ${input.period ?? input.year}`,
      content: result.content,
      year: input.year,
      period: input.period ?? null,
      status: "draft",
      createdBy: input.userId,
      approvedBy: null,
      generatingStatus: null,
    });
    entryId = entry.id;
  }

  // Link knowledge items
  await deps.chronicleEntryRepository.linkKnowledgeItems(
    entryId,
    input.knowledgeItemIds,
  );

  return { entryId, content: result.content };
}
