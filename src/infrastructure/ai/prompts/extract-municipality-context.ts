export function buildMunicipalityContextPrompt(
  municipalityName: string,
  articleText: string,
): string {
  return `Jsi analytik extrahující strukturovaná data o obci pro účely obecní kroniky. Analyzuj následující text z Wikipedie o obci ${municipalityName} a extrahuj relevantní kontextové informace.

TEXT:
---
${articleText}
---

Odpověz POUZE platným JSON objektem s PŘESNĚ těmito anglickými klíči:

{
  "summary": "2–4 věty o poloze a charakteru obce (string nebo null)",
  "elevation": "nadmořská výška jako text, např. '350 m n. m.' (string nebo null)",
  "geomorphologicalUnits": ["pohoří", "nížiny", "kotliny zmíněné v textu"],
  "transportRoutes": [
    {
      "type": "highway | railway | road_first_class | road_second_class | cycleway | waterway",
      "name": "označení trasy, např. 'I/44', 'D35', 'trať 292'",
      "description": "stručný popis nebo null"
    }
  ],
  "waterBodies": [
    {
      "type": "river | stream | pond | lake | reservoir | dam",
      "name": "název vodního toku/plochy",
      "description": "stručný popis nebo null"
    }
  ],
  "natureAreas": [
    {
      "type": "chko | national_park | nature_reserve | nature_monument | landscape_park",
      "name": "název chráněného území",
      "relation": "within | bordering | nearby"
    }
  ],
  "landmarks": [
    {
      "name": "název pamětihodnosti",
      "type": "kostel, zámek, kaple, socha, pomník, rozhledna, muzeum atd.",
      "description": "stručný popis nebo null"
    }
  ],
  "additionalFacts": ["zajímavosti, které se nehodí do jiných kategorií"]
}

PRAVIDLA:
1. Extrahuj POUZE informace explicitně zmíněné v textu. NEVYMÝŠLEJ si data.
2. Pokud kategorie v textu chybí, vrať prázdné pole [].
3. Používej PŘESNĚ anglické klíče uvedené výše — NIKDY české.
4. Pro "type" v transportRoutes použij POUZE jednu z: highway, railway, road_first_class, road_second_class, cycleway, waterway.
5. Pro "type" v waterBodies použij POUZE jednu z: river, stream, pond, lake, reservoir, dam.
6. Pro "type" v natureAreas použij POUZE jednu z: chko, national_park, nature_reserve, nature_monument, landscape_park.
7. Pro "relation" použij POUZE jednu z: within, bordering, nearby.
8. Odpověz POUZE JSON objektem — žádný další text, komentáře ani markdown.`;
}
