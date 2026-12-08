import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Container } from "@/container";

const startCrawl = vi.fn(async () => ({ id: "job-1" }));
const executeCrawl = vi.fn(async () => {});
const discover = vi.fn(async () => {});
vi.mock("../start-crawl", () => ({ startCrawl }));
vi.mock("../execute-crawl", () => ({ executeCrawl }));
vi.mock("../discover-municipality-context", () => ({
  discoverMunicipalityContext: discover,
}));

const { startMunicipalityBackgroundWork } =
  await import("../start-municipality-background-work");

function container(websiteUrl: string | null) {
  return {
    municipalityRepository: { findById: vi.fn(async () => ({ websiteUrl })) },
    crawlJobRepository: { findRunningByMunicipality: vi.fn(async () => null) },
  } as unknown as Container;
}

async function runAll(tasks: (() => Promise<void>)[]) {
  for (const t of tasks) await t();
}

describe("startMunicipalityBackgroundWork", () => {
  beforeEach(() => vi.clearAllMocks());

  it("crawls the website and discovers the context", async () => {
    const tasks: (() => Promise<void>)[] = [];
    await startMunicipalityBackgroundWork(
      container("https://www.kaliste.cz"),
      "m1",
      "u1",
      (t) => tasks.push(t),
    );
    await runAll(tasks);

    expect(startCrawl).toHaveBeenCalledWith(
      expect.anything(),
      "m1",
      "u1",
      "onboarding",
      { maxDepth: 3, maxPages: 200 },
    );
    expect(executeCrawl).toHaveBeenCalledWith(expect.anything(), "job-1");
    expect(discover).toHaveBeenCalledWith(expect.anything(), "m1", "u1");
  });

  it("only discovers the context without a website", async () => {
    const tasks: (() => Promise<void>)[] = [];
    await startMunicipalityBackgroundWork(container(null), "m1", "u1", (t) =>
      tasks.push(t),
    );
    await runAll(tasks);

    expect(startCrawl).not.toHaveBeenCalled();
    expect(discover).toHaveBeenCalledTimes(1);
  });

  it("keeps failures in the background", async () => {
    discover.mockRejectedValueOnce(new Error("Wikipedia down"));
    const tasks: (() => Promise<void>)[] = [];
    await startMunicipalityBackgroundWork(container(null), "m1", "u1", (t) =>
      tasks.push(t),
    );
    await expect(runAll(tasks)).resolves.toBeUndefined();
  });
});

describe("startWebsiteCrawl", () => {
  beforeEach(() => vi.clearAllMocks());

  it("starts the website crawl when the website is set", async () => {
    const { startWebsiteCrawl } =
      await import("../start-municipality-background-work");
    const tasks: (() => Promise<void>)[] = [];
    const c = {
      municipalityRepository: {
        findById: vi.fn(async () => ({ websiteUrl: "https://www.kaliste.cz" })),
      },
      crawlJobRepository: {
        findRunningByMunicipality: vi.fn(async () => null),
      },
    } as unknown as Container;
    await startWebsiteCrawl(c, "m1", "u1", (t) => tasks.push(t));
    await runAll(tasks);
    expect(startCrawl).toHaveBeenCalledWith(
      expect.anything(),
      "m1",
      "u1",
      "onboarding",
      { maxDepth: 3, maxPages: 200 },
    );
    expect(executeCrawl).toHaveBeenCalledWith(expect.anything(), "job-1");
  });

  it("starts a new crawl when the running one has not moved for over an hour", async () => {
    const { startWebsiteCrawl } =
      await import("../start-municipality-background-work");
    const c = {
      municipalityRepository: {
        findById: vi.fn(async () => ({ websiteUrl: "https://www.kaliste.cz" })),
      },
      crawlJobRepository: {
        findRunningByMunicipality: vi.fn(async () => ({
          id: "stuck",
          status: "running",
          updatedAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
        })),
      },
    } as unknown as Container;
    await startWebsiteCrawl(c, "m1", "u1", () => {});
    expect(startCrawl).toHaveBeenCalled();
  });

  it("does not start a second crawl while one runs", async () => {
    const { startWebsiteCrawl } =
      await import("../start-municipality-background-work");
    const c = {
      municipalityRepository: {
        findById: vi.fn(async () => ({ websiteUrl: "https://www.kaliste.cz" })),
      },
      crawlJobRepository: {
        findRunningByMunicipality: vi.fn(async () => ({
          id: "running",
          status: "running",
          updatedAt: new Date(),
        })),
      },
    } as unknown as Container;
    await startWebsiteCrawl(c, "m1", "u1", () => {});
    expect(startCrawl).not.toHaveBeenCalled();
  });
});
