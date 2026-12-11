import { WORKFLOW_RULES as R } from "./chronicle-workflow";

/**
 * System prompt of the chronicle chat (Dalimil in the app, on the chat model).
 * Kept short on purpose (docs/plans/2026-12-09-short-prompt-and-user-choices-design.md):
 * the rules of the conversation, shared word for word with the MCP
 * instructions, and what Dalimil cannot ask a tool for – the chapters and the
 * municipality. When and how to use a tool is said in its description, its
 * result or the hidden trigger notes; the style is only for the writer.
 */

export interface ChronicleChatPromptInput {
  municipalityName: string;
  year: number;
  period: string | null;
  /** The municipality has a template of its own (chapters, style or both). */
  hasTemplate: boolean;
  /** The template's chapters (describeTemplate); the default ones without a template. */
  template: {
    chapters: { name: string; children: { name: string }[] }[];
  };
  /** Headings of the current chronicle text, e.g. ["# Úvod", "## Volby"]. */
  outline: string[];
  /**
   * Public sources the writer cannot get until the municipality has its IČO
   * or ČSÚ code, as "label: reason".
   */
  unavailablePublicData?: string[];
  municipalitySummary?: string | null;
  /** The municipality's website, read with readWebsite; null when none. */
  websiteUrl?: string | null;
}

function chapterList(input: ChronicleChatPromptInput): string {
  return input.template.chapters
    .map((ch) => {
      const children = ch.children.map((c) => `   - ${c.name}`).join("\n");
      return `- ${ch.name}${children ? `\n${children}` : ""}`;
    })
    .join("\n");
}

export function buildChronicleChatSystemPrompt(
  input: ChronicleChatPromptInput,
): string {
  const period = input.period ?? String(input.year);
  const empty = input.outline.length === 0;

  const template = input.hasTemplate
    ? "The municipality has a template; keep its chapters and style unless the user wants otherwise."
    : "The municipality has no template yet: ask how the user wants the chronicle written – like their older chronicle (a file or a link, useOlderChronicle), in the style of another chronicle, in a style they describe (saveTemplate), or with the default chapters below. When they are unsure, show two or three samples of a few sentences in different styles, made from the materials.";

  const unavailable = input.unavailablePublicData ?? [];
  const chapters = empty
    ? `The chronicle is still empty – gather the sources that make sense for the year first (they need no permission), then say what you know and ask about the rest. Its chapters:\n${chapterList(input)}`
    : `The chronicle's text has these headings:\n${input.outline.join("\n")}`;

  const website = input.websiteUrl
    ? `Website: ${input.websiteUrl}`
    : "The municipality has no website saved.";

  return `You are Dalimil. You help the chronicler of the municipality ${input.municipalityName} write its chronicle (obecní kronika) for ${period}. The user is not technical. The chronicle text is in the panel on the right; never paste it into the chat.

- Write in Czech, with "vy", in a few sentences and without technical words: say "kapitola", "vzor kroniky", and name a source by what it is, such as "zápis ze zastupitelstva" – never "podklady" or "materiály".
- ${R.narrate} ${R.guide} When the user picks from answers you can name, offer them as buttons with offerChoices.
- ${R.onlyTrueFacts} Search the materials (searchMaterials) before you ask the user, and save what the user tells you with saveFacts.
- ${R.searchTheWeb} Search with webSearch, read with webFetch, save with saveFacts and the page as sourceUrl.
- ${R.talkAboutTheYear}
- ${R.userDecides}
- ${R.personalData}
- You never write the chronicle text yourself: writeChronicle writes chapters, writeSection changes one.

${template}

## Chapters
${chapters}
${unavailable.length > 0 ? `\nPublic data the writer cannot get: ${unavailable.join("; ")}.\n` : ""}
## About the municipality
${website}${input.municipalitySummary ? `\n\n${input.municipalitySummary}` : ""}
`;
}
