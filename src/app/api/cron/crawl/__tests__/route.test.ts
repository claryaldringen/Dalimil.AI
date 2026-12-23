// @vitest-environment node
import { describe, it, expect, vi } from "vitest";
import { currentUsageScope, type UsageScope } from "@/lib/usage-scope";

/** Work handed to after(), run once the test lets it. */
const later: (() => unknown)[] = [];
vi.mock("next/server", async (original) => ({
  ...(await original<object>()),
  after: (task: () => unknown) => void later.push(task),
}));
vi.mock("@/lib/env", () => ({ env: { CRON_SECRET: "s" } }));
vi.mock("@/application/use-cases/start-crawl", () => ({
  startCrawl: async (_deps: unknown, municipalityId: string) => ({
    id: `job-${municipalityId}`,
  }),
}));
/** The usage scope each crawl job ran in. */
const ranIn: Record<string, UsageScope> = {};
vi.mock("@/application/use-cases/execute-crawl", () => ({
  executeCrawl: async (_deps: unknown, jobId: string) => {
    ranIn[jobId] = currentUsageScope();
  },
}));
vi.mock("@/container", () => ({
  getContainer: () => ({
    usageRecorded: async () => {},
    municipalityRepository: {
      findAllWithWebsite: async () => [{ id: "m1" }, { id: "m2" }],
    },
  }),
}));

const { GET } = await import("../route");

describe("GET /api/cron/crawl", () => {
  it("reads every website after the response, for no user and no chronicle", async () => {
    const res = await GET(
      new Request("http://localhost/api/cron/crawl", {
        headers: { authorization: "Bearer s" },
      }),
    );
    expect(await res.json()).toEqual({ started: 2, total: 2 });
    expect(ranIn).toEqual({});

    await Promise.all(later.map((task) => task()));
    for (const municipalityId of ["m1", "m2"]) {
      expect(ranIn[`job-${municipalityId}`]).toEqual({
        userId: null,
        municipalityId,
        chronicleEntryId: null,
        purpose: "website",
      });
    }
  });
});
