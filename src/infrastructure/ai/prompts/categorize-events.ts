export function buildCategorizationPrompt(
  items: { title: string; description: string | null }[],
): string {
  const numbered = items
    .map((item, i) => {
      const desc = item.description ? ` — ${item.description}` : "";
      return `${i + 1}. ${item.title}${desc}`;
    })
    .join("\n");

  return `Kategorizuj následující události z obecního webu. Pro každou položku vyber JEDNU kategorii z tohoto seznamu:
- kultura (kulturní akce, koncerty, divadla, výstavy, festivaly)
- sport (sportovní akce, turnaje, závody, utkání)
- stavby (stavební projekty, investice, rekonstrukce, opravy)
- zastupitelstvo (zasedání zastupitelstva, usnesení, zápisy, volby)
- zivotni_prostredi (životní prostředí, ekologie, odpady, zeleň)
- vzdelavani (školy, vzdělávací akce, kurzy, přednášky)
- socialni (sociální služby, zdravotnictví, pomoc občanům)
- ostatni (vše co nepatří do jiné kategorie)

Události:
${numbered}

Vrať pole kategorií ve stejném pořadí jako události. Počet kategorií musí být přesně ${items.length}.`;
}
