import { generateText } from "ai";
import { registry } from "@/infrastructure/ai/provider-registry";
import {
  buildStyleProfilePrompt,
  buildMergeProfilesPrompt,
} from "@/infrastructure/ai/prompts/extract-style-profile";
import { buildEnrichSectionPrompt } from "@/infrastructure/ai/prompts/enrich-sections";
import {
  extractSectionTree,
  extractSectionsFromPdf,
  type SectionNode,
  type RawSection,
} from "@/infrastructure/document/extract-section-tree";
import type {
  StyleProfileService,
  StyleProfileExtractProgress,
} from "@/domain/services/style-profile-service";

const CHUNK_TARGET = 20_000;
const CHUNK_MIN = 4_000;

// Heading pattern: markdown headings or lines that look like section titles
// (short uppercase/title-case lines followed by a blank line)
const SECTION_BOUNDARY = /\n(?=#{1,3} |\n[A-ZÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ][^\n]{0,80}\n\n)/;

function splitIntoChunks(text: string): string[] {
  if (text.length <= CHUNK_TARGET) {
    return [text];
  }

  // Split on section boundaries first
  const sections = text.split(SECTION_BOUNDARY).filter((s) => s.trim());

  // Merge small sections into chunks that stay near CHUNK_TARGET
  const chunks: string[] = [];
  let current = "";

  for (const section of sections) {
    if (
      current.length + section.length > CHUNK_TARGET &&
      current.length >= CHUNK_MIN
    ) {
      chunks.push(current.trim());
      current = section;
    } else {
      current += (current ? "\n" : "") + section;
    }
  }
  if (current.trim()) {
    // If the last chunk is too small, merge it with the previous one
    if (current.length < CHUNK_MIN && chunks.length > 0) {
      chunks[chunks.length - 1] += "\n" + current.trim();
    } else {
      chunks.push(current.trim());
    }
  }

  return chunks;
}

/** Strip markdown code fences and validate JSON. Returns clean JSON string. */
function cleanJsonResponse(raw: string): string {
  let cleaned = raw.trim();
  // Strip ```json ... ``` or ``` ... ``` wrappers
  cleaned = cleaned
    .replace(/^```(?:json)?\s*\n?/, "")
    .replace(/\n?```\s*$/, "");
  cleaned = cleaned.trim();
  // Validate it's parseable JSON
  JSON.parse(cleaned);
  return cleaned;
}

/** Per-section enrichment result. */
interface SectionEnrichment {
  description: string;
  keyTerms: string[];
  exemplars?: { quote: string; purpose: string }[];
  typicalPhrases?: string[];
  lengthGuidance?: string;
}

/** Verify exemplar quotes against source text. Remove fabricated ones. */
function verifyExemplarsInPlace(
  exemplars: { quote: string; purpose: string }[],
  sourceText: string,
): { quote: string; purpose: string }[] {
  const normalizedSource = sourceText.replace(/\s+/g, " ").toLowerCase();
  return exemplars.filter((e) => {
    const normalizedQuote = e.quote.replace(/\s+/g, " ").toLowerCase();
    if (normalizedQuote.length <= 40) {
      return normalizedSource.includes(normalizedQuote);
    }
    const prefix = normalizedQuote.slice(0, 40);
    return normalizedSource.includes(prefix);
  });
}

/** Apply per-section enrichment results directly to the tree. */
function applyEnrichmentToTree(
  tree: SectionNode[],
  enrichmentMap: Map<string, SectionEnrichment>,
  sectionContents: Map<string, string>,
): void {
  const walk = (nodes: SectionNode[]) => {
    for (const node of nodes) {
      const enrichment = enrichmentMap.get(node.name);
      if (enrichment) {
        node.description = enrichment.description;
        node.keyTerms = enrichment.keyTerms;
        node.lengthGuidance = enrichment.lengthGuidance;
        node.typicalPhrases = enrichment.typicalPhrases;
        // Verify exemplars against actual section content
        if (enrichment.exemplars?.length) {
          const content = sectionContents.get(node.name) ?? "";
          node.exemplars = verifyExemplarsInPlace(
            enrichment.exemplars,
            content,
          );
        }
      }
      walk(node.children);
    }
  };
  walk(tree);
}

export class StyleProfileServiceImpl implements StyleProfileService {
  async extractStyleProfile(
    modelId: string,
    text: string,
    onProgress?: (progress: StyleProfileExtractProgress) => void,
    html?: string | null,
    pdfBuffer?: Buffer | null,
  ): Promise<string> {
    // Step 1: Extract section tree from document structure
    // Priority: DOCX HTML headings → PDF outline/bookmarks → AI fallback
    let sectionTree: SectionNode[] | null = null;
    let rawSections: RawSection[] = [];

    if (html) {
      // DOCX: extract from HTML heading tags
      const result = extractSectionTree(html);
      if (result) {
        onProgress?.({ step: "sections", detail: "headings" });
        sectionTree = result.tree;
        rawSections = result.raw;
      }
    } else if (pdfBuffer) {
      // PDF: extract from outline/bookmarks
      onProgress?.({ step: "sections", detail: "headings" });
      try {
        const result = await extractSectionsFromPdf(pdfBuffer, text);
        if (result) {
          console.log(
            `[style-profile] PDF outline: ${result.raw.length} sections extracted`,
          );
          sectionTree = result.tree;
          rawSections = result.raw;
        } else {
          console.log("[style-profile] PDF has no outline/bookmarks");
        }
      } catch (err) {
        console.error("[style-profile] PDF outline extraction failed:", err);
      }
    }

    // Step 2: AI enrichment — description, keyTerms, exemplars, typicalPhrases, lengthGuidance per section
    if (sectionTree && rawSections.length > 0) {
      const sectionsWithContent = rawSections.filter(
        (s) => s.content.length > 20,
      );
      const enrichmentMap = new Map<string, SectionEnrichment>();
      const sectionContents = new Map<string, string>();

      // Build content map for exemplar verification
      for (const section of rawSections) {
        sectionContents.set(section.name, section.content);
      }

      for (let i = 0; i < sectionsWithContent.length; i++) {
        const section = sectionsWithContent[i];
        onProgress?.({
          step: "sections",
          detail: `${i + 1}/${sectionsWithContent.length}`,
        });
        try {
          const result = await generateText({
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            model: registry.languageModel(modelId as any),
            prompt: buildEnrichSectionPrompt(section),
            maxOutputTokens: 2048,
          });
          const parsed = JSON.parse(
            cleanJsonResponse(result.text),
          ) as SectionEnrichment;
          enrichmentMap.set(section.name, parsed);
        } catch (err) {
          console.error(
            `[style-profile] Enrichment failed for "${section.name}":`,
            err,
          );
        }
      }

      console.log(
        `[style-profile] Enriched ${enrichmentMap.size}/${sectionsWithContent.length} sections`,
      );
      applyEnrichmentToTree(sectionTree, enrichmentMap, sectionContents);
    }

    // Step 3: Extract global style profile (tone, formality, etc. — no exemplars/phrases)
    const chunks = splitIntoChunks(text);
    const totalChunks = chunks.length;

    let rawProfile: string;

    if (totalChunks === 1) {
      onProgress?.({ step: "analyzing", detail: null });

      const result = await generateText({
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        model: registry.languageModel(modelId as any),
        prompt: buildStyleProfilePrompt(chunks[0]),
      });
      rawProfile = result.text;
    } else {
      const chunkProfiles: string[] = [];

      for (let i = 0; i < totalChunks; i++) {
        onProgress?.({ step: "analyzing", detail: `${i + 1}/${totalChunks}` });

        const result = await generateText({
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          model: registry.languageModel(modelId as any),
          prompt: buildStyleProfilePrompt(chunks[i]),
        });
        chunkProfiles.push(result.text);
      }

      onProgress?.({ step: "merging", detail: null });

      const mergeResult = await generateText({
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        model: registry.languageModel(modelId as any),
        prompt: buildMergeProfilesPrompt(chunkProfiles),
      });
      rawProfile = mergeResult.text;
    }

    // Step 4: Post-processing — clean JSON, strip any leftover global exemplars
    const cleanedProfile = cleanJsonResponse(rawProfile);
    const profile = JSON.parse(cleanedProfile) as Record<string, unknown>;

    // Remove fields that should only exist per-section
    delete profile.exemplars;
    delete profile.typicalPhrases;
    delete profile.lengthGuidance;

    // Remove ordering from structure (we have our own)
    const structure = (profile.structure ?? {}) as Record<string, unknown>;
    delete structure.ordering;

    // Step 5: Inject section tree into the profile (with per-section enrichment)
    if (sectionTree && sectionTree.length > 0) {
      structure.sectionTree = sectionTree;
      profile.structure = structure;
    }

    return JSON.stringify(profile, null, 2);
  }
}
