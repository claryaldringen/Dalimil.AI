import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Container } from "@/container";

const startWebsiteCrawl = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/application/use-cases/start-municipality-background-work", () => ({
  startWebsiteCrawl,
}));

const { createReadWebsiteTool } = await import("../read-website-tool");

type Job = { id: string; status: string; updatedAt?: Date };
type Page = { id: string; url: string; title: string | null };

function setup(opts: {
  websiteUrl?: string | null;
  jobs: (Job | null)[];
  latest?: Job | null;
  pages: Page[][];
}) {
  const jobs = [...opts.jobs];
  const pages = [...opts.pages];
  let running: Job | null = jobs.shift() ?? null;
  const container = {
    municipalityRepository: {
      findById: vi.fn(async () => ({
        id: "m1",
        websiteUrl:
          opts.websiteUrl === undefined
            ? "https://www.kaliste.cz"
            : opts.websiteUrl,
      })),
    },
    crawlJobRepository: {
      findRunningByMunicipality: vi.fn(async () => running),
      findLatestByMunicipality: vi.fn(async () => opts.latest ?? null),
      findById: vi.fn(async () => {
        const next = jobs.length > 0 ? jobs.shift()! : running;
        running = next;
        return next;
      }),
    },
    crawledPageRepository: {
      findByCrawlJob: vi.fn(async () =>
        pages.length > 1 ? pages.shift()! : (pages[0] ?? []),
      ),
    },
  };
  const written: { type: string; data: unknown }[] = [];
  const schedule = vi.fn();
  const readWebsite = createReadWebsiteTool(
    {
      container: container as unknown as Container,
      municipalityId: "m1",
      userId: "u1",
      writer: {
        write: (p) => {
          written.push(p as unknown as { type: string; data: unknown });
        },
      },
      scheduleBackground: schedule,
    },
    { pollMs: 5, limitMs: 60 },
  );
  // Fake timers: the polls and the limit pass at once, also under load.
  const run = async (abortSignal?: AbortSignal) => {
    const pending = readWebsite.execute!(
      {},
      { toolCallId: "t1", messages: [], abortSignal },
    ) as unknown as Promise<Record<string, unknown>>;
    await vi.runAllTimersAsync();
    return pending;
  };
  return { run, container, written, schedule };
}

const page = (n: number, title: string | null = `Stránka ${n}`): Page => ({
  id: `p${n}`,
  url: `https://www.kaliste.cz/${n}`,
  title,
});

describe("readWebsite", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    startWebsiteCrawl.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("reads the website and reports its pages", async () => {
    const { run, written } = setup({
      jobs: [
        { id: "j1", status: "running" },
        { id: "j1", status: "running" },
        { id: "j1", status: "completed" },
      ],
      pages: [[page(1)], [page(1), page(2, null)], [page(1), page(2, null)]],
    });
    const result = await run();
    expect(result).toMatchObject({ ok: true, finished: true, pages: 2 });
    expect(result.activity).toEqual([
      {
        label: "Stránka 1",
        href: "https://www.kaliste.cz/1",
        state: "done",
      },
      { label: "/2", href: "https://www.kaliste.cz/2", state: "done" },
    ]);
    const streamed = written.filter((p) => p.type === "data-activity");
    expect(streamed).toHaveLength(2);
    expect(streamed[0].data).toMatchObject({ toolCallId: "t1" });
  });

  it("leaves out the site's name that every page title repeats", async () => {
    const site = "Oficiální stránky obce Kaliště (Vysočina)";
    const { run } = setup({
      jobs: [{ id: "j1", status: "completed" }],
      pages: [
        [
          page(1, `${site} - Úvodní stránka`),
          page(2, `${site} - Historie obce`),
          page(3, `Kontakty | ${site}`),
        ],
      ],
    });
    const result = await run();
    expect(
      (result.activity as { label: string }[]).map((i) => i.label),
    ).toEqual([`${site} - Úvodní stránka`, "Historie obce", "Kontakty"]);
  });

  it("goes on after the limit and says the website is still being read", async () => {
    const { run } = setup({
      jobs: [{ id: "j1", status: "running" }],
      pages: [[page(1)]],
    });
    const result = await run();
    expect(result).toMatchObject({ ok: true, finished: false, pages: 1 });
    expect(String(result.note)).toMatch(/still being read/i);
  });

  it("stops waiting when the user stops the turn; the reading goes on", async () => {
    const { run, container } = setup({
      jobs: [{ id: "j1", status: "running" }],
      pages: [[page(1)]],
    });
    const stop = new AbortController();
    container.crawlJobRepository.findById.mockImplementation(async () => {
      stop.abort();
      return { id: "j1", status: "running" };
    });

    const result = await run(stop.signal);

    expect(result).toMatchObject({ ok: true, finished: false, pages: 1 });
    expect(container.crawlJobRepository.findById).toHaveBeenCalledTimes(1);
  });

  it("starts a crawl when none has run", async () => {
    const { run, container, schedule } = setup({ jobs: [null], pages: [[]] });
    // A crawl that was just started is still pending.
    container.crawlJobRepository.findLatestByMunicipality
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "j1", status: "pending" });
    container.crawlJobRepository.findById.mockResolvedValue({
      id: "j1",
      status: "completed",
    });
    const result = await run();
    expect(startWebsiteCrawl).toHaveBeenCalledWith(
      container,
      "m1",
      "u1",
      schedule,
    );
    expect(result).toMatchObject({ ok: true, finished: true, pages: 0 });
  });

  it("reads the website again when the last reading failed", async () => {
    const { run, container } = setup({ jobs: [null], pages: [[page(1)]] });
    container.crawlJobRepository.findLatestByMunicipality
      .mockResolvedValueOnce({ id: "j0", status: "failed" })
      .mockResolvedValueOnce({ id: "j1", status: "pending" });
    container.crawlJobRepository.findById.mockResolvedValue({
      id: "j1",
      status: "completed",
    });
    const result = await run();
    expect(startWebsiteCrawl).toHaveBeenCalled();
    expect(container.crawledPageRepository.findByCrawlJob).toHaveBeenCalledWith(
      "j1",
    );
    expect(result).toMatchObject({ ok: true, finished: true, pages: 1 });
  });

  it("reads the website again when the reading stopped long ago", async () => {
    const { run, container } = setup({
      jobs: [
        {
          id: "j0",
          status: "running",
          updatedAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
        },
      ],
      pages: [[]],
    });
    container.crawlJobRepository.findLatestByMunicipality.mockResolvedValue({
      id: "j1",
      status: "pending",
    });
    container.crawlJobRepository.findById.mockResolvedValue({
      id: "j1",
      status: "completed",
    });
    await run();
    expect(startWebsiteCrawl).toHaveBeenCalled();
    expect(container.crawledPageRepository.findByCrawlJob).toHaveBeenCalledWith(
      "j1",
    );
  });

  it("says when the municipality has no website", async () => {
    const { run } = setup({ websiteUrl: null, jobs: [], pages: [] });
    expect(await run()).toEqual({ ok: false, error: "no website" });
  });

  it("keeps the page list out of what the model reads", () => {
    const { container } = setup({ jobs: [], pages: [] });
    const tool = createReadWebsiteTool({
      container: container as unknown as Container,
      municipalityId: "m1",
      userId: "u1",
      writer: { write: () => {} },
      scheduleBackground: () => {},
    });
    const forModel = tool.toModelOutput!({
      toolCallId: "t1",
      input: {},
      output: {
        ok: true,
        finished: true,
        pages: 2,
        activity: [{ label: "Stránka 1", state: "done" }],
      },
    });
    expect(JSON.stringify(forModel)).not.toContain("Stránka 1");
    expect(JSON.stringify(forModel)).toContain('"pages":2');
  });
});
