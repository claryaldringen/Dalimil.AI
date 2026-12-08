import { createHash } from "crypto";
import type {
  GenerateDraftInput,
  GenerateSectionInput,
} from "@/domain/services";
import type {
  CuratedSection,
  CuratedItem,
} from "@/domain/entities/chronicle-preparation";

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

/**
 * Build an explicit section template that weaker models can follow.
 * Lists exact headings the output must contain.
 */
function buildSectionTemplate(
  profile: StyleProfile,
  _input: GenerateDraftInput,
): string {
  if (!profile.structure?.sections?.length) return "";

  const mainSections = [
    "Úvod",
    "Obecní záležitosti",
    "Hospodaření obce",
    "Průmysl, zemědělství a obchod",
    "Výstavba, doprava, spoje",
    "Veřejný život v obci",
    "Počasí",
    "Pohyb obyvatelstva",
    "Různé",
  ];

  const lines: string[] = [
    "",
    `POVINNÁ STRUKTURA — tvůj výstup MUSÍ obsahovat PŘESNĚ tyto nadpisy v tomto pořadí:`,
    "",
  ];

  for (const section of profile.structure.sections) {
    const isMain = mainSections.some((m) =>
      section.name.toLowerCase().startsWith(m.toLowerCase()),
    );
    const prefix = isMain ? "#" : "##";
    lines.push(`${prefix} ${section.name}`);
    lines.push(`   (${section.description})`);
  }

  lines.push(
    "",
    `Výstup MUSÍ začínat "# Úvod" a končit sekcí "# Různé". Použij PŘESNĚ tyto nadpisy.`,
  );

  return lines.join("\n");
}

export function buildChronicleDraftPrompt(input: GenerateDraftInput): string {
  const itemsText = input.knowledgeItems
    .map(
      (item) =>
        `- ${item.date ? item.date.toISOString().slice(0, 10) : "bez data"}: [${item.type}] ${item.title}${item.content ? ` — ${item.content}` : ""}${item.category ? ` [${item.category}]` : ""}`,
    )
    .join("\n");

  let styleBlock: string;
  if (input.styleReference) {
    let formattedProfile: string;

    // Try to parse as structured JSON profile
    const trimmed = input.styleReference.trim();
    if (trimmed.startsWith("{")) {
      try {
        const parsed = JSON.parse(trimmed) as StyleProfile;
        formattedProfile = formatStructuredProfile(parsed);
      } catch {
        // Invalid JSON — use as raw text
        formattedProfile = input.styleReference;
      }
    } else {
      // Old-format text profile
      formattedProfile = input.styleReference;
    }

    styleBlock = `STYLOVÝ PROFIL KRONIKY:
Následuj tento stylový profil, který byl extrahován z předchozí kroniky obce. Dodržuj strukturu sekcí, tón, úroveň detailu a typické obraty:

${formattedProfile}

DŮLEŽITÉ: Použij POUZE styl a strukturu z profilu výše. NEPOUŽÍVEJ žádný obsah ani fakta z profilu — piš výhradně na základě dostupných informací níže.

`;
  } else {
    styleBlock =
      "Styl: Formální, ale čtivý kronikářský jazyk. Piš v minulém čase, ve třetí osobě. Používej spisovnou češtinu.\n\n";
  }

  // Build section template from style profile if available
  let sectionTemplate = "";
  if (input.styleReference) {
    const trimmed = input.styleReference.trim();
    if (trimmed.startsWith("{")) {
      try {
        const parsed = JSON.parse(trimmed) as StyleProfile;
        if (parsed.structure?.sections?.length) {
          sectionTemplate = buildSectionTemplate(parsed, input);
        }
      } catch {
        // ignore parse errors
      }
    }
  }

  return `Jsi zkušený obecní kronikář. Napiš záznam do kroniky obce ${input.municipalityName} za ${input.period ? `období "${input.period}"` : `rok ${input.year}`}.

JAZYK: Piš VÝHRADNĚ česky. České názvy měsíců: leden, únor, březen, duben, květen, červen, červenec, srpen, září, říjen, listopad, prosinec. NEPOUŽÍVEJ slovenské názvy (január, február, marec atd.).

${styleBlock}Dostupné informace:
${itemsText}

${input.existingContent ? `Existující obsah (uprav a rozšiř):\n${input.existingContent}\n` : ""}${input.instructions ? `Další pokyny: ${input.instructions}\n` : ""}
ZÁKAZ HALUCINACÍ — KRITICKY DŮLEŽITÉ:
- Použij VÝHRADNĚ informace z "Dostupné informace" výše. ŽÁDNÁ jiná fakta.
- Piš POUZE o událostech z roku ${input.year}. Položky z jiných let zcela ignoruj.
- NIKDY nevymýšlej konkrétní data, místa, částky ani jména, která nejsou v podkladech.
- Pokud pro nějakou oblast nemáš data, jednoduše ji vynech — NEPŘIDÁVEJ žádné "[Doplnit:]" nebo podobné zástupné texty.

FORMÁT:
1. MARKDOWN — nadpisy # pro hlavní sekce, ## pro podsekce.
2. Zahrň sekce ze šablony níže, pro které máš data. Sekce bez dat vynech.
3. Odrážky (* **datum**: *název*) pro události. Markdown tabulky pro čísla.
4. Výstup musí být KOMPLETNÍ — zahrň VŠECHNY sekce od Úvodu po Různé, ke kterým máš podklady.
${sectionTemplate}`;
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

interface KnowledgeItemForMapping {
  type: string;
  category: string | null;
  tags?: string[];
}

/**
 * Deterministically assign knowledge items to chronicle sections.
 * Children with their own itemRules get priority over parents.
 * Items not matching any section fall into "ruzne" (catch-all).
 */
export function mapItemsToSections<T extends KnowledgeItemForMapping>(
  items: T[],
  sections: ChronicleSection[],
): Map<string, T[]> {
  const result = new Map<string, T[]>();
  for (const s of sections) {
    result.set(s.id, []);
    // Also initialize children in the result map
    if (s.children?.length) {
      for (const child of s.children) {
        result.set(child.id, []);
      }
    }
  }

  const assigned = new Set<number>();

  const matchItem = (item: T, rule: ChronicleSection["itemRules"][number]) => {
    const typeMatch =
      item.type === rule.type || item.type.startsWith(rule.type + "/");
    const categoryMatch =
      rule.category === undefined ||
      rule.category === null ||
      item.category === rule.category;
    const tagMatch = !rule.tag || (item.tags?.includes(rule.tag) ?? false);
    return typeMatch && categoryMatch && tagMatch;
  };

  // Build processing list: children with own itemRules first, then parents
  const processingOrder: ChronicleSection[] = [];
  for (const section of sections) {
    if (section.id === "ruzne") continue;
    if (section.children?.length) {
      for (const child of section.children) {
        if (child.itemRules.length > 0) {
          processingOrder.push(child);
        }
      }
    }
    processingOrder.push(section);
  }

  for (const section of processingOrder) {
    for (let i = 0; i < items.length; i++) {
      if (assigned.has(i)) continue;
      const item = items[i];

      for (const rule of section.itemRules) {
        if (matchItem(item, rule)) {
          result.get(section.id)!.push(item);
          assigned.add(i);
          break;
        }
      }
    }
  }

  // Unassigned items go to "ruzne"
  const ruzne = result.get("ruzne")!;
  for (let i = 0; i < items.length; i++) {
    if (!assigned.has(i)) {
      ruzne.push(items[i]);
    }
  }

  return result;
}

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

// ---------------------------------------------------------------------------
// AI Curator — per-section: filter items for one section, then clean
// ---------------------------------------------------------------------------

/** Item shape used in curator prompts. */
export interface CuratorItem {
  id: string;
  title: string;
  content: string | null;
  type: string;
  category: string | null;
  tags?: string[];
  date: Date | string | null;
}

/**
 * @deprecated Use `getModelProfile(modelId).curatorBatchSize` instead.
 * Kept for compatibility with development scripts.
 */
export const CURATOR_BATCH_SIZE = 30;

/**
 * Per-section filtering: Ask AI which items from a batch belong to ONE section.
 * Simpler prompt than multi-section classification — just yes/no per item.
 */
export function buildFilteringPrompt(
  sectionName: string,
  sectionDescription: string,
  items: CuratorItem[],
  year: number,
): string {
  const itemsText = items
    .map((item) => {
      const dateStr = item.date
        ? new Date(item.date).toISOString().slice(0, 10)
        : "bez data";
      const content = item.content ? item.content.substring(0, 200) : "";
      return `[${item.id}] ${dateStr} | ${item.type}/${item.category ?? "?"} | ${item.title}${content ? ` — ${content}` : ""}`;
    })
    .join("\n");

  return `Vyber položky, které patří do sekce "${sectionName}" obecní kroniky za rok ${year}.

POPIS SEKCE: ${sectionDescription}

POLOŽKY:
${itemsText}

PRAVIDLA:
- Vrať POUZE ID položek, které přímo patří do sekce "${sectionName}".
- Položky z jiných let než ${year} ignoruj.
- Pokud žádná položka nepatří, vrať prázdné pole.

Odpověz POUZE validním JSON polem ID, žádný markdown, žádný komentář:
["id-1","id-2",...]`;
}

/** Parse per-section filtering response — returns list of matching item IDs. */
export function parseFilteringResponse(text: string): string[] {
  let cleaned = text.trim();
  if (cleaned.startsWith("```")) {
    cleaned = cleaned.replace(/^```(?:json)?\n?/, "").replace(/\n?```$/, "");
  }
  try {
    const parsed = JSON.parse(cleaned) as unknown;
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    return parsed.filter((id): id is string => {
      if (typeof id !== "string") return false;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  } catch {
    return [];
  }
}

/**
 * Phase 1: Build a prompt to classify a BATCH of items into sections.
 * The AI sees ~30 items + the full list of sections with descriptions,
 * and assigns each item to the most fitting section (or "none").
 */
export function buildClassificationPrompt(
  items: CuratorItem[],
  sectionList: { id: string; name: string; description: string }[],
  year: number,
): string {
  const itemsText = items
    .map((item) => {
      const dateStr = item.date
        ? new Date(item.date).toISOString().slice(0, 10)
        : "bez data";
      const content = item.content ? item.content.substring(0, 200) : "";
      return `[${item.id}] ${dateStr} | ${item.type}/${item.category ?? "?"} | ${item.title}${content ? ` — ${content}` : ""}`;
    })
    .join("\n");

  const sectionsText = sectionList
    .map((s) => `- "${s.id}": ${s.name} — ${s.description}`)
    .join("\n");

  const validIds = sectionList.map((s) => `"${s.id}"`).join(", ");

  return `Roztřiď následující položky do sekcí obecní kroniky za rok ${year}.

DOSTUPNÉ SEKCE (použij PŘESNĚ tato ID):
${sectionsText}

POLOŽKY K ROZTŘÍDĚNÍ:
${itemsText}

PRAVIDLA:
- Každou položku přiřaď k JEDNÉ nejlépe odpovídající sekci.
- Pole "sectionId" MUSÍ být PŘESNĚ jedno z: ${validIds}, nebo "none".
- NIKDY nevymýšlej vlastní sectionId — používej VÝHRADNĚ ID ze seznamu výše.
- Pokud položka nepatří do žádné sekce nebo není z roku ${year}, přiřaď ji k "none".
- Jeden item může patřit pouze do jedné sekce.

Odpověz POUZE validním JSON polem, žádný markdown, žádný komentář:
[{"itemId":"id-položky","sectionId":"id-sekce"},...]`;
}

/** Parse phase 1 classification response. Optionally filter to valid section IDs only. */
export function parseClassificationResponse(
  text: string,
  validSectionIds?: Set<string>,
): { itemId: string; sectionId: string }[] {
  let cleaned = text.trim();
  if (cleaned.startsWith("```")) {
    cleaned = cleaned.replace(/^```(?:json)?\n?/, "").replace(/\n?```$/, "");
  }
  try {
    const parsed = JSON.parse(cleaned) as unknown;
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    return parsed.filter(
      (entry): entry is { itemId: string; sectionId: string } => {
        if (
          typeof entry !== "object" ||
          entry === null ||
          typeof (entry as { itemId: unknown }).itemId !== "string" ||
          typeof (entry as { sectionId: unknown }).sectionId !== "string" ||
          (entry as { sectionId: string }).sectionId === "none" ||
          (validSectionIds &&
            !validSectionIds.has((entry as { sectionId: string }).sectionId))
        ) {
          return false;
        }
        const id = (entry as { itemId: string }).itemId;
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
      },
    );
  } catch {
    return [];
  }
}

/**
 * Phase 2: Build a prompt to clean items already assigned to one section.
 * The AI sees only the items for this section and cleans/formats them.
 */
export function buildCleaningPrompt(
  sectionName: string,
  sectionDescription: string,
  items: CuratorItem[],
  year: number,
): string {
  const itemsText = items
    .map((item) => {
      const dateStr = item.date
        ? new Date(item.date).toISOString().slice(0, 10)
        : "bez data";
      const content = item.content ?? "";
      return `[${item.id}] ${dateStr} | ${item.title}\n  ${content}`;
    })
    .join("\n\n");

  return `Vyčisti a připrav podklady pro sekci "${sectionName}" obecní kroniky za rok ${year}.

POPIS SEKCE: ${sectionDescription}

POLOŽKY PŘIŘAZENÉ K TÉTO SEKCI:
${itemsText}

TVŮJ ÚKOL:
1. U každé položky vyčisti obsah:
   - Odstraň patičky webových stránek, copyright, navigaci, "Zde k nahlédnutí", "Typ: PDF dokument" apod.
   - Odstraň duplicitní informace (pokud titulek = obsah, ponech jen titulek).
   - Přeformátuj čísla a data do čitelné podoby.
   - Zachovej všechna fakta, čísla a jména beze změn.
2. Upozorni na chybějící informace typické pro tuto sekci za rok ${year}.

Odpověz POUZE validním JSON objektem, žádný markdown:
{
  "selectedItems": [
    {
      "itemId": "id-položky",
      "cleanedContent": "Vyčištěný obsah.",
      "relevanceNote": "Stručný popis (1 věta)."
    }
  ],
  "missingDataWarnings": [
    "Popis chybějící informace."
  ]
}`;
}

/**
 * Parse phase 2 cleaning response into a typed CuratedSection.
 * Handles markdown code blocks and validates field types.
 */
export function parseCleaningResponse(
  text: string,
  sectionId: string,
): CuratedSection {
  let cleaned = text.trim();
  if (cleaned.startsWith("```")) {
    cleaned = cleaned.replace(/^```(?:json)?\n?/, "").replace(/\n?```$/, "");
  }
  try {
    const parsed = JSON.parse(cleaned) as {
      selectedItems?: unknown[];
      missingDataWarnings?: unknown[];
    };
    return {
      sectionId,
      selectedItems: Array.isArray(parsed.selectedItems)
        ? parsed.selectedItems.filter(
            (item): item is CuratedItem =>
              typeof item === "object" &&
              item !== null &&
              typeof (item as CuratedItem).itemId === "string" &&
              typeof (item as CuratedItem).cleanedContent === "string" &&
              typeof (item as CuratedItem).relevanceNote === "string",
          )
        : [],
      missingDataWarnings: Array.isArray(parsed.missingDataWarnings)
        ? parsed.missingDataWarnings.filter(
            (w): w is string => typeof w === "string",
          )
        : [],
    };
  } catch {
    return { sectionId, selectedItems: [], missingDataWarnings: [] };
  }
}

// ─── Agent 4: Validation ──────────────────────────────────────────────────

/** Grade 1 = best (no issues), 5 = worst (severe fabrication). */
export interface ValidationResult {
  grade: number;
  issues: string[];
}

/**
 * Build a prompt for Agent 4 (Validator) — grades generated text against source data.
 * Returns a prompt that asks the AI to grade the text 1-5 and list issues.
 */
export function buildValidationPrompt(
  sectionName: string,
  generatedText: string,
  sourceItems: {
    title: string;
    content: string | null;
    date: Date | string | null;
  }[],
): string {
  const sourceList = sourceItems
    .map((item, i) => {
      const dateStr = item.date
        ? new Date(item.date).toLocaleDateString("cs-CZ")
        : "bez data";
      const content = item.content
        ? item.content.substring(0, 300)
        : "(bez obsahu)";
      return `[${i + 1}] ${dateStr} | ${item.title}\n  ${content}`;
    })
    .join("\n");

  return `Jsi kontrolor kvality kronikářských textů. Ohodnoť vygenerovaný text známkou 1–5 podle toho, jak věrně odpovídá zdrojovým datům.

SEKCE: ${sectionName}

ZDROJOVÁ DATA (vše, co bylo k dispozici):
${sourceList || "(žádná data)"}

VYGENEROVANÝ TEXT:
${generatedText}

HODNOCENÍ (známka 1–5):
1 = Výborně — text obsahuje POUZE informace podložené zdrojovými daty, žádné fabulace
2 = Velmi dobře — drobné stylistické odchylky, ale žádné faktické nepřesnosti
3 = Dobře — obsahuje drobné nepodložené detaily (hodnotící přívlastky, zobecnění), ale jádro je správné
4 = Dostatečně — obsahuje nepodložená tvrzení nebo chybí důležité informace ze zdrojů
5 = Nedostatečně — závažné fabulace, vymyšlená fakta (jména, data, částky, události)

CO HODNOTIT:
1. Konkrétní fakta (jména, data, částky, místa, události), která NEJSOU ve zdrojových datech
2. Zobecnění a hodnocení, která nejdou ze zdrojů odvodit (např. "s velkým úspěchem", "díky skvělé spolupráci")
3. Vymyšlené detaily a kontexty

NEPENALIZUJ:
- Přeformulování stejné informace jinými slovy
- Obecné kronikářské obraty bez konkrétních tvrzení (např. "V roce 2024 působilo zastupitelstvo v tomto složení:")
- Formátování a strukturu textu

Odpověz POUZE validním JSON objektem (bez markdown):
{"grade":1,"issues":[]}
nebo
{"grade":4,"issues":["Popis konkrétního problému 1","Popis konkrétního problému 2"]}`;
}

/**
 * Parse validation response from Agent 4.
 */
export function parseValidationResponse(text: string): ValidationResult {
  let cleaned = text.trim();
  if (cleaned.startsWith("```")) {
    cleaned = cleaned.replace(/^```(?:json)?\n?/, "").replace(/\n?```$/, "");
  }
  try {
    const parsed = JSON.parse(cleaned) as {
      grade?: number;
      issues?: unknown[];
    };
    const grade =
      typeof parsed.grade === "number" && parsed.grade >= 1 && parsed.grade <= 5
        ? parsed.grade
        : 5; // default to worst if unparseable
    return {
      grade,
      issues: Array.isArray(parsed.issues)
        ? parsed.issues.filter((i): i is string => typeof i === "string")
        : [],
    };
  } catch {
    // If we can't parse, assume worst grade to be safe
    return { grade: 5, issues: ["Nepodařilo se zpracovat odpověď validátora"] };
  }
}

/**
 * Compute a deterministic hash of knowledge items for cache invalidation.
 * If any item is added, removed, or updated, the hash changes.
 */
export function computeItemsHash(
  items: { id: string; updatedAt?: Date | string | null }[],
): string {
  const sorted = [...items].sort((a, b) => a.id.localeCompare(b.id));
  const payload = sorted
    .map(
      (i) =>
        `${i.id}:${i.updatedAt ? new Date(i.updatedAt).toISOString() : ""}`,
    )
    .join("|");
  // Use SHA-256 truncated to 16 hex chars for reliable change detection
  return createHash("sha256").update(payload).digest("hex").slice(0, 16);
}

/**
 * Generate a placeholder for a section with no data.
 */
export function buildSectionPlaceholder(
  sectionName: string,
  year: number,
): string {
  return `# ${sectionName}\n\n[Doplnit: údaje pro sekci "${sectionName}" za rok ${year}]`;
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

    // Prefer sectionTree (new tree format)
    const tree = parsed.structure?.sectionTree as SectionTreeNode[] | undefined;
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

// ---------------------------------------------------------------------------
// Month-by-month JSON generation for Úvod section
// ---------------------------------------------------------------------------

const GENITIVE_MONTHS = [
  "ledna",
  "února",
  "března",
  "dubna",
  "května",
  "června",
  "července",
  "srpna",
  "září",
  "října",
  "listopadu",
  "prosince",
];

/**
 * Build a prompt asking AI to rephrase events for one month into JSON.
 */
export function buildMonthEventsPrompt(
  year: number,
  monthName: string,
  categoryLabel: string,
  items: { title: string; date: Date | string | null }[],
): string {
  const itemsText = items
    .map((item) => {
      const day = item.date ? new Date(item.date).getDate() : null;
      return `- ${day ? `${day}. ` : ""}${item.title}`;
    })
    .join("\n");

  return `Přepiš následující ${categoryLabel} za ${monthName} ${year} do kronikářského stylu.

Události:
${itemsText}

Odpověz POUZE validním JSON polem. Žádný markdown, žádný komentář, žádný další text.
Formát: [{"date":"${year}-MM-DD","text":"Kronikářský text."},...]

Pravidla:
- Uveď POUZE události, které se skutečně staly v měsíci ${monthName} roku ${year}.
- Český jazyk, formální kronikářský styl, minulý čas.
- Zachovej všechna fakta, data a jména.
- Nevymýšlej nic navíc.
- Každou událost zkrať na 1–2 věty.`;
}

export interface ChronicleEvent {
  date: string;
  text: string;
}

/**
 * Parse JSON array of events from AI response.
 * Handles markdown code blocks wrapping.
 */
export function parseEventsJson(text: string): ChronicleEvent[] {
  let cleaned = text.trim();
  // Strip markdown code block if present
  if (cleaned.startsWith("```")) {
    cleaned = cleaned.replace(/^```(?:json)?\n?/, "").replace(/\n?```$/, "");
  }
  try {
    const parsed = JSON.parse(cleaned) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (e: unknown): e is ChronicleEvent =>
        typeof e === "object" &&
        e !== null &&
        typeof (e as ChronicleEvent).date === "string" &&
        typeof (e as ChronicleEvent).text === "string",
    );
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Consolidated year-level month events (for cloud models)
// ---------------------------------------------------------------------------

/**
 * Build a prompt that asks the AI to rephrase ALL months' events in one call.
 * Returns JSON grouped by month index — eliminates 12 per-month calls.
 */
export function buildYearEventsPrompt(
  year: number,
  categoryLabel: string,
  itemsByMonth: {
    monthIndex: number;
    monthName: string;
    items: { title: string; date: Date | string | null }[];
  }[],
): string {
  const monthBlocks = itemsByMonth
    .map(({ monthName, items }) => {
      const itemsText = items
        .map((item) => {
          const day = item.date ? new Date(item.date).getDate() : null;
          return `- ${day ? `${day}. ` : ""}${item.title}`;
        })
        .join("\n");
      return `### ${monthName}\n${itemsText}`;
    })
    .join("\n\n");

  return `Přepiš následující ${categoryLabel} za rok ${year} do kronikářského stylu. Události jsou rozdělené po měsících.

${monthBlocks}

Odpověz POUZE validním JSON polem. Žádný markdown, žádný komentář, žádný další text.
Formát: [{"month":0,"events":[{"date":"${year}-MM-DD","text":"Kronikářský text."},...]},...] kde "month" je číslo měsíce (0=leden, 11=prosinec).

Pravidla:
- Uveď POUZE události z roku ${year}. Nepřidávej žádné jiné.
- Český jazyk, formální kronikářský styl, minulý čas.
- Zachovej všechna fakta, data a jména.
- Nevymýšlej nic navíc.
- Každou událost zkrať na 1–2 věty.
- Zachovej rozdělení do měsíců přesně jak je v zadání.`;
}

export interface YearEventsResponse {
  month: number;
  events: ChronicleEvent[];
}

/**
 * Parse year-level events response — returns events grouped by month.
 */
export function parseYearEventsResponse(text: string): YearEventsResponse[] {
  let cleaned = text.trim();
  if (cleaned.startsWith("```")) {
    cleaned = cleaned.replace(/^```(?:json)?\n?/, "").replace(/\n?```$/, "");
  }
  try {
    const parsed = JSON.parse(cleaned) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (entry): entry is YearEventsResponse =>
          typeof entry === "object" &&
          entry !== null &&
          typeof (entry as YearEventsResponse).month === "number" &&
          Array.isArray((entry as YearEventsResponse).events),
      )
      .map((entry) => ({
        month: entry.month,
        events: entry.events.filter(
          (e: unknown): e is ChronicleEvent =>
            typeof e === "object" &&
            e !== null &&
            typeof (e as ChronicleEvent).date === "string" &&
            typeof (e as ChronicleEvent).text === "string",
        ),
      }));
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Generic section formatters (schema-driven)
// ---------------------------------------------------------------------------

export interface ElectionResult {
  title: string;
  participation: string | null;
  results: { name: string; votes: number; percentage: number }[] | null;
}

export interface ElectionsData {
  general: string;
  elections: ElectionResult[];
}

/**
 * Format month-grouped events into markdown with a section heading.
 */
export function formatMonthListMarkdown(
  heading: string,
  months: { monthIndex: number; events: ChronicleEvent[] }[],
): string {
  const sorted = [...months].sort((a, b) => a.monthIndex - b.monthIndex);
  const lines: string[] = [`## ${heading}\n`];

  for (const { monthIndex, events } of sorted) {
    if (events.length === 0) continue;
    const monthName = MONTH_NAMES[monthIndex];
    lines.push(
      `### ${monthName.charAt(0).toUpperCase() + monthName.slice(1)}\n`,
    );
    for (const event of events) {
      const d = new Date(event.date);
      const day = d.getDate();
      const genitive = GENITIVE_MONTHS[d.getMonth()] ?? "";
      lines.push(`**${day}. ${genitive}** ${event.text}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

/**
 * Format structured election data into markdown.
 */
export function formatElectionsMarkdown(
  heading: string,
  data: ElectionsData,
): string {
  const lines: string[] = [`## ${heading}\n`];
  if (data.general) {
    lines.push(data.general, "");
  }
  for (const election of data.elections) {
    lines.push(`### ${election.title}\n`);
    if (election.participation) {
      lines.push(election.participation, "");
    }
    if (election.results && election.results.length > 0) {
      lines.push("| Strana | Hlasy | % |");
      lines.push("|--------|------:|--:|");
      for (const party of election.results) {
        lines.push(
          `| ${party.name} | ${party.votes.toLocaleString("cs-CZ")} | ${party.percentage.toFixed(2)}% |`,
        );
      }
      lines.push("");
    }
  }
  return lines.join("\n");
}

/**
 * Build a prompt for AI to generate only the "general" overview of elections.
 * Actual results are taken from structured ČSÚ data — not generated by AI.
 */
export function buildElectionsGeneralPrompt(
  municipalityName: string,
  year: number,
  wikiMentions: string[],
  csuResultTitles: string[],
): string {
  const mentionsText = wikiMentions.map((t) => `- ${t}`).join("\n");
  const resultsText =
    csuResultTitles.length > 0
      ? `\nDostupné výsledky pro obec:\n${csuResultTitles.map((t) => `- ${t}`).join("\n")}`
      : "";

  return `Napiš jeden souvislý odstavec shrnující, jaké volby se konaly v České republice v roce ${year} a které z nich se týkaly obce ${municipalityName}.

Zmínky o volbách z Wikipedie:
${mentionsText}
${resultsText}

Pravidla:
- Formální kronikářský jazyk, minulý čas, česky.
- Uveď přesné termíny konání voleb.
- Pokud máš dostupné výsledky pro obec, zmíň, kterých voleb se obec účastnila.
- NEVYMÝŠLEJ žádné výsledky, čísla ani procenta — ty budou doplněny ze strukturovaných dat.
- Odpověz POUZE textem odstavce, žádné nadpisy, markdown ani JSON.`;
}
