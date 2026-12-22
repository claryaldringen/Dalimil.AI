import {
  municipalityKind,
  plainMunicipalityName,
} from "@/lib/municipality-name";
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

/** "Kronika města Štíty": the kind of municipality in the genitive. */
const KIND_TITLE = { obec: "OBCE", mesto: "MĚSTA", mestys: "MĚSTYSE" } as const;

export function buildChronicleGuide(input: {
  municipalityName: string;
  year: number;
  styleText: string | null;
}): string {
  const { municipalityName, year, styleText } = input;
  const sections = resolveSections(styleText ?? undefined, municipalityName);
  return [
    `KRONIKA ${KIND_TITLE[municipalityKind(municipalityName)]} ${plainMunicipalityName(municipalityName)} ZA ROK ${year}`,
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
    `- Piš jen o roce ${year}. Podklady z jiných let ber jen jako souvislosti. Položka z webu obce označená „bez data“ není doložená událost roku ${year}: jako to, co se toho roku stalo, ji piš, jen když ji k roku váže jiná, datovaná položka; jinak z ní vezmi nejvýš jednou větou trvalý stav, a když sama jmenuje jiný rok (oslavy plánované na červen 2020), vynech ji.`,
    "- Co v podkladech není, vynech. Žádné zástupné texty jako „[doplnit]“ nebo „XY“.",
    "- Kapitolu, ke které nejsou podklady, nech prázdnou a řekni to uživateli.",
    "- Starší kronika dává kapitoly a styl; její obsah použij, jen když je mezi podklady.",
    "- Osobní údaje žijících lidí do kroniky nepatří: žádné soupisy jubilantů, narozených, přistěhovaných, sňatků ani majitelů domů se jmény, adresami nebo daty narození bez jejich souhlasu (souhlas musí potvrdit uživatel). Počty piš vždy. Zastupitele a lidi ve veřejné funkci uváděj se jménem a funkcí; jménem piš i dospělé, které veřejný zdroj jmenuje za to, co udělali veřejně (pořadatel akce, účinkující, vítěz soutěže, velitel zásahu). Téhož člověka piš v celé kronice stejně, jménem a příjmením, bez zdrobnělin; jméno v prvním pádě ber z místa, kde tak stojí (seznam zastupitelů, výsledky voleb, podpis), a neodvozuj ho ze skloněného tvaru („s panem Machou“ neříká, zda je to Mach, nebo Macha). U úmrtí nic zesměšňujícího a žádné dohady o nemocech.",
    "- Popisy pod kapitolami říkají jen, jaký obsah do kapitoly patří; nejsou to fakta o tomto roce.",
    "",
    "CO JE KRONIKA:",
    "- Kronika vypráví, co se v obci za rok stalo a co to znamenalo pro lidi, kteří v ní žijí. Není to výtah z úředních zápisů ani výkaz: čtenář za padesát let chce vědět, jak se v obci žilo.",
    "- Úřední evidenci vynech: čísla parcel, usnesení a jednací čísla, IČO, poměry hlasování, ověřovatele zápisů, zůstatky na účtech, paragrafy rozpočtu, výčet dat zasedání a kdo na nich byl, odměny zastupitelů, právní formu a sídlo firmy („s.r.o. z Prahy“), den podpisu smlouvy a den platby, ceníky (kolik obec platí za tunu odpadu). Kdo stavěl a kolik to nakonec stálo, piš u hlavních staveb roku; dodavatele vybavení, projektu nebo drobné opravy ne.",
    "- Co platí v kterémkoli roce, není zpráva roku: kdy a kde se kroužek schází a koho přijímá, historii firmy a její zákazníky vynech a napiš jen to, co se u nich stalo letos.",
    "- Vybírej. Do kroniky patří rozhodnutí, které v obci něco změnilo: stavba, služba, poplatek, budova, lidé ve funkcích. Běžnou agendu úřadu – jednotlivé prodeje, převody a pronájmy pozemků s výměrami a cenami, věcná břemena, rozpočtová opatření po jednom (stačí, kolikrát se rozpočet měnil a jak skončil), drobné dary a smlouvy po jedné, složení komisí, porovnávané nabídky, schválené faktury, co zastupitelstvo jen vzalo na vědomí – shrň jednou větou za celý rok, nebo vynech. Co se nestalo nebo nezměnilo (o co obec nežádala, jakou nabídku nevyužila, jízdní řád beze změn), nepiš.",
    "- O jedné věci (stavbě, nákupu, sporu) mluví podklady během roku víckrát: záměr, zadání práce, smlouva, dotace, faktura, kolaudace. Slož z nich jednu zprávu a napiš, jak věc do konce roku dopadla: co se udělalo, kdo to dělal, kolik to stálo a zda je hotovo. Výsledek hledej v pozdějších zápisech, ve zpravodaji i ve skutečných výdajích rozpočtu. Cena je to, co se zaplatilo: částka v rozpočtu nebo v nabídce je plán, ne cena. U největší věci roku řekni, jak začala, jak se do ní zapojili lidé, kdy a čím skončila a co znamená (u znaku a vlajky, kdo je navrhl a co zobrazují) – i tady bez úředního postupu. Nevyprávěj ji zasedání po zasedání („v lednu zadalo, v únoru schválilo seznam firem, v březnu vybralo…“): čtenáře zajímá věc, ne postup úřadu ani kdo co na zasedání řekl. Zadání není provedení – „zastupitelstvo souhlasilo se zadáním opravy“ neříká, že je opraveno.",
    "- Název odvětví v rozpočtu je účetní zařazení, ne popis toho, co obec dělala: za částkou může být stavba, dar nebo příspěvek svazku obcí. Na co peníze šly, napiš jen tehdy, když to říká jiný zdroj; jinak odvětví jen pojmenuj a nevykládej ho. Výdaj odvětví za rok není cena stavby: cenu díla, kdo ho dělal a kolik z ní zaplatila dotace, ber ze zdroje, který mluví o stavbě samé.",
    "- Každou věc napiš jednou, v kapitole, kam obsahem patří. Největší událost roku v obci (to, čím obec žila) patří do své kapitoly a jednou větou do úvodu, ne do Různého.",
    "- Piš úsporně: podkapitola má obvykle jeden až tři odstavce, delší je jen tam, kde se toho v obci opravdu hodně stalo. Rozsah daný u kapitoly má přednost. Místo patří životu obce (akce, spolky, škola, lidé, stavby, které obec změnily): správa obce a hospodaření dohromady nemají být delší než veřejný život, když se v obci něco dělo.",
    "- Co podklady jen ohlašují (pozvánka, plán, záměr, návrh), nepiš jako něco, co proběhlo. Nejdřív se podívej do pozdějších podkladů téhož roku, jak to dopadlo, a napiš výsledek. Když ho nenajdeš: drobnost vynech, u velké věci napiš, v jakém stavu rok skončil. O téže věci platí nejpozdější zpráva: číslo zpravodaje z konce roku nebo závěrečný účet ví víc než jarní plán. Kronika se píše po skončení roku, proto o něm nepiš v budoucím čase ani jako o záměru („plánuje se“, „má vzniknout“, „chystá se“, „mělo být hotovo“): napiš, co se do konce roku doloženě udělalo. Stavbu, nákup ani akci kvůli tomu nevynechávej: řekni, co o ní nejpozdější zpráva říká jako o hotovém („hrubá stavba stála“, „práce začaly v dubnu“, „obchod otevřel koncem dubna“), a kde končí, tam skonči – bez výhledu. Událost datuj dnem, kdy se stala, ne dnem zasedání, které o ní jednalo.",
    "- Akce se popisuje tím, co se na ní dělo: program, účinkující, pořadatel, kolik lidí přišlo. Jak se oznamovala (plakáty, rozhlas, web, pozvánky do schránek) a kdo ji na zasedání projednal, nepiš. Hodinu začátku z pozvánky vynech. Den akce uveď vždy, když ho kterýkoli zdroj říká (i pozvánka nebo plakát); z plakátu ber také program a účinkující. Akci, o které víš jen termín a místo, stačí jedna věta. Roční dobu, pořadí ani příčinu si nedomýšlej: akci bez data nepiš „na podzim“.",
    "- Když údaj nemáš (zdroj neodpověděl, podklady mlčí), prostě ho vynech. Nikdy nepiš, že údaj není k dispozici nebo neexistuje, a nevysvětluj, odkud co víš nebo co se nepodařilo zjistit. Do textu nepatří ani stopa zdroje („zpravodaj oznámil“, „do vydání zpravodaje“, „podle zápisu“). Jen u čísel o obyvatelích a o počasí řekni jednou a krátce, čí jsou („podle Českého statistického úřadu“; stanice a jak daleko je od obce) – nic dalšího čtenáři nevysvětluj: ani jak se čísla počítají, ani co je průměr, ani že obec může mít jiná, ani jak se ve volbách hlasuje.",
    "- Nepiš věty, které jen uvozují nebo hodnotí („Léto patřilo slavnostem.“, „Rok se nesl ve znamení…“, „Úřad se věnoval hlavně…“). Shrnutí smí říct jen to, co dokládají fakta pod ním; slova jako „jediný“, „poprvé“ nebo „největší“ jen tehdy, když to říkají podklady.",
    "- Cenu a množství piš s jednotkou (48 Kč za m³, 600 Kč na osobu a rok). Všechny částky zaokrouhli (5,1 mil. Kč, 238 tisíc Kč), i rozpočet a jeho výsledek; haléře, „včetně DPH“ a „bez DPH“ do kroniky nepatří.",
    "- Škola, sportovní klub nebo sbor mají vlastní kroniky a výroční zprávy. Do kroniky obce z nich patří stav (kolik dětí a tříd, kdo školu vede, v jaké soutěži klub hrál a jak skončil), mimořádné úspěchy a několik hlavních událostí roku – ne deník všech školních akcí ani výsledky zápas po zápase.",
    "- Když člověka nejmenuješ, řekni, co ho pojí s obcí (žákyně zdejší školy, člen sboru, obyvatel obce). Zprávu, ze které není znát, proč je v kronice této obce, vynech.",
    "- Je-li obec městem nebo městysem, piš v textu „město“ („městys“), „městský úřad“, „zastupitelstvo města“, „rada města“; nadpisy kapitol nech, jak jsou dané.",
    "- Podkapitolu, ke které nic není, vynech celou i s nadpisem.",
    "",
    "FORMÁT:",
    "- Markdown. Každá kapitola začíná nadpisem „# Název“, podkapitola „## Název“.",
    "- Události v kapitole řaď podle data; čísla (rozpočet, obyvatelé, počasí) můžeš dát do tabulky.",
    "- Tabulka je vždy markdownová tabulka se svislítky a řádkem záhlaví: „| Pořadí | Strana | Počet hlasů | Procento |“, pod ním „|---|---|---|---|“, před ní i za ní prázdný řádek. Nikdy ji nepiš jako řádky s hodnotami oddělenými tabulátorem nebo mezerami, ani když to tak ukazuje styl: vzor přečtený ze souboru starší kroniky (PDF, Word) může tabulky ukazovat jako řádky – ber z něj jen sloupce a jejich pořadí.",
  ].join("\n");
}
