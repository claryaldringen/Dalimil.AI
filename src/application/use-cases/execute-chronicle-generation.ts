/**
 * Chronicle generation orchestration use case.
 *
 * Extracted from the API route to respect Clean Architecture boundaries.
 * Emits progress events via callback for SSE streaming.
 */

import { getModelConcurrency } from "@/lib/env";
import { mapConcurrent } from "@/lib/concurrent";
import { groupByMonth } from "@/lib/group-by-month";
import { mergeSections } from "@/lib/markdown-sections";
import { generateText } from "ai";
import { registry } from "@/infrastructure/ai/provider-registry";
import { getModelProfile } from "@/infrastructure/ai/model-profiles";
import { prepareChronicleGeneration } from "./prepare-chronicle-generation";
import { fetchWikipediaEvents } from "./fetch-wikipedia-events";
import {
  resolveSections,
  mapItemsToSections,
  buildSectionPlaceholder,
  buildSectionDraftPrompt,
  buildMonthEventsPrompt,
  parseEventsJson,
  buildYearEventsPrompt,
  parseYearEventsResponse,
  formatMonthListMarkdown,
  formatElectionsMarkdown,
  buildElectionsGeneralPrompt,
  buildFilteringPrompt,
  parseFilteringResponse,
  buildClassificationPrompt,
  parseClassificationResponse,
  buildCleaningPrompt,
  parseCleaningResponse,
  buildValidationPrompt,
  parseValidationResponse,
  computeItemsHash,
} from "@/infrastructure/ai/prompts/chronicle-draft";
import type {
  ElectionsData,
  CuratorItem,
} from "@/infrastructure/ai/prompts/chronicle-draft";
import type {
  CuratedData,
  CuratedSection,
} from "@/domain/entities/chronicle-preparation";
import type { ChronicleEntryRepository } from "@/domain/repositories/chronicle-entry-repository";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { AiGenerationRepository } from "@/domain/repositories/ai-generation-repository";
import type { ChroniclePreparationRepository } from "@/domain/repositories/chronicle-preparation-repository";
import type { MunicipalitySourceRepository } from "@/domain/repositories/municipality-source-repository";
import type { UserRepository } from "@/domain/repositories/user-repository";
import type { AiService } from "@/domain/services/ai-service";
import type { ChmuService } from "@/domain/services/chmu-service";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/** SSE progress events emitted during generation. */
export type ProgressEvent =
  | { entryId: string }
  | { totalSteps: number }
  | { curatingSection: string }
  | { sectionStart: string; itemCount: number }
  | { text: string }
  | { warnings: { section: string; warning: string }[] }
  | {
      attemptGraded: {
        section: string;
        attempt: number;
        totalAttempts: number;
        grade: number;
        issues: string[];
      };
    }
  | { cacheDebug: Record<string, unknown> }
  | { prompt: string; agent: string; timestamp: string }
  | { done: true }
  | { error: string };

export interface ExecuteGenerationDeps {
  chronicleEntryRepository: ChronicleEntryRepository;
  knowledgeItemRepository: KnowledgeItemRepository;
  municipalityRepository: MunicipalityRepository;
  aiGenerationRepository: AiGenerationRepository;
  chroniclePreparationRepository: ChroniclePreparationRepository;
  municipalitySourceRepository: MunicipalitySourceRepository;
  userRepository: UserRepository;
  aiService: AiService;
  chmuService: ChmuService;
}

export interface ExecuteGenerationInput {
  municipalityId: string;
  userId: string;
  year: number;
  period?: string;
  preparationId?: string;
  knowledgeItemIds?: string[];
  chronicleEntryId?: string;
  sectionIds?: string[];
  instructions?: string;
}

// ---------------------------------------------------------------------------
// Main orchestration
// ---------------------------------------------------------------------------

export async function executeChronicleGeneration(
  deps: ExecuteGenerationDeps,
  input: ExecuteGenerationInput,
  emit: (event: ProgressEvent) => void,
  abortSignal: AbortSignal,
): Promise<void> {
  const { municipalityId, userId } = input;

  // If preparationId is provided, load preparation and resolve items
  const resolvedInput = { ...input };
  if (resolvedInput.preparationId) {
    const prep = await deps.chroniclePreparationRepository.findById(
      resolvedInput.preparationId,
    );
    if (!prep || prep.municipalityId !== municipalityId) {
      throw new Error("Preparation not found");
    }

    await deps.chroniclePreparationRepository.update(prep.id, {
      status: "generating",
    });

    const allItems =
      await deps.knowledgeItemRepository.findByMunicipality(municipalityId);
    const yearItems = allItems.filter((i) => {
      if (!i.date) return true;
      return Math.abs(i.date.getFullYear() - resolvedInput.year) <= 2;
    });
    resolvedInput.knowledgeItemIds = yearItems.map((i) => i.id);
  }

  const prepared = await prepareChronicleGeneration(
    {
      chronicleEntryRepository: deps.chronicleEntryRepository,
      knowledgeItemRepository: deps.knowledgeItemRepository,
      municipalityRepository: deps.municipalityRepository,
    },
    {
      municipalityId,
      userId,
      year: resolvedInput.year,
      period: resolvedInput.period,
      knowledgeItemIds: resolvedInput.knowledgeItemIds ?? [],
      instructions: resolvedInput.instructions,
      chronicleEntryId: resolvedInput.chronicleEntryId,
    },
  );

  const concurrency = getModelConcurrency(prepared.modelId);
  const profile = getModelProfile(prepared.modelId);

  // Allow env override for generation attempts (backwards-compatible)
  if (process.env.CHRONICLE_GENERATION_ATTEMPTS) {
    const envAttempts = parseInt(process.env.CHRONICLE_GENERATION_ATTEMPTS, 10);
    if (envAttempts >= 1 && envAttempts <= 5) {
      profile.generationAttempts = envAttempts;
    }
  }

  // Atomically claim generation slot (prevents TOCTOU race)
  const claimed = await deps.chronicleEntryRepository.claimGenerating(
    prepared.entryId,
  );
  if (!claimed) {
    throw new Error("Generování již probíhá pro tento záznam");
  }

  // Skip auto-fetch when preparation already curated knowledge items
  const skipAutoFetch = !!resolvedInput.preparationId;

  if (!skipAutoFetch) {
    await autoFetchExternalData(deps, prepared, resolvedInput, municipalityId);
  }

  // Resolve sections and optionally filter by requested IDs
  const allSections = resolveSections(prepared.aiInput.styleReference);
  const sections = resolvedInput.sectionIds?.length
    ? allSections.filter((s) => resolvedInput.sectionIds!.includes(s.id))
    : allSections;
  const sectionItemsMap = mapItemsToSections(
    prepared.aiInput.knowledgeItems,
    allSections,
  );

  // Check that requested sections have data
  const missingSections: string[] = [];
  for (const section of sections) {
    const items = sectionItemsMap.get(section.id) ?? [];
    if (items.length === 0 && section.id !== "ruzne") {
      missingSections.push(section.name);
    }
  }

  if (
    missingSections.length > 0 &&
    missingSections.length === sections.length
  ) {
    throw new Error(
      `Pro žádnou z vybraných sekcí nejsou k dispozici podkladové materiály (${missingSections.join(", ")}). Nahrajte dokumenty nebo přidejte znalostní položky a zkuste to znovu.`,
    );
  }

  // Warn about Úvod specifically
  const uvodSection = sections.find((s) => s.id === "uvod");
  if (uvodSection) {
    const allUvodItems = [
      ...(sectionItemsMap.get("uvod") ?? []),
      ...(uvodSection.children ?? []).flatMap(
        (ch) => sectionItemsMap.get(ch.id) ?? [],
      ),
    ];
    const hasWorldOrNational = allUvodItems.some(
      (item) => item.category === "world" || item.category === "national",
    );
    if (!hasWorldOrNational) {
      throw new Error(
        "Pro sekci Úvod chybí přehled světových a republikových událostí. Nepodařilo se stáhnout data z Wikipedie. Zkontrolujte připojení k internetu a zkuste to znovu.",
      );
    }
  }

  // Expand sections into generation units
  const selectedIdSet = new Set(resolvedInput.sectionIds ?? []);
  const hasIdFilter = (resolvedInput.sectionIds?.length ?? 0) > 0;

  interface GenerationUnit {
    section: (typeof sections)[number];
    parentId?: string;
  }

  const generationUnits: GenerationUnit[] = [];
  for (const section of sections) {
    if (section.children?.length) {
      const selectedChildren = hasIdFilter
        ? section.children.filter((c) => selectedIdSet.has(c.id))
        : section.children;
      if (selectedChildren.length > 0) {
        for (const child of selectedChildren) {
          generationUnits.push({ section: child, parentId: section.id });
        }
      } else {
        generationUnits.push({ section });
      }
    } else {
      generationUnits.push({ section });
    }
  }

  // Count expected steps for progress
  const GENERATION_ATTEMPTS = profile.generationAttempts;
  const countExpectedSteps = (): number => {
    let steps = 0;
    for (const unit of generationUnits) {
      const section = unit.section;
      if (section.renderAs === "elections") {
        steps += 1;
      } else if (
        section.groupBy === "month" &&
        section.renderAs === "month-list"
      ) {
        if (profile.monthListStrategy === "per-year") {
          steps += 1;
        } else {
          const items =
            sectionItemsMap.get(section.id) ??
            sectionItemsMap.get(unit.parentId ?? section.id) ??
            [];
          const months = new Set<number>();
          for (const item of items) {
            months.add(item.date ? new Date(item.date).getMonth() : 0);
          }
          steps += Math.max(months.size, 1);
        }
      } else if (section.groupBy === "month") {
        if (profile.monthGroupedStrategy === "full-section") {
          steps += 1;
        } else {
          const items =
            sectionItemsMap.get(section.id) ??
            sectionItemsMap.get(unit.parentId ?? section.id) ??
            [];
          const months = new Set<number>();
          for (const item of items) {
            months.add(item.date ? new Date(item.date).getMonth() : 0);
          }
          steps += Math.max(months.size, 1);
        }
      } else {
        steps += GENERATION_ATTEMPTS * 2;
      }
    }
    return steps;
  };

  // Hoist variables needed in catch (abort handler)
  let preparation: Awaited<
    ReturnType<typeof deps.chroniclePreparationRepository.findById>
  > = null;
  let curatedData: CuratedData | null = null;
  let itemsHash = "";
  const curatedSections: CuratedSection[] = [];

  try {
    const checkAborted = () => {
      if (abortSignal.aborted) {
        throw new DOMException("Client disconnected", "AbortError");
      }
    };

    emit({ entryId: prepared.entryId });

    let fullContent = "";
    let totalTokens = 0;
    const startTime = Date.now();
    const isDev = process.env.NODE_ENV === "development";

    // --- AI Curator Phase ---
    const allDbItems =
      await deps.knowledgeItemRepository.findByMunicipality(municipalityId);
    const yearDbItems = allDbItems.filter((i) => {
      if (!i.date) return true;
      return Math.abs(i.date.getFullYear() - resolvedInput.year) <= 2;
    });
    itemsHash = computeItemsHash(yearDbItems);
    const itemById = new Map(yearDbItems.map((i) => [i.id, i]));

    // Check cache
    const preparationId = resolvedInput.preparationId;
    preparation = preparationId
      ? await deps.chroniclePreparationRepository.findById(preparationId)
      : null;

    // Collect sections + children to curate
    const requestedIdSet = resolvedInput.sectionIds
      ? new Set(resolvedInput.sectionIds)
      : null;
    const sectionsToCurate: {
      id: string;
      name: string;
      description: string;
    }[] = [];
    for (const section of sections) {
      if (!requestedIdSet || requestedIdSet.has(section.id)) {
        sectionsToCurate.push(section);
      }
      if (section.children?.length) {
        for (const child of section.children) {
          if (!requestedIdSet || requestedIdSet.has(child.id)) {
            sectionsToCurate.push(child);
          }
        }
      }
    }

    // Determine if curator will run (cache miss)
    let cacheHit = preparation?.curatedData?.itemsHash === itemsHash;
    const cacheDebug1 = {
      preparationId: preparation?.id ?? null,
      currentHash: itemsHash,
      cachedHash: preparation?.curatedData?.itemsHash ?? null,
      hasCuratedData: !!preparation?.curatedData,
      itemCount: yearDbItems.length,
      cacheHit,
    };
    console.log("[generate] Cache check:", cacheDebug1);
    if (isDev) {
      emit({ cacheDebug: { step: "primary", ...cacheDebug1 } });
    }
    if (!cacheHit) {
      const prevPrep =
        await deps.chroniclePreparationRepository.findLatestWithCuratedData(
          municipalityId,
          resolvedInput.year,
        );
      const cacheDebug2 = {
        prevPrepId: prevPrep?.id ?? null,
        prevHash: prevPrep?.curatedData?.itemsHash ?? null,
        queryYear: resolvedInput.year,
        match: prevPrep?.curatedData?.itemsHash === itemsHash,
      };
      console.log("[generate] Fallback cache check:", cacheDebug2);
      if (isDev) {
        emit({ cacheDebug: { step: "fallback", ...cacheDebug2 } });
      }
      if (prevPrep?.curatedData?.itemsHash === itemsHash) {
        cacheHit = true;
        if (preparation) {
          await deps.chroniclePreparationRepository.update(preparation.id, {
            curatedData: prevPrep.curatedData,
          });
          preparation.curatedData = prevPrep.curatedData;
        }
      }
    }
    const itemsForCurator: CuratorItem[] = yearDbItems.map((i) => ({
      id: i.id,
      title: i.title,
      content: i.content,
      type: i.type,
      category: i.category,
      tags: i.tags,
      date: i.date,
    }));
    const batchCount =
      profile.curatorStrategy === "classify-all"
        ? 1
        : Math.ceil(itemsForCurator.length / profile.curatorBatchSize);
    const curatorItemById = new Map(itemsForCurator.map((i) => [i.id, i]));
    const curatorStepCount = cacheHit
      ? 0
      : profile.curatorStrategy === "classify-all"
        ? 1 + sectionsToCurate.length
        : sectionsToCurate.length * (batchCount + 1);

    const totalSteps = countExpectedSteps() + curatorStepCount;
    emit({ totalSteps });

    if (cacheHit) {
      curatedData = preparation!.curatedData;
    } else if (profile.curatorStrategy === "classify-all") {
      // --- Classify-all: single classification call + parallel cleaning ---
      checkAborted();
      emit({
        curatingSection: `Klasifikuji ${itemsForCurator.length} položek do ${sectionsToCurate.length} sekcí`,
      });

      const classifyPrompt = buildClassificationPrompt(
        itemsForCurator,
        sectionsToCurate.map((s) => ({
          id: s.id,
          name: s.name,
          description: s.description,
        })),
        resolvedInput.year,
      );
      if (isDev) {
        emit({
          prompt: classifyPrompt,
          agent: "Kurátor/Klasifikace (všechny sekce)",
          timestamp: new Date().toISOString(),
        });
      }
      const classifyResult = await generateText({
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        model: registry.languageModel(prepared.modelId as any),
        prompt: classifyPrompt,
        maxOutputTokens: profile.maxOutputTokens.curatorClassification,
        abortSignal,
      });
      totalTokens += classifyResult.usage?.totalTokens ?? 0;

      const validSectionIds = new Set(sectionsToCurate.map((s) => s.id));
      const classifications = parseClassificationResponse(
        classifyResult.text,
        validSectionIds,
      );

      const itemsBySectionId = new Map<string, CuratorItem[]>();
      for (const { itemId, sectionId } of classifications) {
        const item = curatorItemById.get(itemId);
        if (!item) continue;
        if (!itemsBySectionId.has(sectionId))
          itemsBySectionId.set(sectionId, []);
        itemsBySectionId.get(sectionId)!.push(item);
      }

      const newCuratedSections = await mapConcurrent(
        sectionsToCurate,
        async (sec) => {
          checkAborted();
          const assignedItems = itemsBySectionId.get(sec.id) ?? [];
          emit({
            curatingSection: `Čistím data pro sekci „${sec.name}" (${assignedItems.length} položek)`,
          });

          if (assignedItems.length === 0) {
            return {
              sectionId: sec.id,
              selectedItems: [],
              missingDataWarnings: [],
            } as CuratedSection;
          }

          const cleanPrompt = buildCleaningPrompt(
            sec.name,
            sec.description,
            assignedItems,
            resolvedInput.year,
          );
          if (isDev) {
            emit({
              prompt: cleanPrompt,
              agent: `Kurátor/Čištění (${sec.name})`,
              timestamp: new Date().toISOString(),
            });
          }
          const cleanResult = await generateText({
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            model: registry.languageModel(prepared.modelId as any),
            prompt: cleanPrompt,
            maxOutputTokens: profile.maxOutputTokens.curatorCleaning,
            abortSignal,
          });
          totalTokens += cleanResult.usage?.totalTokens ?? 0;
          return parseCleaningResponse(cleanResult.text, sec.id);
        },
        concurrency,
      );

      curatedSections.push(...newCuratedSections);
    } else {
      // --- Per-section filtering with batches (conservative profile) ---
      const newCuratedSections = await mapConcurrent(
        sectionsToCurate,
        async (sec) => {
          checkAborted();
          const matchedIds = new Set<string>();

          for (
            let i = 0;
            i < itemsForCurator.length;
            i += profile.curatorBatchSize
          ) {
            checkAborted();
            const batch = itemsForCurator.slice(
              i,
              i + profile.curatorBatchSize,
            );
            const batchNum = Math.floor(i / profile.curatorBatchSize) + 1;
            emit({
              curatingSection: `Hledám data pro sekci „${sec.name}" (dávka ${batchNum}/${batchCount})`,
            });

            const prompt = buildFilteringPrompt(
              sec.name,
              sec.description,
              batch,
              resolvedInput.year,
            );
            if (isDev) {
              emit({
                prompt,
                agent: `Kurátor/Filtrování (${sec.name}, dávka ${batchNum}/${batchCount})`,
                timestamp: new Date().toISOString(),
              });
            }
            const result = await generateText({
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              model: registry.languageModel(prepared.modelId as any),
              prompt,
              maxOutputTokens: profile.maxOutputTokens.curatorFiltering,
              abortSignal,
            });
            totalTokens += result.usage?.totalTokens ?? 0;
            for (const id of parseFilteringResponse(result.text)) {
              matchedIds.add(id);
            }
          }

          const assignedItems = [...matchedIds]
            .map((id) => curatorItemById.get(id))
            .filter((item): item is CuratorItem => item !== undefined);

          checkAborted();
          emit({
            curatingSection: `Čistím data pro sekci „${sec.name}" (${assignedItems.length} položek)`,
          });

          if (assignedItems.length === 0) {
            return {
              sectionId: sec.id,
              selectedItems: [],
              missingDataWarnings: [],
            } as CuratedSection;
          }

          const cleanPrompt = buildCleaningPrompt(
            sec.name,
            sec.description,
            assignedItems,
            resolvedInput.year,
          );
          if (isDev) {
            emit({
              prompt: cleanPrompt,
              agent: `Kurátor/Čištění (${sec.name})`,
              timestamp: new Date().toISOString(),
            });
          }
          const cleanResult = await generateText({
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            model: registry.languageModel(prepared.modelId as any),
            prompt: cleanPrompt,
            maxOutputTokens: profile.maxOutputTokens.curatorCleaning,
            abortSignal,
          });
          totalTokens += cleanResult.usage?.totalTokens ?? 0;
          return parseCleaningResponse(cleanResult.text, sec.id);
        },
        concurrency,
      );

      curatedSections.push(...newCuratedSections);
    }

    // Common: assemble curatedData and save cache
    if (!cacheHit) {
      curatedData = {
        sections: curatedSections,
        curatedAt: new Date().toISOString(),
        itemsHash,
      };

      if (preparation) {
        await deps.chroniclePreparationRepository.update(preparation.id, {
          curatedData,
        });
        console.log(
          "[generate] Cache SAVED to preparation:",
          preparation.id,
          "hash:",
          itemsHash,
        );
        if (isDev) {
          emit({
            cacheDebug: {
              step: "saved",
              preparationId: preparation.id,
              hash: itemsHash,
              sectionsCount: curatedSections.length,
            },
          });
        }
      } else {
        console.log("[generate] Cache NOT saved — no preparation object");
        if (isDev)
          emit({
            cacheDebug: { step: "save-skipped", reason: "no preparation" },
          });
      }
    }

    // Send warnings to client
    if (!curatedData) {
      throw new Error("Curated data not available after curator phase");
    }
    const allWarnings = curatedData.sections.flatMap((cs) => {
      const sec =
        sections.find((s) => s.id === cs.sectionId) ??
        sections
          .flatMap((s) => s.children ?? [])
          .find((c) => c.id === cs.sectionId);
      return cs.missingDataWarnings.map((w) => ({
        section: sec?.name ?? cs.sectionId,
        warning: w,
      }));
    });
    if (allWarnings.length > 0) {
      emit({ warnings: allWarnings });
    }

    // Build curated item lookup
    const curatedMap = new Map<string, CuratedSection>();
    for (const cs of curatedData!.sections) {
      curatedMap.set(cs.sectionId, cs);
    }

    // Helper: generate one section via AI and return the content
    const generateSection = async (
      sectionInput: Parameters<typeof buildSectionDraftPrompt>[0],
      label: string,
    ): Promise<string> => {
      const prompt = buildSectionDraftPrompt(sectionInput);
      if (isDev) {
        emit({
          prompt,
          agent: `Pisatel (${label})`,
          timestamp: new Date().toISOString(),
        });
      }

      const { textStream, finalResult } = deps.aiService.streamSectionDraft(
        prepared.modelId,
        sectionInput,
      );

      let sectionContent = "";
      for await (const chunk of textStream) {
        emit({ text: chunk });
        sectionContent += chunk;
      }

      const result = await finalResult;
      totalTokens += result.tokensUsed;
      return sectionContent;
    };

    // Helper: validate generated section against source data (Agent 4)
    const validateSection = async (
      sectionName: string,
      generatedText: string,
      sourceItems: {
        title: string;
        content: string | null;
        date: Date | string | null;
      }[],
    ) => {
      emit({
        curatingSection: `Ověřuji text sekce „${sectionName}"`,
      });
      const prompt = buildValidationPrompt(
        sectionName,
        generatedText,
        sourceItems,
      );
      if (isDev) {
        emit({
          prompt,
          agent: `Validátor (${sectionName})`,
          timestamp: new Date().toISOString(),
        });
      }
      const result = await generateText({
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        model: registry.languageModel(prepared.modelId as any),
        prompt,
        maxOutputTokens: profile.maxOutputTokens.validation,
        abortSignal,
      });
      totalTokens += result.usage?.totalTokens ?? 0;
      return parseValidationResponse(result.text);
    };

    const MONTH_NAMES = [
      "leden",
      "únor",
      "březen",
      "duben",
      "květen",
      "červen",
      "červenec",
      "srpen",
      "září",
      "říjen",
      "listopad",
      "prosinec",
    ];

    // --- Parallel generation loop ---
    const sectionResults = await mapConcurrent(
      generationUnits,
      async (unit, index) => {
        checkAborted();
        const { section } = unit;

        // Get items for this section
        const curatedSection = curatedMap.get(section.id);
        const curatedItems = curatedSection?.selectedItems ?? [];
        const fallbackItems = (() => {
          const own = sectionItemsMap.get(section.id) ?? [];
          return own.length > 0
            ? own
            : (sectionItemsMap.get(unit.parentId ?? section.id) ?? []);
        })();

        const sectionItems =
          curatedItems.length > 0
            ? curatedItems.map((ci) => {
                const original = itemById.get(ci.itemId);
                return {
                  title: original?.title ?? ci.relevanceNote,
                  content: ci.cleanedContent,
                  type: original?.type ?? ("fact" as const),
                  date: original?.date ?? null,
                  category: original?.category ?? null,
                  tags: original?.tags ?? [],
                  metadata: original?.metadata ?? null,
                };
              })
            : fallbackItems;

        // No data — placeholder
        if (sectionItems.length === 0) {
          const placeholder = buildSectionPlaceholder(
            section.name,
            prepared.aiInput.year,
          );
          emit({ text: placeholder });
          return { index, content: placeholder };
        }

        // Dispatch based on renderAs + groupBy
        let content: string;

        if (section.renderAs === "elections") {
          // Elections: structured data + AI general text
          emit({
            sectionStart: `Generuji text: ${section.name}`,
            itemCount: sectionItems.length,
          });

          const wikiMentions = sectionItems.filter(
            (i) => i.type !== "statistic",
          );
          const csuResults = sectionItems.filter(
            (i) => i.type === "statistic" && i.category === "volby",
          );

          const generalPrompt = buildElectionsGeneralPrompt(
            prepared.aiInput.municipalityName,
            prepared.aiInput.year,
            wikiMentions.map((i) => i.title),
            csuResults.map((i) => i.title),
          );
          if (isDev) {
            emit({
              prompt: generalPrompt,
              agent: `Volby (${section.name})`,
              timestamp: new Date().toISOString(),
            });
          }
          const generalResult = await generateText({
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            model: registry.languageModel(prepared.modelId as any),
            prompt: generalPrompt,
            maxOutputTokens: profile.maxOutputTokens.electionsGeneral,
            abortSignal,
          });
          totalTokens += generalResult.usage?.totalTokens ?? 0;

          type TopParty = {
            name: string;
            votes: number;
            percentage: number;
          };
          const electionsData: ElectionsData = {
            general: generalResult.text.trim(),
            elections: csuResults.map((item) => {
              const meta = (item as Record<string, unknown>).metadata as
                | Record<string, unknown>
                | undefined;
              const topParties = Array.isArray(meta?.topParties)
                ? (meta.topParties as TopParty[])
                : null;
              return {
                title: item.title,
                participation: meta
                  ? `Volební účast byla ${meta.validVotes ?? "?"} osob tj. ${meta.turnoutPercent ?? "?"}% oprávněných voličů.`
                  : null,
                results: topParties,
              };
            }),
          };
          content = formatElectionsMarkdown(section.name, electionsData);
          emit({ text: "\n\n" + content });
        } else if (
          section.groupBy === "month" &&
          section.renderAs === "month-list"
        ) {
          // Month-list: JSON events
          const byMonth = groupByMonth(sectionItems);

          if (profile.monthListStrategy === "per-year") {
            emit({
              sectionStart: `Generuji text: ${section.name} (celý rok)`,
              itemCount: sectionItems.length,
            });
            const itemsByMonth = byMonth.map(([monthIndex, monthItems]) => ({
              monthIndex,
              monthName: MONTH_NAMES[monthIndex],
              items: monthItems.map((i) => ({
                title: i.title,
                date: i.date,
              })),
            }));
            const prompt = buildYearEventsPrompt(
              prepared.aiInput.year,
              section.name,
              itemsByMonth,
            );
            if (isDev) {
              emit({
                prompt,
                agent: `Události (${section.name}, celý rok)`,
                timestamp: new Date().toISOString(),
              });
            }
            const result = await generateText({
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              model: registry.languageModel(prepared.modelId as any),
              prompt,
              maxOutputTokens: profile.maxOutputTokens.monthEventsYear,
              abortSignal,
            });
            totalTokens += result.usage?.totalTokens ?? 0;
            const yearEvents = parseYearEventsResponse(result.text);
            if (yearEvents.length === 0 && sectionItems.length > 0) {
              emit({
                warnings: [
                  {
                    section: section.name,
                    warning:
                      "Nepodařilo se zpracovat odpověď AI pro roční přehled událostí. Sekce může být neúplná.",
                  },
                ],
              });
            }
            const monthResults = yearEvents.map((entry) => ({
              monthIndex: entry.month,
              events: entry.events,
            }));
            content = formatMonthListMarkdown(section.name, monthResults);
          } else {
            const monthResults = await mapConcurrent(
              byMonth,
              async ([monthIndex, monthItems]) => {
                const monthName = MONTH_NAMES[monthIndex];
                emit({
                  sectionStart: `Generuji text: ${section.name}, ${monthName}`,
                  itemCount: monthItems.length,
                });
                const prompt = buildMonthEventsPrompt(
                  prepared.aiInput.year,
                  monthName,
                  section.name,
                  monthItems.map((i) => ({
                    title: i.title,
                    date: i.date,
                  })),
                );
                if (isDev) {
                  emit({
                    prompt,
                    agent: `Události (${section.name}, ${monthName})`,
                    timestamp: new Date().toISOString(),
                  });
                }
                const result = await generateText({
                  // eslint-disable-next-line @typescript-eslint/no-explicit-any
                  model: registry.languageModel(prepared.modelId as any),
                  prompt,
                  maxOutputTokens: profile.maxOutputTokens.monthEvents,
                  abortSignal,
                });
                totalTokens += result.usage?.totalTokens ?? 0;
                return {
                  monthIndex,
                  events: parseEventsJson(result.text),
                };
              },
              concurrency,
            );
            content = formatMonthListMarkdown(section.name, monthResults);
          }
          emit({ text: "\n\n" + content });
        } else if (section.groupBy === "month") {
          // Month-grouped prose

          if (profile.monthGroupedStrategy === "full-section") {
            emit({
              sectionStart: `Generuji text: ${section.name} (celý rok)`,
              itemCount: sectionItems.length,
            });
            const itemsForPrompt = sectionItems.map((item) => ({
              title: item.title,
              content: item.content,
              type: item.type,
              date: item.date,
              category: item.category,
            }));
            content = await generateSection(
              {
                municipalityName: prepared.aiInput.municipalityName,
                year: prepared.aiInput.year,
                period: prepared.aiInput.period,
                sectionName: section.name,
                sectionDescription: section.description,
                items: itemsForPrompt,
                municipalityContext: section.includeContext
                  ? prepared.municipalityContext
                  : null,
                styleReference: prepared.aiInput.styleReference,
                instructions: prepared.aiInput.instructions,
                sectionExemplars: section.exemplars,
                sectionTypicalPhrases: section.typicalPhrases,
                sectionLengthGuidance: section.lengthGuidance,
                organizeByMonths: true,
              },
              section.name,
            );
          } else {
            const byMonth = groupByMonth(sectionItems);
            const monthParts: string[] = [];
            for (const [monthIndex, monthItems] of byMonth) {
              const monthName = MONTH_NAMES[monthIndex];
              emit({
                sectionStart: `Generuji text: ${section.name}, ${monthName}`,
                itemCount: monthItems.length,
              });
              const itemsForPrompt = monthItems.map((item) => ({
                title: item.title,
                content: item.content,
                type: item.type,
                date: item.date,
                category: item.category,
              }));
              const monthContent = await generateSection(
                {
                  municipalityName: prepared.aiInput.municipalityName,
                  year: prepared.aiInput.year,
                  period: prepared.aiInput.period,
                  sectionName: `${section.name} — ${monthName}`,
                  sectionDescription: section.description,
                  items: itemsForPrompt,
                  municipalityContext: section.includeContext
                    ? prepared.municipalityContext
                    : null,
                  styleReference: prepared.aiInput.styleReference,
                  instructions: prepared.aiInput.instructions,
                  sectionExemplars: section.exemplars,
                  sectionTypicalPhrases: section.typicalPhrases,
                  sectionLengthGuidance: section.lengthGuidance,
                },
                `${section.name} — ${monthName}`,
              );
              monthParts.push(monthContent);
            }
            content = monthParts.join("\n\n");
          }
        } else {
          // Default: prose section with multi-attempt validation
          const itemsForPrompt = sectionItems.map((item) => ({
            title: item.title,
            content: item.content,
            type: item.type,
            date: item.date,
            category: item.category,
          }));

          const sourceItems = sectionItems.map((item) => ({
            title: item.title,
            content: item.content ?? null,
            date: item.date,
          }));

          const attempts: {
            content: string;
            grade: number;
            issues: string[];
          }[] = [];
          let previousIssues: string[] = [];

          for (let attempt = 0; attempt < GENERATION_ATTEMPTS; attempt++) {
            checkAborted();
            const sectionInput =
              attempt === 0
                ? {
                    municipalityName: prepared.aiInput.municipalityName,
                    year: prepared.aiInput.year,
                    period: prepared.aiInput.period,
                    sectionName: section.name,
                    sectionDescription: section.description,
                    items: itemsForPrompt,
                    municipalityContext: section.includeContext
                      ? prepared.municipalityContext
                      : null,
                    styleReference: prepared.aiInput.styleReference,
                    instructions: prepared.aiInput.instructions,
                    sectionExemplars: section.exemplars,
                    sectionTypicalPhrases: section.typicalPhrases,
                    sectionLengthGuidance: section.lengthGuidance,
                  }
                : {
                    municipalityName: prepared.aiInput.municipalityName,
                    year: prepared.aiInput.year,
                    period: prepared.aiInput.period,
                    sectionName: section.name,
                    sectionDescription: section.description,
                    items: itemsForPrompt,
                    municipalityContext: section.includeContext
                      ? prepared.municipalityContext
                      : null,
                    styleReference: prepared.aiInput.styleReference,
                    instructions: [
                      prepared.aiInput.instructions ?? "",
                      `DŮLEŽITÉ — Předchozí verze textu obsahovala tyto problémy, které MUSÍŠ opravit:`,
                      ...previousIssues.map((issue, i) => `${i + 1}. ${issue}`),
                      `Piš STRIKTNĚ jen na základě poskytnutých dat. ŽÁDNÉ domýšlení ani fabulace.`,
                    ].join("\n"),
                    sectionExemplars: section.exemplars,
                    sectionTypicalPhrases: section.typicalPhrases,
                    sectionLengthGuidance: section.lengthGuidance,
                  };

            const attemptLabel =
              attempt === 0
                ? section.name
                : `${section.name} (pokus ${attempt + 1})`;

            emit({
              sectionStart: `Generuji text: ${attemptLabel}`,
              itemCount: sectionItems.length,
            });

            const attemptContent = await generateSection(
              sectionInput,
              attemptLabel,
            );
            const validation = await validateSection(
              section.name,
              attemptContent,
              sourceItems,
            );

            attempts.push({
              content: attemptContent,
              grade: validation.grade,
              issues: validation.issues,
            });

            emit({
              attemptGraded: {
                section: section.name,
                attempt: attempt + 1,
                totalAttempts: GENERATION_ATTEMPTS,
                grade: validation.grade,
                issues: validation.issues,
              },
            });

            if (validation.grade === 1) break;
            previousIssues = validation.issues;
          }

          const best = attempts.reduce((a, b) => (a.grade <= b.grade ? a : b));
          content = best.content;
        }

        return { index, content };
      },
      concurrency,
    );

    // Assemble fullContent in correct section order
    fullContent = sectionResults
      .sort((a, b) => a.index - b.index)
      .map((r) => r.content)
      .join("\n\n");

    // Save AI generation record (aggregate)
    await deps.aiGenerationRepository.create({
      municipalityId,
      chronicleEntryId: prepared.entryId,
      prompt: `Chronicle draft (${sections.length} sections): ${resolvedInput.year} ${resolvedInput.period ?? ""}`,
      response: fullContent,
      tokensUsed: totalTokens,
      model: prepared.modelId,
      durationMs: Date.now() - startTime,
      createdBy: userId,
    });

    // When only some sections were regenerated, keep the rest of the text.
    const existingContent = prepared.aiInput.existingContent;
    const finalContent =
      resolvedInput.sectionIds?.length && existingContent?.trim()
        ? mergeSections(existingContent, fullContent)
        : fullContent;

    // Update entry with full content and clear generating status
    await deps.chronicleEntryRepository.update(prepared.entryId, {
      content: finalContent,
      generatingStatus: null,
    });

    // Link knowledge items
    await deps.chronicleEntryRepository.linkKnowledgeItems(
      prepared.entryId,
      prepared.knowledgeItemIds,
    );

    // Link entry to preparation if applicable
    if (resolvedInput.preparationId) {
      await deps.chronicleEntryRepository.update(prepared.entryId, {
        preparationId: resolvedInput.preparationId,
      });
      await deps.chroniclePreparationRepository.update(
        resolvedInput.preparationId,
        { status: "completed" },
      );
    }

    emit({ done: true });
  } catch (err) {
    // Client disconnected — clean up silently
    if (err instanceof DOMException && err.name === "AbortError") {
      try {
        await deps.chronicleEntryRepository.update(prepared.entryId, {
          generatingStatus: null,
        });
        if (preparation && curatedSections.length > 0 && !curatedData) {
          const partialData: CuratedData = {
            sections: curatedSections,
            curatedAt: new Date().toISOString(),
            itemsHash: `partial:${itemsHash}`,
          };
          await deps.chroniclePreparationRepository.update(preparation.id, {
            curatedData: partialData,
          });
          console.log(
            "[generate] Partial cache saved on abort:",
            curatedSections.length,
            "sections, hash: partial:",
            itemsHash,
          );
        }
      } catch {
        // Best-effort
      }
      throw err; // Re-throw so route knows client disconnected
    }

    // Mark entry as failed — route handles emitting the error to client
    try {
      await deps.chronicleEntryRepository.update(prepared.entryId, {
        generatingStatus: "failed",
      });
    } catch {
      // Best-effort
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Auto-fetch external data (Wikipedia, elections, weather)
// ---------------------------------------------------------------------------

async function autoFetchExternalData(
  deps: ExecuteGenerationDeps,
  prepared: Awaited<ReturnType<typeof prepareChronicleGeneration>>,
  input: ExecuteGenerationInput,
  municipalityId: string,
): Promise<void> {
  // Auto-fetch Wikipedia yearly events if none exist yet
  const existingItems =
    await deps.knowledgeItemRepository.findByMunicipality(municipalityId);
  const hasWikiYearlyEvents = existingItems.some(
    (item) =>
      item.tags?.includes("wikipedie") &&
      (item.tags.includes("svet") || item.tags.includes("republika")),
  );
  if (!hasWikiYearlyEvents) {
    try {
      const wikiResult = await fetchWikipediaEvents(
        {
          municipalitySourceRepository: deps.municipalitySourceRepository,
          knowledgeItemRepository: deps.knowledgeItemRepository,
          userRepository: deps.userRepository,
          municipalityRepository: deps.municipalityRepository,
        },
        municipalityId,
        input.year,
      );

      if (wikiResult.totalCreated > 0) {
        const freshItems =
          await deps.knowledgeItemRepository.findByMunicipality(municipalityId);
        const wikiItems = freshItems.filter(
          (item) =>
            item.tags?.includes("wikipedie") &&
            (item.tags.includes("svet") || item.tags.includes("republika")),
        );
        for (const item of wikiItems) {
          prepared.aiInput.knowledgeItems.push({
            title: item.title,
            content: item.content,
            type: item.type,
            date: item.date,
            category: item.category,
            tags: item.tags,
            metadata: item.metadata,
          });
          prepared.knowledgeItemIds.push(item.id);
        }

        if (wikiResult.electionsFetched > 0) {
          const existingIds = new Set(prepared.knowledgeItemIds);
          const electionItems = freshItems.filter(
            (item) => item.category === "volby" && !existingIds.has(item.id),
          );
          for (const item of electionItems) {
            prepared.aiInput.knowledgeItems.push({
              title: item.title,
              content: item.content,
              type: item.type,
              date: item.date,
              category: item.category,
              tags: item.tags,
              metadata: item.metadata,
            });
            prepared.knowledgeItemIds.push(item.id);
          }
        }
      }
    } catch (e) {
      console.error("[generate] Auto-fetch Wikipedia events failed:", e);
    }
  }

  // Fallback: if wiki items mention elections but no election data exists, fetch it
  const { ELECTION_MENTION_RE } =
    await import("@/infrastructure/csu-elections/election-types");
  const hasElectionMention = prepared.aiInput.knowledgeItems.some(
    (item) =>
      item.category === "national" &&
      item.content &&
      ELECTION_MENTION_RE.test(item.content),
  );
  const hasElectionData = prepared.aiInput.knowledgeItems.some(
    (item) => item.category === "volby",
  );
  if (hasElectionMention && !hasElectionData) {
    try {
      const { fetchElectionResults } =
        await import("@/application/use-cases/fetch-election-results");
      const electionResult = await fetchElectionResults(
        {
          knowledgeItemRepository: deps.knowledgeItemRepository,
          municipalityRepository: deps.municipalityRepository,
          municipalitySourceRepository: deps.municipalitySourceRepository,
          userRepository: deps.userRepository,
        },
        municipalityId,
        input.year,
      );
      if (electionResult.totalCreated > 0) {
        const existingIds = new Set(prepared.knowledgeItemIds);
        const electionItems =
          await deps.knowledgeItemRepository.findByMunicipality(municipalityId);
        const newElectionItems = electionItems.filter(
          (item) => item.category === "volby" && !existingIds.has(item.id),
        );
        for (const item of newElectionItems) {
          prepared.aiInput.knowledgeItems.push({
            title: item.title,
            content: item.content,
            type: item.type,
            date: item.date,
            category: item.category,
            tags: item.tags,
            metadata: item.metadata,
          });
          prepared.knowledgeItemIds.push(item.id);
        }
      }
    } catch (e) {
      console.error("[generate] Fallback election fetch failed:", e);
    }
  }

  // Auto-fetch ČHMÚ weather data if none exist yet for the target year
  const hasWeatherData = prepared.aiInput.knowledgeItems.some(
    (item) => item.type === "weather",
  );
  if (!hasWeatherData) {
    try {
      const { fetchWeather } =
        await import("@/application/use-cases/fetch-weather");
      const weatherResult = await fetchWeather(
        {
          municipalityRepository: deps.municipalityRepository,
          municipalitySourceRepository: deps.municipalitySourceRepository,
          knowledgeItemRepository: deps.knowledgeItemRepository,
          userRepository: deps.userRepository,
          chmuService: deps.chmuService,
        },
        municipalityId,
        input.year,
      );
      if (weatherResult.created > 0) {
        const existingIds = new Set(prepared.knowledgeItemIds);
        const freshItems =
          await deps.knowledgeItemRepository.findByMunicipality(municipalityId);
        const weatherItems = freshItems.filter(
          (item) => item.type === "weather" && !existingIds.has(item.id),
        );
        for (const item of weatherItems) {
          prepared.aiInput.knowledgeItems.push({
            title: item.title,
            content: item.content,
            type: item.type,
            date: item.date,
            category: item.category,
            tags: item.tags,
            metadata: item.metadata,
          });
          prepared.knowledgeItemIds.push(item.id);
        }
      }
    } catch (e) {
      console.error("[generate] Auto-fetch weather data failed:", e);
    }
  }
}
