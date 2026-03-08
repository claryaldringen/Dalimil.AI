/**
 * Updates the style profile in DB to match the actual reference chronicle structure.
 * The current profile (extracted by local LLM) is missing several sections.
 */
import { readFileSync } from "fs";
import { resolve } from "path";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import * as schema from "../infrastructure/database/schema";

if (!process.env.DATABASE_URL) {
  try {
    const envPath = resolve(process.cwd(), ".env.local");
    const envContent = readFileSync(envPath, "utf-8");
    for (const line of envContent.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIndex = trimmed.indexOf("=");
      if (eqIndex === -1) continue;
      const key = trimmed.slice(0, eqIndex);
      const value = trimmed.slice(eqIndex + 1);
      if (!process.env[key]) {
        process.env[key] = value;
      }
    }
  } catch {
    // ignore
  }
}

const db = drizzle(process.env.DATABASE_URL!, { schema });

const CORRECTED_PROFILE = {
  structure: {
    sections: [
      {
        name: "Úvod",
        description:
          "Hlavní sekce obsahující podsekci 'Nejdůležitější události v České republice' s chronologickým přehledem celostátních událostí po měsících a podsekci 'Volby' s výsledky voleb v obci včetně tabulek.",
      },
      {
        name: "Nejdůležitější události v České republice",
        description:
          "Podsekce Úvodu. Chronologický přehled významných událostí v ČR po měsících (leden–prosinec). Každý měsíc jako tučný nadpis, události jako odrážky s přesným datem a stručným popisem.",
      },
      {
        name: "Volby",
        description:
          "Podsekce Úvodu. Popis voleb konaných v daném roce (EU parlament, krajské, senátní). Volební účast, výsledky v tabulkách (pořadí, strana, počet hlasů, procento).",
      },
      {
        name: "Obecní záležitosti",
        description:
          "Hlavní sekce se třemi podsekcemi: Zastupitelstvo obce (jmenný seznam zastupitelů a výborů), Obecní úřad (sídlo, úřední hodiny), Činnost obecního zastupitelstva (detailní zápisy zasedání po měsících).",
      },
      {
        name: "Zastupitelstvo obce",
        description:
          "Podsekce. Jmenný seznam členů zastupitelstva s funkcemi, složení finančního a kontrolního výboru.",
      },
      {
        name: "Obecní úřad",
        description: "Podsekce. Sídlo úřadu, souřadnice, úřední hodiny.",
      },
      {
        name: "Činnost obecního zastupitelstva",
        description:
          "Podsekce. Detailní zápisy zasedání zastupitelstva po měsících. Každé zasedání: datum, čas začátku, místo, číslovaný program jednání, seznam přítomných zastupitelů, počet hostů.",
      },
      {
        name: "Hospodaření obce",
        description:
          "Hlavní sekce. Podsekce 'Hospodaření obce za rok XXXX' s tabulkami celkových příjmů a výdajů (rozepsaných po položkách s částkami v Kč). Podsekce 'Obecní majetek' — seznam nemovitého majetku obce.",
      },
      {
        name: "Průmysl, zemědělství a obchod",
        description:
          "Hlavní sekce. Popis obchodů, hospod, kempu a dalších podnikatelských aktivit v obci. Změny v provozu (nový platební terminál, výpovědi nájemcům, personální změny).",
      },
      {
        name: "Výstavba, doprava, spoje",
        description:
          "Hlavní sekce. Podsekce 'Doprava' (vlaková zastávka, svoz dětí do škol, uzavírky silnic s daty a úseky, opravy cest). Podsekce 'Vodovodní a energetická síť' (poruchy, odstávky vody s přesnými daty a časy).",
      },
      {
        name: "Veřejný život v obci",
        description:
          "Hlavní sekce. Chronologický přehled společenských a kulturních akcí po měsících. Každá akce: datum, název kurzívou, místo konání, čas, popis průběhu, účinkující, ceny vstupného. Brigády, festivaly, bály, dětský den, drakiáda, rozsvícení vánočního stromu, silvestrovský ohňostroj.",
      },
      {
        name: "Počasí",
        description:
          "Hlavní sekce. Měsíční přehledy (leden–prosinec): nejnižší teplota (datum, °C), nejvyšší teplota (datum, °C), největší teplotní výkyv (datum, rozdíl °C), průměrná teplota, celkový úhrn srážek (mm), největší denní srážky (mm), průměrné denní srážky (mm). Na konci roční shrnutí.",
      },
      {
        name: "Pohyb obyvatelstva",
        description:
          "Hlavní sekce. Měsíční záznamy: měsíc/rok — počet narozených, zemřelých, přistěhovaných, odstěhovaných, celkový počet obyvatel. Na konci stav k 31.12.",
      },
      {
        name: "Různé",
        description:
          "Hlavní sekce. Události, které se nevešly do ostatních sekcí — mimořádné příhody, incidenty, zajímavosti.",
      },
    ],
    ordering:
      "Sekce jsou řazeny v pevném pořadí: Úvod (s podsekcemi Události v ČR a Volby) → Obecní záležitosti → Hospodaření obce → Průmysl, zemědělství a obchod → Výstavba, doprava, spoje → Veřejný život v obci → Počasí → Pohyb obyvatelstva → Různé",
  },
  style: {
    tone: "Objektivní, věcný kronikářský jazyk. Bez osobních komentářů autora.",
    formality: 4,
    detailLevel: 5,
    person: "třetí osoba",
    tense: "minulý čas",
    paragraphStyle:
      "Kombinace plynulého textu, odrážkových seznamů (* **datum**: *název*) a markdown tabulek. Tučné písmo pro data a důležité údaje, kurzíva pro názvy akcí.",
    voice: "činný rod převažuje",
    czechFeatures:
      "Striktně spisovná čeština bez archaismu a přechodníků. Žádné oslovení čtenáře. Věcný styl bez hodnotících komentářů kronikáře. Střední délka souvětí.",
  },
  exemplars: [
    {
      quote:
        "Od 18:30 hodin proběhlo v jednací místnosti na obecním úřadě zasedání zastupitelstva. Program zasedání:",
      purpose: "Typický úvod zápisu ze zasedání zastupitelstva",
    },
    {
      quote:
        "Nejnižší teplota byla zaznamenána 9. ledna, kdy dosáhla -12 °C. Nejvyšší teplota byla naměřena 24. ledna a činila 12,8 °C.",
      purpose: "Formát měsíčního záznamu počasí",
    },
    {
      quote:
        "Tradiční pálení čarodějnic proběhlo v tábořišti U Jezu od 19 hodin.",
      purpose: "Popis společenské akce — místo, čas, stručný popis",
    },
    {
      quote:
        "V roce 2024 bylo v obci Račice možno nakupovat v obecní samoobsluze se smíšeným zbožím Račická smíšenka, IČO 16981901.",
      purpose: "Styl sekce průmysl/obchod — věcný, s konkrétními údaji",
    },
    {
      quote: "1/2024 - 1 osoba úmrtí, 1 osoba přistěhování - celkový počet 169",
      purpose: "Formát záznamu pohybu obyvatelstva",
    },
  ],
  typicalPhrases: [
    "proběhlo v jednací místnosti na obecním úřadě zasedání zastupitelstva",
    "Program zasedání:",
    "Zastupitelé:",
    "Hosté:",
    "Volební účast byla",
    "Nejnižší teplota byla zaznamenána",
    "Nejvyšší teplota byla naměřena",
    "Celkový úhrn srážek byl",
    "Průměrná teplota za celý měsíc byla",
    "K 31.12. žilo trvale v obci",
  ],
  lengthGuidance: {
    overall:
      "Celkový rozsah cca 15–20 stran tištěného textu (25 000–35 000 znaků)",
    perSection:
      "Úvod (události ČR + volby): 3–4 strany. Obecní záležitosti (zastupitelstvo): 4–5 stran. Hospodaření: 1–2 strany. Průmysl/obchod: 0.5 strany. Doprava/spoje: 0.5–1 strana. Veřejný život: 2–3 strany. Počasí: 2 strany. Pohyb obyvatelstva: 0.5 strany. Různé: krátký odstavec.",
  },
};

async function main() {
  const [muni] = await db.select().from(schema.municipalities).limit(1);
  if (!muni) {
    console.error("No municipality found");
    process.exit(1);
  }

  const profileJson = JSON.stringify(CORRECTED_PROFILE, null, 2);

  console.log(
    "Old profile length:",
    muni.chronicleStyleText?.length ?? 0,
    "chars",
  );
  console.log("New profile length:", profileJson.length, "chars");

  await db
    .update(schema.municipalities)
    .set({ chronicleStyleText: profileJson })
    .where(eq(schema.municipalities.id, muni.id));

  console.log(`Updated style profile for "${muni.name}"`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
