export function buildDocumentProcessingPrompt(
  text: string,
  fileName: string,
): string {
  return `Analyzuj následující dokument a extrahuj z něj informace pro obecní kroniku.

Název souboru: ${fileName}

Tvůj úkol:
1. Urči typ dokumentu (např. "zastupitelstvo_zapis", "vyhlaska", "pozvanka", "kronika", "zprava", "smlouva", "ostatni")
2. Extrahuj jednotlivé položky (události, fakta, statistiky) — každá položka musí mít:
   - title: stručný název (max 200 znaků)
   - content: detailnější popis nebo citace z dokumentu
   - type: "event" | "fact" | "statistic" | "document_excerpt"
   - category: kategorie (kultura, sport, stavby, zastupitelstvo, zivotni_prostredi, vzdelavani, socialni, ostatni)
   - date: datum ve formátu YYYY-MM-DD pokud je zmíněno, jinak null
   - confidence: 0.0-1.0 jak jistý si jsi správností extrakce

Dokument:
---
${text.slice(0, 15000)}
---

Odpověz strukturovaně.`;
}
