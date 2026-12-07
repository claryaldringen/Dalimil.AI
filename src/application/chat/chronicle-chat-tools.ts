/**
 * Tools available to the chronicle chat agent. Each tool wraps an existing use
 * case; progress that should show up in the chronicle column is written to the
 * UI message stream as transient `data-chronicle` parts.
 */

import { tool, type UIMessageStreamWriter } from "ai";
import { z } from "zod";
import type { Container } from "@/container";
import type { ChronicleEvent, ChronicleUIMessage } from "@/lib/chronicle-chat";
import {
  getSection,
  listSections,
  replaceSection,
} from "@/lib/markdown-sections";
import {
  PUBLIC_SOURCES,
  PUBLIC_SOURCE_LABELS,
  computeSectionCoverage,
  fetchPublicSources,
  findMissingPublicSources,
} from "@/application/use-cases/chronicle-sources";
import { executeChronicleGeneration } from "@/application/use-cases/execute-chronicle-generation";
import { createReadUploadTool } from "./read-upload-tool";
import {
  createExtractFromUrlTool,
  createSaveKnowledgeItemsTool,
} from "@/infrastructure/ai/agent-tools";

export interface ChronicleChatToolContext {
  entryId: string;
  municipalityId: string;
  userId: string;
  year: number;
  period: string | null;
  preparationId: string;
  /** Model that writes chronicle text (the municipality's choice). */
  writingModelId: string;
  municipalityName: string;
  styleReference?: string;
  municipalityContext?: string | null;
  container: Container;
  writer: UIMessageStreamWriter<ChronicleUIMessage>;
}

function emit(ctx: ChronicleChatToolContext, event: ChronicleEvent) {
  ctx.writer.write({ type: "data-chronicle", data: event, transient: true });
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

async function loadContent(ctx: ChronicleChatToolContext): Promise<string> {
  const entry = await ctx.container.chronicleEntryRepository.findById(
    ctx.entryId,
  );
  return entry?.content ?? "";
}

async function saveContent(ctx: ChronicleChatToolContext, content: string) {
  await ctx.container.chronicleEntryRepository.update(ctx.entryId, {
    content,
  });
  emit(ctx, { kind: "content-updated", content });
}

function outline(content: string) {
  return listSections(content).map(
    (s) => `${"#".repeat(s.level)} ${s.heading}`,
  );
}

export function buildChronicleChatTools(ctx: ChronicleChatToolContext) {
  const { container: c } = ctx;

  const legacyToolContext = {
    municipalityId: ctx.municipalityId,
    year: ctx.year,
    userId: ctx.userId,
    preparationId: ctx.preparationId,
    knowledgeItemRepository: c.knowledgeItemRepository,
    municipalityRepository: c.municipalityRepository,
    municipalitySourceRepository: c.municipalitySourceRepository,
    userRepository: c.userRepository,
    chroniclePreparationRepository: c.chroniclePreparationRepository,
    crawlerService: c.crawlerService,
    contentExtractorService: c.contentExtractorService,
    categorizerService: c.categorizerService,
    chmuService: c.chmuService,
    documentExtractorService: c.documentExtractorService,
    documentProcessorService: c.documentProcessorService,
    fileStorageService: c.fileStorageService,
    aiService: c.aiService,
    budgetService: c.budgetService,
  };

  const sourcesDeps = {
    knowledgeItemRepository: c.knowledgeItemRepository,
    municipalityRepository: c.municipalityRepository,
    municipalitySourceRepository: c.municipalitySourceRepository,
    userRepository: c.userRepository,
    chmuService: c.chmuService,
    budgetService: c.budgetService,
    populationService: c.populationService,
    munipolisService: c.munipolisService,
  };

  return {
    getSources: tool({
      description:
        "Returns how well each chronicle section is covered by source materials (podklady) for this year, and which public data sources have not been downloaded yet. Call this before suggesting what to do next.",
      inputSchema: z.object({}),
      execute: async () => {
        try {
          const [coverage, missing] = await Promise.all([
            computeSectionCoverage(sourcesDeps, ctx.municipalityId, ctx.year),
            findMissingPublicSources(sourcesDeps, ctx.municipalityId, ctx.year),
          ]);
          return {
            ok: true as const,
            sections: coverage,
            missingPublicSources: missing.map((s) => ({
              id: s,
              label: PUBLIC_SOURCE_LABELS[s],
            })),
          };
        } catch (e) {
          return { ok: false as const, error: errorMessage(e) };
        }
      },
    }),

    fetchPublicData: tool({
      description:
        "Downloads public data for the chronicle year (world/national events from Wikipedia, weather from ČHMÚ, election results and population from ČSÚ, municipal budget, Munipolis announcements). Without `sources` downloads everything that is missing. Takes up to a few minutes.",
      inputSchema: z.object({
        sources: z
          .array(z.enum(PUBLIC_SOURCES))
          .optional()
          .describe("Specific sources to download; omit for all missing."),
      }),
      execute: async ({ sources }) => {
        try {
          const toFetch =
            sources && sources.length > 0
              ? sources
              : await findMissingPublicSources(
                  sourcesDeps,
                  ctx.municipalityId,
                  ctx.year,
                );
          if (toFetch.length === 0) {
            return { ok: true as const, results: [], note: "Nothing missing." };
          }
          const results = await fetchPublicSources(
            sourcesDeps,
            {
              municipalityId: ctx.municipalityId,
              year: ctx.year,
              userId: ctx.userId,
              sources: toFetch,
            },
            (r) =>
              emit(ctx, {
                kind: "fetch-progress",
                label: r.label,
                ok: r.ok,
                created: r.created,
              }),
          );
          return { ok: true as const, results };
        } catch (e) {
          return { ok: false as const, error: errorMessage(e) };
        }
      },
    }),

    saveFacts: createSaveKnowledgeItemsTool(legacyToolContext),

    extractFromUrl: createExtractFromUrlTool(legacyToolContext),

    readChronicle: tool({
      description:
        "Reads the current chronicle text. Without `heading` returns the outline (all headings); with `heading` returns the full text of that section including subsections.",
      inputSchema: z.object({
        heading: z
          .string()
          .optional()
          .describe("Exact section heading text, without the # marks."),
      }),
      execute: async ({ heading }) => {
        const content = await loadContent(ctx);
        if (!content.trim()) {
          return { ok: true as const, empty: true, outline: [] };
        }
        if (!heading) {
          return {
            ok: true as const,
            empty: false,
            outline: outline(content),
            characters: content.length,
          };
        }
        const section = getSection(content, heading);
        if (section === null) {
          return {
            ok: false as const,
            error: `Section "${heading}" not found.`,
            outline: outline(content),
          };
        }
        return { ok: true as const, heading, text: section };
      },
    }),

    generateChronicle: tool({
      description:
        "Writes the chronicle text from the source materials using the full writing pipeline (curation, per-section writing, fact checking). Without `sectionIds` writes the whole chronicle and replaces its text; with `sectionIds` rewrites only those sections and keeps the rest. Takes several minutes. Only call when the user asked to write or regenerate.",
      inputSchema: z.object({
        sectionIds: z
          .array(z.string())
          .optional()
          .describe("Section ids from the section list; omit for all."),
        instructions: z
          .string()
          .max(1000)
          .optional()
          .describe("Extra wishes of the user for the writing, in Czech."),
      }),
      execute: async ({ sectionIds, instructions }, { abortSignal }) => {
        const ids = sectionIds?.length ? sectionIds : undefined;
        emit(ctx, { kind: "generation-started", sectionIds: ids ?? null });

        const warnings: string[] = [];
        let streamedError: string | undefined;
        try {
          await executeChronicleGeneration(
            {
              chronicleEntryRepository: c.chronicleEntryRepository,
              knowledgeItemRepository: c.knowledgeItemRepository,
              municipalityRepository: c.municipalityRepository,
              aiGenerationRepository: c.aiGenerationRepository,
              chroniclePreparationRepository: c.chroniclePreparationRepository,
              municipalitySourceRepository: c.municipalitySourceRepository,
              userRepository: c.userRepository,
              aiService: c.aiService,
              chmuService: c.chmuService,
            },
            {
              municipalityId: ctx.municipalityId,
              userId: ctx.userId,
              year: ctx.year,
              period: ctx.period ?? undefined,
              preparationId: ctx.preparationId,
              chronicleEntryId: ctx.entryId,
              sectionIds: ids,
              instructions,
            },
            (event) => {
              if ("text" in event) {
                emit(ctx, { kind: "generation-text", text: event.text });
              } else if ("totalSteps" in event) {
                emit(ctx, {
                  kind: "generation-step",
                  label: "Připravuji podklady",
                  totalSteps: event.totalSteps,
                });
              } else if ("curatingSection" in event) {
                emit(ctx, {
                  kind: "generation-step",
                  label: event.curatingSection,
                });
              } else if ("sectionStart" in event) {
                emit(ctx, {
                  kind: "generation-step",
                  label: `Píšu sekci „${event.sectionStart}“`,
                });
              } else if ("warnings" in event) {
                warnings.push(
                  ...event.warnings.map((w) => `${w.section}: ${w.warning}`),
                );
              } else if ("error" in event) {
                streamedError = event.error;
              }
            },
            abortSignal ?? new AbortController().signal,
          );
        } catch (e) {
          streamedError = errorMessage(e);
        }

        if (streamedError) {
          emit(ctx, {
            kind: "generation-finished",
            ok: false,
            error: streamedError,
          });
          return { ok: false as const, error: streamedError };
        }

        const content = await loadContent(ctx);
        emit(ctx, { kind: "generation-finished", ok: true });
        emit(ctx, { kind: "content-updated", content });
        return {
          ok: true as const,
          outline: outline(content),
          missingDataWarnings: warnings.slice(0, 20),
        };
      },
    }),

    readUpload: createReadUploadTool(c, () => ctx.municipalityId),

    writeSection: tool({
      description:
        "Has the chronicle writer rewrite one section, or write a new one at the end when the heading does not exist. Pass what should change and any new facts; the writer sees the current text of the section. Use for edits the user asked for.",
      inputSchema: z.object({
        heading: z
          .string()
          .describe("Heading of the section, without # marks."),
        instructions: z
          .string()
          .describe(
            "What the new text should do, in the user's terms: what to add, shorten, fix or change.",
          ),
        facts: z
          .array(z.string())
          .optional()
          .describe("New facts the section must contain, one per item."),
      }),
      execute: async ({ heading, instructions, facts }) => {
        try {
          const current = await loadContent(ctx);
          const existing = getSection(current, heading);
          const level =
            listSections(current).find(
              (s) => s.heading.toLowerCase() === heading.toLowerCase(),
            )?.level ?? 1;

          const { finalResult } = c.aiService.streamSectionDraft(
            ctx.writingModelId,
            {
              municipalityName: ctx.municipalityName,
              year: ctx.year,
              period: ctx.period,
              sectionName: heading,
              sectionDescription: `Section "${heading}" of the chronicle.`,
              items: (facts ?? []).map((fact) => ({
                title: fact,
                content: null,
                type: "fact",
                date: null,
                category: null,
              })),
              municipalityContext: ctx.municipalityContext,
              styleReference: ctx.styleReference,
              instructions: existing
                ? `${instructions}\n\nCurrent text of the section:\n${existing}`
                : instructions,
            },
          );
          const generated = (await finalResult).content.trim();
          if (!generated) {
            return {
              ok: false as const,
              error: "The writer returned no text.",
            };
          }
          const section = /^#{1,6}\s/.test(generated)
            ? generated
            : `${"#".repeat(level)} ${heading}\n\n${generated}`;

          const replaced = replaceSection(current, heading, section);
          const next =
            replaced ??
            (current.trim() ? `${current.trim()}\n\n${section}` : section);
          await saveContent(ctx, next);
          return {
            ok: true as const,
            action: replaced === null ? "appended" : "replaced",
          };
        } catch (e) {
          return { ok: false as const, error: errorMessage(e) };
        }
      },
    }),
  };
}
