import { generateText } from "ai";
import { registry } from "@/infrastructure/ai/provider-registry";
import {
  buildStyleProfilePrompt,
  buildMergeProfilesPrompt,
} from "@/infrastructure/ai/prompts/extract-style-profile";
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

/** Remove exemplars whose quotes don't appear in the source text. */
function verifyExemplars(profileJson: string, sourceText: string): string {
  const profile = JSON.parse(profileJson) as Record<string, unknown>;
  const exemplars = profile.exemplars as
    | { quote: string; purpose: string }[]
    | undefined;
  if (!exemplars?.length) return profileJson;

  // Normalize whitespace for fuzzy matching
  const normalizedSource = sourceText.replace(/\s+/g, " ").toLowerCase();

  profile.exemplars = exemplars.filter((e) => {
    const normalizedQuote = e.quote.replace(/\s+/g, " ").toLowerCase();
    // Accept if at least a substantial substring (40+ chars) is found
    if (normalizedQuote.length <= 40) {
      return normalizedSource.includes(normalizedQuote);
    }
    // For longer quotes, check a 40-char window from the start
    const prefix = normalizedQuote.slice(0, 40);
    return normalizedSource.includes(prefix);
  });

  return JSON.stringify(profile, null, 2);
}

export class StyleProfileServiceImpl implements StyleProfileService {
  async extractStyleProfile(
    modelId: string,
    text: string,
    onProgress?: (progress: StyleProfileExtractProgress) => void,
  ): Promise<string> {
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

    // Post-processing: clean JSON, verify exemplars
    const cleanedProfile = cleanJsonResponse(rawProfile);
    return verifyExemplars(cleanedProfile, text);
  }
}
