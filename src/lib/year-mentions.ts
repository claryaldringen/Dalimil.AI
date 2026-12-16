const YEAR = /(?<!\d)(?:19|20)\d{2}(?!\d)/g;

/**
 * How many times a text names each year ("2023" → 4): tells which pages of a
 * website are about a chronicle's year.
 */
export function yearMentions(text: string): Record<string, number> {
  const mentions: Record<string, number> = {};
  for (const year of text.match(YEAR) ?? []) {
    mentions[year] = (mentions[year] ?? 0) + 1;
  }
  return mentions;
}
