/**
 * The helper model's instructions for reading a document into materials: a
 * chronicler's notes about the municipality's year, not a copy of the
 * document (docs/plans/2026-12-10-materials-as-chronicler-notes-design.md).
 */
export function buildDocumentProcessingPrompt(
  text: string,
  fileName: string,
  chunkIndex?: number,
  totalChunks?: number,
  municipalityName?: string | null,
  year?: number | null,
): string {
  const chunkNote =
    totalChunks && totalChunks > 1
      ? `\nToto je část ${chunkIndex} z ${totalChunks} dokumentu. Výpisky dělej pouze z této části. Typ dokumentu (documentType) popiš za celý soubor, ne za tuto část – číslo části do něj nepiš.\n`
      : "";
  const chronicler = municipalityName
    ? `kronikář obce ${municipalityName}`
    : "kronikář";
  const task = year
    ? `Z dokumentu vypiš, co by si ${chronicler} poznamenal o roce ${year}: co se v obci během roku ${year} stalo, co se rozhodlo a čísla toho roku.`
    : `Z dokumentu vypiš, co by si ${chronicler} poznamenal do kroniky: co se v obci stalo, co se rozhodlo a čísla.`;
  const otherYears = year ? `jiných let než ${year}` : "jiných let";

  return `Jsi kronikář a děláš si z dokumentu výpisky pro obecní kroniku. ${task} Nekopíruj dokument – zapiš jen to, co by v kronice opravdu stálo.

${municipalityName ? `Podklady jsou pro kroniku obce ${municipalityName}. Když dokument popisuje celou zemi, kraj nebo mnoho obcí (přehled řek, stanic, obcí, škol…), vyber z něj jen to, co se týká obce ${municipalityName} a jejího okolí; celostátní události ber vždy.\n\n` : ""}Název souboru: ${fileName}${chunkNote}

## Pravidla výpisků

1. **Jedna věc, která se stala, je jedna položka** (zasedání, akce, stavba, havárie, návštěva, nehoda) a zachovává jména, čísla, data a místa z dokumentu. Zasedání zastupitelstva: co se projednalo a schválilo. Akce: kdy, kde, kdo ji pořádal a co se dělo. Volby: strany, hlasy a procenta. Hospodaření: hlavní příjmy a výdaje s částkami. Měsíc počasí nebo pohybu obyvatel je jedna položka.
2. **Předpis je jedna položka**: vyhláška, směrnice, rozpočtové opatření nebo smlouva – co to je, kdo to schválil a kdy, a jednou dvěma větami, co mění. Jednotlivé články a odstavce nevypisuj.
3. **Co do kroniky nepatří, vynech**: seznamy a přehledy (řek, firem, spojů, dokumentů…), kontakty, úřední hodiny a otevírací doby, obecné popisy obce, návody a formuláře a věci ${otherYears}.
4. **Přesně**: čísla, jména a data piš tak, jak jsou v dokumentu; nic nedomýšlej.
5. **Když v dokumentu pro kroniku nic není, nevracej žádnou položku.**

### Typy položek (type)
- "event" — konkrétní událost s datem (zasedání, akce, havárie, návštěva, nehoda)
- "fact" — trvalý fakt bez konkrétního data (složení zastupitelstva, obecní majetek, sídlo úřadu)
- "statistic" — číselná data (rozpočet, hospodaření, volební výsledky, počet obyvatel)
- "weather" — meteorologická data (teploty, srážky, povodně, hydrologické údaje)
- "transport" — dopravní informace (uzavírky, spoje, opravy cest)
- "document_excerpt" — dlouhý text, který nelze rozdělit do výše uvedených typů

### Kategorie (category)
- "celorepublikove" — celostátní události, politika, sport (MS v hokeji, volby do EP, ...)
- "volby" — volební výsledky a účast na úrovni obce
- "zastupitelstvo" — zasedání zastupitelstva, program, usnesení, účast
- "hospodareni" — rozpočet, příjmy, výdaje, dotace, finanční operace
- "obecni_majetek" — majetek obce, budovy, lesy, pozemky
- "prumysl_obchod" — obchody, hospody, kemp, podnikání, zaměstnanci obce
- "doprava" — vlakové spojení, mikrobus, uzavírky, opravy cest
- "infrastruktura" — vodovod, energie, poruchy, odstávky
- "spolecensky_zivot" — kulturní a společenské akce, festivaly, brigády, oslavy
- "pocasi" — teploty, srážky, povodně, hydrologická data
- "demografie" — narození, úmrtí, stěhování, počet obyvatel
- "ruzne" — ostatní, co nezapadá do jiné kategorie

### Datum a jistota

- **Datum**: formát YYYY-MM-DD. Pokud je znám jen měsíc, použij YYYY-MM-01. Pokud den ani měsíc znám není, dej null.
- **Confidence**: 1.0 pro přesně uvedené údaje, 0.8 pro odvozené, 0.5 pro nejisté.

Dokument:
---
${text}
---

Odpověz strukturovaně.`;
}
