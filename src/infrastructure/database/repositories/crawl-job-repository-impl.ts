import { eq, and, desc } from "drizzle-orm";
import type { CrawlJob } from "@/domain/entities";
import type { CrawlJobRepository } from "@/domain/repositories";
import type { Database } from "../client";
import { crawlJobs } from "../schema";

export class CrawlJobRepositoryImpl implements CrawlJobRepository {
  constructor(private db: Database) {}

  async findById(id: string): Promise<CrawlJob | null> {
    const [job] = await this.db
      .select()
      .from(crawlJobs)
      .where(eq(crawlJobs.id, id))
      .limit(1);
    return job ?? null;
  }

  async findLatestByMunicipality(
    municipalityId: string,
  ): Promise<CrawlJob | null> {
    const [job] = await this.db
      .select()
      .from(crawlJobs)
      .where(eq(crawlJobs.municipalityId, municipalityId))
      .orderBy(desc(crawlJobs.createdAt))
      .limit(1);
    return job ?? null;
  }

  async findRunningByMunicipality(
    municipalityId: string,
  ): Promise<CrawlJob | null> {
    const [job] = await this.db
      .select()
      .from(crawlJobs)
      .where(
        and(
          eq(crawlJobs.municipalityId, municipalityId),
          eq(crawlJobs.status, "running"),
        ),
      )
      .limit(1);
    return job ?? null;
  }

  async create(
    data: Omit<CrawlJob, "id" | "createdAt" | "updatedAt">,
  ): Promise<CrawlJob> {
    const [job] = await this.db.insert(crawlJobs).values(data).returning();
    return job;
  }

  async update(id: string, data: Partial<CrawlJob>): Promise<CrawlJob> {
    const [job] = await this.db
      .update(crawlJobs)
      .set(data)
      .where(eq(crawlJobs.id, id))
      .returning();
    return job;
  }
}
