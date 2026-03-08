export interface RawNewsArticle {
  title: string;
  link: string;
  pubDate: Date | null;
  content: string | null;
  author: string | null;
  feedUrl: string;
  feedTitle: string | null;
}

export interface NewsProvider {
  fetchArticles(feedUrl: string, since?: Date): Promise<RawNewsArticle[]>;
  validateFeed(feedUrl: string): Promise<boolean>;
}
