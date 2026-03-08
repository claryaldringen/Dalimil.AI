import type { NewsLevel } from "@/domain/services/news-filter-service";

const LEVEL_INSTRUCTIONS: Record<NewsLevel, string> = {
  svet: `Úroveň: SVĚT — vybírej pouze opravdu významné globální události, které ovlivnily celý svět nebo Evropu.
Příklady: válečné konflikty, přírodní katastrofy, významné politické změny, ekonomické krize, průlomové vědecké objevy.
Maximum: 5 článků.`,

  republika: `Úroveň: ČESKÁ REPUBLIKA — vybírej celostátně významné události z politiky, ekonomiky, společnosti.
Příklady: vládní rozhodnutí, zákony, ekonomické ukazatele, celostátní události, významná soudní rozhodnutí.
Maximum: 10 článků.`,

  kraj: `Úroveň: KRAJ — vybírej regionálně významné události, které mají dopad na místní obyvatele.
Příklady: regionální investice, dopravní stavby, krajské dotace, kulturní a sportovní akce regionálního významu.
Maximum: 8 článků.`,
};

export function buildNewsFilterPrompt(
  articles: {
    title: string;
    content: string | null;
    link: string;
    pubDate: Date | null;
  }[],
  municipalityName: string,
  municipalityRegion: string | null,
  newsLevel: NewsLevel,
): string {
  const numbered = articles
    .map((a, i) => {
      const date = a.pubDate
        ? a.pubDate.toLocaleDateString("cs-CZ")
        : "neznámé datum";
      const content = a.content ? `\n   ${a.content.slice(0, 300)}` : "";
      return `${i + 1}. [${date}] ${a.title}${content}`;
    })
    .join("\n\n");

  const regionNote = municipalityRegion
    ? `Obec ${municipalityName} se nachází v kraji: ${municipalityRegion}.`
    : `Obec: ${municipalityName}.`;

  return `Jsi archivář obecní kroniky. Tvým úkolem je vybrat zprávy, které jsou dostatečně významné pro zápis do obecní kroniky.

${regionNote}

${LEVEL_INSTRUCTIONS[newsLevel]}

Kritéria výběru:
- Vyber pouze události s trvalým historickým významem (budou relevantní i za 50 let)
- Ignoruj bulvární zprávy, krátkodobé aférky a běžné zpravodajství
- Ke každé vybrané zprávě napiš stručné shrnutí v češtině (max 500 znaků), vhodné pro kroniku
- Přiřaď kategorii: kultura, sport, stavby, zastupitelstvo, zivotni_prostredi, vzdelavani, socialni, ostatni
- Uveď relevanci 0–1 (1 = nejvýznamnější)

Články k posouzení:
${numbered}

Vrať pole vybraných článků s jejich původním indexem (1-based), shrnutím, kategorií a relevancí.
Pokud žádný článek není dostatečně významný, vrať prázdné pole.`;
}
