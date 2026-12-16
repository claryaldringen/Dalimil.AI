import type { ChronicleEntry, Municipality } from "@/domain/entities";
import type {
  ChronicleEntryRepository,
  KnowledgeItemRepository,
  MunicipalityRepository,
} from "@/domain/repositories";
import type { WritingPrefix } from "@/domain/services/ai-service";
import { NotFoundError } from "@/domain/errors";
import type { ActivityItem } from "@/lib/activity";
import { resolveWritingModelId } from "@/lib/ai-models";
import { listSections } from "@/lib/markdown-sections";
import { buildChronicleGuide } from "@/infrastructure/ai/prompts/chronicle-guide";
import {
  formatPublicData,
  loadPublicData,
  type LoadPublicDataDeps,
  type PublicData,
} from "../public-data/load-public-data";
import {
  MATERIALS_BUDGET_CHARS,
  loadYearMaterials,
  loadYearWebsite,
  materialsForModel,
  type MaterialsForModel,
} from "./materials";

/**
 * What the planner, the writer and the second reader start every call with:
 * the guide (chapters, style, rules), what the user gave for the year, the
 * municipality's website, what is known about the municipality and the
 * year's public data – the same text for every call, so it is cached
 * (docs/plans/2026-12-10-public-data-at-write-time-design.md).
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
  /** Labels of the public sources that could not be downloaded. */
  failedSources: string[];
}

/** The chronicle and its municipality; NotFoundError for another's chronicle. */
async function findChronicle(
  deps: Pick<
    WritingContextDeps,
    "chronicleEntryRepository" | "municipalityRepository"
  >,
  entryId: string,
  municipalityId: string,
): Promise<{ entry: ChronicleEntry; municipality: Municipality }> {
  const entry = await deps.chronicleEntryRepository.findById(entryId);
  if (!entry || entry.municipalityId !== municipalityId) {
    throw new NotFoundError("ChronicleEntry", entryId);
  }
  const municipality =
    await deps.municipalityRepository.findById(municipalityId);
  if (!municipality) throw new NotFoundError("Municipality", municipalityId);
  return { entry, municipality };
}

/**
 * Downloads the chronicle year's public data for the writing context. Only
 * the caller's abort rejects; a source that fails is in `failed`. `report`
 * shows each source as it is read.
 */
export async function loadChroniclePublicData(
  deps: Pick<
    WritingContextDeps,
    "chronicleEntryRepository" | "municipalityRepository"
  > &
    LoadPublicDataDeps,
  input: {
    entryId: string;
    municipalityId: string;
    abortSignal?: AbortSignal;
    report?: (item: ActivityItem) => void;
  },
): Promise<PublicData> {
  const { entry, municipality } = await findChronicle(
    deps,
    input.entryId,
    input.municipalityId,
  );
  return loadPublicData(deps, {
    municipality,
    year: entry.year,
    abortSignal: input.abortSignal,
    report: input.report,
  });
}

function withNote(m: MaterialsForModel): string {
  return m.note ? `${m.text}\n\n${m.note}` : m.text;
}

/**
 * The prefix with the public data already downloaded (loadChroniclePublicData).
 * The chronicle is read only now, so a long download leaves no stale text.
 */
export async function loadWritingContext(
  deps: WritingContextDeps,
  entryId: string,
  municipalityId: string,
  publicData: PublicData,
): Promise<WritingContext> {
  const { entry, municipality } = await findChronicle(
    deps,
    entryId,
    municipalityId,
  );

  // The website fits into a third (80 000 of 240 000) or into whatever the
  // user's materials leave when that is more – with nothing from the user it
  // gets the whole budget. What the user gave gets everything the website
  // leaves, all of it without a website, and never less than two thirds,
  // even when the website's shortest items overflow its share. The notes
  // come on top.
  const budget = deps.budgetChars ?? MATERIALS_BUDGET_CHARS;
  const [materialItems, websiteItems] = await Promise.all([
    loadYearMaterials(deps, municipalityId, entry.year),
    loadYearWebsite(deps, municipalityId, entry.year),
  ]);
  const materialsWhole = materialsForModel(
    materialItems,
    Number.POSITIVE_INFINITY,
  ).text.length;
  const websiteCap = Math.max(Math.round(budget / 3), budget - materialsWhole);
  const website = materialsForModel(
    websiteItems,
    websiteCap,
    "website extracts",
  );
  const websiteText = websiteItems.length > 0 ? withNote(website) : "";
  const materials = materialsForModel(
    materialItems,
    budget - Math.min(websiteText.length, websiteCap),
  );
  const notes = [materials.note, website.note].filter((n) => n !== null);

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
      materials: withNote(materials),
      website: websiteText,
      municipalityContext: municipality.context?.summary ?? null,
      publicData: formatPublicData(publicData),
    },
    materialsNote: notes.length > 0 ? notes.join("\n") : null,
    failedSources: publicData.failed.map((f) => f.label),
  };
}

/** Headings of a text, e.g. ["# Úvod", "## Volby"]. */
export function outlineOf(markdown: string): string[] {
  return listSections(markdown).map(
    (s) => `${"#".repeat(s.level)} ${s.heading}`,
  );
}
