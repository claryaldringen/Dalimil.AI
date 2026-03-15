import { NextResponse } from "next/server";
import { env, getModelConcurrency } from "@/lib/env";
import { mapConcurrent } from "@/lib/concurrent";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { generateDraftSchema } from "@/application/validators/chronicle-entry";
import { prepareChronicleGeneration } from "@/application/use-cases/prepare-chronicle-generation";
import { fetchWikipediaEvents } from "@/application/use-cases/fetch-wikipedia-events";
import { generateText } from "ai";
import { registry } from "@/infrastructure/ai/provider-registry";
import {
  resolveSections,
  mapItemsToSections,
  buildSectionPlaceholder,
  buildSectionDraftPrompt,
  buildMonthEventsPrompt,
  parseEventsJson,
  formatUvodMarkdown,
  buildElectionsGeneralPrompt,
  buildFilteringPrompt,
  parseFilteringResponse,
  buildCleaningPrompt,
  parseCleaningResponse,
  buildValidationPrompt,
  parseValidationResponse,
  computeItemsHash,
  CURATOR_BATCH_SIZE,
} from "@/infrastructure/ai/prompts/chronicle-draft";
import type {
  ElectionsData,
  UvodData,
  CuratorItem,
} from "@/infrastructure/ai/prompts/chronicle-draft";
import type {
  CuratedData,
  CuratedSection,
} from "@/domain/entities/chronicle-preparation";

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!session.user.municipalityId) {
    return NextResponse.json(
      { error: "No municipality assigned" },
      { status: 403 },
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Neplatný formát požadavku" },
      { status: 400 },
    );
  }
  const parsed = generateDraftSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0].message },
      { status: 400 },
    );
  }

  const container = getContainer();
  const municipalityId = session.user.municipalityId;

  try {
    // If preparationId is provided, load preparation and resolve items
    if (parsed.data.preparationId) {
      const prep = await container.chroniclePreparationRepository.findById(
        parsed.data.preparationId,
      );
      if (!prep || prep.municipalityId !== municipalityId) {
        return NextResponse.json(
          { error: "Preparation not found" },
          { status: 404 },
        );
      }

      // Mark preparation as generating
      await container.chroniclePreparationRepository.update(prep.id, {
        status: "generating",
      });

      // Load all knowledge items for this municipality, filtered by year
      const allItems =
        await container.knowledgeItemRepository.findByMunicipality(
          municipalityId,
        );
      const yearItems = allItems.filter((i) => {
        if (!i.date) return true;
        return Math.abs(i.date.getFullYear() - parsed.data.year) <= 2;
      });

      // Use all year-relevant items — Agent 1 already curated them
      parsed.data.knowledgeItemIds = yearItems.map((i) => i.id);
    }

    const prepared = await prepareChronicleGeneration(
      {
        chronicleEntryRepository: container.chronicleEntryRepository,
        knowledgeItemRepository: container.knowledgeItemRepository,
        municipalityRepository: container.municipalityRepository,
      },
      {
        municipalityId,
        userId: session.user.id,
        ...parsed.data,
        knowledgeItemIds: parsed.data.knowledgeItemIds ?? [],
      },
    );

    const concurrency = getModelConcurrency(prepared.modelId);

    // Guard against concurrent generation for the same entry
    const existingEntry = await container.chronicleEntryRepository.findById(
      prepared.entryId,
    );
    if (existingEntry?.generatingStatus === "generating") {
      return NextResponse.json(
        { error: "Generování již probíhá pro tento záznam" },
        { status: 409 },
      );
    }

    // Mark entry as generating
    await container.chronicleEntryRepository.update(prepared.entryId, {
      generatingStatus: "generating",
    });

    // Skip auto-fetch when preparation already curated knowledge items
    const skipAutoFetch = !!parsed.data.preparationId;

    if (!skipAutoFetch) {
      // Auto-fetch Wikipedia yearly events if none exist yet
      const existingItems =
        await container.knowledgeItemRepository.findByMunicipality(
          municipalityId,
        );
      const hasWikiYearlyEvents = existingItems.some(
        (item) =>
          item.tags?.includes("wikipedie") &&
          (item.tags.includes("svet") || item.tags.includes("republika")),
      );
      if (!hasWikiYearlyEvents) {
        try {
          const wikiResult = await fetchWikipediaEvents(
            {
              municipalitySourceRepository:
                container.municipalitySourceRepository,
              knowledgeItemRepository: container.knowledgeItemRepository,
              userRepository: container.userRepository,
              municipalityRepository: container.municipalityRepository,
            },
            municipalityId,
            parsed.data.year,
          );

          // Add fetched wiki items to the generation input
          if (wikiResult.totalCreated > 0) {
            const freshItems =
              await container.knowledgeItemRepository.findByMunicipality(
                municipalityId,
              );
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

            // Also add any election items that were fetched
            if (wikiResult.electionsFetched > 0) {
              const existingIds = new Set(prepared.knowledgeItemIds);
              const electionItems = freshItems.filter(
                (item) =>
                  item.category === "volby" && !existingIds.has(item.id),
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
          // Continue without Wikipedia data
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
              knowledgeItemRepository: container.knowledgeItemRepository,
              municipalityRepository: container.municipalityRepository,
              municipalitySourceRepository:
                container.municipalitySourceRepository,
              userRepository: container.userRepository,
            },
            municipalityId,
            parsed.data.year,
          );
          if (electionResult.totalCreated > 0) {
            const existingIds = new Set(prepared.knowledgeItemIds);
            const electionItems =
              await container.knowledgeItemRepository.findByMunicipality(
                municipalityId,
              );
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
              municipalityRepository: container.municipalityRepository,
              municipalitySourceRepository:
                container.municipalitySourceRepository,
              knowledgeItemRepository: container.knowledgeItemRepository,
              userRepository: container.userRepository,
              chmuService: container.chmuService,
            },
            municipalityId,
            parsed.data.year,
          );
          if (weatherResult.created > 0) {
            const existingIds = new Set(prepared.knowledgeItemIds);
            const freshItems =
              await container.knowledgeItemRepository.findByMunicipality(
                municipalityId,
              );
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
          // Continue without weather data
        }
      }
    }

    // Resolve sections and optionally filter by requested IDs
    const allSections = resolveSections(prepared.aiInput.styleReference);
    const sections = parsed.data.sectionIds?.length
      ? allSections.filter((s) => parsed.data.sectionIds!.includes(s.id))
      : allSections;
    const sectionItemsMap = mapItemsToSections(
      prepared.aiInput.knowledgeItems,
      allSections, // map against all sections so items land correctly
    );

    // Check that requested sections have data — warn early instead of hallucinating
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
      return NextResponse.json(
        {
          error: `Pro žádnou z vybraných sekcí nejsou k dispozici podkladové materiály (${missingSections.join(", ")}). Nahrajte dokumenty nebo přidejte znalostní položky a zkuste to znovu.`,
        },
        { status: 422 },
      );
    }

    // Warn about Úvod specifically — world/national events are critical
    const uvodSection = sections.find((s) => s.id === "uvod");
    if (uvodSection) {
      const uvodItems = sectionItemsMap.get("uvod") ?? [];
      const hasWorldOrNational = uvodItems.some(
        (item) => item.category === "world" || item.category === "national",
      );
      if (!hasWorldOrNational) {
        return NextResponse.json(
          {
            error:
              "Pro sekci Úvod chybí přehled světových a republikových událostí. Nepodařilo se stáhnout data z Wikipedie. Zkontrolujte připojení k internetu a zkuste to znovu.",
          },
          { status: 422 },
        );
      }
    }

    // Expand sections: parent sections with children → generate each
    // selected child individually instead of the parent as a whole.
    // This produces a flat list of "generation units" to iterate over.
    const selectedIdSet = new Set(parsed.data.sectionIds ?? []);
    const hasIdFilter = (parsed.data.sectionIds?.length ?? 0) > 0;

    interface GenerationUnit {
      section: (typeof sections)[number];
      parentId?: string; // if this is a child, the parent's section ID for item lookup
    }

    const generationUnits: GenerationUnit[] = [];
    for (const section of sections) {
      if (section.id === "uvod") {
        // Úvod has its own subsection logic, always generate as single unit
        generationUnits.push({ section });
      } else if (section.children?.length) {
        // Parent with children — generate each selected child individually
        const selectedChildren = hasIdFilter
          ? section.children.filter((c) => selectedIdSet.has(c.id))
          : section.children;
        if (selectedChildren.length > 0) {
          for (const child of selectedChildren) {
            generationUnits.push({ section: child, parentId: section.id });
          }
        } else {
          // No children selected but parent is — generate parent as whole
          generationUnits.push({ section });
        }
      } else {
        // Leaf section — generate as before
        generationUnits.push({ section });
      }
    }

    // Count expected sectionStart events so frontend can compute progress.
    // Every generation unit emits 1 initial sectionStart + 1 validation step.
    // Úvod also emits one per month×category (world, national, regional) AI call.
    const GENERATION_ATTEMPTS = env.CHRONICLE_GENERATION_ATTEMPTS;
    const countExpectedSteps = (): number => {
      let steps = 0;
      for (const unit of generationUnits) {
        // Each non-Úvod section: GENERATION_ATTEMPTS × (generate + validate)
        // Úvod: 1 initial sectionStart + per-month steps
        if (unit.section.id !== "uvod") {
          steps += GENERATION_ATTEMPTS * 2; // generate + validate per attempt
        } else {
          steps += 1; // initial sectionStart
        }

        if (unit.section.id === "uvod") {
          const uvodItems = sectionItemsMap.get("uvod") ?? [];
          // Derive active Úvod subsections from sectionIds (schema-driven children)
          const UVOD_CHILD_TO_SUB: Record<string, string> = {
            "uvod-svet": "world",
            "uvod-cr": "national",
            "uvod-kraj": "regional",
            "uvod-volby": "elections",
          };
          const uvodSubs = hasIdFilter
            ? new Set(
                Object.entries(UVOD_CHILD_TO_SUB)
                  .filter(([childId]) => selectedIdSet.has(childId))
                  .map(([, sub]) => sub),
              )
            : new Set(["world", "national", "regional"]);

          const countMonths = (items: typeof uvodItems) => {
            const months = new Set<number>();
            for (const item of items) {
              months.add(item.date ? new Date(item.date).getMonth() : 0);
            }
            return months.size;
          };

          if (uvodSubs.has("world")) {
            steps += countMonths(
              uvodItems.filter((i) => i.category === "world"),
            );
          }
          if (uvodSubs.has("national")) {
            steps += countMonths(
              uvodItems.filter((i) => i.category === "national"),
            );
          }
          if (uvodSubs.has("regional")) {
            steps += countMonths(
              uvodItems.filter(
                (i) => i.category === "regional" || i.tags?.includes("kraj"),
              ),
            );
          }
          if (uvodSubs.has("elections")) {
            steps += 1;
          }
        }
      }
      return steps;
    };

    const encoder = new TextEncoder();
    const abortSignal = request.signal;
    const stream = new ReadableStream({
      async start(controller) {
        // Hoist variables needed in catch (abort handler)
        let preparation: Awaited<
          ReturnType<typeof container.chroniclePreparationRepository.findById>
        > = null;
        let curatedData: CuratedData | null = null;
        let itemsHash = "";
        const curatedSections: CuratedSection[] = [];

        try {
          // Helper to check if client disconnected
          const checkAborted = () => {
            if (abortSignal.aborted) {
              throw new DOMException("Client disconnected", "AbortError");
            }
          };

          // Send entryId as first event
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({ entryId: prepared.entryId })}\n\n`,
            ),
          );

          let fullContent = "";
          let totalTokens = 0;
          const startTime = Date.now();
          const isDev = process.env.NODE_ENV === "development";

          // --- AI Curator Phase ---
          // Load full items from DB for the curator (needs id, updatedAt)
          const allDbItems =
            await container.knowledgeItemRepository.findByMunicipality(
              municipalityId,
            );
          const yearDbItems = allDbItems.filter((i) => {
            if (!i.date) return true;
            return Math.abs(i.date.getFullYear() - parsed.data.year) <= 2;
          });
          itemsHash = computeItemsHash(yearDbItems);
          const itemById = new Map(yearDbItems.map((i) => [i.id, i]));

          // Check cache
          const preparationId = parsed.data.preparationId;
          preparation = preparationId
            ? await container.chroniclePreparationRepository.findById(
                preparationId,
              )
            : null;

          // Collect sections + children to curate — only those the user selected
          const requestedIdSet = parsed.data.sectionIds
            ? new Set(parsed.data.sectionIds)
            : null;
          const sectionsToCurate: {
            id: string;
            name: string;
            description: string;
          }[] = [];
          for (const section of sections) {
            // If no filter or section is in the filter, include it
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
          // Check current preparation first, then any previous preparation for same municipality/year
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
            controller.enqueue(
              encoder.encode(
                `data: ${JSON.stringify({ cacheDebug: { step: "primary", ...cacheDebug1 } })}\n\n`,
              ),
            );
          }
          if (!cacheHit) {
            const prevPrep =
              await container.chroniclePreparationRepository.findLatestWithCuratedData(
                municipalityId,
                parsed.data.year,
              );
            const cacheDebug2 = {
              prevPrepId: prevPrep?.id ?? null,
              prevHash: prevPrep?.curatedData?.itemsHash ?? null,
              queryYear: parsed.data.year,
              match: prevPrep?.curatedData?.itemsHash === itemsHash,
            };
            console.log("[generate] Fallback cache check:", cacheDebug2);
            if (isDev) {
              controller.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({ cacheDebug: { step: "fallback", ...cacheDebug2 } })}\n\n`,
                ),
              );
            }
            if (prevPrep?.curatedData?.itemsHash === itemsHash) {
              cacheHit = true;
              // Copy cached data to current preparation for future use
              if (preparation) {
                await container.chroniclePreparationRepository.update(
                  preparation.id,
                  { curatedData: prevPrep.curatedData },
                );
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
          const batchCount = Math.ceil(
            itemsForCurator.length / CURATOR_BATCH_SIZE,
          );
          const curatorItemById = new Map(
            itemsForCurator.map((i) => [i.id, i]),
          );
          // Per-section: each section gets batchCount filtering steps + 1 cleaning step
          const curatorStepCount = cacheHit
            ? 0
            : sectionsToCurate.length * (batchCount + 1);

          // Send total expected steps BEFORE curator so progress bar works from the start
          const totalSteps = countExpectedSteps() + curatorStepCount;
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify({ totalSteps })}\n\n`),
          );

          if (cacheHit) {
            curatedData = preparation!.curatedData;
          } else {
            const newCuratedSections = await mapConcurrent(
              sectionsToCurate,
              async (sec) => {
                checkAborted();
                const matchedIds = new Set<string>();

                // Filter batches sequentially within section
                for (
                  let i = 0;
                  i < itemsForCurator.length;
                  i += CURATOR_BATCH_SIZE
                ) {
                  checkAborted();
                  const batch = itemsForCurator.slice(
                    i,
                    i + CURATOR_BATCH_SIZE,
                  );
                  const batchNum = Math.floor(i / CURATOR_BATCH_SIZE) + 1;
                  controller.enqueue(
                    encoder.encode(
                      `data: ${JSON.stringify({ curatingSection: `Hledám data pro sekci „${sec.name}" (dávka ${batchNum}/${batchCount})` })}\n\n`,
                    ),
                  );

                  const prompt = buildFilteringPrompt(
                    sec.name,
                    sec.description,
                    batch,
                    parsed.data.year,
                  );
                  if (isDev) {
                    controller.enqueue(
                      encoder.encode(
                        `data: ${JSON.stringify({ prompt, agent: `Kurátor/Filtrování (${sec.name}, dávka ${batchNum}/${batchCount})`, timestamp: new Date().toISOString() })}\n\n`,
                      ),
                    );
                  }
                  const result = await generateText({
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    model: registry.languageModel(prepared.modelId as any),
                    prompt,
                    maxOutputTokens: 2048,
                  });
                  totalTokens += result.usage?.totalTokens ?? 0;
                  for (const id of parseFilteringResponse(result.text)) {
                    matchedIds.add(id);
                  }
                }

                const assignedItems = [...matchedIds]
                  .map((id) => curatorItemById.get(id))
                  .filter((item): item is CuratorItem => item !== undefined);

                // Clean matched items
                checkAborted();
                controller.enqueue(
                  encoder.encode(
                    `data: ${JSON.stringify({ curatingSection: `Čistím data pro sekci „${sec.name}" (${assignedItems.length} položek)` })}\n\n`,
                  ),
                );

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
                  parsed.data.year,
                );
                if (isDev) {
                  controller.enqueue(
                    encoder.encode(
                      `data: ${JSON.stringify({ prompt: cleanPrompt, agent: `Kurátor/Čištění (${sec.name})`, timestamp: new Date().toISOString() })}\n\n`,
                    ),
                  );
                }
                const cleanResult = await generateText({
                  // eslint-disable-next-line @typescript-eslint/no-explicit-any
                  model: registry.languageModel(prepared.modelId as any),
                  prompt: cleanPrompt,
                  maxOutputTokens: 4096,
                });
                totalTokens += cleanResult.usage?.totalTokens ?? 0;
                return parseCleaningResponse(cleanResult.text, sec.id);
              },
              concurrency,
            );

            curatedSections.push(...newCuratedSections);

            curatedData = {
              sections: curatedSections,
              curatedAt: new Date().toISOString(),
              itemsHash,
            };

            // Save cache
            if (preparation) {
              await container.chroniclePreparationRepository.update(
                preparation.id,
                { curatedData },
              );
              console.log(
                "[generate] Cache SAVED to preparation:",
                preparation.id,
                "hash:",
                itemsHash,
              );
              if (isDev) {
                controller.enqueue(
                  encoder.encode(
                    `data: ${JSON.stringify({ cacheDebug: { step: "saved", preparationId: preparation.id, hash: itemsHash, sectionsCount: curatedSections.length } })}\n\n`,
                  ),
                );
              }
            } else {
              console.log("[generate] Cache NOT saved — no preparation object");
              if (isDev)
                controller.enqueue(
                  encoder.encode(
                    `data: ${JSON.stringify({ cacheDebug: { step: "save-skipped", reason: "no preparation" } })}\n\n`,
                  ),
                );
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
            controller.enqueue(
              encoder.encode(
                `data: ${JSON.stringify({ warnings: allWarnings })}\n\n`,
              ),
            );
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
              controller.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({ prompt, agent: `Pisatel (${label})`, timestamp: new Date().toISOString() })}\n\n`,
                ),
              );
            }

            const { textStream, finalResult } =
              container.aiService.streamSectionDraft(
                prepared.modelId,
                sectionInput,
              );

            let sectionContent = "";
            for await (const chunk of textStream) {
              controller.enqueue(
                encoder.encode(`data: ${JSON.stringify({ text: chunk })}\n\n`),
              );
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
            controller.enqueue(
              encoder.encode(
                `data: ${JSON.stringify({ curatingSection: `Ověřuji text sekce „${sectionName}"` })}\n\n`,
              ),
            );
            const prompt = buildValidationPrompt(
              sectionName,
              generatedText,
              sourceItems,
            );
            if (isDev) {
              controller.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({ prompt, agent: `Validátor (${sectionName})`, timestamp: new Date().toISOString() })}\n\n`,
                ),
              );
            }
            const result = await generateText({
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              model: registry.languageModel(prepared.modelId as any),
              prompt,
              maxOutputTokens: 2048,
            });
            totalTokens += result.usage?.totalTokens ?? 0;
            return parseValidationResponse(result.text);
          };

          // Helper: generate + validate for a single section (multi-attempt, pick best grade)
          // Each attempt emits 2 step events: sectionStart (generate) + curatingSection (validate).
          const streamAndValidateSection = async (
            sectionInput: Parameters<typeof buildSectionDraftPrompt>[0],
            label: string,
            sourceItems: {
              title: string;
              content: string | null;
              date: Date | string | null;
            }[],
          ) => {
            const attempts: {
              content: string;
              grade: number;
              issues: string[];
            }[] = [];
            let previousIssues: string[] = [];

            for (let attempt = 0; attempt < GENERATION_ATTEMPTS; attempt++) {
              checkAborted();

              // Build input — first attempt uses original, subsequent get feedback
              const attemptInput =
                attempt === 0
                  ? sectionInput
                  : {
                      ...sectionInput,
                      instructions: [
                        sectionInput.instructions ?? "",
                        `DŮLEŽITÉ — Předchozí verze textu obsahovala tyto problémy, které MUSÍŠ opravit:`,
                        ...previousIssues.map(
                          (issue, i) => `${i + 1}. ${issue}`,
                        ),
                        `Piš STRIKTNĚ jen na základě poskytnutých dat. ŽÁDNÉ domýšlení ani fabulace.`,
                      ].join("\n"),
                    };

              const attemptLabel =
                attempt === 0 ? label : `${label} (pokus ${attempt + 1})`;

              // Step event: generate
              controller.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({ sectionStart: `Generuji text: ${attemptLabel}`, itemCount: sourceItems.length })}\n\n`,
                ),
              );

              const content = await generateSection(attemptInput, attemptLabel);

              // Validate (emits its own curatingSection step)
              const validation = await validateSection(
                label,
                content,
                sourceItems,
              );
              attempts.push({
                content,
                grade: validation.grade,
                issues: validation.issues,
              });

              // Send grade to client
              controller.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({
                    attemptGraded: {
                      section: label,
                      attempt: attempt + 1,
                      totalAttempts: GENERATION_ATTEMPTS,
                      grade: validation.grade,
                      issues: validation.issues,
                    },
                  })}\n\n`,
                ),
              );

              // Grade 1 = perfect — stop early
              if (validation.grade === 1) break;

              // Save issues for next attempt's feedback
              previousIssues = validation.issues;
            }

            // Pick attempt with best (lowest) grade
            const best = attempts.reduce((a, b) =>
              a.grade <= b.grade ? a : b,
            );
            fullContent += (fullContent ? "\n\n" : "") + best.content;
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

          for (const unit of generationUnits) {
            checkAborted();
            const { section } = unit;
            // Items: prefer curated items, fall back to rule-based mapping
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

            // Notify client about section start + send debug info
            // For non-Úvod sections with data, streamAndValidateSection emits its own step events.
            const emitInitialSectionStart =
              sectionItems.length === 0 || section.id === "uvod";
            if (emitInitialSectionStart) {
              controller.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({
                    sectionStart: `Generuji text: ${section.name}`,
                    itemCount: sectionItems.length,
                    debug: sectionItems.map((item) => ({
                      title: item.title?.substring(0, 80),
                      type: item.type,
                      category: item.category,
                      tags: item.tags,
                    })),
                  })}\n\n`,
                ),
              );
            }

            if (sectionItems.length === 0) {
              // No data — emit placeholder without AI call
              const placeholder = buildSectionPlaceholder(
                section.name,
                prepared.aiInput.year,
              );
              controller.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({ text: placeholder })}\n\n`,
                ),
              );
              fullContent += (fullContent ? "\n\n" : "") + placeholder;
            } else if (section.id === "uvod") {
              // Úvod: JSON generation per month, then format
              // Derive active Úvod subsections from sectionIds (schema-driven children)
              const UVOD_CHILD_TO_SUB: Record<string, string> = {
                "uvod-svet": "world",
                "uvod-cr": "national",
                "uvod-kraj": "regional",
                "uvod-volby": "elections",
              };
              const requestedIdSet = parsed.data.sectionIds
                ? new Set(parsed.data.sectionIds)
                : null;
              const uvodSubs = requestedIdSet
                ? new Set(
                    Object.entries(UVOD_CHILD_TO_SUB)
                      .filter(([childId]) => requestedIdSet.has(childId))
                      .map(([, sub]) => sub),
                  )
                : new Set(["world", "national", "regional"]);
              const worldItems = uvodSubs.has("world")
                ? sectionItems.filter((i) => i.category === "world")
                : [];
              const nationalItems = uvodSubs.has("national")
                ? sectionItems.filter(
                    (i) =>
                      i.category === "national" &&
                      !(uvodSubs.has("elections") && i.tags?.includes("volby")),
                  )
                : [];
              const regionalItems = uvodSubs.has("regional")
                ? sectionItems.filter(
                    (i) =>
                      i.category === "regional" || i.tags?.includes("kraj"),
                  )
                : [];
              const electionsItems = uvodSubs.has("elections")
                ? sectionItems.filter(
                    (i) => i.category === "volby" || i.tags?.includes("volby"),
                  )
                : [];
              // Group items by month (0-11)
              const groupByMonth = (items: typeof sectionItems) => {
                const map = new Map<number, typeof items>();
                for (const item of items) {
                  const month = item.date ? new Date(item.date).getMonth() : 0;
                  if (!map.has(month)) map.set(month, []);
                  map.get(month)!.push(item);
                }
                return [...map.entries()].sort(([a], [b]) => a - b);
              };

              // Process months sequentially: world first, then national
              const worldByMonth = groupByMonth(worldItems);
              const nationalByMonth = groupByMonth(nationalItems);
              const regionalByMonth = groupByMonth(regionalItems);

              type MonthEvents = {
                monthName: string;
                events: import("@/infrastructure/ai/prompts/chronicle-draft").ChronicleEvent[];
              };

              // Helper to process one category sequentially by month
              const processCategory = async (
                byMonth: [number, typeof sectionItems][],
                categoryLabel: string,
                sectionLabel: string,
              ): Promise<MonthEvents[]> => {
                const months: MonthEvents[] = [];
                for (const [month, items] of byMonth) {
                  const monthName = MONTH_NAMES[month];
                  controller.enqueue(
                    encoder.encode(
                      `data: ${JSON.stringify({ sectionStart: `Generuji text: Úvod — ${sectionLabel}, ${monthName}`, itemCount: items.length })}\n\n`,
                    ),
                  );
                  const prompt = buildMonthEventsPrompt(
                    prepared.aiInput.year,
                    monthName,
                    categoryLabel,
                    items.map((i) => ({ title: i.title, date: i.date })),
                  );
                  if (isDev) {
                    controller.enqueue(
                      encoder.encode(
                        `data: ${JSON.stringify({ prompt, agent: `Úvod/Události (${sectionLabel}, ${monthName})`, timestamp: new Date().toISOString() })}\n\n`,
                      ),
                    );
                  }
                  const result = await generateText({
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    model: registry.languageModel(prepared.modelId as any),
                    prompt,
                    maxOutputTokens: 2048,
                  });
                  totalTokens += result.usage?.totalTokens ?? 0;
                  months.push({
                    monthName,
                    events: parseEventsJson(result.text),
                  });
                }
                return months;
              };

              const worldMonths = await processCategory(
                worldByMonth,
                "světové události",
                "svět",
              );
              const nationalMonths = await processCategory(
                nationalByMonth,
                "české události",
                "ČR",
              );
              const regionalMonths = await processCategory(
                regionalByMonth,
                "krajské události",
                "kraj",
              );

              // Elections — build structured data from ČSÚ + AI general text
              let electionsResult: ElectionsData | null = null;
              if (electionsItems.length > 0) {
                controller.enqueue(
                  encoder.encode(
                    `data: ${JSON.stringify({ sectionStart: "Generuji text: Úvod — volby", itemCount: electionsItems.length })}\n\n`,
                  ),
                );

                const wikiMentions = electionsItems.filter(
                  (i) => i.type !== "statistic",
                );
                const csuResults = electionsItems.filter(
                  (i) => i.type === "statistic" && i.category === "volby",
                );

                // AI generates only the "general" overview paragraph
                const generalPrompt = buildElectionsGeneralPrompt(
                  prepared.aiInput.municipalityName,
                  prepared.aiInput.year,
                  wikiMentions.map((i) => i.title),
                  csuResults.map((i) => i.title),
                );
                if (isDev) {
                  controller.enqueue(
                    encoder.encode(
                      `data: ${JSON.stringify({ prompt: generalPrompt, agent: "Úvod/Volby", timestamp: new Date().toISOString() })}\n\n`,
                    ),
                  );
                }

                const generalResult = await generateText({
                  // eslint-disable-next-line @typescript-eslint/no-explicit-any
                  model: registry.languageModel(prepared.modelId as any),
                  prompt: generalPrompt,
                  maxOutputTokens: 1024,
                });
                totalTokens += generalResult.usage?.totalTokens ?? 0;

                type TopParty = {
                  name: string;
                  votes: number;
                  percentage: number;
                };
                electionsResult = {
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
              }

              // Single formatter assembles all Úvod data into markdown
              const uvodData: UvodData = {
                worldMonths,
                nationalMonths,
                regionalMonths,
                elections: electionsResult,
              };
              const uvodMarkdown = formatUvodMarkdown(uvodData);

              if (uvodMarkdown) {
                controller.enqueue(
                  encoder.encode(
                    `data: ${JSON.stringify({ text: "\n\n" + uvodMarkdown })}\n\n`,
                  ),
                );
                fullContent += "\n\n" + uvodMarkdown;
              }
            } else {
              // All other sections — generate + validate + retry
              const itemsForPrompt = sectionItems.map((item) => ({
                title: item.title,
                content: item.content,
                type: item.type,
                date: item.date,
                category: item.category,
              }));
              await streamAndValidateSection(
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
                },
                section.name,
                sectionItems.map((item) => ({
                  title: item.title,
                  content: item.content ?? null,
                  date: item.date,
                })),
              );
            }
          }

          // Save AI generation record (aggregate)
          await container.aiGenerationRepository.create({
            municipalityId,
            chronicleEntryId: prepared.entryId,
            prompt: `Chronicle draft (${sections.length} sections): ${parsed.data.year} ${parsed.data.period ?? ""}`,
            response: fullContent,
            tokensUsed: totalTokens,
            model: prepared.modelId,
            durationMs: Date.now() - startTime,
            createdBy: session.user.id,
          });

          // Update entry with full content and clear generating status
          await container.chronicleEntryRepository.update(prepared.entryId, {
            content: fullContent,
            generatingStatus: null,
          });

          // Link knowledge items
          await container.chronicleEntryRepository.linkKnowledgeItems(
            prepared.entryId,
            prepared.knowledgeItemIds,
          );

          // Link entry to preparation if applicable
          if (parsed.data.preparationId) {
            await container.chronicleEntryRepository.update(prepared.entryId, {
              preparationId: parsed.data.preparationId,
            });
            await container.chroniclePreparationRepository.update(
              parsed.data.preparationId,
              { status: "completed" },
            );
          }

          // Send done event
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify({ done: true })}\n\n`),
          );
        } catch (err) {
          // Client disconnected — clean up silently
          if (err instanceof DOMException && err.name === "AbortError") {
            try {
              await container.chronicleEntryRepository.update(
                prepared.entryId,
                { generatingStatus: null },
              );
              // Save partial curatedData on abort — use "partial:" prefix on hash
              // so it won't be mistaken for a complete cache hit
              if (preparation && curatedSections.length > 0 && !curatedData) {
                const partialData: CuratedData = {
                  sections: curatedSections,
                  curatedAt: new Date().toISOString(),
                  itemsHash: `partial:${itemsHash}`,
                };
                await container.chroniclePreparationRepository.update(
                  preparation.id,
                  { curatedData: partialData },
                );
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
            return;
          }

          const message =
            err instanceof Error ? err.message : "Generování selhalo";
          // Mark entry as failed so polling clients detect the failure
          try {
            await container.chronicleEntryRepository.update(prepared.entryId, {
              generatingStatus: "failed",
            });
          } catch {
            // Best-effort — DB might be down too
          }
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify({ error: message })}\n\n`),
          );
        } finally {
          controller.close();
        }
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Generation failed" },
      { status: 500 },
    );
  }
}
