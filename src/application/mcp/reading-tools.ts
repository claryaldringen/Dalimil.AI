import { z } from "zod";
import { NotFoundError } from "@/domain/errors";
import { createChronicle } from "@/application/use-cases/create-chronicle";
import { loadChronicleConversation } from "@/application/use-cases/run-chronicle-chat";
import {
  loadYearMaterials,
  loadYearWebsite,
  paginateMaterials,
} from "@/application/chronicle/materials";
import {
  loadPublicData,
  publicDataAsItems,
} from "@/application/public-data/load-public-data";
import { describeTemplate } from "@/application/chronicle/template";
import { conversationAsText } from "@/application/chat/external-conversation";
import { createReadUploadTool } from "@/application/chat/read-upload-tool";
import { buildChronicleGuide } from "@/infrastructure/ai/prompts/chronicle-guide";
import { contentVersion } from "@/lib/content-version";
import { getSection, listSections } from "@/lib/markdown-sections";
import { loadOwnChronicle } from "./chronicle-access";
import { runAiSdkTool } from "./run-ai-sdk-tool";
import {
  NO_MUNICIPALITY,
  type McpContext,
  type McpToolDef,
} from "./mcp-context";

/**
 * Claude Code shows at most ~25k tokens of one tool result, so the big
 * fields of open_chronicle are capped; the rest is read with read_chronicle.
 */
const OPEN_CONTENT_MAX_CHARS = 30_000;
const OPEN_CONVERSATION_MAX_CHARS = 20_000;
const UPLOAD_NOTE_CHARS = 200;
/** Page 1 of read_materials lists this many of the newest uploads. */
const LISTED_UPLOADS = 50;

/** The template's chapters by name; their descriptions are in the guide. */
function templateOutline(
  styleText: string | null,
  municipalityName?: string | null,
) {
  const { isDefault, chapters } = describeTemplate(styleText, municipalityName);
  return {
    isDefault,
    chapters: chapters.map((chapter) => ({
      name: chapter.name,
      children: chapter.children.map((child) => child.name),
    })),
  };
}

function outline(content: string): string[] {
  return listSections(content).map(
    (s) => `${"#".repeat(s.level)} ${s.heading}`,
  );
}

const chronicleId = z
  .string()
  .min(1)
  .describe("Chronicle id from list_chronicles or create_chronicle.");

export function readingTools(ctx: McpContext): McpToolDef[] {
  const { container: c } = ctx;

  /** The user's municipalities, oldest membership first. */
  const myMunicipalities = async () => {
    const ids = await c.municipalityMemberRepository.findMunicipalityIds(
      ctx.userId,
    );
    const found = await c.municipalityRepository.findByIds(ids);
    return ids.flatMap((id) => found.filter((m) => m.id === id));
  };

  return [
    {
      name: "list_chronicles",
      description:
        "Lists the chronicles of all the user's municipalities (one per year and municipality as a rule).",
      inputSchema: {},
      handler: async () => {
        const municipalities = await myMunicipalities();
        if (municipalities.length === 0) {
          return { chronicles: [], note: NO_MUNICIPALITY };
        }
        const lists = await Promise.all(
          municipalities.map(async (m) =>
            (await c.chronicleEntryRepository.findByMunicipality(m.id)).map(
              (e) => ({
                chronicleId: e.id,
                year: e.year,
                title: e.title,
                municipality: m.name,
                status: e.status,
                characters: e.content?.length ?? 0,
              }),
            ),
          ),
        );
        return { chronicles: lists.flat() };
      },
    },
    {
      name: "create_chronicle",
      description:
        "Creates an empty chronicle for a year. Only after the user agreed, and only when list_chronicles has none for that year and municipality. When the user has more than one municipality, name it (its name as list_chronicles shows it).",
      inputSchema: {
        year: z
          .number()
          .int()
          .min(1900)
          .max(new Date().getFullYear() + 1),
        municipality: z
          .string()
          .min(1)
          .max(200)
          .optional()
          .describe(
            "Name of one of the user's municipalities; needed when there are several.",
          ),
      },
      handler: async ({
        year,
        municipality: wanted,
      }: {
        year: number;
        municipality?: string;
      }) => {
        const municipalities = await myMunicipalities();
        if (municipalities.length === 0) {
          return { ok: false, error: NO_MUNICIPALITY };
        }
        const names = municipalities.map((m) => m.name).join(", ");
        const target = wanted
          ? municipalities.find(
              (m) => m.id === wanted || m.name === wanted.trim(),
            )
          : municipalities.length === 1
            ? municipalities[0]
            : undefined;
        if (!target) {
          return {
            ok: false,
            error: wanted
              ? `Obec „${wanted}“ mezi vašimi obcemi není. Vaše obce: ${names}.`
              : `Pro kterou obec kroniku založit? Vaše obce: ${names}.`,
          };
        }
        const existing = (
          await c.chronicleEntryRepository.findByMunicipality(target.id)
        ).find((e) => e.year === year);
        if (existing) {
          return {
            ok: false,
            error: `Za rok ${year} už kronika obce ${target.name} je – otevřete ji (open_chronicle).`,
            chronicleId: existing.id,
          };
        }
        const entry = await createChronicle(c, {
          municipalityId: target.id,
          userId: ctx.userId,
          year,
        });
        return {
          ok: true,
          chronicleId: entry.id,
          year: entry.year,
          title: entry.title,
          municipality: target.name,
        };
      },
    },
    {
      name: "open_chronicle",
      description:
        "Opens a chronicle: call it before any other chronicle tool. Returns its text (or only the outline when long), the version to send with saves, the municipality's template, the writing guide and the conversation so far, including what the user did in the app.",
      inputSchema: { chronicleId },
      handler: async ({ chronicleId }: { chronicleId: string }) => {
        const entry = await loadOwnChronicle(ctx, chronicleId);
        const municipality = await c.municipalityRepository.findById(
          entry.municipalityId,
        );
        const styleText = municipality?.chronicleStyleText ?? null;
        const content = entry.content ?? "";
        const messages = await loadChronicleConversation(c, entry.id);

        if (ctx.client === "generic") {
          const link = await c.externalLinkRepository.upsertGeneric(
            ctx.tokenId,
            entry.id,
          );
          await c.externalLinkRepository.setCursor(
            link.id,
            messages.at(-1)?.id ?? null,
          );
        }

        const tooLong = content.length > OPEN_CONTENT_MAX_CHARS;
        return {
          chronicleId: entry.id,
          year: entry.year,
          title: entry.title,
          version: contentVersion(content),
          characters: content.length,
          outline: outline(content),
          content: tooLong ? null : content,
          ...(tooLong && {
            note: "The text is long: read chapters with read_chronicle(heading).",
          }),
          template: templateOutline(styleText, municipality?.name),
          guide: buildChronicleGuide({
            municipalityName: municipality?.name ?? "",
            year: entry.year,
            styleText,
          }),
          conversation: conversationAsText(
            messages,
            OPEN_CONVERSATION_MAX_CHARS,
          ),
        };
      },
    },
    {
      name: "read_materials",
      description:
        "Reads everything the chronicle can use for its year, page by page: what the user gave, the municipality's website and the year's public data (events, weather, water levels, elections, population, budget, municipal announcements; nothing is saved). The first page may take a few minutes while the public data is not loaded yet. Read every page until page equals pages. Page 1 also lists the newest files the user uploaded in the app (read them with read_upload).",
      inputSchema: {
        chronicleId,
        page: z.number().int().min(1).optional().describe("1-based, default 1"),
      },
      handler: async ({
        chronicleId,
        page = 1,
      }: {
        chronicleId: string;
        page?: number;
      }) => {
        const entry = await loadOwnChronicle(ctx, chronicleId);
        const municipality = await c.municipalityRepository.findById(
          entry.municipalityId,
        );
        if (!municipality) {
          throw new NotFoundError("Municipality", entry.municipalityId);
        }
        const [materials, website, publicData] = await Promise.all([
          loadYearMaterials(c, entry.municipalityId, entry.year),
          loadYearWebsite(c, entry.municipalityId, entry.year),
          loadPublicData(c, { municipality, year: entry.year }),
        ]);
        const items = [
          ...materials,
          ...website,
          ...publicDataAsItems(publicData),
        ];
        const result = paginateMaterials(items, page);
        const failedPublicSources = publicData.failed.map((f) => f.label);
        // Sources with nothing for the municipality, and why ("obec nemá
        // stanici ČHMÚ"): not an outage, nothing to try again.
        const unavailablePublicSources = publicData.unavailable;
        const sourceNotes = {
          ...(failedPublicSources.length > 0 && { failedPublicSources }),
          ...(unavailablePublicSources.length > 0 && {
            unavailablePublicSources,
          }),
        };
        if (page !== 1) return { ...result, ...sourceNotes };
        const completed = (
          await c.uploadRepository.findByMunicipality(entry.municipalityId)
        )
          .filter((u) => u.status === "completed")
          .sort(
            (a, b) =>
              (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0),
          );
        const uploads = completed.slice(0, LISTED_UPLOADS).map((u) => ({
          uploadId: u.id,
          fileName: u.fileName,
          note: [
            u.documentType ?? "soubor",
            u.extractedText?.trim().slice(0, UPLOAD_NOTE_CHARS),
          ]
            .filter(Boolean)
            .join(": "),
        }));
        const notListed = completed.length - uploads.length;
        return {
          ...result,
          ...sourceNotes,
          uploads,
          ...(notListed > 0 && { uploadsNotListed: notListed }),
        };
      },
    },
    {
      name: "read_chronicle",
      description:
        "Reads the chronicle text. Without heading returns the outline; with heading the full chapter including subchapters. Always returns the current version for saves.",
      inputSchema: {
        chronicleId,
        heading: z
          .string()
          .optional()
          .describe("Exact chapter heading without the # marks."),
      },
      handler: async ({
        chronicleId,
        heading,
      }: {
        chronicleId: string;
        heading?: string;
      }) => {
        const entry = await loadOwnChronicle(ctx, chronicleId);
        const content = entry.content ?? "";
        const version = contentVersion(content);
        if (!heading) {
          return {
            ok: true,
            version,
            empty: !content.trim(),
            outline: outline(content),
            characters: content.length,
          };
        }
        const text = getSection(content, heading);
        if (text === null) {
          return {
            ok: false,
            version,
            error: `Kapitola „${heading}“ v kronice není.`,
            outline: outline(content),
          };
        }
        return { ok: true, version, heading, text };
      },
    },
    {
      name: "read_upload",
      description:
        "Reads the text extracted from a file uploaded in the app (uploadId from read_materials). Pass query to get only matching passages of a long document.",
      inputSchema: {
        uploadId: z.string().min(1),
        query: z.string().optional(),
      },
      handler: async (input: { uploadId: string; query?: string }) => {
        return runAiSdkTool(
          createReadUploadTool(c, (municipalityId) =>
            c.municipalityMemberRepository.isMember(ctx.userId, municipalityId),
          ),
          input,
        );
      },
    },
  ];
}
