/**
 * Picks the paragraphs of a long text that best match a query, so a model can
 * read just the relevant part of a document instead of all of it.
 */

const GAP = "\n\n…\n\n";
const MIN_TERM_LENGTH = 3;

/** Lower case without accents, for matching Czech words. */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");
}

/** The distinct words of a query worth looking for, normalized. */
export function termsOf(query: string): string[] {
  return [
    ...new Set(
      normalize(query)
        .split(/[^\p{L}\p{N}]+/u)
        .filter((t) => t.length >= MIN_TERM_LENGTH),
    ),
  ];
}

/**
 * Returns the paragraphs matching most query terms (case- and
 * diacritics-insensitive), in their original order, within `maxChars`.
 * Adjacent paragraphs are separated by a blank line, gaps by "…". With no
 * usable query or no match, returns the start of the text.
 */
export function findPassages(
  text: string,
  query: string,
  maxChars: number,
): string {
  const terms = termsOf(query);
  if (terms.length === 0) return text.slice(0, maxChars);

  const paragraphs = text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p, index) => {
      const normalized = normalize(p);
      const score = terms.filter((t) => normalized.includes(t)).length;
      return { text: p, index, score };
    });

  const ranked = paragraphs
    .filter((p) => p.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index);
  if (ranked.length === 0) return text.slice(0, maxChars);

  const chosen: typeof ranked = [];
  let length = 0;
  for (const p of ranked) {
    const added = p.text.length + (chosen.length ? GAP.length : 0);
    if (length + added > maxChars) continue;
    chosen.push(p);
    length += added;
  }
  if (chosen.length === 0) return ranked[0].text.slice(0, maxChars);

  chosen.sort((a, b) => a.index - b.index);
  return chosen
    .map((p, i) =>
      i === 0
        ? p.text
        : (p.index === chosen[i - 1].index + 1 ? "\n\n" : GAP) + p.text,
    )
    .join("");
}
