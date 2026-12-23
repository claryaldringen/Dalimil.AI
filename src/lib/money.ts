/** Haléře as the Kč string Účtárna speaks: 19900 -> "199.00". */
export function halerToKc(haler: number): string {
  return (haler / 100).toFixed(2);
}

/** Kč string with at most two decimals to haléře; anything else is null. */
export function kcToHaler(kc: string): number | null {
  if (!/^\d+(\.\d{1,2})?$/.test(kc)) return null;
  const [whole, frac = ""] = kc.split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
}

/** For people: 19900 -> "199 Kč", 19950 -> "199,50 Kč" (non-breaking space). */
export function formatKc(haler: number): string {
  const amount =
    haler % 100 === 0
      ? String(haler / 100)
      : (haler / 100).toFixed(2).replace(".", ",");
  return `${amount} Kč`;
}
