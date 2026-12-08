import { z } from "zod";
import type { MunicipalityRepository } from "@/domain/repositories";
import {
  DEFAULT_CHRONICLE_SECTIONS,
  resolveSections,
  type StyleProfile,
} from "@/infrastructure/ai/prompts/chronicle-draft";
import type { OutlineChapter } from "@/lib/chronicle-outline";

/**
 * The municipality's chronicle template: chapters and style taken from an
 * older chronicle, stored as a StyleProfile JSON in `chronicleStyleText`
 * (the same format `processStyleReference` writes, read by `resolveSections`).
 */

const chapterFields = {
  name: z.string().trim().min(1).max(120),
  description: z.string().max(1000),
  lengthGuidance: z.string().max(300).optional(),
  typicalPhrases: z.array(z.string().max(200)).max(10).optional(),
};

const templateChapterSchema = z.object({
  ...chapterFields,
  children: z.array(z.object(chapterFields)).max(20).optional(),
});

export const templateInputSchema = z.object({
  /** At least 4 chapters – fewer are ignored by `resolveSections`. */
  chapters: z.array(templateChapterSchema).min(4).max(30),
  style: z.object({
    tone: z.string().max(500).optional(),
    person: z.string().max(500).optional(),
    tense: z.string().max(500).optional(),
    paragraphStyle: z.string().max(500).optional(),
    voice: z.string().max(500).optional(),
    czechFeatures: z.string().max(500).optional(),
    formality: z.number().int().min(1).max(5).optional(),
    detailLevel: z.number().int().min(1).max(5).optional(),
  }),
});

export type TemplateInput = z.infer<typeof templateInputSchema>;
export type TemplateChapterInput = z.infer<typeof templateChapterSchema>;

export function templateToStyleText(input: TemplateInput): string {
  const profile: StyleProfile = {
    structure: { sectionTree: input.chapters },
    style: input.style,
  };
  return JSON.stringify(profile);
}

export interface TemplateDescription {
  /** No chapters of its own: the default chapters apply. */
  isDefault: boolean;
  chapters: Array<{
    name: string;
    description: string;
    children: Array<{ name: string; description: string }>;
  }>;
}

export function describeTemplate(
  styleText: string | null,
): TemplateDescription {
  const sections = resolveSections(styleText ?? undefined);
  return {
    isDefault: sections === DEFAULT_CHRONICLE_SECTIONS,
    chapters: sections.map((s) => ({
      name: s.name,
      description: s.description,
      children: (s.children ?? []).map((c) => ({
        name: c.name,
        description: c.description,
      })),
    })),
  };
}

/** The template's chapters as an outline (names only), for a text without chapters. */
export function templateChapters(styleText: string | null): OutlineChapter[] {
  return resolveSections(styleText ?? undefined).map((section) => ({
    heading: section.name,
    ...(section.children?.length
      ? { children: section.children.map((c) => ({ heading: c.name })) }
      : {}),
  }));
}

/**
 * Saves a template (StyleProfile JSON) as the municipality's. An existing one
 * is replaced only with `replaceExisting`; each caller words the refusal.
 */
export async function saveMunicipalityTemplate(
  deps: {
    municipalityRepository: Pick<MunicipalityRepository, "findById" | "update">;
  },
  municipalityId: string,
  styleText: string,
  replaceExisting: boolean,
): Promise<
  | { ok: true; template: TemplateDescription }
  | { ok: false; reason: "template-exists" }
> {
  const municipality =
    await deps.municipalityRepository.findById(municipalityId);
  if (municipality?.chronicleStyleText?.trim() && !replaceExisting) {
    return { ok: false, reason: "template-exists" };
  }
  await deps.municipalityRepository.update(municipalityId, {
    chronicleStyleText: styleText,
  });
  return { ok: true, template: describeTemplate(styleText) };
}

const STYLE_LABELS: Array<[keyof NonNullable<StyleProfile["style"]>, string]> =
  [
    ["tone", "Tón"],
    ["person", "Osoba"],
    ["tense", "Čas"],
    ["paragraphStyle", "Odstavce"],
    ["voice", "Hlas"],
    ["czechFeatures", "Jazyk"],
    ["formality", "Formálnost (1–5)"],
    ["detailLevel", "Podrobnost (1–5)"],
  ];

/** One line about the template's style, for Dalimil to show; "" for none. */
export function summarizeStyle(styleText: string | null): string {
  const trimmed = styleText?.trim();
  if (!trimmed) return "";
  if (!trimmed.startsWith("{")) return trimmed.slice(0, 300);
  try {
    const style = (JSON.parse(trimmed) as StyleProfile).style ?? {};
    return STYLE_LABELS.filter(
      ([key]) => style[key] !== undefined && style[key] !== "",
    )
      .map(([key, label]) => `${label}: ${style[key]}`)
      .join("; ");
  } catch {
    return "";
  }
}
