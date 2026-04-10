/**
 * Group items by their month index (0–11).
 * Items with null dates are assigned to month 0 (January).
 * Returns sorted entries: [[monthIndex, items[]], ...].
 */
export function groupByMonth<T extends { date: Date | string | null }>(
  items: T[],
): [number, T[]][] {
  const map = new Map<number, T[]>();
  for (const item of items) {
    const month = item.date ? new Date(item.date as string).getMonth() : 0;
    if (!map.has(month)) map.set(month, []);
    map.get(month)!.push(item);
  }
  return [...map.entries()].sort(([a], [b]) => a - b);
}
