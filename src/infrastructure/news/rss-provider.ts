import Parser from "rss-parser";
import type {
  NewsProvider,
  RawNewsArticle,
} from "@/domain/services/news-provider";

const TIMEOUT_MS = 10_000;

export class RssProvider implements NewsProvider {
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

  async fetchArticles(
    feedUrl: string,
    since?: Date,
  ): Promise<RawNewsArticle[]> {
    const feed = await this.parser.parseURL(feedUrl);

    const articles: RawNewsArticle[] = [];

    for (const item of feed.items) {
      const pubDate = item.pubDate ? new Date(item.pubDate) : null;

      if (since && pubDate && pubDate < since) {
        continue;
      }

      articles.push({
        title: item.title || "(bez titulku)",
        link: item.link || feedUrl,
        pubDate,
        content: item.contentSnippet || item.content || item.summary || null,
        author: item.creator || item.author || null,
        feedUrl,
        feedTitle: feed.title || null,
      });
    }

    return articles;
  }

  async validateFeed(feedUrl: string): Promise<boolean> {
    try {
      const feed = await this.parser.parseURL(feedUrl);
      return feed.items.length > 0;
    } catch {
      return false;
    }
  }
}
