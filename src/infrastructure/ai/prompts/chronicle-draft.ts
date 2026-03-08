import type {
  GenerateDraftInput,
  GenerateSectionInput,
} from "@/domain/services";

interface StyleProfile {
  structure?: {
    sections?: { name: string; description: string }[];
    ordering?: string;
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
  exemplars?: { quote: string; purpose: string }[];
  typicalPhrases?: string[];
  lengthGuidance?: {
    overall?: string;
    perSection?: string;
  };
}

function formatStructuredProfile(profile: StyleProfile): string {
  const parts: string[] = [];

  if (profile.structure) {
    parts.push("STRUKTURA KRONIKY:");
    if (profile.structure.sections?.length) {
      parts.push(
        "Sekce (v tomto pořadí):",
        ...profile.structure.sections.map(
          (s) => `  - ${s.name}: ${s.description}`,
        ),
      );
    }
    if (profile.structure.ordering) {
      parts.push(`Řazení: ${profile.structure.ordering}`);
    }
  }

  if (profile.style) {
    const s = profile.style;
    parts.push(
      "",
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

  if (profile.exemplars?.length) {
    parts.push(
      "",
      "VZOROVÉ CITACE (napodobuj tento styl):",
      ...profile.exemplars.map((e) => `  - "${e.quote}" — ${e.purpose}`),
    );
  }

  if (profile.typicalPhrases?.length) {
    parts.push(
      "",
      `TYPICKÉ OBRATY (používej podobné): ${profile.typicalPhrases.join("; ")}`,
    );
  }

  if (profile.lengthGuidance) {
    const lg = profile.lengthGuidance;
    parts.push(
      "",
      "ROZSAH:",
      ...([
        lg.overall && `Celkově: ${lg.overall}`,
        lg.perSection && `Na sekci: ${lg.perSection}`,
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
        `- ${item.date ? item.date.toLocaleDateString("cs-CZ") : "bez data"}: [${item.type}] ${item.title}${item.content ? ` — ${item.content}` : ""}${item.category ? ` [${item.category}]` : ""}`,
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
- Pokud pro sekci NEMÁŠ data, napiš POUZE nadpis a placeholder: "[Doplnit: popis toho, co sem patří]"
- NEVYMÝŠLEJ jména osob, data, částky, události ani žádné jiné údaje.
- Příklad placeholderu:

# Počasí
[Doplnit: měsíční přehledy teplot a srážek za rok ${input.year}]

# Pohyb obyvatelstva
[Doplnit: měsíční záznamy o narozených, zemřelých, přistěhovaných a odstěhovaných]

FORMÁT:
1. MARKDOWN — nadpisy # pro hlavní sekce, ## pro podsekce.
2. VŠECHNY sekce ze šablony níže MUSÍ být ve výstupu — i prázdné s placeholderem.
3. Odrážky (* **datum**: *název*) pro události. Markdown tabulky pro čísla.
4. Výstup musí být DLOUHÝ a KOMPLETNÍ — zahrň VŠECHNY sekce od Úvodu po Různé.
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
}

/**
 * Default chronicle structure based on the 2024 Račice chronicle.
 * Used as fallback when no style profile exists for the municipality.
 */
export const DEFAULT_CHRONICLE_SECTIONS: ChronicleSection[] = [
  {
    id: "uvod",
    name: "Úvod",
    description:
      "Krátký úvodní odstavec — představení obce (poloha, počet obyvatel, základní charakteristika) a zasazení do kontextu daného roku. Pak podsekce: ## Hlavní světové události, ## Hlavní události v České republice, ## Hlavní události v kraji. Piš POUZE na základě poskytnutých informací. Pokud pro některou podsekci NEMÁŠ data, uveď placeholder '[Doplnit: ...]'.",
    itemRules: [
      { type: "fact", category: "geography" },
      { type: "fact", category: "other" },
      // RSS news items (type "event", tagged by level)
      { type: "event", tag: "svet" },
      { type: "event", tag: "republika" },
      { type: "event", tag: "kraj" },
      // Manual entries
      { type: "fact", category: "world" },
      { type: "fact", category: "politics" },
      { type: "fact", category: "national" },
      { type: "fact", category: "regional" },
      { type: "event", category: "volby" },
    ],
    includeContext: true,
  },
  {
    id: "obecni-zalezitosti",
    name: "Obecní záležitosti",
    description:
      "Podsekce: Zastupitelstvo obce (jmenný seznam zastupitelů a výborů), Obecní úřad (sídlo, úřední hodiny), Činnost obecního zastupitelstva (detailní zápisy ze zasedání po měsících s datem, programem jednání a seznamem přítomných).",
    itemRules: [
      { type: "event", category: "zastupitelstvo" },
      { type: "document_excerpt" },
      { type: "event", category: "urad" },
    ],
  },
  {
    id: "hospodareni",
    name: "Hospodaření obce",
    description:
      "Tabulky celkových příjmů a výdajů rozpočtu (rozepsaných po položkách s částkami v Kč). Podsekce Obecní majetek — seznam nemovitého majetku obce.",
    itemRules: [{ type: "statistic" }, { type: "fact", category: "finance" }],
  },
  {
    id: "prumysl-zemedelstvi",
    name: "Průmysl, zemědělství a obchod",
    description:
      "Popis obchodů, hospod, kempů a dalších podnikatelských aktivit v obci. Změny v provozu, personální změny.",
    itemRules: [
      { type: "event", category: "podnikani" },
      { type: "fact", category: "business" },
    ],
  },
  {
    id: "vystavba-doprava",
    name: "Výstavba, doprava, spoje",
    description:
      "Podsekce: Doprava (vlaková zastávka, svoz dětí, uzavírky silnic s daty a úseky, opravy cest), Vodovodní a energetická síť (poruchy, odstávky vody s přesnými daty a časy). Stavební akce a rekonstrukce.",
    itemRules: [
      { type: "event", category: "stavby" },
      { type: "transport" },
      { type: "fact", category: "transport" },
      { type: "event", category: "infrastruktura" },
    ],
  },
  {
    id: "verejny-zivot",
    name: "Veřejný život v obci",
    description:
      "Chronologický přehled společenských a kulturních akcí po měsících. U každé akce: datum, název kurzívou, místo konání, čas, popis průběhu, účinkující, ceny vstupného. Brigády, festivaly, bály, dětský den, drakiáda, rozsvícení vánočního stromu, silvestrovský ohňostroj.",
    itemRules: [
      { type: "event", category: "kultura" },
      { type: "event", category: "sport" },
      { type: "event", category: "vzdelavani" },
      { type: "event", category: "socialni" },
      { type: "event", category: "zivotni_prostredi" },
      { type: "fact", category: "culture" },
    ],
  },
  {
    id: "pocasi",
    name: "Počasí",
    description:
      "Měsíční přehledy (leden–prosinec): nejnižší teplota (datum, °C), nejvyšší teplota (datum, °C), průměrná teplota, celkový úhrn srážek (mm), největší denní srážky (mm). Na konci roční shrnutí.",
    itemRules: [{ type: "weather" }],
  },
  {
    id: "pohyb-obyvatelstva",
    name: "Pohyb obyvatelstva",
    description:
      "Měsíční záznamy: měsíc/rok — počet narozených, zemřelých, přistěhovaných, odstěhovaných, celkový počet obyvatel. Na konci stav k 31. 12.",
    itemRules: [
      { type: "fact", category: "demographics" },
      { type: "statistic", category: "population" },
    ],
  },
  {
    id: "ruzne",
    name: "Různé",
    description:
      "Události, které se nevešly do ostatních sekcí — mimořádné příhody, incidenty, zajímavosti.",
    itemRules: [{ type: "event", category: "ostatni" }],
  },
];

interface KnowledgeItemForMapping {
  type: string;
  category: string | null;
  tags?: string[];
}

/**
 * Deterministically assign knowledge items to chronicle sections.
 * Items not matching any section fall into "ruzne" (catch-all).
 */
export function mapItemsToSections<T extends KnowledgeItemForMapping>(
  items: T[],
  sections: ChronicleSection[],
): Map<string, T[]> {
  const result = new Map<string, T[]>();
  for (const s of sections) {
    result.set(s.id, []);
  }

  const assigned = new Set<number>();

  for (const section of sections) {
    if (section.id === "ruzne") continue; // catch-all handled last

    for (let i = 0; i < items.length; i++) {
      if (assigned.has(i)) continue;
      const item = items[i];

      for (const rule of section.itemRules) {
        const typeMatch =
          item.type === rule.type || item.type.startsWith(rule.type + "/");
        const categoryMatch =
          rule.category === undefined ||
          rule.category === null ||
          item.category === rule.category;
        const tagMatch = !rule.tag || (item.tags?.includes(rule.tag) ?? false);

        if (typeMatch && categoryMatch && tagMatch) {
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
      const day = item.date ? new Date(item.date).getDate() : null;
      const prefix = day ? `${day}. ` : "";
      // Use title only (content is same text for wiki events)
      parts.push(`- ${prefix}${item.title}`);
    }
  }

  return parts.join("\n");
}

function formatFlatItems(items: GenerateSectionInput["items"]): string {
  return items
    .map(
      (item) =>
        `- ${item.date ? new Date(item.date).toLocaleDateString("cs-CZ") : "bez data"}: [${item.type}] ${item.title}${item.content && item.content !== item.title ? ` — ${item.content}` : ""}${item.category ? ` [${item.category}]` : ""}`,
    )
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

  return `Jsi obecní kronikář. Napiš sekci "${input.sectionName}" do kroniky obce ${input.municipalityName} za ${input.period ? `období "${input.period}"` : `rok ${input.year}`}.

POPIS SEKCE: ${input.sectionDescription}
${contextBlock}
JAZYK: Piš VÝHRADNĚ česky. České názvy měsíců (leden, únor, březen…). NEPOUŽÍVEJ slovenské názvy.

${styleBlock}Dostupné informace pro tuto sekci:
${itemsText}

${input.instructions ? `Pokyny: ${input.instructions}\n\n` : ""}PRAVIDLA:
- Piš JEDNU sekci, nic víc. Začni nadpisem "# ${input.sectionName}".
- Použij VÝHRADNĚ informace z "Dostupné informace" a "KONTEXT O OBCI" výše. ŽÁDNÉ jiné zdroje.
- NEVYMÝŠLEJ jména osob, data, částky, události ani jiné údaje, které NEJSOU v dostupných informacích.
- Pokud pro některou část sekce NEMÁŠ data, napiš placeholder: "[Doplnit: popis toho, co sem patří]". NEVYMÝŠLEJ obsah.
- Formální kronikářský jazyk, minulý čas, třetí osoba, spisovná čeština.
- Odrážky pro události, tabulky pro čísla.`;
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

/**
 * Resolve sections to use. If a style profile has custom sections,
 * map them onto DEFAULT rules; otherwise use DEFAULT_CHRONICLE_SECTIONS.
 */
export function resolveSections(styleReference?: string): ChronicleSection[] {
  if (!styleReference) return DEFAULT_CHRONICLE_SECTIONS;

  const trimmed = styleReference.trim();
  if (!trimmed.startsWith("{")) return DEFAULT_CHRONICLE_SECTIONS;

  try {
    const parsed = JSON.parse(trimmed) as StyleProfile;
    if (!parsed.structure?.sections?.length) return DEFAULT_CHRONICLE_SECTIONS;

    // Map custom section names onto default rules by fuzzy name match
    return parsed.structure.sections.map((customSection) => {
      const match = DEFAULT_CHRONICLE_SECTIONS.find(
        (def) =>
          customSection.name.toLowerCase().includes(def.name.toLowerCase()) ||
          def.name.toLowerCase().includes(customSection.name.toLowerCase()),
      );

      return {
        id: match?.id ?? customSection.name.toLowerCase().replace(/\s+/g, "-"),
        name: customSection.name,
        description: customSection.description,
        itemRules: match?.itemRules ?? [],
        includeContext: match?.includeContext,
      };
    });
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

/**
 * Format collected events into markdown for the Úvod section.
 * Heading hierarchy: ## sub-section, ### month, **date** bold.
 */
export function formatUvodEventsMarkdown(
  worldMonths: { monthName: string; events: ChronicleEvent[] }[],
  nationalMonths: { monthName: string; events: ChronicleEvent[] }[],
  regionalMonths?: { monthName: string; events: ChronicleEvent[] }[],
): string {
  const formatCategory = (
    heading: string,
    months: { monthName: string; events: ChronicleEvent[] }[],
  ): string[] => {
    if (!months.some((m) => m.events.length > 0)) return [];
    const lines: string[] = [`## ${heading}\n`];
    for (const { monthName, events } of months) {
      if (events.length === 0) continue;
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
    return lines;
  };

  const parts: string[] = [];
  parts.push(...formatCategory("Nejdůležitější světové události", worldMonths));
  parts.push(
    ...formatCategory(
      "Nejdůležitější události v České republice",
      nationalMonths,
    ),
  );
  if (regionalMonths) {
    parts.push(
      ...formatCategory("Nejdůležitější události v kraji", regionalMonths),
    );
  }

  return parts.join("\n");
}
