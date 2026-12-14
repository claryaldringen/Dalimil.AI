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
    "sectionTree": [
      {
        "name": "přesný název hlavní sekce z kroniky",
        "description": "jaký obsah do sekce patří a jak je strukturována",
        "keyTerms": ["trvalé entity z textu — místní jména, čísla tratí, organizace, instituce"],
        "children": [
          {
            "name": "přesný název podsekce",
            "description": "co podsekce obsahuje",
            "keyTerms": ["entity specifické pro tuto podsekci"],
            "children": []
          }
        ]
      }
    ]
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
  }
}

PRAVIDLA:

1. **sectionTree musí být STROM odpovídající skutečným kapitolám/nadpisům v kronice.** Hlavní sekce jsou top-level uzly, podsekce jsou v "children". Např. pokud kronika má "Úvod" se sekcemi "Světové události" a "Volby", pak "Úvod" je rodičovský uzel a "Světové události" + "Volby" jsou jeho children. NEPOVAŽUJ řádky tabulek, body programu zastupitelstva, názvy akcí ani jiný běžný obsah za sekce — sekce jsou POUZE skutečné kapitoly/nadpisy kroniky.

2. **keyTerms** jsou entity nalezené v textu dané sekce, jen trvalé entity (místa, organizace, instituce) – žádná čísla, data ani jednorázové události. Např. místní názvy (Račický potok, trať 174, silnice II/227) a organizace (ZŠ a MŠ Křivoklát, Sbor dobrovolných hasičů). Slouží jako "watchlist" pro detekci chybějících dat v budoucích ročnících. NEVYMÝŠLEJ si — uveď POUZE entity skutečně nalezené v textu.

3. **Sekce popisuj detailně, ale obecně.** Profil slouží pro další ročníky: description popisuje, JAKÝ obsah do sekce patří v každém ročníku, nikdy konkrétní události, data, čísla ani jména z tohoto ročníku. Např. u sekce zastupitelstva uveď, že obsahuje počet zasedání, body programu a jména zastupitelů (ne „zastupitelstvo zasedalo šestkrát“). U počasí uveď, že jde o přehled ročních období s teplotami a srážkami (ne „červnová vedra přes 35 °C“).

4. **formality**: 1 = neformální konverzační, 5 = úřední jazyk.

5. **detailLevel**: 1 = stručné shrnutí, 5 = velmi detailní s přesnými jmény, daty, čísly, programy jednání.

6. **paragraphStyle**: Popiš zda kronika používá odrážky, číslované seznamy, tabulky, plynulý text, nebo kombinaci. Zahrň i formátování (tučné písmo pro data, kurzíva pro názvy akcí apod.). Tabulky popiš jejich sloupci a pořadím sloupců (např. „rozpočet jako tabulka se sloupci Položka a Částka“), nikdy tabulátory, mezerami mezi hodnotami ani zalomením řádků: text je vytažený ze souboru (PDF, Word), kde se tabulky rozpadly na řádky – to je vada převodu, ne styl kroniky.

7. **voice**: Urči, zda kronika preferuje činný rod ("Obec opravila cestu"), trpný rod ("Cesta byla opravena"), nebo kombinaci.

8. **czechFeatures**: Specifické rysy české kronikářské češtiny:
   - Používá kronika přechodníky? ("Zahájivše jednání…")
   - Obsahuje knižní/archaické výrazy? ("zdárně", "bylo přikročeno k")
   - Jsou přítomny hovorové prvky nebo je jazyk striktně spisovný?
   - Oslovuje kronikář čtenáře? ("Jak čtenář jistě ví…")
   - Používá kronikář komentáře/hodnocení od sebe? ("Lze jen doufat, že…")
   - Jaká je typická délka souvětí — krátká úsečná, nebo dlouhá rozvitá?

9. **NEUVÁDEJ** exemplars, typicalPhrases ani lengthGuidance — ty se extrahují zvlášť pro každou sekci.

10. Odpověz POUZE platným JSON objektem — žádný další text, žádné komentáře, žádné markdown bloky.`;
}

export function buildMergeProfilesPrompt(profiles: string[]): string {
  const profilesText = profiles
    .map((p, i) => `PROFIL ${i + 1}:\n${p}`)
    .join("\n\n---\n\n");

  return `Slouč následující dílčí stylové profily kroniky do jednoho konzistentního profilu. Profily byly extrahovány z různých částí téhož dokumentu.

${profilesText}

INSTRUKCE PRO SLOUČENÍ:
1. Sjednoť sectionTree — vytvoř kompletní strom sekcí ze všech profilů, odstraň duplicity. Zachovej přesné názvy sekcí z kroniky. Slouč keyTerms z jednotlivých profilů.
2. Průměruj číselná hodnocení (formality, detailLevel) — zaokrouhli na celé číslo.
3. Sjednoť textové popisy (tone, person, tense, paragraphStyle) — pokud se liší, zvol nejčastější/nejpřesnější variantu.
4. NEUVÁDEJ exemplars, typicalPhrases ani lengthGuidance — ty se extrahují zvlášť pro každou sekci.

Odpověz POUZE platným JSON objektem ve stejném schématu jako vstupní profily — žádný další text.`;
}
