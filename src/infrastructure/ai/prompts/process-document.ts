export function buildDocumentProcessingPrompt(
  text: string,
  fileName: string,
  chunkIndex?: number,
  totalChunks?: number,
  municipalityName?: string | null,
): string {
  const chunkNote =
    totalChunks && totalChunks > 1
      ? `\nToto je část ${chunkIndex} z ${totalChunks} dokumentu. Extrahuj položky pouze z této části. Typ dokumentu (documentType) popiš za celý soubor, ne za tuto část – číslo části do něj nepiš.\n`
      : "";

  return `Jsi archivář zpracovávající podklady pro obecní kroniku. Analyzuj dokument a extrahuj z něj VŠECHNY informace, které by kronikář mohl použít. Zachovej maximální detail — jména, čísla, data, částky, místa, programy jednání, účastníky.

${municipalityName ? `Podklady jsou pro kroniku obce ${municipalityName}. Když dokument popisuje celou zemi, kraj nebo mnoho obcí (přehled řek, stanic, obcí, škol…), vyber z něj jen to, co se týká obce ${municipalityName} a jejího okolí; celostátní události roku ber vždy.\n\n` : ""}Název souboru: ${fileName}${chunkNote}

## Pravidla extrakce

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

### Jak extrahovat

1. **Zachovej detail**: Každá položka musí obsahovat VŠECHNY informace z původního textu.
   - Zasedání zastupitelstva: celý program jednání bod po bodu, přítomní zastupitelé jmenovitě, počet hostů, čas a místo.
   - Společenské akce: čas, místo, organizátor, program, účinkující, ceny, popis průběhu.
   - Volební výsledky: tabulku převeď na přehledný text se všemi stranami, hlasy a procenty.
   - Počasí: všechny metriky (min/max teplota, průměr, srážky, extrémní dny) — jeden měsíc = jedna položka.
   - Hospodaření: všechny příjmové a výdajové položky s částkami.
   - Demografie: přesné počty za každý měsíc.

2. **Neslučuj**: Každou samostatnou událost, každý měsíc počasí, každé zasedání, každou akci extrahuj jako SAMOSTATNOU položku.

3. **Přesné citace**: V content používej přesná čísla, jména a data z dokumentu. Nepafrázuj, nevynechávej.

4. **Datum**: formát YYYY-MM-DD. Pokud je znám jen měsíc, použij YYYY-MM-01. Pokud datum není známo, null.

5. **Confidence**: 1.0 pro přesně uvedené údaje, 0.8 pro odvozené, 0.5 pro nejisté.

Dokument:
---
${text}
---

Odpověz strukturovaně.`;
}
