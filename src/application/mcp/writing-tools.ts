import { z } from "zod";
import type { ChronicleEntry } from "@/domain/entities";
import { appendActionNote } from "@/application/chat/external-conversation";
import { ensurePreparation } from "@/application/chronicle/preparation";
import {
  describeTemplate,
  templateInputSchema,
  templateToStyleText,
  type TemplateInput,
} from "@/application/chronicle/template";
import {
  buildLegacyToolContext,
  buildSourcesDeps,
} from "@/application/chronicle/tool-deps";
import {
  PUBLIC_SOURCES,
  fetchPublicSources,
  findMissingPublicSources,
  type PublicSource,
} from "@/application/use-cases/chronicle-sources";
import { createExtractFromUrlTool } from "@/infrastructure/ai/agent-tools/extract-from-url-tool";
import {
  KNOWLEDGE_CATEGORIES,
  createSaveKnowledgeItemsTool,
  saveKnowledgeItemsInputSchema,
} from "@/infrastructure/ai/agent-tools/save-knowledge-items-tool";
import { applyOutline, type OutlineChapter } from "@/lib/chronicle-outline";
import { contentVersion } from "@/lib/content-version";
import { replaceSection } from "@/lib/markdown-sections";
import { loadOwnChronicle } from "./chronicle-access";
import type { McpContext, McpToolDef } from "./mcp-context";
import { runAiSdkTool } from "./run-ai-sdk-tool";

/**
 * MCP tools that change the chronicle or its materials. Text is saved only
 * against the version the caller read; every change leaves a note in the
 * chronicle's conversation, so the app shows what the tool did.
 */

const STALE_VERSION =
  "Kronika se mezitím změnila. Načtěte ji znovu (read_chronicle) a změnu udělejte znovu.";

const chronicleId = z
  .string()
  .min(1)
  .describe("Chronicle id from list_chronicles or create_chronicle.");
const version = z
  .string()
  .min(1)
  .describe(
    "The latest version you know: from open_chronicle, read_chronicle or your last save (each save returns the new version).",
  );

const headingSchema = z.string().trim().min(1).max(120);
const outlineSchema = z
  .array(
    z.object({
      heading: headingSchema,
      children: z.array(z.object({ heading: headingSchema })).optional(),
    }),
  )
  .min(1)
  .max(40);

export function writingTools(ctx: McpContext): McpToolDef[] {
  const { container: c } = ctx;
  const source = ctx.client === "generic" ? "mcp" : "claude-code";

  const note = async (entryId: string, text: string) => {
    await appendActionNote(c, { entryId, note: text, source });
  };

  /** Saves new text when `expected` is still the current version. */
  const saveText = async (
    entry: ChronicleEntry,
    expected: string,
    next: (current: string) => string,
    noteText: string,
  ) => {
    const current = entry.content ?? "";
    if (expected !== contentVersion(current)) {
      return { ok: false as const, error: STALE_VERSION };
    }
    const content = next(current);
    await c.chronicleEntryRepository.update(entry.id, { content });
    await note(entry.id, noteText);
    return { ok: true as const, version: contentVersion(content) };
  };

  const legacyContext = async (entry: ChronicleEntry) =>
    buildLegacyToolContext(c, {
      municipalityId: ctx.municipalityId,
      year: entry.year,
      userId: ctx.userId,
      preparationId: await ensurePreparation(c, entry, ctx.userId),
    });

  return [
    {
      name: "save_section",
      description:
        "Saves one chapter: content is Markdown starting with the chapter heading (# Name). Replaces that chapter, or adds it at the end when the text does not have it yet.",
      inputSchema: {
        chronicleId,
        version,
        heading: headingSchema.describe("Chapter heading without the # marks."),
        content: z.string().min(1).max(100_000),
      },
      handler: async (input: {
        chronicleId: string;
        version: string;
        heading: string;
        content: string;
      }) => {
        const entry = await loadOwnChronicle(ctx, input.chronicleId);
        return saveText(
          entry,
          input.version,
          (current) => {
            const replaced = replaceSection(
              current,
              input.heading,
              input.content,
            );
            if (replaced !== null) return replaced;
            const chapter = /^#{1,6}\s/.test(input.content.trimStart())
              ? input.content.trim()
              : `# ${input.heading}\n\n${input.content.trim()}`;
            return current.trim() ? `${current.trim()}\n\n${chapter}` : chapter;
          },
          `Zapsáno: ${input.heading}`,
        );
      },
    },
    {
      name: "save_chronicle",
      description:
        "Saves the whole chronicle text (Markdown). Only for changes across the whole text; use save_section for a chapter.",
      inputSchema: {
        chronicleId,
        version,
        content: z.string().max(500_000),
      },
      handler: async (input: {
        chronicleId: string;
        version: string;
        content: string;
      }) => {
        const entry = await loadOwnChronicle(ctx, input.chronicleId);
        return saveText(
          entry,
          input.version,
          () => input.content,
          "Uložena celá kronika",
        );
      },
    },
    {
      name: "set_chapters",
      description:
        "Writes the agreed outline into the chronicle as headings (# chapters, ## subchapters), in this order. Chapters keep their text; a chapter with text missing from the outline stays and is returned in keptWithText.",
      inputSchema: { chronicleId, version, outline: outlineSchema },
      handler: async (input: {
        chronicleId: string;
        version: string;
        outline: OutlineChapter[];
      }) => {
        const entry = await loadOwnChronicle(ctx, input.chronicleId);
        let keptWithText: string[] = [];
        const result = await saveText(
          entry,
          input.version,
          (current) => {
            const applied = applyOutline(current, input.outline);
            keptWithText = applied.keptWithText;
            return applied.content;
          },
          "Osnova kapitol upravena",
        );
        return result.ok ? { ...result, keptWithText } : result;
      },
    },
    {
      name: "save_template",
      description:
        "Saves the municipality's chronicle template (chapters and style taken from an older chronicle). Only after the user agreed with it. Replacing an existing template needs replaceExisting: true, after asking the user.",
      inputSchema: {
        template: templateInputSchema,
        replaceExisting: z.boolean(),
        chronicleId: chronicleId.optional(),
      },
      handler: async (input: {
        template: TemplateInput;
        replaceExisting: boolean;
        chronicleId?: string;
      }) => {
        const entry = input.chronicleId
          ? await loadOwnChronicle(ctx, input.chronicleId)
          : null;
        const municipality = await c.municipalityRepository.findById(
          ctx.municipalityId,
        );
        if (
          municipality?.chronicleStyleText?.trim() &&
          !input.replaceExisting
        ) {
          return {
            ok: false as const,
            error:
              "Obec už vzor má. Zeptejte se uživatele, jestli ho nahradit, a pak pošlete replaceExisting: true.",
          };
        }
        const styleText = templateToStyleText(input.template);
        await c.municipalityRepository.update(ctx.municipalityId, {
          chronicleStyleText: styleText,
        });
        if (entry) await note(entry.id, "Uložen vzor kroniky");
        return {
          ok: true as const,
          chapters: describeTemplate(styleText).chapters.map((ch) => ch.name),
        };
      },
    },
    {
      name: "save_facts",
      description:
        "Saves facts the user told you (answers to your questions) as materials of the chronicle year.",
      inputSchema: {
        chronicleId,
        items: saveKnowledgeItemsInputSchema.shape.items,
      },
      handler: async (input: {
        chronicleId: string;
        items: z.infer<typeof saveKnowledgeItemsInputSchema>["items"];
      }) => {
        const entry = await loadOwnChronicle(ctx, input.chronicleId);
        const result = await runAiSdkTool(
          createSaveKnowledgeItemsTool(await legacyContext(entry)),
          { items: input.items },
        );
        if (result.success) {
          await note(entry.id, `Uloženo údajů: ${result.created}`);
        }
        return result;
      },
    },
    {
      name: "extract_from_url",
      description:
        "Downloads a web page (e.g. a news item on the municipality's website) and saves what it finds as materials.",
      inputSchema: { chronicleId, url: z.string().url() },
      handler: async (input: { chronicleId: string; url: string }) => {
        const entry = await loadOwnChronicle(ctx, input.chronicleId);
        const result = await runAiSdkTool(
          createExtractFromUrlTool(await legacyContext(entry)),
          { url: input.url },
        );
        if (result.success) {
          await note(entry.id, `Přečtena stránka: ${input.url}`);
        }
        return result;
      },
    },
    {
      name: "fetch_public_data",
      description:
        "Downloads public data for the chronicle year (world and national events, weather, elections, population, municipal budget, municipal announcements). Without sources downloads everything that is missing. Takes up to a few minutes.",
      inputSchema: {
        chronicleId,
        sources: z.array(z.enum(PUBLIC_SOURCES)).optional(),
      },
      handler: async (input: {
        chronicleId: string;
        sources?: PublicSource[];
      }) => {
        const entry = await loadOwnChronicle(ctx, input.chronicleId);
        const deps = buildSourcesDeps(c);
        const toFetch = input.sources?.length
          ? input.sources
          : await findMissingPublicSources(
              deps,
              ctx.municipalityId,
              entry.year,
            );
        if (toFetch.length === 0) {
          return { ok: true as const, results: [], note: "Nothing missing." };
        }
        const results = await fetchPublicSources(deps, {
          municipalityId: ctx.municipalityId,
          year: entry.year,
          userId: ctx.userId,
          sources: toFetch,
        });
        const fetched = results.filter((r) => r.ok).map((r) => r.label);
        if (fetched.length > 0) {
          await note(entry.id, `Staženo: ${fetched.join(", ")}`);
        }
        return { ok: true as const, results };
      },
    },
    {
      name: "add_document",
      description:
        "Saves a document from the user's computer that matters for the chronicle (minutes, a newsletter, a report) as one material: its text, title and date. Never for an older chronicle.",
      inputSchema: {
        chronicleId,
        title: z.string().trim().min(1).max(200),
        text: z.string().min(1).max(50_000),
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe("YYYY-MM-DD"),
        category: z.enum(KNOWLEDGE_CATEGORIES).optional(),
      },
      handler: async (input: {
        chronicleId: string;
        title: string;
        text: string;
        date?: string;
        category?: (typeof KNOWLEDGE_CATEGORIES)[number];
      }) => {
        const entry = await loadOwnChronicle(ctx, input.chronicleId);
        const item = await c.knowledgeItemRepository.create({
          municipalityId: ctx.municipalityId,
          title: input.title,
          content: input.text,
          type: "document_excerpt",
          category: input.category ?? null,
          sourceType: "external",
          sourceId: null,
          sourceUrl: null,
          contentHash: null,
          date: input.date ? new Date(`${input.date}T00:00:00`) : null,
          dateEnd: null,
          confidence: 0.8,
          verified: false,
          relevance: 0.8,
          tags: ["claude-code"],
          metadata: {},
          createdBy: ctx.userId,
        });
        await note(entry.id, `Přidán podklad: ${input.title}`);
        return { ok: true as const, materialId: item.id };
      },
    },
  ];
}
