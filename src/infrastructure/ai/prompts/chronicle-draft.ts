import type { GenerateSectionInput } from "@/domain/services";

export interface StyleProfile {
  structure?: {
    sections?: { name: string; description: string }[];
    sectionTree?: SectionTreeNode[];
  };
  style?: {
    tone?: string;
    formality?: number;
    detailLevel?: number;
    person?: string;
    tense?: string;
    paragraphStyle?: string;
    voice?: string;
    czechFeatures?: string;
  };
}

export function formatStructuredProfile(profile: StyleProfile): string {
  const parts: string[] = [];

  if (profile.style) {
    const s = profile.style;
    parts.push(
      "STYL PSANÍ:",
      ...([
        s.tone && `Tón: ${s.tone}`,
        s.formality && `Formálnost: ${s.formality}/5`,
        s.detailLevel && `Úroveň detailu: ${s.detailLevel}/5`,
        s.person && `Osoba: ${s.person}`,
        s.tense && `Čas: ${s.tense}`,
        s.paragraphStyle && `Odstavce: ${s.paragraphStyle}`,
        s.voice && `Slovesný rod: ${s.voice}`,
        s.czechFeatures && `Rysy češtiny: ${s.czechFeatures}`,
      ].filter(Boolean) as string[]),
    );
  }

  return parts.join("\n");
}

// ---------------------------------------------------------------------------
// Section-based generation (per-section prompts for smaller models)
// ---------------------------------------------------------------------------

export interface ChronicleSection {
  id: string;
  name: string;
  description: string;
  /** Rules for matching knowledge items to this section */
  itemRules: { type: string; category?: string | null; tag?: string }[];
  /** Whether to include municipality context (wiki summary) */
  includeContext?: boolean;
  /** Key terms expected in this section (watchlist for missing data) */
  keyTerms?: string[];
  /** Per-section style exemplars from source chronicle. */
  exemplars?: { quote: string; purpose: string }[];
  /** Characteristic phrases used in this section. */
  typicalPhrases?: string[];
  /** Approximate length guidance for this section. */
  lengthGuidance?: string;
  /** How to render this section: "month-list" (JSON events per month), "elections" (structured + prose), "prose" (default, free-form draft). */
  renderAs?: "month-list" | "elections" | "prose";
  /** If set, items are grouped by this dimension and sub-tasks run in parallel. */
  groupBy?: "month";
  /** Subsections */
  children?: ChronicleSection[];
}

import defaultSectionsJson from "@/infrastructure/ai/default-sections.json";

/**
 * Default chronicle structure loaded from JSON.
 * Used as fallback when no style profile exists or when parsed sections are too few.
 */
export const DEFAULT_CHRONICLE_SECTIONS: ChronicleSection[] =
  defaultSectionsJson as ChronicleSection[];

/**
 * Build a focused prompt for generating a single chronicle section.
 */
const MONTH_NAMES = [
  "Leden",
  "Únor",
  "Březen",
  "Duben",
  "Květen",
  "Červen",
  "Červenec",
  "Srpen",
  "Září",
  "Říjen",
  "Listopad",
  "Prosinec",
];

/**
 * Format items grouped by category (world → national → rest) and month.
 * Produces a compact prompt for the Úvod section.
 */
function formatGroupedItems(items: GenerateSectionInput["items"]): string {
  const world = items.filter((i) => i.category === "world");
  const national = items.filter((i) => i.category === "national");
  const rest = items.filter(
    (i) => i.category !== "world" && i.category !== "national",
  );

  // If no world/national items, fall back to flat list
  if (world.length === 0 && national.length === 0) {
    return formatFlatItems(items);
  }

  const parts: string[] = [];

  if (world.length > 0) {
    parts.push("SVĚTOVÉ UDÁLOSTI:");
    parts.push(formatByMonth(world));
  }

  if (national.length > 0) {
    parts.push("ČESKÉ UDÁLOSTI:");
    parts.push(formatByMonth(national));
  }

  if (rest.length > 0) {
    parts.push("DALŠÍ INFORMACE:");
    parts.push(formatFlatItems(rest));
  }

  return parts.join("\n\n");
}

function formatByMonth(items: GenerateSectionInput["items"]): string {
  const byMonth = new Map<number, typeof items>();
  for (const item of items) {
    const month = item.date ? new Date(item.date).getMonth() : -1;
    if (!byMonth.has(month)) byMonth.set(month, []);
    byMonth.get(month)!.push(item);
  }

  const parts: string[] = [];
  // Sort months chronologically
  const months = [...byMonth.keys()].sort((a, b) => a - b);

  for (const month of months) {
    const monthItems = byMonth.get(month)!;
    const heading = month >= 0 ? MONTH_NAMES[month] : "Bez data";
    parts.push(`${heading}:`);
    for (const item of monthItems) {
      const dateStr = item.date
        ? new Date(item.date).toISOString().slice(0, 10)
        : null;
      const prefix = dateStr ? `${dateStr} ` : "";
      // Use title only (content is same text for wiki events)
      parts.push(`- ${prefix}${item.title}`);
    }
  }

  return parts.join("\n");
}

/** Boilerplate patterns that indicate empty/useless content */
const BOILERPLATE_RE =
  /^(zde k nahlédnutí|typ: pdf|oficiální stránky|©\s*\d{4}\s*provozovatel|poslední aktualizace)/i;

function isUsefulContent(
  content: string | null | undefined,
  title: string,
): boolean {
  if (!content || content === title) return false;
  const trimmed = content.trim();
  if (trimmed.length < 10) return false;
  // Check if content is mostly boilerplate
  const lines = trimmed.split(/\n/).filter((l) => l.trim().length > 0);
  const usefulLines = lines.filter((l) => !BOILERPLATE_RE.test(l.trim()));
  return usefulLines.length > 0 && usefulLines.join(" ").length > 15;
}

function formatFlatItems(items: GenerateSectionInput["items"]): string {
  return items
    .map((item) => {
      const dateStr = item.date
        ? new Date(item.date).toISOString().slice(0, 10)
        : "bez data";
      const content = isUsefulContent(item.content, item.title)
        ? ` — ${item.content}`
        : "";
      return `- ${dateStr}: [${item.type}] ${item.title}${content}${item.category ? ` [${item.category}]` : ""}`;
    })
    .join("\n");
}

export function buildSectionDraftPrompt(input: GenerateSectionInput): string {
  const itemsText = formatGroupedItems(input.items);

  const contextBlock = input.municipalityContext
    ? `\nKONTEXT O OBCI:\n${input.municipalityContext}\n`
    : "";

  let styleBlock = "";
  if (input.styleReference) {
    const trimmed = input.styleReference.trim();
    if (trimmed.startsWith("{")) {
      try {
        const parsed = JSON.parse(trimmed) as StyleProfile;
        styleBlock = formatStructuredProfile(parsed) + "\n\n";
      } catch {
        styleBlock = input.styleReference + "\n\n";
      }
    } else {
      styleBlock = input.styleReference + "\n\n";
    }
  }

  // Per-section style block (exemplars, phrases, length)
  let sectionStyleBlock = "";
  const sectionParts: string[] = [];

  if (input.sectionExemplars?.length) {
    sectionParts.push(
      "VZOROVÉ CITACE PRO TUTO SEKCI (napodobuj tento styl):",
      ...input.sectionExemplars.map((e) => `  - "${e.quote}" — ${e.purpose}`),
    );
  }

  if (input.sectionTypicalPhrases?.length) {
    sectionParts.push(
      `TYPICKÉ OBRATY PRO TUTO SEKCI: ${input.sectionTypicalPhrases.join("; ")}`,
    );
  }

  if (input.sectionLengthGuidance) {
    sectionParts.push(`ROZSAH TÉTO SEKCE: ${input.sectionLengthGuidance}`);
  }

  if (sectionParts.length > 0) {
    sectionStyleBlock = sectionParts.join("\n") + "\n\n";
  }

  return `Jsi obecní kronikář. Napiš sekci "${input.sectionName}" do kroniky obce ${input.municipalityName} za ${input.period ? `období "${input.period}"` : `rok ${input.year}`}.

POPIS SEKCE: ${input.sectionDescription}
${contextBlock}
JAZYK: Piš VÝHRADNĚ česky. České názvy měsíců (leden, únor, březen…). NEPOUŽÍVEJ slovenské názvy.

${styleBlock}${sectionStyleBlock}Dostupné informace pro tuto sekci:
${itemsText}

${input.instructions ? `Pokyny: ${input.instructions}\n\n` : ""}PRAVIDLA:
- Piš JEDNU sekci, nic víc. Začni nadpisem "# ${input.sectionName}".
- Použij VÝHRADNĚ informace z "Dostupné informace" a "KONTEXT O OBCI" výše. ŽÁDNÉ jiné zdroje.
- Piš POUZE o událostech z roku ${input.year}. Položky z jiných let zcela ignoruj.
- NIKDY nevymýšlej konkrétní data, místa, částky ani jména, která nejsou v podkladech.
- Pokud pro nějakou oblast nemáš data, jednoduše ji vynech — NEPŘIDÁVEJ žádné "[Doplnit:]" nebo podobné zástupné texty.
- Formální kronikářský jazyk, minulý čas, třetí osoba, spisovná čeština.
- Odrážky pro události, tabulky pro čísla.${input.organizeByMonths ? `\n- Rozděl text chronologicky po měsících. Pro každý měsíc, který obsahuje události, vytvoř podnadpis (## název měsíce). Měsíce bez dat vynech.` : ""}`;
}

/** Minimum number of top-level sections to consider parsed tree valid. */
const MIN_PARSED_SECTIONS = 4;

/** Flatten a section tree for matching defaults. */
function flattenDefaults(): ChronicleSection[] {
  const result: ChronicleSection[] = [];
  for (const section of DEFAULT_CHRONICLE_SECTIONS) {
    result.push(section);
    if (section.children?.length) {
      for (const child of section.children) {
        result.push(child);
      }
    }
  }
  return result;
}

/** Normalize string for fuzzy matching: lowercase, NFC, strip extra whitespace. */
function normalizeForMatch(s: string): string {
  return s.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Keyword aliases for fuzzy matching section names.
 * Maps default section IDs to additional keywords that should match.
 */
const SECTION_KEYWORD_ALIASES: Record<string, string[]> = {
  "uvod-svet": ["svět", "světov", "world"],
  "uvod-cr": [
    "česk",
    "republik",
    "národní",
    "national",
    "nejdůležitější událost",
  ],
  "uvod-kraj": ["kraj", "regional"],
  "uvod-volby": ["volby", "voleb"],
};

/** Fuzzy-match a custom section name against default sections. */
function findDefaultMatch(
  name: string,
  defaults: ChronicleSection[],
): ChronicleSection | undefined {
  const norm = normalizeForMatch(name);

  // 1. Substring match (original logic)
  const substringMatch = defaults.find((def) => {
    const defNorm = normalizeForMatch(def.name);
    return norm.includes(defNorm) || defNorm.includes(norm);
  });
  if (substringMatch) return substringMatch;

  // 2. Keyword-based fallback for common variations
  for (const def of defaults) {
    const aliases = SECTION_KEYWORD_ALIASES[def.id];
    if (aliases?.some((kw) => norm.includes(kw))) {
      return def;
    }
  }

  return undefined;
}

interface SectionTreeNode {
  name: string;
  description: string;
  keyTerms?: string[];
  exemplars?: { quote: string; purpose: string }[];
  typicalPhrases?: string[];
  lengthGuidance?: string;
  children?: SectionTreeNode[];
}

/**
 * Convert a parsed section tree into ChronicleSection[] for generation.
 * Each top-level node becomes a section; children are preserved.
 * itemRules come from fuzzy matching against defaults.
 */
function treeToSections(tree: SectionTreeNode[]): ChronicleSection[] {
  const defaults = flattenDefaults();
  const usedIds = new Set<string>();

  const uniqueId = (baseId: string, parentId?: string): string => {
    // If ID already taken, prefix with parent to make unique
    let id = baseId;
    if (usedIds.has(id) && parentId) {
      id = `${parentId}-${baseId}`;
    }
    // Final dedup with counter if still not unique
    let final = id;
    let counter = 2;
    while (usedIds.has(final)) {
      final = `${id}-${counter++}`;
    }
    usedIds.add(final);
    return final;
  };

  const convert = (
    node: SectionTreeNode,
    parentMatch?: ChronicleSection,
    parentId?: string,
  ): ChronicleSection => {
    const directMatch = findDefaultMatch(node.name, defaults);
    const nameId = node.name.toLowerCase().replace(/[\s,]+/g, "-");
    const id = uniqueId(directMatch?.id ?? nameId, parentId);
    return {
      id,
      name: node.name,
      description:
        node.description ||
        directMatch?.description ||
        parentMatch?.description ||
        "",
      // Children only get own rules from direct match; no parent fallback
      // (unmatched children fall back to parent items in the generation loop)
      itemRules:
        directMatch?.itemRules ??
        (parentId ? [] : (parentMatch?.itemRules ?? [])),
      includeContext:
        directMatch?.includeContext ?? parentMatch?.includeContext,
      keyTerms: node.keyTerms,
      exemplars: node.exemplars,
      typicalPhrases: node.typicalPhrases,
      lengthGuidance: node.lengthGuidance,
      renderAs: directMatch?.renderAs ?? parentMatch?.renderAs,
      groupBy: directMatch?.groupBy ?? parentMatch?.groupBy,
      children: node.children?.map((c) =>
        convert(c, directMatch ?? parentMatch, id),
      ),
    };
  };

  return tree.map((node) => convert(node));
}

/**
 * Resolve sections to use for chronicle generation.
 *
 * Priority:
 * 1. sectionTree from style profile (if ≥ MIN_PARSED_SECTIONS top-level nodes)
 * 2. flat sections from style profile (legacy, same threshold)
 * 3. DEFAULT_CHRONICLE_SECTIONS from JSON
 */
export function resolveSections(styleReference?: string): ChronicleSection[] {
  if (!styleReference) return DEFAULT_CHRONICLE_SECTIONS;

  const trimmed = styleReference.trim();
  if (!trimmed.startsWith("{")) return DEFAULT_CHRONICLE_SECTIONS;

  try {
    const parsed = JSON.parse(trimmed) as StyleProfile;

    // Prefer sectionTree (new tree format). A single top-level node (the
    // chronicle's title over its chapters) gives way to its children.
    let tree = parsed.structure?.sectionTree as SectionTreeNode[] | undefined;
    while (tree?.length === 1 && tree[0].children?.length) {
      tree = tree[0].children;
    }
    if (tree && tree.length >= MIN_PARSED_SECTIONS) {
      return treeToSections(tree);
    }

    // Fallback to flat sections (legacy format)
    if (
      parsed.structure?.sections?.length &&
      parsed.structure.sections.length >= MIN_PARSED_SECTIONS
    ) {
      const defaults = flattenDefaults();
      return parsed.structure.sections.map((customSection) => {
        const match = findDefaultMatch(customSection.name, defaults);
        return {
          id:
            match?.id ??
            customSection.name.toLowerCase().replace(/[\s,]+/g, "-"),
          name: customSection.name,
          description: customSection.description,
          itemRules: match?.itemRules ?? [],
          includeContext: match?.includeContext,
          renderAs: match?.renderAs,
          groupBy: match?.groupBy,
        };
      });
    }

    // Too few sections parsed — fall back to defaults
    return DEFAULT_CHRONICLE_SECTIONS;
  } catch {
    return DEFAULT_CHRONICLE_SECTIONS;
  }
}
