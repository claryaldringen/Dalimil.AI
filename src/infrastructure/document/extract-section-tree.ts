/**
 * Extract a hierarchical section tree from chronicle document HTML.
 *
 * Only works reliably with HTML from mammoth DOCX conversion where
 * headings are proper <h1>–<h6> tags (mapped from Word heading styles).
 *
 * Plain text heuristics (all-caps, numbered lines) are intentionally NOT
 * used — they produce too many false positives (table rows, agenda items,
 * game names, etc.).
 */

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface SectionNode {
  name: string;
  description: string;
  keyTerms: string[];
  children: SectionNode[];
  /** Per-section style exemplars extracted from the source chronicle. */
  exemplars?: { quote: string; purpose: string }[];
  /** Characteristic phrases used in this section. */
  typicalPhrases?: string[];
  /** Approximate length guidance for this section. */
  lengthGuidance?: string;
}

/** Intermediate heading with its content text. */
export interface RawSection {
  level: number;
  name: string;
  /** Plain text content under this heading (until next heading). */
  content: string;
}

// ---------------------------------------------------------------------------
// HTML parser (DOCX via mammoth.convertToHtml)
// ---------------------------------------------------------------------------

function stripHtml(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function extractSectionsFromHtml(html: string): RawSection[] {
  const sections: RawSection[] = [];
  const headingRegex = /<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi;
  const matches = [...html.matchAll(headingRegex)];

  if (matches.length === 0) return [];

  for (let i = 0; i < matches.length; i++) {
    const level = parseInt(matches[i][1]);
    const name = stripHtml(matches[i][2]).trim();
    if (!name) continue;

    // Content = everything between this heading and the next
    const startIdx = matches[i].index! + matches[i][0].length;
    const endIdx = i + 1 < matches.length ? matches[i + 1].index! : html.length;
    const contentHtml = html.slice(startIdx, endIdx);
    const content = stripHtml(contentHtml);

    sections.push({ level, name, content });
  }

  return sections;
}

// ---------------------------------------------------------------------------
// Tree builder
// ---------------------------------------------------------------------------

export function buildSectionTree(sections: RawSection[]): SectionNode[] {
  if (sections.length === 0) return [];

  // Normalize levels: find the minimum level and make it 1
  const minLevel = Math.min(...sections.map((s) => s.level));
  const normalized = sections.map((s) => ({
    ...s,
    level: s.level - minLevel + 1,
  }));

  const root: SectionNode[] = [];
  const stack: { node: SectionNode; level: number }[] = [];

  for (const s of normalized) {
    const node: SectionNode = {
      name: s.name,
      description: "",
      keyTerms: [],
      children: [],
    };

    // Pop from stack until we find a parent with strictly lower level
    while (stack.length > 0 && stack[stack.length - 1].level >= s.level) {
      stack.pop();
    }

    if (stack.length === 0) {
      root.push(node);
    } else {
      stack[stack.length - 1].node.children.push(node);
    }

    stack.push({ node, level: s.level });
  }

  return root;
}

// ---------------------------------------------------------------------------
// Convenience: extract + build in one call
// ---------------------------------------------------------------------------

/**
 * Extract section tree from HTML content (DOCX heading styles).
 * Returns null if no heading tags are found.
 */
export function extractSectionTree(html: string): {
  tree: SectionNode[];
  raw: RawSection[];
} | null {
  const raw = extractSectionsFromHtml(html);
  if (raw.length === 0) return null;
  const tree = buildSectionTree(raw);
  return { tree, raw };
}

// ---------------------------------------------------------------------------
// PDF outline extraction (pdfjs-dist)
// ---------------------------------------------------------------------------

interface PdfOutlineItem {
  title?: string;
  items?: PdfOutlineItem[];
}

/** Strip year-specific references from section names so they stay reusable. */
function normalizeTitle(title: string): string {
  return title
    .replace(/\s+v\s+roce\s+\d{4}/gi, "")
    .replace(/\s+za\s+rok\s+\d{4}/gi, "")
    .replace(/\s+\d{4}\s*$/, "")
    .trim();
}

/** Flatten nested PDF outline into ordered RawSection list with depth levels.
 *  Returns both normalized sections and original titles for content matching. */
function flattenOutline(
  items: PdfOutlineItem[],
  depth: number,
  out: RawSection[],
  originalTitles: string[],
): void {
  for (const item of items) {
    const title = item.title?.trim();
    if (title) {
      out.push({ level: depth, name: normalizeTitle(title), content: "" });
      originalTitles.push(title);
    }
    if (item.items && item.items.length > 0) {
      flattenOutline(item.items, depth + 1, out, originalTitles);
    }
  }
}

/** Find section titles in text and fill in content between them.
 *  Uses originalTitles (with years) for searching, fills content into sections. */
function fillContentFromText(
  sections: RawSection[],
  originalTitles: string[],
  text: string,
): void {
  const positions: {
    start: number;
    end: number;
    sectionIdx: number;
    titleLen: number;
  }[] = [];
  let searchFrom = 0;

  for (let i = 0; i < sections.length; i++) {
    // Search using original title (with year) for accurate matching
    const needle = (originalTitles[i] ?? sections[i].name).toLowerCase();
    const pos = text.toLowerCase().indexOf(needle, searchFrom);
    if (pos >= 0) {
      const contentStart = pos + needle.length;
      positions.push({
        start: contentStart,
        end: text.length,
        sectionIdx: i,
        titleLen: needle.length,
      });
      searchFrom = contentStart;
    }
  }

  for (let i = 0; i < positions.length; i++) {
    const start = positions[i].start;
    const end =
      i + 1 < positions.length
        ? positions[i + 1].start - positions[i + 1].titleLen
        : text.length;
    sections[positions[i].sectionIdx].content = text.slice(start, end).trim();
  }
}

/**
 * Extract section tree from PDF outline/bookmarks.
 * Returns null if the PDF has no outline.
 */
export async function extractSectionsFromPdf(
  buffer: Buffer,
  text: string,
): Promise<{ tree: SectionNode[]; raw: RawSection[] } | null> {
  // Dynamic import to avoid bundling issues with pdfjs-dist
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pdfjsLib = (await import("pdfjs-dist/legacy/build/pdf.mjs")) as any;

  const data = new Uint8Array(buffer);
  const doc = await pdfjsLib.getDocument({ data }).promise;

  try {
    const outline = await doc.getOutline();
    if (!outline || outline.length === 0) return null;

    const raw: RawSection[] = [];
    const originalTitles: string[] = [];
    flattenOutline(outline, 1, raw, originalTitles);

    if (raw.length === 0) return null;

    // Fill in content using original titles (with years) for accurate matching
    fillContentFromText(raw, originalTitles, text);

    const tree = buildSectionTree(raw);
    return { tree, raw };
  } finally {
    await doc.destroy();
  }
}
