export function buildCategorizationPrompt(
  items: { title: string; description: string | null }[],
): string {
  const numbered = items
    .map((item, i) => {
      const desc = item.description ? ` — ${item.description}` : "";
      return `${i + 1}. ${item.title}${desc}`;
    })
    .join("\n");

  return `Kategorizuj následující položky z obecního webu. Pro každou vyber JEDNU kategorii z tohoto seznamu:
- zastupitelstvo (zasedání zastupitelstva, usnesení, zápisy, jednací řád, volby do zastupitelstva, zastupitelé)
- urad (obecní úřad, úřední hodiny, úřední deska, vyhlášky, směrnice, formuláře)
- hospodareni (rozpočet, příjmy, výdaje, dotace, závěrečný účet, poplatky, finanční dokumenty)
- podnikani (obchody, hospody, restaurace, kemp, podnikatelé, zaměstnavatelé v obci)
- stavby (stavební projekty, investice, rekonstrukce, opravy budov, revitalizace)
- infrastruktura (vodovod, kanalizace, energie, poruchy, odstávky, telekomunikace)
- kultura (kulturní akce, koncerty, divadla, výstavy, festivaly, bály, oslavy, brigády)
- sport (sportovní akce, turnaje, závody, utkání, hřiště)
- zivotni_prostredi (životní prostředí, ekologie, odpady, kontejnery, kompostéry, zeleň)
- vzdelavani (školy, vzdělávací akce, kurzy, přednášky, školství)
- socialni (sociální služby, zdravotnictví, pomoc občanům, lékaři, pečovatelská služba)
- ostatni (vše co nepatří do jiné kategorie)

Události:
${numbered}

Vrať pole kategorií ve stejném pořadí jako události. Počet kategorií musí být přesně ${items.length}.`;
}
