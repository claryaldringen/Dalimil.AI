import Parser from "rss-parser";
import type {
  MunipolisService,
  MunipolisPost,
} from "@/domain/services/munipolis-service";

const SLUG_PATTERN = /^[a-z0-9-]+$/;
const TIMEOUT_MS = 10_000;

export class MunipolisRssService implements MunipolisService {
  private parser: Parser;

  constructor() {
    this.parser = new Parser({
      timeout: TIMEOUT_MS,
      headers: {
        "User-Agent": "DalimilAI/1.0 (obecni-kronika)",
        Accept: "application/rss+xml, application/xml, text/xml",
      },
    });
  }

  async fetchPosts(slug: string, since?: Date): Promise<MunipolisPost[]> {
    if (!SLUG_PATTERN.test(slug)) {
      throw new Error(`Invalid Munipolis slug: ${slug}`);
    }
    const feedUrl = `https://${slug}.munipolis.cz/rss`;
    const feed = await this.parser.parseURL(feedUrl);
    const posts: MunipolisPost[] = [];

    for (const item of feed.items) {
      const parsed = item.pubDate ? new Date(item.pubDate) : null;
      const pubDate = parsed && !isNaN(parsed.getTime()) ? parsed : null;
      if (since && pubDate && pubDate < since) continue;

      posts.push({
        title: item.title || "(bez titulku)",
        content: stripHtml(item.content || item.contentSnippet || ""),
        date: pubDate,
        url: item.link || feedUrl,
        guid: item.guid || item.link || "",
      });
    }

    return posts;
  }

  async validateSlug(slug: string): Promise<boolean> {
    if (!SLUG_PATTERN.test(slug)) return false;
    try {
      const feedUrl = `https://${slug}.munipolis.cz/rss`;
      const feed = await this.parser.parseURL(feedUrl);
      return !!feed.title || feed.items.length >= 0;
    } catch {
      return false;
    }
  }
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]*>/g, "")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/gi, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16)),
    )
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&mdash;/g, "\u2014")
    .replace(/&ndash;/g, "\u2013")
    .replace(/&hellip;/g, "\u2026")
    .replace(/\s+/g, " ")
    .trim();
}
