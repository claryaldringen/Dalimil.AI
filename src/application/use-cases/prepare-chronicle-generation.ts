import type { ChronicleEntryRepository } from "@/domain/repositories/chronicle-entry-repository";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { GenerateDraftInput as AiDraftInput } from "@/domain/services/ai-service";
import { getDefaultAiModelId } from "@/lib/default-ai-model";

interface PrepareGenerationDeps {
  chronicleEntryRepository: ChronicleEntryRepository;
  knowledgeItemRepository: KnowledgeItemRepository;
  municipalityRepository: MunicipalityRepository;
}

interface PrepareGenerationInput {
  municipalityId: string;
  userId: string;
  year: number;
  period?: string;
  knowledgeItemIds: string[];
  instructions?: string;
  chronicleEntryId?: string;
}

export interface PreparedGeneration {
  aiInput: AiDraftInput;
  modelId: string;
  entryId: string;
  municipalityName: string;
  knowledgeItemIds: string[];
  municipalityContext: string | null;
}

/**
 * Prepares everything needed for chronicle generation (shared between
 * streaming and non-streaming flows). Creates the entry if needed.
 */
export async function prepareChronicleGeneration(
  deps: PrepareGenerationDeps,
  input: PrepareGenerationInput,
): Promise<PreparedGeneration> {
  const municipality = await deps.municipalityRepository.findById(
    input.municipalityId,
  );
  if (!municipality) throw new Error("Municipality not found");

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

  // Create entry upfront (or reuse existing)
  let entryId = input.chronicleEntryId;
  if (!entryId) {
    const entry = await deps.chronicleEntryRepository.create({
      municipalityId: input.municipalityId,
      title: `Kronika ${municipality.name} — ${input.period ?? input.year}`,
      content: "",
      year: input.year,
      period: input.period ?? null,
      status: "draft",
      generatingStatus: null,
      createdBy: input.userId,
      approvedBy: null,
    });
    entryId = entry.id;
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
      tags: item.tags,
      metadata: item.metadata,
    })),
    styleReference: municipality.chronicleStyleText ?? undefined,
    existingContent,
    instructions: input.instructions,
  };

  return {
    aiInput,
    modelId,
    entryId,
    municipalityName: municipality.name,
    knowledgeItemIds: input.knowledgeItemIds,
    municipalityContext: municipality.context?.summary ?? null,
  };
}
