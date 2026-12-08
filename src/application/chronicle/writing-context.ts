import type { ChronicleEntry, Municipality } from "@/domain/entities";
import type {
  ChronicleEntryRepository,
  KnowledgeItemRepository,
  MunicipalityRepository,
} from "@/domain/repositories";
import type { WritingPrefix } from "@/domain/services/ai-service";
import { NotFoundError } from "@/domain/errors";
import { resolveWritingModelId } from "@/lib/ai-models";
import { listSections } from "@/lib/markdown-sections";
import { buildChronicleGuide } from "@/infrastructure/ai/prompts/chronicle-guide";
import {
  MATERIALS_BUDGET_CHARS,
  loadYearMaterials,
  materialsForModel,
} from "./materials";

/**
 * What the planner and the writer start every call with: the guide (chapters,
 * style, rules), all materials of the year and what is known about the
 * municipality – the same text for every call, so it is cached.
 */

export interface WritingContextDeps {
  chronicleEntryRepository: Pick<
    ChronicleEntryRepository,
    "findById" | "update"
  >;
  knowledgeItemRepository: Pick<KnowledgeItemRepository, "findByMunicipality">;
  municipalityRepository: Pick<MunicipalityRepository, "findById">;
  /** Size of the materials text; tests make it small. */
  budgetChars?: number;
}

export interface WritingContext {
  entry: ChronicleEntry;
  municipality: Municipality;
  /** The municipality's writing model. */
  modelId: string;
  prefix: WritingPrefix;
  /** What was shortened to fit, or null. */
  materialsNote: string | null;
}

export async function loadWritingContext(
  deps: WritingContextDeps,
  entryId: string,
  municipalityId: string,
): Promise<WritingContext> {
  const entry = await deps.chronicleEntryRepository.findById(entryId);
  if (!entry || entry.municipalityId !== municipalityId) {
    throw new NotFoundError("ChronicleEntry", entryId);
  }
  const municipality =
    await deps.municipalityRepository.findById(municipalityId);
  if (!municipality) throw new NotFoundError("Municipality", municipalityId);

  const materials = materialsForModel(
    await loadYearMaterials(deps, municipalityId, entry.year),
    deps.budgetChars ?? MATERIALS_BUDGET_CHARS,
  );
  return {
    entry,
    municipality,
    modelId: resolveWritingModelId(municipality.aiModelId),
    prefix: {
      guide: buildChronicleGuide({
        municipalityName: municipality.name,
        year: entry.year,
        styleText: municipality.chronicleStyleText,
      }),
      materials: materials.note
        ? `${materials.text}\n\n${materials.note}`
        : materials.text,
      municipalityContext: municipality.context?.summary ?? null,
    },
    materialsNote: materials.note,
  };
}

/** Headings of a text, e.g. ["# Úvod", "## Volby"]. */
export function outlineOf(markdown: string): string[] {
  return listSections(markdown).map(
    (s) => `${"#".repeat(s.level)} ${s.heading}`,
  );
}
