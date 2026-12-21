import { z } from "zod";
import type { MunicipalityRepository } from "@/domain/repositories";
import {
  areDefaultSections,
  resolveSections,
  type StyleProfile,
} from "@/infrastructure/ai/prompts/chronicle-draft";
import type { OutlineChapter } from "@/lib/chronicle-outline";
import { normalizeHeading } from "@/lib/markdown-sections";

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

const changeChapterFields = {
  ...chapterFields,
  description: chapterFields.description.optional(),
};

/**
 * A change of the template in the app's chat: chapters that stay as they are
 * need only their name (the model sees only names, not what the template says
 * about them).
 */
export const templateChangeSchema = templateInputSchema.extend({
  chapters: z
    .array(
      z.object({
        ...changeChapterFields,
        children: z.array(z.object(changeChapterFields)).max(20).optional(),
      }),
    )
    .min(4)
    .max(30),
});

export type TemplateChange = z.infer<typeof templateChangeSchema>;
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

/**
 * The template's chapters; the default ones under the names the municipality
 * uses when its name (as ARES gives it, "Město Štíty") is passed.
 */
export function describeTemplate(
  styleText: string | null,
  municipalityName?: string | null,
): TemplateDescription {
  const sections = resolveSections(styleText ?? undefined, municipalityName);
  return {
    isDefault: areDefaultSections(sections),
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
export function templateChapters(
  styleText: string | null,
  municipalityName?: string | null,
): OutlineChapter[] {
  return resolveSections(styleText ?? undefined, municipalityName).map(
    (section) => ({
      heading: section.name,
      ...(section.children?.length
        ? { children: section.children.map((c) => ({ heading: c.name })) }
        : {}),
    }),
  );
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
  return {
    ok: true,
    template: describeTemplate(styleText, municipality?.name),
  };
}

type StoredNode = Record<string, unknown> & {
  name: string;
  children?: StoredNode[];
};
type ChangeNode = Omit<TemplateChange["chapters"][number], "children"> & {
  children?: ChangeNode[];
};

/** The stored profile and its chapters (a lone title node unwrapped). */
function storedProfile(styleText: string | null | undefined): {
  profile: StyleProfile & Record<string, unknown>;
  tree: StoredNode[];
} {
  let profile: StyleProfile & Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(styleText ?? "");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      profile = parsed;
    }
  } catch {
    // Not a structured profile: nothing to keep.
  }
  let tree = (profile.structure?.sectionTree ?? []) as unknown as StoredNode[];
  while (tree.length === 1 && tree[0].children?.length) {
    tree = tree[0].children;
  }
  return { profile, tree };
}

/** Only the fields the change gives a value. */
function given<T extends object>(fields: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(fields).filter(
      ([, v]) => v !== undefined && !(typeof v === "string" && !v.trim()),
    ),
  ) as Partial<T>;
}

function mergeChapter(change: ChangeNode, stored: StoredNode[]): StoredNode {
  const { children, ...fields } = change;
  const before = stored.find(
    (n) => normalizeHeading(n.name) === normalizeHeading(change.name),
  );
  const merged: StoredNode = {
    ...before,
    ...given(fields),
    name: change.name,
    description:
      given(fields).description ??
      (typeof before?.description === "string" ? before.description : ""),
  };
  if (children) {
    merged.children = children.map((child) =>
      mergeChapter(child, before?.children ?? []),
    );
  }
  return merged;
}

/**
 * The stored template with the change applied: the chapters and their order
 * come from the change; for a chapter of the same name, whatever the change
 * leaves out (description, length, phrases, key terms, subchapters) stays as
 * the older chronicle gave it, and so do style fields it does not set.
 */
export function mergeTemplateChange(
  styleText: string | null | undefined,
  change: TemplateChange,
): string {
  const { profile, tree } = storedProfile(styleText);
  const { sections: _legacy, ...structure } = profile.structure ?? {};
  void _legacy;
  return JSON.stringify({
    ...profile,
    structure: {
      ...structure,
      sectionTree: change.chapters.map((ch) => mergeChapter(ch, tree)),
    },
    style: { ...profile.style, ...given(change.style) },
  });
}

/** What the user takes from another chronicle for the template. */
export type TemplateTake = "chapters-and-style" | "style" | "chapters";

/** The default chapters as a stored chapter tree. */
function defaultTree(municipalityName?: string | null): StoredNode[] {
  return describeTemplate(null, municipalityName).chapters.map((ch) => ({
    name: ch.name,
    description: ch.description,
    children: ch.children.map((c) => ({
      name: c.name,
      description: c.description,
    })),
  }));
}

/**
 * The template after taking `take` from another chronicle's profile: its
 * chapters, its style, or both. A style taken while the municipality has no
 * chapters of its own comes with the default chapters, so the template is no
 * longer the default one.
 */
export function combineTemplates(
  current: string | null | undefined,
  taken: string,
  take: TemplateTake,
  municipalityName?: string | null,
): string {
  if (take === "chapters-and-style") return taken;
  const now = storedProfile(current).profile;
  const other = storedProfile(taken).profile;
  if (take === "chapters") {
    return JSON.stringify({ ...other, style: now.style });
  }
  const structure = describeTemplate(current ?? null).isDefault
    ? { sectionTree: defaultTree(municipalityName) }
    : now.structure;
  return JSON.stringify({ ...now, structure, style: other.style ?? {} });
}

/** Saves a change of the template made in the app's chat. */
export async function saveTemplateChanges(
  deps: {
    municipalityRepository: Pick<MunicipalityRepository, "findById" | "update">;
  },
  municipalityId: string,
  change: TemplateChange,
  replaceExisting: boolean,
): ReturnType<typeof saveMunicipalityTemplate> {
  const municipality =
    await deps.municipalityRepository.findById(municipalityId);
  return saveMunicipalityTemplate(
    deps,
    municipalityId,
    mergeTemplateChange(municipality?.chronicleStyleText, change),
    replaceExisting,
  );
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
