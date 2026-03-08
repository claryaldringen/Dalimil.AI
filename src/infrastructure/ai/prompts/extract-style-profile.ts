export function buildStyleProfilePrompt(chronicleText: string): string {
  return `Analyzuj následující obecní kroniku a vytvoř z ní strukturovaný stylový profil ve formátu JSON. Profil bude sloužit jako instrukce pro AI, která bude generovat nové kronikářské záznamy ve stejném stylu.

KRONIKA:
---
${chronicleText}
---

Tvým úkolem je PŘESNĚ popsat strukturu a styl TÉTO KONKRÉTNÍ kroniky. Nevymýšlej si — vycházej výhradně z textu výše.

Odpověz POUZE platným JSON objektem podle tohoto schématu:

{
  "structure": {
    "sections": [{ "name": "přesný název sekce z kroniky", "description": "co sekce obsahuje, jak je strukturována, jaké informace zahrnuje" }],
    "ordering": "popis řazení sekcí a celkové logiky dokumentu"
  },
  "style": {
    "tone": "popis tónu textu",
    "formality": 1-5,
    "detailLevel": 1-5,
    "person": "třetí osoba / první osoba atd.",
    "tense": "minulý čas / přítomný čas atd.",
    "paragraphStyle": "popis typické struktury odstavců a formátování",
    "voice": "činný rod / trpný rod / kombinace",
    "czechFeatures": "specifické rysy češtiny: přechodníky, knižní výrazy, hovorové prvky, oslovení čtenáře, míra archaismu"
  },
  "exemplars": [
    { "quote": "doslovná citace z kroniky", "purpose": "co citace ilustruje" }
  ],
  "typicalPhrases": ["fráze1", "fráze2"],
  "lengthGuidance": {
    "overall": "přibližný rozsah celého záznamu",
    "perSection": "přibližný rozsah jednotlivých sekcí"
  }
}

PRAVIDLA:

1. **Sekce musí odpovídat skutečným kapitolám/nadpisům v kronice.** Podívej se na nadpisy (#, ##, ###, tučný text na začátku odstavce) a z nich odvoď strukturu. Pokud kronika má sekce "Nejdůležitější události v České republice", "Volby", "Obecní záležitosti", "Hospodaření obce", "Počasí", "Pohyb obyvatelstva" — tak přesně TYTO sekce uveď, ne zobecněné verze.

2. **Sekce popisuj detailně.** Např. u sekce zastupitelstva uveď, že obsahuje body programu, jména zastupitelů, počet hostů. U počasí uveď, že jde o měsíční přehledy s min/max teplotami, srážkami, teplotním výkyvem atd.

3. **formality**: 1 = neformální konverzační, 5 = úřední jazyk.

4. **detailLevel**: 1 = stručné shrnutí, 5 = velmi detailní s přesnými jmény, daty, čísly, programy jednání.

5. **exemplars**: 5-10 DOSLOVNÝCH citací z kroniky pokrývajících různé aspekty (úvod sekce, popis události, číselný údaj, přechod, komentář kronikáře, závěr). Citace musí být přesné kopie textu z kroniky.

6. **typicalPhrases**: 5-10 charakteristických obratů a formulací, které se v kronice opakovaně vyskytují (ne vymyšlené, skutečně nalezené v textu).

7. **paragraphStyle**: Popiš zda kronika používá odrážky, číslované seznamy, tabulky, plynulý text, nebo kombinaci. Zahrň i formátování (tučné písmo pro data, kurzíva pro názvy akcí apod.).

8. **voice**: Urči, zda kronika preferuje činný rod ("Obec opravila cestu"), trpný rod ("Cesta byla opravena"), nebo kombinaci.

9. **czechFeatures**: Specifické rysy české kronikářské češtiny:
   - Používá kronika přechodníky? ("Zahájivše jednání…")
   - Obsahuje knižní/archaické výrazy? ("zdárně", "bylo přikročeno k")
   - Jsou přítomny hovorové prvky nebo je jazyk striktně spisovný?
   - Oslovuje kronikář čtenáře? ("Jak čtenář jistě ví…")
   - Používá kronikář komentáře/hodnocení od sebe? ("Lze jen doufat, že…")
   - Jaká je typická délka souvětí — krátká úsečná, nebo dlouhá rozvitá?

10. Odpověz POUZE platným JSON objektem — žádný další text, žádné komentáře, žádné markdown bloky.`;
}

export function buildMergeProfilesPrompt(profiles: string[]): string {
  const profilesText = profiles
    .map((p, i) => `PROFIL ${i + 1}:\n${p}`)
    .join("\n\n---\n\n");

  return `Slouč následující dílčí stylové profily kroniky do jednoho konzistentního profilu. Profily byly extrahovány z různých částí téhož dokumentu.

${profilesText}

INSTRUKCE PRO SLOUČENÍ:
1. Sjednoť sekce — vytvoř kompletní seznam sekcí ze všech profilů, odstraň duplicity. Zachovej přesné názvy sekcí z kroniky.
2. Průměruj číselná hodnocení (formality, detailLevel) — zaokrouhli na celé číslo.
3. Sjednoť textové popisy (tone, person, tense, paragraphStyle) — pokud se liší, zvol nejčastější/nejpřesnější variantu.
4. Vyber 5-10 nejlepších exemplářů ze všech profilů — pokrývajících různé aspekty stylu.
5. Slouč typicalPhrases — odstraň duplicity, vyber 5-10 nejcharakterističtějších.
6. Sjednoť lengthGuidance na základě všech profilů.

Odpověz POUZE platným JSON objektem ve stejném schématu jako vstupní profily — žádný další text.`;
}
