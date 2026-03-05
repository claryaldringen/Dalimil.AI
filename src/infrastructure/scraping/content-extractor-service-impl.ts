import type {
  ContentExtractorService,
  ExtractedItem,
} from "@/domain/services/content-extractor-service";

const CZECH_MONTHS: Record<string, number> = {
  leden: 0,
  ledna: 0,
  únor: 1,
  února: 1,
  březen: 2,
  března: 2,
  duben: 3,
  dubna: 3,
  květen: 4,
  května: 4,
  červen: 5,
  června: 5,
  červenec: 6,
  července: 6,
  srpen: 7,
  srpna: 7,
  září: 8,
  říjen: 9,
  října: 9,
  listopad: 10,
  listopadu: 10,
  prosinec: 11,
  prosince: 11,
};

// Broader class patterns for Czech municipal CMS
const CONTENT_CLASSES =
  /news|aktuality|clanky|clanek|articles?|dokumenty|dokument|usnesen|vyhlask|uredni.?desk|oznameni|zapisy?|zobrazit|obsah|detail|text|article|content|main/i;

// Skip navigation, headers, footers, menus
const SKIP_CLASSES =
  /menu|nav|header|footer|sidebar|cookie|banner|breadcrumb|pagination|search|login|social/i;

export class ContentExtractorServiceImpl implements ContentExtractorService {
  extractItems(html: string, pageUrl: string): ExtractedItem[] {
    const items: ExtractedItem[] = [];
    const seenTitles = new Set<string>();

    const addItem = (item: ExtractedItem) => {
      const key = item.title.toLowerCase().trim();
      if (key.length <= 3 || seenTitles.has(key)) return;
      seenTitles.add(key);
      items.push(item);
    };

    // Run ALL extractors (not cascade)
    this.extractFromArticles(html, pageUrl, addItem);
    this.extractFromContainers(html, pageUrl, addItem);
    this.extractFromListItems(html, pageUrl, addItem);
    this.extractFromTables(html, pageUrl, addItem);

    // Fallback: if nothing found, extract from page title + main content
    if (items.length === 0) {
      this.extractFromPageContent(html, pageUrl, addItem);
    }

    return items.slice(0, 50);
  }

  parseCzechDate(text: string): Date | null {
    // DD.MM.YYYY or DD. MM. YYYY
    const dotMatch = text.match(/(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/);
    if (dotMatch) {
      const date = new Date(
        Number(dotMatch[3]),
        Number(dotMatch[2]) - 1,
        Number(dotMatch[1]),
      );
      return isNaN(date.getTime()) ? null : date;
    }

    // DD. měsíc YYYY
    const monthNameRegex = new RegExp(
      `(\\d{1,2})\\.?\\s+(${Object.keys(CZECH_MONTHS).join("|")})\\s+(\\d{4})`,
      "i",
    );
    const monthMatch = text.match(monthNameRegex);
    if (monthMatch) {
      const monthNum = CZECH_MONTHS[monthMatch[2].toLowerCase()];
      if (monthNum !== undefined) {
        const date = new Date(
          Number(monthMatch[3]),
          monthNum,
          Number(monthMatch[1]),
        );
        return isNaN(date.getTime()) ? null : date;
      }
    }

    // "dnes" / "včera" / "před X dny"
    const now = new Date();
    if (/\bdnes\b/i.test(text)) return now;
    if (/\bvčera\b/i.test(text)) {
      return new Date(now.getTime() - 86400000);
    }
    const daysAgoMatch = text.match(/před\s+(\d+)\s+dn/i);
    if (daysAgoMatch) {
      return new Date(now.getTime() - Number(daysAgoMatch[1]) * 86400000);
    }

    // ISO fallback
    const isoMatch = text.match(/\d{4}-\d{2}-\d{2}/);
    if (isoMatch) {
      const date = new Date(isoMatch[0]);
      return isNaN(date.getTime()) ? null : date;
    }

    return null;
  }

  private extractFromArticles(
    html: string,
    pageUrl: string,
    addItem: (item: ExtractedItem) => void,
  ): void {
    const articleRegex = /<article[^>]*>([\s\S]*?)<\/article>/gi;
    let match;
    while ((match = articleRegex.exec(html)) !== null) {
      const articleHtml = match[1];
      const title = this.extractHeading(articleHtml);
      if (!title) continue;

      addItem({
        title,
        description: this.extractTextContent(articleHtml, 500),
        date: this.extractDateFromHtml(articleHtml),
        sourceUrl: pageUrl,
        type: this.classifyType(pageUrl, articleHtml),
      });
    }
  }

  private extractFromContainers(
    html: string,
    pageUrl: string,
    addItem: (item: ExtractedItem) => void,
  ): void {
    // Match headings inside content areas and extract surrounding context
    const headingRegex =
      /<h[2-4][^>]*(?:class="[^"]*")?[^>]*>([\s\S]*?)<\/h[2-4]>/gi;
    let match;

    while ((match = headingRegex.exec(html)) !== null) {
      const title = this.stripTags(match[1]).trim();
      if (title.length <= 3) continue;

      // Check if parent context is a content area (look at surrounding HTML)
      const contextStart = Math.max(0, match.index - 200);
      const contextEnd = Math.min(
        html.length,
        match.index + match[0].length + 1000,
      );
      const context = html.slice(contextStart, contextEnd);

      // Skip headings inside navigation/menus
      if (SKIP_CLASSES.test(context.slice(0, 200))) continue;

      // Get the text after this heading
      const afterHeading = html.slice(
        match.index + match[0].length,
        match.index + match[0].length + 2000,
      );
      const description = this.extractTextContent(afterHeading, 500);

      addItem({
        title,
        description,
        date: this.extractDateFromHtml(context),
        sourceUrl: pageUrl,
        type: this.classifyType(pageUrl, title + " " + (description ?? "")),
      });
    }
  }

  private extractFromListItems(
    html: string,
    pageUrl: string,
    addItem: (item: ExtractedItem) => void,
  ): void {
    // Extract from list items that contain links (common pattern on Czech municipal sites)
    const liRegex = /<li[^>]*>([\s\S]*?)<\/li>/gi;
    let match;

    while ((match = liRegex.exec(html)) !== null) {
      const liHtml = match[1];

      // Must contain a link to be a content item (not a nav item)
      const linkMatch = liHtml.match(/<a[^>]*>([\s\S]*?)<\/a>/i);
      if (!linkMatch) continue;

      const title = this.stripTags(linkMatch[1]).trim();
      if (title.length <= 5) continue;

      // Skip navigation items
      const contextStart = Math.max(0, match.index - 300);
      const context = html.slice(contextStart, match.index);
      if (SKIP_CLASSES.test(context.slice(-200))) continue;
      // Require the list to be in a content-like area
      if (!CONTENT_CLASSES.test(context.slice(-500))) continue;

      const restText = this.stripTags(
        liHtml.replace(/<a[^>]*>[\s\S]*?<\/a>/i, ""),
      ).trim();

      addItem({
        title,
        description: restText.length > 5 ? restText.slice(0, 500) : null,
        date: this.extractDateFromHtml(liHtml),
        sourceUrl: pageUrl,
        type: this.classifyType(pageUrl, liHtml),
      });
    }
  }

  private extractFromTables(
    html: string,
    pageUrl: string,
    addItem: (item: ExtractedItem) => void,
  ): void {
    const rowRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
    let match;
    let isFirstRow = true;
    while ((match = rowRegex.exec(html)) !== null) {
      // Skip header rows
      if (isFirstRow) {
        isFirstRow = false;
        if (/<th/i.test(match[1])) continue;
      }

      const cells: string[] = [];
      const cellRegex = /<td[^>]*>([\s\S]*?)<\/td>/gi;
      let cellMatch;
      while ((cellMatch = cellRegex.exec(match[1])) !== null) {
        cells.push(this.stripTags(cellMatch[1]).trim());
      }

      if (cells.length < 2) continue;

      // Find the cell with the most text as title
      const sorted = [...cells]
        .filter((c) => c.length > 3)
        .sort((a, b) => b.length - a.length);
      if (sorted.length === 0) continue;

      const title = sorted[0].slice(0, 200);
      const description = sorted.length > 1 ? sorted[1].slice(0, 500) : null;
      const dateText = cells.join(" ");

      addItem({
        title,
        description,
        date: this.parseCzechDate(dateText),
        sourceUrl: pageUrl,
        type: this.classifyType(pageUrl, match[1]),
      });
    }
  }

  private extractFromPageContent(
    html: string,
    pageUrl: string,
    addItem: (item: ExtractedItem) => void,
  ): void {
    // Fallback: use page's H1 + main content text
    const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    if (!h1Match) return;

    const title = this.stripTags(h1Match[1]).trim();
    if (title.length <= 3) return;

    // Skip generic pages (home, contact, etc.)
    if (/^(úvod|home|hlavní|kontakt|mapa|sitemap)/i.test(title)) return;

    // Get the body content after h1
    const afterH1 = html.slice(h1Match.index! + h1Match[0].length);
    const description = this.extractTextContent(afterH1, 800);

    // Only add if there's meaningful content
    if (!description || description.length < 20) return;

    addItem({
      title,
      description,
      date: this.extractDateFromHtml(html),
      sourceUrl: pageUrl,
      type: this.classifyType(pageUrl, title + " " + description),
    });
  }

  private extractHeading(html: string): string | null {
    const match = html.match(/<h[1-4][^>]*>([\s\S]*?)<\/h[1-4]>/i);
    if (!match) return null;
    const title = this.stripTags(match[1]).trim();
    return title.length > 2 ? title : null;
  }

  private extractTextContent(html: string, maxLen: number): string | null {
    // Collect text from paragraphs and text nodes
    const paragraphs: string[] = [];
    const pRegex = /<p[^>]*>([\s\S]*?)<\/p>/gi;
    let pMatch;
    while (
      (pMatch = pRegex.exec(html)) !== null &&
      paragraphs.join(" ").length < maxLen
    ) {
      const text = this.stripTags(pMatch[1]).trim();
      if (text.length > 5) paragraphs.push(text);
    }

    const result = paragraphs.join(" ").trim();
    return result.length > 5 ? result.slice(0, maxLen) : null;
  }

  private extractDateFromHtml(html: string): Date | null {
    const text = this.stripTags(html);
    return this.parseCzechDate(text);
  }

  private classifyType(url: string, html: string): string | null {
    const combined = (url + " " + html).toLowerCase();
    if (
      /zastupitelstv|usnes[eě]|zápis|zapis|rada.?obce|rada.?města/i.test(
        combined,
      )
    )
      return "zastupitelstvo";
    if (
      /uredni.?desk|úřední.?desk|vyhlášk|vyhlask|oznámen|oznameni/i.test(
        combined,
      )
    )
      return "uredni_deska";
    if (/kultur|divadl|koncert|výstav|vystav|slavnost|akce/i.test(combined))
      return "kultura";
    if (/sport|turnaj|závod|zavod|utkán|utkan|fotbal|hokej/i.test(combined))
      return "sport";
    if (/stavb|investic|rekonstruk|oprav|kanalizac|vodovod/i.test(combined))
      return "stavby";
    if (/škol|skol|vzdělá|vzdela|školka|skolka|kroužek|krouzek/i.test(combined))
      return "vzdelavani";
    if (/přír|prir|životn|zivotn|odpady?|sběr|sber|voda/i.test(combined))
      return "zivotni_prostredi";
    if (/sociáln|socialn|senior|důchod|duchod|pomoc|dotac/i.test(combined))
      return "socialni";
    return null;
  }

  private stripTags(html: string): string {
    return html
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/&#\d+;/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }
}
