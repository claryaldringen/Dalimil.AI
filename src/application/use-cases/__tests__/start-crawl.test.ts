import { describe, it, expect, vi } from "vitest";
import { startCrawl } from "../start-crawl";

const HOUR = 60 * 60 * 1000;

function deps(running: { id: string; status: string; updatedAt: Date } | null) {
  return {
    municipalityRepository: {
      findById: vi.fn(async () => ({ websiteUrl: "https://www.kaliste.cz" })),
    },
    crawlJobRepository: {
      findRunningByMunicipality: vi.fn(async () => running),
      update: vi.fn(async () => ({})),
      create: vi.fn(async (data: object) => ({ id: "new", ...data })),
    },
  } as unknown as Parameters<typeof startCrawl>[0] & {
    crawlJobRepository: {
      update: ReturnType<typeof vi.fn>;
      create: ReturnType<typeof vi.fn>;
    };
  };
}

const input = { maxDepth: 3, maxPages: 200 };

describe("startCrawl", () => {
  it("refuses while a crawl is running", async () => {
    const d = deps({ id: "j0", status: "running", updatedAt: new Date() });
    await expect(startCrawl(d, "m1", "u1", "manual", input)).rejects.toThrow(
      /already running/,
    );
    expect(d.crawlJobRepository.create).not.toHaveBeenCalled();
  });

  it("replaces a crawl that has not moved for over an hour", async () => {
    const d = deps({
      id: "j0",
      status: "running",
      updatedAt: new Date(Date.now() - 2 * HOUR),
    });
    const job = await startCrawl(d, "m1", "u1", "manual", input);
    expect(job.id).toBe("new");
    expect(d.crawlJobRepository.update).toHaveBeenCalledWith(
      "j0",
      expect.objectContaining({ status: "failed" }),
    );
  });
});
