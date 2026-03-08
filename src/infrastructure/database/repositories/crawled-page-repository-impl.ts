import { eq, and, desc } from "drizzle-orm";
import type { CrawledPage } from "@/domain/entities";
import type { CrawledPageRepository } from "@/domain/repositories";
import type { Database } from "../client";
import { crawledPages } from "../schema";

export class CrawledPageRepositoryImpl implements CrawledPageRepository {
  constructor(private db: Database) {}

  async findById(id: string): Promise<CrawledPage | null> {
    const [page] = await this.db
      .select()
      .from(crawledPages)
      .where(eq(crawledPages.id, id))
      .limit(1);
    return page ?? null;
  }

  async findLatestByUrl(
    municipalityId: string,
    url: string,
  ): Promise<CrawledPage | null> {
    const [page] = await this.db
      .select()
      .from(crawledPages)
      .where(
        and(
          eq(crawledPages.municipalityId, municipalityId),
          eq(crawledPages.url, url),
        ),
      )
      .orderBy(desc(crawledPages.crawledAt))
      .limit(1);
    return page ?? null;
  }

  async findByCrawlJob(crawlJobId: string): Promise<CrawledPage[]> {
    return this.db
      .select()
      .from(crawledPages)
      .where(eq(crawledPages.crawlJobId, crawlJobId));
  }

  async create(
    data: Omit<CrawledPage, "id" | "createdAt" | "crawledAt">,
  ): Promise<CrawledPage> {
    const [page] = await this.db.insert(crawledPages).values(data).returning();
    return page;
  }
}
