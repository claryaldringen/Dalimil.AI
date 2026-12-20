/**
 * The readable text of a web page: what the page says, without its menus,
 * scripts and footer – the way a person reads it, for a model to read.
 */

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  laquo: "«",
  raquo: "»",
  bdquo: "„",
  ldquo: "“",
  rdquo: "”",
  sbquo: "‚",
  lsquo: "‘",
  rsquo: "’",
  copy: "©",
  deg: "°",
};

export function decodeEntities(text: string): string {
  return text.replace(
    /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,
    (whole, name: string) => {
      if (name[0] === "#") {
        const code =
          name[1] === "x" || name[1] === "X"
            ? parseInt(name.slice(2), 16)
            : parseInt(name.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code < 0x110000
          ? String.fromCodePoint(code)
          : whole;
      }
      return NAMED_ENTITIES[name.toLowerCase()] ?? whole;
    },
  );
}

/** Removes every element with one of the tags, content included. */
function removeElements(html: string, tags: string[]): string {
  let out = html;
  for (const tag of tags) {
    out = out.replace(
      new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, "gi"),
      "\n",
    );
  }
  return out;
}

/** The inside of the page's main element or article, when it marks one. */
function mainRegion(html: string): { html: string; marked: boolean } {
  for (const tag of ["main", "article"]) {
    const start = html.search(new RegExp(`<${tag}\\b`, "i"));
    const end = html.toLowerCase().lastIndexOf(`</${tag}`);
    if (start !== -1 && end > start) {
      return { html: html.slice(start, end), marked: true };
    }
  }
  const body = /<body\b[^>]*>([\s\S]*)<\/body/i.exec(html);
  return { html: body ? body[1] : html, marked: false };
}

const BLOCK_TAGS =
  "p|div|li|ul|ol|h[1-6]|tr|table|thead|tbody|section|article|main|header|footer|blockquote|dd|dt|dl|pre|figure|figcaption";

export function pageText(html: string): { title: string | null; text: string } {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = titleMatch
    ? decodeEntities(titleMatch[1]).replace(/\s+/g, " ").trim() || null
    : null;

  const cleaned = removeElements(html.replace(/<!--[\s\S]*?-->/g, ""), [
    "head",
    "script",
    "style",
    "noscript",
    "template",
    "svg",
    "iframe",
  ]);
  const region = mainRegion(cleaned);
  // A header inside an article carries its headline; outside it is the menu.
  const content = removeElements(
    region.html,
    region.marked ? ["nav", "aside"] : ["nav", "aside", "header", "footer"],
  );

  const text = decodeEntities(
    content
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(new RegExp(`<\\/?(?:${BLOCK_TAGS})\\b[^>]*>`, "gi"), "\n")
      .replace(/<\/?(?:td|th)\b[^>]*>/gi, " ")
      .replace(/<[^>]+>/g, ""),
  )
    .split("\n")
    .map((line) => line.replace(/[\s ]+/g, " ").trim())
    .filter(Boolean)
    .join("\n");

  return { title, text };
}

const BLOCKED =
  /unable to access|security service to protect|just a moment\.\.\.|enable javascript and cookies|attention required|access denied|checking your browser|verify you are (?:a )?human/i;

/** A page that shows a bot check or a refusal instead of its content. */
export function isBlockedPage(text: string): boolean {
  return text.length < 2000 && BLOCKED.test(text);
}
