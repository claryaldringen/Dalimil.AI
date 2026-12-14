/**
 * AI prompt for enriching a single section with description, key terms,
 * exemplars, typical phrases and length guidance.
 */

import type { RawSection } from "@/infrastructure/document/extract-section-tree";

export function buildEnrichSectionPrompt(section: RawSection): string {
  // Use up to 2000 chars for richer exemplar extraction
  const contentPreview =
    section.content.length > 2000
      ? section.content.slice(0, 2000) + "…"
      : section.content;

  return `Analyzuj následující sekci obecní kroniky.

SEKCE: ${section.name}
OBSAH:
${contentPreview || "(bez obsahu)"}

Vytvoř:
1. **description** — stručný popis (1-2 věty), co sekce obsahuje a jak je strukturována
2. **keyTerms** — seznam 3-15 klíčových výrazů: vlastní jména, místa, organizace, opakující se entity. Slouží jako "watchlist" pro budoucí ročníky.
3. **exemplars** — 2-5 DOSLOVNÝCH citací z textu sekce, které ilustrují typický styl psaní této sekce. Každá citace má "quote" (přesná kopie textu) a "purpose" (co citace ilustruje).
4. **typicalPhrases** — 3-8 charakteristických obratů a formulací typických pro tuto sekci (ne vymyšlené, skutečně nalezené v textu).
5. **lengthGuidance** — stručný popis přibližného rozsahu této sekce (např. "2-3 odstavce", "půl strany A4", "měsíční přehledy, celkem cca 1 strana").

Odpověz POUZE platným JSON objektem:
{
  "description": "stručný popis obsahu a struktury",
  "keyTerms": ["trať 174", "silnice II/227", ...],
  "exemplars": [
    { "quote": "doslovná citace z textu", "purpose": "co ilustruje" }
  ],
  "typicalPhrases": ["obrat 1", "obrat 2"],
  "lengthGuidance": "přibližný rozsah sekce"
}

PRAVIDLA:
- keyTerms musí pocházet ze skutečného textu sekce — nevymýšlej si.
- Upřednostni konkrétní entity (jména, čísla tratí, názvy organizací) před obecnými pojmy.
- exemplars musí být PŘESNÉ kopie textu — ne parafrázované. Pokrývej různé aspekty (úvod, popis události, čísla, komentáře).
- typicalPhrases musí být skutečně nalezené v textu sekce, ne vymyšlené.
- Tabulku popiš v description jejími sloupci a jejich pořadím (např. „tabulka se sloupci Pořadí, Strana, Počet hlasů, Procento“), nikdy tabulátory, mezerami ani zalomením řádků: text je vytažený ze souboru (PDF, Word), kde se tabulky rozpadly na řádky – to je vada převodu, ne styl kroniky.
- Řádky a záhlaví tabulek necituj v exemplars ani v typicalPhrases.
- lengthGuidance odhadni z délky textu sekce — nepiš "1-2 strany A4" pokud text má jen odstavec.
- Pokud sekce nemá dostatek obsahu, uveď prázdná pole a "lengthGuidance": "nedostatek vzorového obsahu".
- Odpověz POUZE JSON objektem — žádný další text.`;
}
