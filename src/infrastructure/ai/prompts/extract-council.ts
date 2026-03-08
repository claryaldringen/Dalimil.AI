export function buildCouncilExtractionPrompt(
  pageText: string,
  pageUrl: string,
): string {
  return `Analyzuj následující text z webové stránky obce a extrahuj z něj informace o členech zastupitelstva, rady obce nebo vedení obce.

ZDROJ: ${pageUrl}

TEXT STRÁNKY:
---
${pageText}
---

INSTRUKCE:
1. Najdi všechna jména členů zastupitelstva, rady obce nebo vedení obce.
2. U každé osoby urči její funkci (starosta, místostarosta, člen zastupitelstva, člen rady, předseda výboru atd.).
3. Pokud je uvedena politická strana nebo sdružení, zaznamenej ji.
4. Pokud je uveden kontakt (email, telefon), zaznamenej ho.
5. Pole "rawText" musí obsahovat lidsky čitelné shrnutí složení zastupitelstva v češtině — formátované jako text vhodný pro obecní kroniku.

PRAVIDLA:
- Extrahuj POUZE skutečná data ze stránky — nic nevymýšlej.
- Pokud na stránce nejsou žádní zastupitelé, vrať prázdné pole members.
- Funkce zapisuj v češtině (starosta, místostarosta, člen zastupitelstva apod.).
- rawText by měl být stručný odstavec shrnující složení zastupitelstva.`;
}
