import {
  formatStructuredProfile,
  resolveSections,
  type ChronicleSection,
  type StyleProfile,
} from "./chronicle-draft";

/**
 * What a finished chronicle looks like: chapters, style, truthfulness rules
 * and format. Given to whoever writes the text (the app's writer or Claude
 * Code) – the model gets all materials plus this, not step-by-step orders.
 */

const DEFAULT_STYLE =
  "Formální kronikářský jazyk, minulý čas, třetí osoba, spisovná čeština, české datum (15. března 2025).";

function chapterLines(section: ChronicleSection, level: 1 | 2): string[] {
  const lines = [`${"#".repeat(level)} ${section.name}`];
  if (section.description) lines.push(`   ${section.description}`);
  if (section.lengthGuidance)
    lines.push(`   Rozsah: ${section.lengthGuidance}`);
  if (section.typicalPhrases?.length) {
    lines.push(`   Typické obraty: ${section.typicalPhrases.join("; ")}`);
  }
  if (level === 1) {
    for (const child of section.children ?? []) {
      lines.push(...chapterLines(child, 2));
    }
  }
  return lines;
}

function styleBlock(styleText: string | null): string {
  const trimmed = styleText?.trim();
  if (!trimmed) return DEFAULT_STYLE;
  if (!trimmed.startsWith("{")) return trimmed;
  try {
    const formatted = formatStructuredProfile(
      JSON.parse(trimmed) as StyleProfile,
    );
    return formatted || DEFAULT_STYLE;
  } catch {
    return DEFAULT_STYLE;
  }
}

export function buildChronicleGuide(input: {
  municipalityName: string;
  year: number;
  styleText: string | null;
}): string {
  const { municipalityName, year, styleText } = input;
  const sections = resolveSections(styleText ?? undefined);
  return [
    `KRONIKA OBCE ${municipalityName} ZA ROK ${year}`,
    "",
    "KAPITOLY (v tomto pořadí; kapitoly navíc pro tento rok se vkládají tam, kam obsahem patří):",
    ...sections.flatMap((s) => chapterLines(s, 1)),
    "",
    "STYL:",
    styleBlock(styleText),
    "",
    "PRAVIDLA:",
    "- Piš jen to, co je v podkladech nebo co řekl uživatel. Jména, čísla, data a místa nikdy nevymýšlej.",
    "- Jména, čísla a data ber z podkladů, webu obce a veřejných dat, ne ze současného textu kroniky: ten může být starší než ony, a kde říká něco jiného, platí podklady – i při přepisu, který má jinak text zachovat.",
    `- Piš jen o roce ${year}. Podklady z jiných let ber jen jako souvislosti.`,
    "- Co v podkladech není, vynech. Žádné zástupné texty jako „[doplnit]“ nebo „XY“.",
    "- Kapitolu, ke které nejsou podklady, nech prázdnou a řekni to uživateli.",
    "- Starší kronika dává kapitoly a styl; její obsah použij, jen když je mezi podklady.",
    "- Osobní údaje žijících lidí do kroniky nepatří: žádné soupisy jubilantů, narozených, přistěhovaných, sňatků ani majitelů domů se jmény, adresami nebo daty narození bez jejich souhlasu (souhlas musí potvrdit uživatel). Počty piš vždy. Zastupitele a lidi ve veřejné funkci uváděj se jménem a funkcí. U úmrtí nic zesměšňujícího a žádné dohady o nemocech.",
    "- Popisy pod kapitolami říkají jen, jaký obsah do kapitoly patří; nejsou to fakta o tomto roce.",
    "",
    "CO JE KRONIKA:",
    "- Kronika vypráví, co se v obci za rok stalo a co to znamenalo pro lidi, kteří v ní žijí. Není to výtah z úředních zápisů ani výkaz: čtenář za padesát let chce vědět, jak se v obci žilo.",
    "- Úřední evidenci vynech: čísla parcel, usnesení a jednací čísla, IČO, poměry hlasování, ověřovatele zápisů, zůstatky na účtech, paragrafy rozpočtu.",
    "- Název odvětví v rozpočtu je účetní zařazení, ne popis toho, co obec dělala: za částkou může být stavba, dar nebo příspěvek svazku obcí. Na co peníze šly, napiš jen tehdy, když to říká jiný zdroj; jinak odvětví jen pojmenuj a nevykládej ho.",
    "- Každou věc napiš jednou, v kapitole, kam obsahem patří. Největší událost roku v obci (to, čím obec žila) patří do své kapitoly a jednou větou do úvodu, ne do Různého.",
    "- Piš úsporně: podkapitola má obvykle jeden až tři odstavce, delší je jen tam, kde se toho v obci opravdu hodně stalo. Rozsah daný u kapitoly má přednost.",
    "- Co podklady jen ohlašují (pozvánka, plán, záměr, návrh), nepiš jako něco, co proběhlo: napiš, že se to chystalo, nebo to vynech. Událost datuj dnem, kdy se stala, ne dnem zasedání, které o ní jednalo.",
    "- Když údaj nemáš (zdroj neodpověděl, podklady mlčí), prostě ho vynech. Nikdy nepiš, že údaj není k dispozici nebo neexistuje, a nevysvětluj, odkud co víš nebo co se nepodařilo zjistit.",
    "- Podkapitolu, ke které nic není, vynech celou i s nadpisem.",
    "",
    "FORMÁT:",
    "- Markdown. Každá kapitola začíná nadpisem „# Název“, podkapitola „## Název“.",
    "- Události v kapitole řaď podle data; čísla (rozpočet, obyvatelé, počasí) můžeš dát do tabulky.",
    "- Tabulka je vždy markdownová tabulka se svislítky a řádkem záhlaví: „| Pořadí | Strana | Počet hlasů | Procento |“, pod ním „|---|---|---|---|“, před ní i za ní prázdný řádek. Nikdy ji nepiš jako řádky s hodnotami oddělenými tabulátorem nebo mezerami, ani když to tak ukazuje styl: vzor přečtený ze souboru starší kroniky (PDF, Word) může tabulky ukazovat jako řádky – ber z něj jen sloupce a jejich pořadí.",
  ].join("\n");
}
