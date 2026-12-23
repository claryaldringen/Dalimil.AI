import { describe, it, expect, vi, beforeEach } from "vitest";
import { currentUsageScope, type UsageScope } from "@/lib/usage-scope";
import type { KnowledgeItem } from "@/domain/entities";

let memberOf = ["m1"];
let readDocuments: unknown[] = [];
const startWebsiteCrawl = vi.hoisted(() => vi.fn(async () => {}));

const items: KnowledgeItem[] = [
  {
    id: "k1",
    municipalityId: "m1",
    title: "Pouť ke sv. Anně",
    content: "Konala se 26. července.",
    sourceType: "manual",
    date: new Date("2024-07-26"),
  },
  {
    id: "k2",
    municipalityId: "m1",
    title: "Oprava hasičské zbrojnice",
    content: null,
    sourceType: "question",
    date: new Date("2024-05-01"),
  },
  {
    id: "k3",
    municipalityId: "m1",
    title: "Hlášení",
    content: "pouť",
    sourceType: "crawl",
    date: new Date("2024-07-01"),
  },
] as KnowledgeItem[];

const repo = {
  findById: vi.fn(async (id: string) =>
    id === "other"
      ? ({ id, municipalityId: "m2" } as KnowledgeItem)
      : (items.find((i) => i.id === id) ?? null),
  ),
  findByMunicipality: vi.fn(async (_m: string, f?: { sourceType?: string }) =>
    items.filter((i) => !f?.sourceType || i.sourceType === f.sourceType),
  ),
  update: vi.fn(async (id: string, data: Partial<KnowledgeItem>) => ({
    ...items.find((i) => i.id === id),
    ...data,
  })),
  delete: vi.fn(async () => {}),
  deleteMany: vi.fn(async () => {}),
  deleteBySource: vi.fn(async () => {}),
};
const uploads = {
  findById: vi.fn(async (id: string) =>
    id === "up1"
      ? {
          id: "up1",
          municipalityId: "m1",
          status: "completed",
          storagePath: "m1/zapis.pdf",
        }
      : null,
  ),
  findByMunicipality: vi.fn(async () => []),
  delete: vi.fn(async () => {}),
};
const fileStorageService = { delete: vi.fn(async () => {}) };

vi.mock("@/infrastructure/auth/auth", () => ({
  auth: async () => ({ user: { id: "u1" } }),
}));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  after: (task: () => Promise<void>) => void task(),
}));
vi.mock("@/application/use-cases/start-municipality-background-work", () => ({
  startWebsiteCrawl,
}));
vi.mock("@/container", () => ({
  getContainer: () => ({
    usageRecorded: async () => {},
    municipalityMemberRepository: {
      isMember: async (_u: string, m: string) => memberOf.includes(m),
    },
    municipalityRepository: {
      findById: async () => ({
        id: "m1",
        websiteUrl: "https://www.testovaci-obec.cz",
      }),
    },
    knowledgeItemRepository: repo,
    uploadRepository: uploads,
    fileStorageService,
    municipalitySourceRepository: {
      findByMunicipalityAndAdapter: async () => ({
        config: { read: readDocuments },
      }),
    },
    crawlJobRepository: {
      findLatestByMunicipality: async () => ({
        id: "c1",
        status: "completed",
        pagesCrawled: 14,
        startedAt: new Date("2024-12-01T10:00:00Z"),
        completedAt: new Date("2024-12-01T10:05:00Z"),
        errorMessage: null,
      }),
    },
  }),
}));

const itemsRoute = await import("../knowledge-items/route");
const itemRoute = await import("../knowledge-items/[itemId]/route");
const uploadsRoute = await import("../uploads/route");
const uploadRoute = await import("../uploads/[uploadId]/route");
const crawlRoute = await import("../crawl/route");

const req = (url: string, init?: RequestInit) =>
  new Request(`http://localhost${url}`, init);
const ctx = <T extends object>(p: T) => ({
  params: Promise.resolve({ id: "m1", ...p }),
});

describe("/api/municipalities/[id] materials", () => {
  beforeEach(() => {
    memberOf = ["m1"];
    readDocuments = [];
    vi.clearAllMocks();
  });

  it("refuse a non-member", async () => {
    memberOf = [];
    const responses = await Promise.all([
      itemsRoute.GET(req("/x"), ctx({})),
      itemsRoute.DELETE(
        req("/x", { method: "DELETE", body: JSON.stringify({ ids: ["k1"] }) }),
        ctx({}),
      ),
      itemRoute.PATCH(
        req("/x", { method: "PATCH", body: JSON.stringify({ title: "x" }) }),
        ctx({ itemId: "k1" }),
      ),
      itemRoute.DELETE(req("/x"), ctx({ itemId: "k1" })),
      uploadsRoute.GET(req("/x"), ctx({})),
      uploadRoute.DELETE(req("/x"), ctx({ uploadId: "up1" })),
      crawlRoute.GET(req("/x"), ctx({})),
      crawlRoute.POST(req("/x", { method: "POST" }), ctx({})),
    ]);
    expect(responses.map((r) => r.status)).toEqual(Array(8).fill(404));
    expect(repo.update).not.toHaveBeenCalled();
    expect(repo.delete).not.toHaveBeenCalled();
    expect(repo.deleteMany).not.toHaveBeenCalled();
    expect(uploads.delete).not.toHaveBeenCalled();
    expect(startWebsiteCrawl).not.toHaveBeenCalled();
  });

  it("counts each website document once", async () => {
    const entry = (url: string, year: number, hash: string | null) => ({
      url,
      year,
      hash,
      checkedAt: "2025-01-01T00:00:00.000Z",
    });
    readDocuments = [
      entry("https://a.cz/a.pdf", 2023, "h1"),
      entry("https://a.cz/a.pdf", 2024, "h1"),
      "https://a.cz/a.pdf",
      // A bare address written back as an entry, never checked: read.
      {
        ...entry("https://a.cz/b.pdf", 2024, null),
        checkedAt: "1970-01-01T00:00:00.000Z",
      },
    ];
    const res = await crawlRoute.GET(req("/x"), ctx({}));
    expect(await res.json()).toMatchObject({
      job: { pagesCrawled: 14 },
      documents: 2,
    });
  });

  it("counts only the website documents that were read", async () => {
    const entry = (url: string, extra: object = {}) => ({
      url,
      year: 2024,
      hash: null,
      checkedAt: "2025-01-01T00:00:00.000Z",
      ...extra,
    });
    readDocuments = [
      entry("https://a.cz/a.pdf", { hash: "h1" }),
      entry("https://a.cz/b.pdf", { readFailed: true }),
      entry("https://a.cz/c.dwg", { unsupported: true }),
      // Read for 2023, failed for 2024: read once.
      entry("https://a.cz/d.pdf", { year: 2023, hash: "h4" }),
      entry("https://a.cz/d.pdf", { readFailed: true }),
    ];
    const res = await crawlRoute.GET(req("/x"), ctx({}));
    expect(await res.json()).toMatchObject({ documents: 2 });
  });

  it("offers only the material origins", async () => {
    await itemsRoute.GET(req("/x?sourceTypes=api,crawl,manual"), ctx({}));
    const types = repo.findByMunicipality.mock.calls.map(
      (c) => (c[1] as { sourceType: string }).sourceType,
    );
    expect(types).toEqual(["manual"]);
    repo.findByMunicipality.mockClear();
    await itemsRoute.GET(req("/x"), ctx({}));
    expect(
      repo.findByMunicipality.mock.calls.map(
        (c) => (c[1] as { sourceType: string }).sourceType,
      ),
    ).toEqual(["upload", "external", "manual", "question", "web"]);
  });

  it("filters items by source types, year and text", async () => {
    const res = await itemsRoute.GET(
      req("/x?sourceTypes=manual,question&year=2024&q=POUŤ"),
      ctx({}),
    );
    const body = (await res.json()) as { items: { id: string }[] };
    expect(body.items.map((i) => i.id)).toEqual(["k1"]);
    expect(repo.findByMunicipality).toHaveBeenCalledWith(
      "m1",
      expect.objectContaining({
        sourceType: "manual",
        includeUndated: true,
        dateRange: {
          from: new Date("2024-01-01T00:00:00.000Z"),
          to: new Date("2024-12-31T23:59:59.999Z"),
        },
      }),
    );
  });

  it("edits only an item of this municipality", async () => {
    const patch = (itemId: string) =>
      itemRoute.PATCH(
        req("/x", {
          method: "PATCH",
          body: JSON.stringify({
            title: "Pouť ke sv. Anně a Jáchymovi",
            content: "Konala se 27. července.",
            date: "2024-07-27",
          }),
        }),
        ctx({ itemId }),
      );
    expect((await patch("other")).status).toBe(404);
    expect(repo.update).not.toHaveBeenCalled();

    expect((await patch("k1")).status).toBe(200);
    expect(repo.update).toHaveBeenCalledWith("k1", {
      title: "Pouť ke sv. Anně a Jáchymovi",
      content: "Konala se 27. července.",
      date: new Date("2024-07-27T00:00:00.000Z"),
    });
  });

  it("deletes the given items of this municipality only", async () => {
    const res = await itemsRoute.DELETE(
      req("/x", {
        method: "DELETE",
        body: JSON.stringify({ ids: ["k1", "k3"] }),
      }),
      ctx({}),
    );
    expect(res.status).toBe(200);
    expect(repo.deleteMany).toHaveBeenCalledWith("m1", ["k1", "k3"]);
  });

  it("deletes a file with its materials", async () => {
    const res = await uploadRoute.DELETE(req("/x"), ctx({ uploadId: "up1" }));
    expect(res.status).toBe(200);
    expect(repo.deleteBySource).toHaveBeenCalledWith("m1", "upload", "up1");
    expect(uploads.delete).toHaveBeenCalledWith("up1");
    expect(fileStorageService.delete).toHaveBeenCalledWith("m1/zapis.pdf");
  });

  it("reports the website reading and starts it again", async () => {
    const status = await (await crawlRoute.GET(req("/x"), ctx({}))).json();
    expect(status.job).toMatchObject({ status: "completed", pagesCrawled: 14 });
    const res = await crawlRoute.POST(req("/x", { method: "POST" }), ctx({}));
    expect(res.status).toBe(200);
    expect(startWebsiteCrawl).toHaveBeenCalledWith(
      expect.anything(),
      "m1",
      "u1",
      expect.any(Function),
    );
    // Read for the user, for no chronicle.
    const schedule = (startWebsiteCrawl.mock.calls[0] as unknown[])[3] as (
      task: () => Promise<void>,
    ) => void;
    let readIn: UsageScope | null = null;
    schedule(async () => {
      readIn = currentUsageScope();
    });
    expect(readIn).toEqual({
      userId: "u1",
      municipalityId: "m1",
      chronicleEntryId: null,
      purpose: "website",
    });
  });
});
