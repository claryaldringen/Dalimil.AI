import { generateObject } from "ai";
import { z } from "zod";
import { registry } from "./provider-registry";
import { buildCouncilExtractionPrompt } from "./prompts/extract-council";
import type {
  CouncilExtractorService,
  CouncilExtractionResult,
  CouncilMember,
} from "@/domain/services/council-extractor-service";

const MAX_TEXT_LENGTH = 8000;

const councilSchema = z.object({
  members: z.array(
    z.object({
      name: z.string(),
      role: z.string().nullable(),
      party: z.string().nullable(),
      contact: z.string().nullable(),
    }),
  ),
  rawText: z.string(),
});

// Czech role keywords found in municipal websites
const ROLE_KEYWORDS = [
  "starosta",
  "starostka",
  "místostarosta",
  "místostarostka",
  "předseda",
  "předsedkyně",
  "člen zo",
  "členka zo",
  "člen zastupitelstva",
  "členka zastupitelstva",
  "zastupitel",
  "zastupitelka",
  "radní",
];

export class CouncilExtractorServiceImpl implements CouncilExtractorService {
  async extractCouncil(
    modelId: string,
    html: string,
    pageUrl: string,
  ): Promise<CouncilExtractionResult> {
    // Try regex-based extraction first (fast, no AI needed)
    const regexResult = this.extractFromHtml(html);
    if (regexResult.members.length > 0) {
      return regexResult;
    }

    // Fall back to AI extraction
    const cleanText = this.preprocessHtml(html);
    const prompt = buildCouncilExtractionPrompt(cleanText, pageUrl);

    const { object } = await generateObject({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: registry.languageModel(modelId as any),
      prompt,
      schema: councilSchema,
    });

    return object;
  }

  /**
   * Extract council members from HTML using regex patterns.
   * Handles common Czech municipal website structures:
   * - <div class="person"><h3>Name</h3><div class="function">Role</div></div>
   * - <dl><dt>Name</dt><dd>Role</dd></dl>
   */
  private extractFromHtml(html: string): CouncilExtractionResult {
    const members: CouncilMember[] = [];

    // Pattern 1: <div class="person"> blocks (Galileo CMS)
    // Split HTML on person blocks, then extract name and role from each
    const personBlocks = html.split(/<div[^>]*class="[^"]*person[^"]*"[^>]*>/i);
    let match;
    for (let i = 1; i < personBlocks.length; i++) {
      const block = personBlocks[i];
      const nameMatch = /<h3[^>]*>([\s\S]*?)<\/h3>/i.exec(block);
      const roleMatch =
        /<div[^>]*class="[^"]*function[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(
          block,
        );
      if (nameMatch) {
        const name = this.stripTags(nameMatch[1]).trim();
        const role = roleMatch ? this.stripTags(roleMatch[1]).trim() : null;
        if (name.length > 3 && /^[A-ZÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ]/.test(name)) {
          members.push({ name, role, party: null, contact: null });
        }
      }
    }

    // Pattern 2: <dt>/<dd> pairs
    if (members.length === 0) {
      const dtDdPattern =
        /<dt[^>]*>([\s\S]*?)<\/dt>\s*<dd[^>]*>([\s\S]*?)<\/dd>/gi;
      while ((match = dtDdPattern.exec(html)) !== null) {
        const name = this.stripTags(match[1]).trim();
        const role = this.stripTags(match[2]).trim();
        if (
          name.length > 3 &&
          /^[A-ZÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ]/.test(name) &&
          this.looksLikeRole(role)
        ) {
          members.push({
            name,
            role: role || null,
            party: null,
            contact: null,
          });
        }
      }
    }

    // Pattern 3: generic — <h3> followed by role div/span with known keyword
    if (members.length === 0) {
      const h3RolePattern =
        /<h3[^>]*>([\s\S]*?)<\/h3>[\s\S]*?<div[^>]*>([\s\S]*?)<\/div>/gi;
      while ((match = h3RolePattern.exec(html)) !== null) {
        const name = this.stripTags(match[1]).trim();
        const role = this.stripTags(match[2]).trim();
        if (
          name.length > 3 &&
          /^[A-ZÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ]/.test(name) &&
          this.looksLikeRole(role)
        ) {
          members.push({
            name,
            role: role || null,
            party: null,
            contact: null,
          });
        }
      }
    }

    const rawText =
      members.length > 0
        ? members.map((m) => `${m.name} – ${m.role ?? "člen"}`).join("\n")
        : "";

    return { members, rawText };
  }

  private looksLikeRole(text: string): boolean {
    const lower = text.toLowerCase();
    return ROLE_KEYWORDS.some((kw) => lower.includes(kw));
  }

  private stripTags(html: string): string {
    return html
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  private preprocessHtml(html: string): string {
    let text = html;

    // Remove script, style, nav, header, footer tags and their content
    text = text.replace(
      /<(script|style|nav|header|footer)\b[^>]*>[\s\S]*?<\/\1>/gi,
      "",
    );

    // Remove all HTML tags
    text = text.replace(/<[^>]+>/g, " ");

    // Decode common HTML entities
    text = text
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"');

    // Collapse whitespace
    text = text.replace(/\s+/g, " ").trim();

    // Truncate to max length
    if (text.length > MAX_TEXT_LENGTH) {
      text = text.slice(0, MAX_TEXT_LENGTH);
    }

    return text;
  }
}
