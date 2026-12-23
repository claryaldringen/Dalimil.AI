/**
 * Tools available to the chronicle chat agent. Each tool wraps an existing use
 * case; progress that should show up in the chronicle column is written to the
 * UI message stream as transient `data-chronicle` parts.
 */

import { tool, type UIMessageStreamWriter } from "ai";
import { z } from "zod";
import type { Container } from "@/container";
import type { KnowledgeItem, Municipality } from "@/domain/entities";
import { NotFoundError } from "@/domain/errors";
import type { ActivityItem } from "@/lib/activity";
import type { ChronicleEvent, ChronicleUIMessage } from "@/lib/chronicle-chat";
import { offerChoicesInputSchema } from "@/lib/chat-parts";
import {
  getSection,
  listSections,
  replaceSection,
} from "@/lib/markdown-sections";
import { applyOutline, outlineInputSchema } from "@/lib/chronicle-outline";
import {
  ORIGIN_LABELS,
  loadYearMaterials,
  loadYearWebsite,
} from "@/application/chronicle/materials";
import {
  loadPublicData,
  publicDataAsItems,
  type PublicData,
} from "@/application/public-data/load-public-data";
import type { PublicSource } from "@/application/public-data/types";
import { hydroStationsOf } from "@/application/use-cases/fetch-hydro";
import {
  isDiscoveringContext,
  publicSourcesForChat,
} from "./chat-public-sources";
import { writeChronicle } from "@/application/chronicle/write-chronicle";
import { draftSection } from "@/application/chronicle/write-section";
import { planChronicle } from "@/application/chronicle/plan-chronicle";
import { researchYear } from "@/application/chronicle/research-year";
import {
  listMaterials,
  searchMaterials,
} from "@/application/chronicle/search-materials";
import { removeFacts } from "@/application/chronicle/remove-facts";
import { WORKFLOW_RULES } from "@/infrastructure/ai/prompts/chronicle-workflow";
import { chronicleContentAsMaterials } from "@/application/chronicle/chronicle-content";
import { createTemplateFromSource } from "@/application/chronicle/template-from-source";
import {
  saveTemplateChanges,
  templateChangeSchema,
} from "@/application/chronicle/template";
import { createReadUploadTool } from "./read-upload-tool";
import { createReadWebsiteTool } from "./read-website-tool";
import { createReadWebsiteDocumentsTool } from "./read-website-documents-tool";
import {
  createActivityReporter,
  itemCount,
  shortUrl,
  withoutActivity,
  type ActivityReporter,
} from "./activity-reporter";
import {
  createExtractFromUrlTool,
  createSaveKnowledgeItemsTool,
} from "@/infrastructure/ai/agent-tools";
import { buildLegacyToolContext } from "@/application/chronicle/tool-deps";
import {
  canWrite,
  chronicleAccess,
  paymentRequired,
} from "@/application/billing/chronicle-access";
import type { PaymentRequired } from "@/lib/chronicle-chat";

export interface ChronicleChatToolContext {
  entryId: string;
  municipalityId: string;
  userId: string;
  year: number;
  period: string | null;
  /** Model that writes chronicle text (the municipality's choice). */
  writingModelId: string;
  municipalityName: string;
  styleReference?: string;
  municipalityContext?: string | null;
  container: Container;
  writer: UIMessageStreamWriter<ChronicleUIMessage>;
  /** Runs background work (the website crawl); by default detached. */
  scheduleBackground?: (task: () => Promise<void>) => void;
}

function emit(ctx: ChronicleChatToolContext, event: ChronicleEvent) {
  ctx.writer.write({ type: "data-chronicle", data: event, transient: true });
}

const DISCOVERY_POLL_MS = 2000;
const DISCOVERY_MAX_WAIT_MS = 90_000;
const DISCOVERY_LABEL = "Zjišťuji údaje o obci (ČSÚ, ČHMÚ)";

/** What Dalimil says after the second reader, for a chapter or a section. */
const AFTER_REVIEW =
  "Say in one sentence what was corrected, in the user's terms, then ask the questions one at a time, the most important first – also when one is about something a source states implausibly – and ask one whose answers you can name, such as which of two years, with offerChoices";

/** What Dalimil says when a public source did not answer the writer or the planner. */
export const FAILED_SOURCES =
  "When `failedSources` is not empty, say in one sentence which chapter stayed without data because the source is not responding now, and offer to try again later with offerChoices; never ask the user for what a public source gives.";

/** What Dalimil says when writing waits for a payment; the app shows the payment itself. */
export const PAYMENT_REQUIRED =
  'When the result is `paymentRequired`, nothing was written: say in one sentence that the chronicle is ready to be written and that writing it is paid (with `reason` "exhausted": that further writing is paid). The app shows the price and how to pay, so say nothing more about it, and do not call the tool again until the user has paid.';

/**
 * What writing this chronicle has to be paid with first, or null when it may
 * be written. Asked once, before writing: writing that has started finishes.
 */
async function writingPayment(
  ctx: ChronicleChatToolContext,
): Promise<PaymentRequired | null> {
  const access = await chronicleAccess(ctx.container, ctx.entryId);
  return canWrite(access) ? null : paymentRequired(access);
}

/** `failedSources` for a tool's result, only when a source did not answer. */
function failedSourcesOf(failedSources: string[]) {
  return failedSources.length > 0 ? { failedSources } : {};
}

/**
 * Passes on only the public sources that are really downloaded: a search
 * served from the cache shows just what it found.
 */
function downloadsOnly(report: (item: ActivityItem) => void) {
  const downloading = new Set<string>();
  return (item: ActivityItem) => {
    if (item.state === "running") downloading.add(item.label);
    if (downloading.has(item.label)) report(item);
  };
}

async function findMunicipality(
  ctx: ChronicleChatToolContext,
): Promise<Municipality> {
  const municipality = await ctx.container.municipalityRepository.findById(
    ctx.municipalityId,
  );
  if (!municipality)
    throw new NotFoundError("Municipality", ctx.municipalityId);
  return municipality;
}

/** Waits `ms`, or rejects with the abort reason once aborted. */
function pause(ms: number, abortSignal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (abortSignal?.aborted) return reject(abortSignal.reason);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortSignal?.reason);
    };
    const timer = setTimeout(() => {
      abortSignal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    abortSignal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Waits while the municipality's context discovery runs: it sets the codes
 * that elections, population and weather need, so loading public data before
 * it ends would skip or fail them. The turn's abort ends the wait.
 */
async function waitForContextDiscovery(
  ctx: ChronicleChatToolContext,
  activity: ActivityReporter,
  abortSignal?: AbortSignal,
): Promise<void> {
  const busy = async () =>
    isDiscoveringContext(
      await ctx.container.municipalityRepository.findById(ctx.municipalityId),
    );
  if (!(await busy())) return;
  activity.report({ label: DISCOVERY_LABEL, state: "running" });
  let waited = 0;
  let stillBusy = true;
  try {
    while (stillBusy && waited < DISCOVERY_MAX_WAIT_MS) {
      await pause(DISCOVERY_POLL_MS, abortSignal);
      waited += DISCOVERY_POLL_MS;
      stillBusy = await busy();
    }
  } catch (e) {
    activity.report({
      label: DISCOVERY_LABEL,
      state: "failed",
      note: "přerušeno",
    });
    throw e;
  }
  activity.report(
    stillBusy
      ? {
          label: DISCOVERY_LABEL,
          state: "failed",
          note: "Trvá to déle, pokračuji bez nich.",
        }
      : { label: DISCOVERY_LABEL, state: "done" },
  );
}

/** extractFromUrl that shows the page it reads. */
function withPageActivity(
  ctx: ChronicleChatToolContext,
  inner: ReturnType<typeof createExtractFromUrlTool>,
) {
  return tool({
    description: inner.description,
    inputSchema: inner.inputSchema,
    execute: async (input: { url: string }, options) => {
      const activity = createActivityReporter(ctx.writer, options.toolCallId);
      const page = { label: shortUrl(input.url), href: input.url };
      activity.report({ ...page, state: "running" });
      const result = (await inner.execute!(input, options)) as {
        success: boolean;
        itemsCreated?: number;
        error?: string;
      };
      activity.report({
        ...page,
        state: result.success ? "done" : "failed",
        note: !result.success
          ? result.error
          : result.itemsCreated
            ? itemCount(result.itemsCreated)
            : "nic pro kroniku",
      });
      return { ...result, activity: activity.items() };
    },
  });
}

/** readUpload that shows the file it read. */
function withFileActivity(
  ctx: ChronicleChatToolContext,
  inner: ReturnType<typeof createReadUploadTool>,
) {
  return tool({
    description: inner.description,
    inputSchema: inner.inputSchema,
    execute: async (input: { uploadId: string; query?: string }, options) => {
      const activity = createActivityReporter(ctx.writer, options.toolCallId);
      const result = (await inner.execute!(input, options)) as {
        ok: boolean;
        fileName?: string;
        error?: string;
      };
      activity.report({
        label: result.fileName ?? "Soubor",
        state: result.ok ? "done" : "failed",
        ...(result.ok
          ? input.query
            ? { note: `hledáno: ${input.query}` }
            : {}
          : { note: "Soubor se nepodařilo přečíst." }),
      });
      return { ...result, activity: activity.items() };
    },
  });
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

  const legacyToolContext = buildLegacyToolContext(c, {
    municipalityId: ctx.municipalityId,
    year: ctx.year,
    userId: ctx.userId,
  });

  return {
    getSources: tool({
      description:
        "Returns what the writer has for this year: the user's materials by origin, how many extracts of the municipality's website, and which public sources apply (with the reason when one does not). It downloads nothing: the writer gets the applicable public sources when it writes, if the source responds. Call this before saying what is available.",
      inputSchema: z.object({}),
      execute: async () => {
        try {
          const [items, website, municipality, hydroStations] =
            await Promise.all([
              loadYearMaterials(c, ctx.municipalityId, ctx.year),
              loadYearWebsite(c, ctx.municipalityId, ctx.year),
              findMunicipality(ctx),
              hydroStationsOf(
                c.municipalitySourceRepository,
                ctx.municipalityId,
              ),
            ]);
          const byOrigin: Record<string, number> = {};
          for (const item of items) {
            const origin = ORIGIN_LABELS[item.sourceType] ?? item.sourceType;
            byOrigin[origin] = (byOrigin[origin] ?? 0) + 1;
          }
          return {
            ok: true as const,
            materials: { total: items.length, byOrigin },
            website: { items: website.length },
            publicData: publicSourcesForChat(
              { ...municipality, hydroStations },
              ctx.year,
            ).map(({ label, applies, reason }) => ({
              label,
              applies,
              ...(reason !== undefined && { reason }),
            })),
          };
        } catch (e) {
          return { ok: false as const, error: errorMessage(e) };
        }
      },
    }),

    removeFacts: tool({
      description:
        "Removes facts that turned out wrong from the materials. A fact you found on the internet remove yourself, without asking; a fact the user told you only when they ask or agree. Ids come from saveFacts and searchMaterials. Materials from files or the municipality's website cannot be removed.",
      inputSchema: z.object({
        ids: z.array(z.string()).min(1).describe("Ids of the facts."),
        userAsked: z
          .boolean()
          .describe(
            "true only when the user asked to remove these facts or agreed.",
          ),
      }),
      execute: async ({ ids, userAsked }) =>
        removeFacts(c, { municipalityId: ctx.municipalityId, ids, userAsked }),
    }),

    searchMaterials: tool({
      description:
        "Searches everything the writer sees for the year: what the user gave, the municipality's website and the public data (events, weather, water levels, elections, population, budget) – for words such as a name, a place or an event – and returns the matching items with their date and source. Search here before asking the user about something these may already say. The year's events in the Czech Republic and in the world are in the public data: list them all with `events` (words narrow them) before you write about them or look for them on the internet. Takes up to a few minutes when the public data is not loaded yet. `failedSources` names public sources that are not responding now: never ask the user for what they give.",
      inputSchema: z
        .object({
          query: z
            .string()
            .optional()
            .describe('Words to look for, e.g. "hřiště tábořiště".'),
          events: z
            .enum(["czech-republic", "world"])
            .optional()
            .describe(
              "List the year's events in the Czech Republic or in the world.",
            ),
        })
        .refine((v) => Boolean(v.query?.trim()) || Boolean(v.events), {
          message: "Give query or events.",
        }),
      execute: async ({ query, events }, { toolCallId, abortSignal }) => {
        const activity = createActivityReporter(ctx.writer, toolCallId);
        // From the loader's cache when the writer or a search had it.
        const loadPublic = async (sources?: PublicSource[]) =>
          loadPublicData(c, {
            municipality: await findMunicipality(ctx),
            year: ctx.year,
            abortSignal,
            report: downloadsOnly(activity.report),
            sources,
          });
        let items: KnowledgeItem[];
        let publicData: PublicData;
        if (events) {
          // The events come from Wikipedia only: no wait for the weather.
          publicData = await loadPublic(["wikipedia"]);
          const category = events === "czech-republic" ? "national" : "world";
          items = publicDataAsItems(publicData).filter(
            (i) => i.category === category,
          );
        } else {
          // Like the writer: the codes discovery finds decide the sources.
          await waitForContextDiscovery(ctx, activity, abortSignal);
          const [materials, website, data] = await Promise.all([
            loadYearMaterials(c, ctx.municipalityId, ctx.year),
            loadYearWebsite(c, ctx.municipalityId, ctx.year),
            loadPublic(),
          ]);
          publicData = data;
          items = [...materials, ...website, ...publicDataAsItems(data)];
        }
        const result = query?.trim()
          ? searchMaterials(items, query)
          : listMaterials(items);
        activity.report({
          label: query?.trim()
            ? `„${query.trim()}“`
            : events === "czech-republic"
              ? "Události roku v Česku"
              : "Události roku ve světě",
          state: "done",
          note: result.total ? itemCount(result.total) : "nic nenalezeno",
        });
        return {
          ok: true as const,
          ...result,
          ...failedSourcesOf(publicData.failed.map((f) => f.label)),
          activity: activity.items(),
        };
      },
      toModelOutput: withoutActivity,
    }),

    saveFacts: createSaveKnowledgeItemsTool(legacyToolContext),

    extractFromUrl: withPageActivity(
      ctx,
      createExtractFromUrlTool(legacyToolContext),
    ),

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

    useOlderChronicle: tool({
      description:
        "Takes the municipality's template from a chronicle – a file the user attached (uploadId) or a link (url), the municipality's older chronicle or another one whose style the user likes: its chapters, its style or both, as the user chose. A file's content stays among the materials only with keepMaterials (the user wants its facts too, e.g. a chronicle of this very year). Ask the user both before you call it. Takes a minute or two.",
      inputSchema: z
        .object({
          uploadId: z
            .string()
            .optional()
            .describe("Upload id from the attachment note."),
          url: z.string().url().optional().describe("Link to the chronicle."),
          replaceExisting: z
            .boolean()
            .describe(
              "true only after the user agreed to replace the existing template.",
            ),
          take: z
            .enum(["chapters-and-style", "style", "chapters"])
            .describe("What the user wants from this chronicle."),
          keepMaterials: z
            .boolean()
            .describe(
              "true when the user wants the file's content among the materials too; false for a link.",
            ),
        })
        .refine((v) => Boolean(v.uploadId) !== Boolean(v.url), {
          message: "Give either uploadId or url.",
        }),
      execute: async ({
        uploadId,
        url,
        replaceExisting,
        take,
        keepMaterials,
      }) => {
        try {
          const result = await createTemplateFromSource(c, {
            municipalityId: ctx.municipalityId,
            source: uploadId ? { uploadId } : { url: url! },
            replaceExisting,
            take,
            keepMaterials,
          });
          if (!result.ok) return result;
          return {
            ok: true as const,
            chapters: result.template.chapters.map((ch) => ({
              name: ch.name,
              children: ch.children.map((child) => child.name),
            })),
            style: result.style,
            removedMaterials: result.removedMaterials,
            materials: result.materials,
          };
        } catch (e) {
          return { ok: false as const, error: errorMessage(e) };
        }
      },
    }),

    useChronicleContent: tool({
      description:
        "Puts the content of the chronicle the template was taken from (upload id from the attachment note) among the materials, or takes it out again – when the user wants its facts used, or no longer. Reading it in takes a minute.",
      inputSchema: z.object({
        uploadId: z.string().describe("Upload id from the attachment note."),
        use: z
          .boolean()
          .describe("true: among the materials; false: out of them."),
      }),
      execute: async ({ uploadId, use }) => {
        try {
          return await chronicleContentAsMaterials(c, {
            municipalityId: ctx.municipalityId,
            userId: ctx.userId,
            uploadId,
            use,
            year: ctx.year,
          });
        } catch (e) {
          return { ok: false as const, error: errorMessage(e) };
        }
      },
    }),

    saveTemplate: tool({
      description:
        "Saves the municipality's template – for chapter changes the user wants for all later years too, or a style the user describes in words (style fields). Send all chapters in order. A chapter that stays as it is needs only its name: it keeps what the template says about it. Give a description only for a new chapter or one whose content changes; style fields you leave out stay as they are.",
      inputSchema: z.object({
        template: templateChangeSchema,
        replaceExisting: z.boolean(),
      }),
      execute: async ({ template, replaceExisting }) => {
        try {
          const saved = await saveTemplateChanges(
            c,
            ctx.municipalityId,
            template,
            replaceExisting,
          );
          if (!saved.ok) {
            return {
              ok: false as const,
              error:
                "Obec už vzor má. Zeptejte se uživatele, jestli ho nahradit.",
            };
          }
          return {
            ok: true as const,
            chapters: saved.template.chapters.map((ch) => ch.name),
          };
        } catch (e) {
          return { ok: false as const, error: errorMessage(e) };
        }
      },
    }),

    researchYear: tool({
      description:
        "Looks up on the internet what was published about the municipality in the chronicle's year outside its own website – the regional press, results of competitions and of its clubs' sport, fire brigades' interventions, how the year's events went – and saves what it finds for the writer, each fact with its page. Takes a few minutes. Call it once, after the municipality's website and its documents are read and before planChronicle; say in a sentence what it found (`saved`), or that it found nothing.",
      inputSchema: z.object({}),
      execute: async (_input, { abortSignal, toolCallId }) => {
        const activity = createActivityReporter(ctx.writer, toolCallId);
        try {
          const result = await researchYear(c, {
            entryId: ctx.entryId,
            municipalityId: ctx.municipalityId,
            userId: ctx.userId,
            abortSignal,
            report: activity.report,
          });
          return { ok: true as const, ...result, activity: activity.items() };
        } catch (e) {
          return {
            ok: false as const,
            error: errorMessage(e),
            activity: activity.items(),
          };
        }
      },
      toModelOutput: withoutActivity,
    }),

    planChronicle: tool({
      description: `Plans this year: from all materials and the chapters proposes extra chapters for what was special about the year (with the reason) and lists the information missing per chapter. Takes up to a few minutes. Present the proposed chapters with their reasons, then ask about the missing information one question at a time and save each answer with saveFacts. ${WORKFLOW_RULES.askForPeople} Offer that choice with offerChoices. ${WORKFLOW_RULES.extraChaptersThisYearOnly} When the user agrees on the chapters, call setChapters with the whole outline. ${FAILED_SOURCES}`,
      inputSchema: z.object({}),
      execute: async (_input, { abortSignal, toolCallId }) => {
        const activity = createActivityReporter(ctx.writer, toolCallId);
        try {
          await waitForContextDiscovery(ctx, activity, abortSignal);
          const { failedSources, ...plan } = await planChronicle(c, {
            entryId: ctx.entryId,
            municipalityId: ctx.municipalityId,
            abortSignal,
            report: activity.report,
          });
          return {
            ok: true as const,
            ...plan,
            ...failedSourcesOf(failedSources),
            activity: activity.items(),
          };
        } catch (e) {
          return {
            ok: false as const,
            error: errorMessage(e),
            activity: activity.items(),
          };
        }
      },
      toModelOutput: withoutActivity,
    }),

    setChapters: tool({
      description:
        "Writes the agreed chapters of this chronicle as headings (# chapters, ## subchapters), in this order – for this year only; saveTemplate changes them for later years too. Chapters keep their text; a chapter with text missing from the outline stays and is returned in keptWithText.",
      inputSchema: z.object({ outline: outlineInputSchema }),
      execute: async ({ outline }) => {
        try {
          const applied = applyOutline(await loadContent(ctx), outline);
          await saveContent(ctx, applied.content);
          return { ok: true as const, keptWithText: applied.keptWithText };
        } catch (e) {
          return { ok: false as const, error: errorMessage(e) };
        }
      },
    }),

    writeChronicle: tool({
      description: `Writes the chronicle chapter by chapter from all materials. Without \`chapters\` fills every chapter that has no text yet; with \`chapters\` rewrites those chapters. ${WORKFLOW_RULES.writeOnlyWhenAsked} ${WORKFLOW_RULES.fillEmptyChapters} When the plan's questions are still open, say briefly what is unknown and ask first with offerChoices: { "id": "ask", "label": "Nejdřív se zeptejte" } and { "id": "write", "label": "Napište to s tím, co je" }. Before writing say it takes a few minutes and they can watch it on the right; afterwards say which chapters were written, which failed and which were left as they were. Always name the chapters in \`empty\`: they have only their heading, because nothing is known about them for this year – never pass over them. Ask what happened in the municipality in those areas; when the user knows nothing either, offer with offerChoices to leave the chapter out of this year's chronicle (setChapters) or to keep its heading. Never remove a chapter on your own. Each written chapter is read by a second reader: \`reviews\` lists per chapter what it corrected (\`fixes\`) and \`questions\` only the user can answer. ${AFTER_REVIEW}. After writing the whole chronicle ask at most three and offer the rest. Say nothing about the reader for a chapter whose \`reviewed\` is false. After several chapters are written, the whole chronicle is read once more: \`wholeRead.fixes\` lists what was removed or shortened because another chapter tells it – say so in one sentence, without listing them; say nothing when it is null or empty. ${FAILED_SOURCES} ${PAYMENT_REQUIRED}`,
      inputSchema: z.object({
        chapters: z
          .array(z.string().max(120))
          .max(40)
          .optional()
          .describe("Chapter headings to (re)write; omit for all empty ones."),
        instructions: z
          .string()
          .max(1000)
          .optional()
          .describe("Extra wishes of the user for the writing, in Czech."),
      }),
      execute: async (
        { chapters, instructions },
        { abortSignal, toolCallId },
      ) => {
        const payment = await writingPayment(ctx);
        if (payment) return payment;
        const activity = createActivityReporter(ctx.writer, toolCallId);
        try {
          await waitForContextDiscovery(ctx, activity, abortSignal);
          const { failedSources, ...result } = await writeChronicle(
            c,
            {
              entryId: ctx.entryId,
              municipalityId: ctx.municipalityId,
              chapters,
              instructions,
              abortSignal: abortSignal ?? new AbortController().signal,
              report: activity.report,
            },
            (event) => emit(ctx, event),
          );
          return {
            ...result,
            ...failedSourcesOf(failedSources),
            activity: activity.items(),
          };
        } catch (e) {
          const error = errorMessage(e);
          emit(ctx, { kind: "generation-finished", ok: false, error });
          return { ok: false as const, error };
        }
      },
      toModelOutput: withoutActivity,
    }),

    readUpload: withFileActivity(
      ctx,
      createReadUploadTool(c, (id) => id === ctx.municipalityId),
    ),

    readWebsite: createReadWebsiteTool({
      container: c,
      municipalityId: ctx.municipalityId,
      userId: ctx.userId,
      writer: ctx.writer as unknown as Parameters<
        typeof createReadWebsiteTool
      >[0]["writer"],
      scheduleBackground:
        ctx.scheduleBackground ??
        ((task) => {
          void task();
        }),
    }),

    readWebsiteDocuments: createReadWebsiteDocumentsTool({
      container: c,
      municipalityId: ctx.municipalityId,
      userId: ctx.userId,
      year: ctx.year,
      writer: ctx.writer as unknown as Parameters<
        typeof createReadWebsiteDocumentsTool
      >[0]["writer"],
    }),

    offerChoices: tool({
      description:
        "Shows a question with up to six buttons; the user's click comes back as { chosen: <option id> }. Whenever you offer the user a choice between answers you can name – ways to go on, variants of a fix, which of two numbers to use, whether to ask first or write with what there is – ask with it instead of writing the options in your reply: the question in `question`, each option as a short label in the user's words. Ask in the text only what the user has to tell you in their own words, such as a name or a date.",
      inputSchema: offerChoicesInputSchema,
    }),

    writeSection: tool({
      description: `Has the chronicle writer write one section anew, or a new one at the end when the heading does not exist. The writer sees all the year's materials and the whole current text; pass what should change and the facts the user told you. It takes names, numbers and dates from the materials itself: never tell it to keep or copy names, numbers or dates from the current text, which may be older than the materials. Returns the new text of the section – tell the user from it what the section now says. Use for edits the user asked for. The new text is read by a second reader before it is saved: \`fixes\` lists what it corrected, \`questions\` what only the user can answer. ${AFTER_REVIEW}. Say nothing about the reader when \`reviewed\` is false. ${FAILED_SOURCES} ${PAYMENT_REQUIRED}`,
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
          .describe(
            "Facts the user told you that the section must contain, one per item.",
          ),
      }),
      execute: async (
        { heading, instructions, facts },
        { abortSignal, toolCallId },
      ) => {
        const payment = await writingPayment(ctx);
        if (payment) return payment;
        const activity = createActivityReporter(ctx.writer, toolCallId);
        try {
          await waitForContextDiscovery(ctx, activity, abortSignal);
          const {
            text: section,
            review,
            failedSources,
          } = await draftSection(c, {
            entryId: ctx.entryId,
            municipalityId: ctx.municipalityId,
            heading,
            instructions,
            facts,
            abortSignal,
            report: activity.report,
          });

          // Re-read: the user may have edited elsewhere while the writer ran.
          const fresh = await loadContent(ctx);
          const replaced = replaceSection(fresh, heading, section);
          const next =
            replaced ??
            (fresh.trim() ? `${fresh.trim()}\n\n${section}` : section);
          await saveContent(ctx, next);
          return {
            ok: true as const,
            action: replaced === null ? "appended" : "replaced",
            text: section,
            reviewed: review.reviewed,
            fixes: review.fixes,
            questions: review.questions,
            ...failedSourcesOf(failedSources),
            activity: activity.items(),
          };
        } catch (e) {
          return { ok: false as const, error: errorMessage(e) };
        }
      },
      toModelOutput: withoutActivity,
    }),
  };
}
