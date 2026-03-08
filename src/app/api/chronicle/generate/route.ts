import { NextResponse } from "next/server";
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
  formatUvodEventsMarkdown,
} from "@/infrastructure/ai/prompts/chronicle-draft";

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
      },
    );

    // Mark entry as generating
    await container.chronicleEntryRepository.update(prepared.entryId, {
      generatingStatus: "generating",
    });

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
            });
            prepared.knowledgeItemIds.push(item.id);
          }

          // Also add any election items that were fetched
          if (wikiResult.electionsFetched > 0) {
            const electionItems = freshItems.filter(
              (item) => item.category === "volby",
            );
            for (const item of electionItems) {
              prepared.aiInput.knowledgeItems.push({
                title: item.title,
                content: item.content,
                type: item.type,
                date: item.date,
                category: item.category,
                tags: item.tags,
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
    const hasElectionMention = prepared.aiInput.knowledgeItems.some(
      (item) =>
        item.category === "national" &&
        item.content &&
        /\bvolb[yáě]\b|\bzvolen[aáíý]?\b/i.test(item.content),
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
          const electionItems =
            await container.knowledgeItemRepository.findByMunicipality(
              municipalityId,
            );
          const newElectionItems = electionItems.filter(
            (item) => item.category === "volby",
          );
          for (const item of newElectionItems) {
            prepared.aiInput.knowledgeItems.push({
              title: item.title,
              content: item.content,
              type: item.type,
              date: item.date,
              category: item.category,
              tags: item.tags,
            });
            prepared.knowledgeItemIds.push(item.id);
          }
        }
      } catch (e) {
        console.error("[generate] Fallback election fetch failed:", e);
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

    // Count expected sectionStart events so frontend can compute progress.
    // Every section emits 1 initial sectionStart. Úvod also emits one per
    // month×category (world, national, regional) AI call.
    const countExpectedSteps = (): number => {
      let steps = 0;
      for (const section of sections) {
        steps += 1; // initial sectionStart for every section

        if (section.id === "uvod") {
          const uvodItems = sectionItemsMap.get("uvod") ?? [];
          const uvodSubs = new Set(
            parsed.data.uvodSubsections ?? ["world", "national", "regional"],
          );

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

    const totalSteps = countExpectedSteps();

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        try {
          // Send entryId as first event
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({ entryId: prepared.entryId })}\n\n`,
            ),
          );

          // Send total expected steps so frontend can compute progress
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify({ totalSteps })}\n\n`),
          );

          let fullContent = "";
          let totalTokens = 0;
          let _totalDurationMs = 0;
          const startTime = Date.now();

          // Helper: stream one AI sub-prompt and append to fullContent
          const streamSubPrompt = async (
            sectionInput: Parameters<typeof buildSectionDraftPrompt>[0],
            _label: string,
          ) => {
            const prompt = buildSectionDraftPrompt(sectionInput);
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify({ prompt })}\n\n`),
            );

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
            _totalDurationMs += result.durationMs;
            fullContent += (fullContent ? "\n\n" : "") + sectionContent;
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

          for (const section of sections) {
            const sectionItems = sectionItemsMap.get(section.id) ?? [];

            // Notify client about section start + send debug info
            controller.enqueue(
              encoder.encode(
                `data: ${JSON.stringify({
                  sectionStart: section.name,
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
              const uvodSubs = new Set(
                parsed.data.uvodSubsections ?? [
                  "world",
                  "national",
                  "regional",
                ],
              );
              const worldItems = uvodSubs.has("world")
                ? sectionItems.filter((i) => i.category === "world")
                : [];
              const nationalItems = uvodSubs.has("national")
                ? sectionItems.filter((i) => i.category === "national")
                : [];
              const regionalItems = uvodSubs.has("regional")
                ? sectionItems.filter(
                    (i) =>
                      i.category === "regional" || i.tags?.includes("kraj"),
                  )
                : [];
              const electionsItems = uvodSubs.has("elections")
                ? sectionItems.filter((i) => i.category === "volby")
                : [];
              const otherItems = sectionItems.filter(
                (i) =>
                  i.category !== "world" &&
                  i.category !== "national" &&
                  i.category !== "regional" &&
                  i.category !== "volby" &&
                  !i.tags?.includes("kraj"),
              );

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

              // Intro paragraph (geography, context) — stream normally
              if (otherItems.length > 0) {
                await streamSubPrompt(
                  {
                    municipalityName: prepared.aiInput.municipalityName,
                    year: prepared.aiInput.year,
                    period: prepared.aiInput.period,
                    sectionName: "Úvod",
                    sectionDescription:
                      "Krátký úvodní odstavec — představení obce (poloha, počet obyvatel, základní charakteristika) a zasazení do kontextu daného roku.",
                    items: otherItems.map((item) => ({
                      title: item.title,
                      content: item.content,
                      type: item.type,
                      date: item.date,
                      category: item.category,
                    })),
                    municipalityContext: prepared.municipalityContext,
                    styleReference: prepared.aiInput.styleReference,
                    instructions: prepared.aiInput.instructions,
                  },
                  "Úvod — úvodní odstavec",
                );
              }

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
                      `data: ${JSON.stringify({ sectionStart: `Úvod — ${sectionLabel}, ${monthName}`, itemCount: items.length })}\n\n`,
                    ),
                  );
                  const prompt = buildMonthEventsPrompt(
                    prepared.aiInput.year,
                    monthName,
                    categoryLabel,
                    items.map((i) => ({ title: i.title, date: i.date })),
                  );
                  controller.enqueue(
                    encoder.encode(`data: ${JSON.stringify({ prompt })}\n\n`),
                  );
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

              // Elections — prose paragraph (not monthly JSON)
              if (electionsItems.length > 0) {
                await streamSubPrompt(
                  {
                    municipalityName: prepared.aiInput.municipalityName,
                    year: prepared.aiInput.year,
                    period: prepared.aiInput.period,
                    sectionName: "Volby",
                    sectionDescription:
                      "Přehled voleb konaných v daném roce, které se týkaly obce — termíny konání, typy voleb a výsledky na úrovni obce. Piš jako souvislý informativní odstavec, NE jako seznam.",
                    items: electionsItems.map((item) => ({
                      title: item.title,
                      content: item.content,
                      type: item.type,
                      date: item.date,
                      category: item.category,
                    })),
                    municipalityContext: prepared.municipalityContext,
                    styleReference: prepared.aiInput.styleReference,
                    instructions: prepared.aiInput.instructions,
                  },
                  "Úvod — volby",
                );
              }

              // Format to markdown
              const eventsMarkdown = formatUvodEventsMarkdown(
                worldMonths,
                nationalMonths,
                regionalMonths,
              );

              if (eventsMarkdown) {
                controller.enqueue(
                  encoder.encode(
                    `data: ${JSON.stringify({ text: "\n\n" + eventsMarkdown })}\n\n`,
                  ),
                );
                fullContent += "\n\n" + eventsMarkdown;
              }
            } else {
              // All other sections — single AI call
              await streamSubPrompt(
                {
                  municipalityName: prepared.aiInput.municipalityName,
                  year: prepared.aiInput.year,
                  period: prepared.aiInput.period,
                  sectionName: section.name,
                  sectionDescription: section.description,
                  items: sectionItems.map((item) => ({
                    title: item.title,
                    content: item.content,
                    type: item.type,
                    date: item.date,
                    category: item.category,
                  })),
                  municipalityContext: section.includeContext
                    ? prepared.municipalityContext
                    : null,
                  styleReference: prepared.aiInput.styleReference,
                  instructions: prepared.aiInput.instructions,
                },
                section.name,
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

          // Send done event
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify({ done: true })}\n\n`),
          );
        } catch (err) {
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
