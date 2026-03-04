import type { GenerateDraftInput } from "@/domain/services";

export function buildChronicleDraftPrompt(input: GenerateDraftInput): string {
  const itemsText = input.knowledgeItems
    .map(
      (item) =>
        `- ${item.date ? item.date.toLocaleDateString("cs-CZ") : "bez data"}: [${item.type}] ${item.title}${item.content ? ` — ${item.content}` : ""}${item.category ? ` [${item.category}]` : ""}`,
    )
    .join("\n");

  return `Jsi zkušený obecní kronikář. Napiš záznam do kroniky obce ${input.municipalityName} za ${input.period ? `období "${input.period}"` : `rok ${input.year}`}.

Styl: Formální, ale čtivý kronikářský jazyk. Piš v minulém čase, ve třetí osobě. Používej spisovnou češtinu.

Dostupné informace:
${itemsText}

${input.existingContent ? `Existující obsah (uprav a rozšiř):\n${input.existingContent}\n` : ""}${input.instructions ? `Další pokyny: ${input.instructions}\n` : ""}
Napiš ucelený kronikářský záznam, který propojí uvedené informace do plynulého textu. Řaď chronologicky. Události, fakta a statistiky přirozeně zapoj do vyprávění.`;
}
