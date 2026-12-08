import type {
  WebsiteDiscoveryService,
  ScrapedMunicipalityData,
  ScrapedNewsItem,
} from "@/domain/services/website-discovery-service";

export class WebsiteDiscoveryServiceImpl implements WebsiteDiscoveryService {
  async discoverWebsite(
    municipalityName: string,
    onCheck?: (url: string, found: boolean) => void,
  ): Promise<string | null> {
    const normalized = this.normalizeName(municipalityName);
    const candidates = [
      `https://www.${normalized}.cz`,
      `https://www.obec${normalized}.cz`,
      `https://www.mesto${normalized}.cz`,
      `https://${normalized}.cz`,
    ];

    for (const url of candidates) {
      try {
        const response = await fetch(url, {
          method: "HEAD",
          redirect: "follow",
          signal: AbortSignal.timeout(5000),
        });
        onCheck?.(url, response.ok);
        if (response.ok) return url;
      } catch {
        // URL not reachable, try next
        onCheck?.(url, false);
      }
    }

    return null;
  }

  async scrapeData(url: string): Promise<ScrapedMunicipalityData> {
    const result: ScrapedMunicipalityData = {
      description: null,
      contactEmail: null,
      contactPhone: null,
      officeAddress: null,
      news: [],
    };

    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) return result;

      const html = await response.text();

      // Extract meta description
      const descMatch = html.match(
        /<meta\s+name=["']description["']\s+content=["']([^"']+)["']/i,
      );
      if (descMatch) result.description = descMatch[1].trim();

      // Extract emails
      const emailMatch = html.match(/[\w.+-]+@[\w-]+\.[\w.]+/);
      if (emailMatch) result.contactEmail = emailMatch[0];

      // Extract phone numbers (Czech format)
      const phoneMatch = html.match(/(?:\+420\s?)?(?:\d{3}\s?){3}/);
      if (phoneMatch) result.contactPhone = phoneMatch[0].trim();

      // Extract news/articles
      result.news = this.extractNews(html);
    } catch {
      // Scraping failed, return empty result
    }

    return result;
  }

  private extractNews(html: string): ScrapedNewsItem[] {
    const news: ScrapedNewsItem[] = [];
    // Match <article> elements or common news patterns
    const articleRegex = /<article[^>]*>([\s\S]*?)<\/article>/gi;
    let match;
    while ((match = articleRegex.exec(html)) !== null && news.length < 20) {
      const articleHtml = match[1];
      const title = this.extractTitle(articleHtml);
      if (!title) continue;

      const description = this.extractText(articleHtml);
      const date = this.extractDate(articleHtml);

      news.push({ title, description, date });
    }

    // Fallback: look for headings in common news containers
    if (news.length === 0) {
      const newsContainerRegex =
        /<(?:div|section)[^>]*class="[^"]*(?:news|aktuality|clanky|articles)[^"]*"[^>]*>([\s\S]*?)<\/(?:div|section)>/gi;
      while (
        (match = newsContainerRegex.exec(html)) !== null &&
        news.length < 20
      ) {
        const containerHtml = match[1];
        const headingRegex = /<h[2-4][^>]*>([\s\S]*?)<\/h[2-4]>/gi;
        let headingMatch;
        while (
          (headingMatch = headingRegex.exec(containerHtml)) !== null &&
          news.length < 20
        ) {
          const title = this.stripTags(headingMatch[1]).trim();
          if (title.length > 3) {
            news.push({ title, description: null, date: null });
          }
        }
      }
    }

    return news;
  }

  private extractTitle(html: string): string | null {
    const titleMatch = html.match(/<h[1-4][^>]*>([\s\S]*?)<\/h[1-4]>/i);
    if (!titleMatch) return null;
    const title = this.stripTags(titleMatch[1]).trim();
    return title.length > 2 ? title : null;
  }

  private extractText(html: string): string | null {
    const pMatch = html.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    if (!pMatch) return null;
    const text = this.stripTags(pMatch[1]).trim();
    return text.length > 5 ? text.slice(0, 500) : null;
  }

  private extractDate(html: string): Date | null {
    // Czech date format: DD.MM.YYYY or DD. MM. YYYY
    const dateMatch = html.match(/(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})/);
    if (!dateMatch) return null;
    const [, day, month, year] = dateMatch;
    const date = new Date(Number(year), Number(month) - 1, Number(day));
    return isNaN(date.getTime()) ? null : date;
  }

  private stripTags(html: string): string {
    return html.replace(/<[^>]+>/g, "");
  }

  private normalizeName(name: string): string {
    return name
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/\s+/g, "-")
      .replace(/[^a-z0-9-]/g, "");
  }
}
