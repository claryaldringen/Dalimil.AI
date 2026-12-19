import type { ResearchYearInput } from "@/domain/services/ai-service";

/** Most facts one research keeps. */
export const MAX_RESEARCHED_FACTS = 25;

/**
 * The task of the model that looks up, outside the municipality's own
 * website, what was written about the municipality in the year: the regional
 * press, competitions, sport, the fire brigade's interventions. The
 * municipality's website is already read, so it is left out.
 */
export function buildResearchYearPrompt(input: ResearchYearInput): string {
  const place = [
    `obec ${input.municipalityName}`,
    input.district ? `okres ${input.district}` : null,
    input.region,
  ]
    .filter(Boolean)
    .join(", ");
  const known = input.known.length
    ? `\n\nWHAT THE CHRONICLER ALREADY HAS (from the municipality's own website; look for how these went and ended, not for the same again):\n${input.known.map((k) => `- ${k}`).join("\n")}`
    : "";
  const skip = input.excludeHosts.length
    ? `\nDo not search or read these sites – they are already read: ${input.excludeHosts.join(", ")}.`
    : "";
  return `You help a chronicler of a Czech municipality write its chronicle for the year ${input.year}. Find on the internet what was published about ${place} in ${input.year} that its own website does not say.

Search in Czech and read the pages that look right before you use them. A small village is rarely in a headline: run at least eight different searches before you conclude there is nothing – the name with the year, with the district, with "hasiči" or "SDH", with its sport club, with "dotace" or the name of a work the chronicler has, with "znak a vlajka", and the name inside the sites of the district's press, of the region and of the microregion or the union of municipalities it belongs to. Look for:
- the regional press (Deník, iDNES regions, Czech Radio regions, the district's and the microregion's newsletters) about the municipality in ${input.year}: an opening, a celebration, an anniversary, an accident, a fire, a flood, a dispute, a visit;
- results of competitions the municipality or its people took part in (a competition of fire brigades, a contest of schools) – and always Vesnice roku: search "Vesnice roku ${input.year}" with the region's name and read the region's page of results (vesniceroku.cz or the region's site), which lists every ribbon, diploma and award with the municipality that got it;
- its clubs' sport: the football or other team's league and its place in the table of the season that ended in ${input.year};
- interventions of fire brigades in the municipality, storms and floods that hit it;
- what the state, the region or a union of municipalities decided about it: a coat of arms and a flag granted by the Chamber of Deputies (its register of municipal symbols, rekos.psp.cz, gives the day and what the symbols mean), a subsidy granted (which programme, how much, for what), a road or a railway built through it;
- how what the chronicler already has went: who performed, how many people came, who won, what a building work cost in the end and when it opened.${skip}${known}

Rules:
- Keep only what a page you read yourself states about this municipality (mind other places of the same name – check the district) and about the year ${input.year}. Nothing from memory, nothing guessed from a headline or a search snippet.
- One fact for one thing: what happened, when (the day, when the page gives it), who, with what result. Czech, full sentences, with the names and numbers the page gives.
- A private person (not in a public role, not named for what they did in public) stays without the name.
- Each fact carries the address of the page it comes from.
- When you find nothing reliable, return an empty list. That is a good answer for a small village.

Answer with only the JSON object, no other text, at most ${MAX_RESEARCHED_FACTS} facts:
{"facts": [{"title": "…", "content": "…", "category": "kultura" | "sport" | "stavby" | "zastupitelstvo" | "podnikani" | "vzdelavani" | "socialni" | "zivotni_prostredi" | "ostatni", "date": "YYYY-MM-DD" or null, "url": "https://…"}]}`;
}
