import { describe, it, expect, vi, beforeEach } from "vitest";
import { currentUsageScope, type UsageScope } from "@/lib/usage-scope";

let memberOf = ["m1"];
const municipality = {
  id: "m1",
  name: "Testovací obec",
  websiteUrl: null as string | null,
};
const update = vi.fn(async (_id: string, data: Record<string, unknown>) => ({
  ...municipality,
  ...data,
}));
const startWebsiteCrawl = vi.hoisted(() => vi.fn(async () => {}));
const forgetPublicData = vi.hoisted(() => vi.fn());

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
vi.mock("@/application/public-data/load-public-data", () => ({
  forgetPublicData,
}));
vi.mock("@/container", () => ({
  getContainer: () => ({
    usageRecorded: async () => {},
    municipalityRepository: { findById: async () => municipality, update },
    municipalityMemberRepository: {
      isMember: async (_u: string, m: string) => memberOf.includes(m),
    },
  }),
}));

const { GET, PATCH } = await import("../route");

const params = { params: Promise.resolve({ id: "m1" }) };
const patch = (body: unknown) =>
  PATCH(
    new Request("http://localhost/api/municipalities/m1", {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
    params,
  );

describe("/api/municipalities/[id]", () => {
  beforeEach(() => {
    memberOf = ["m1"];
    update.mockClear();
    startWebsiteCrawl.mockClear();
    forgetPublicData.mockClear();
  });

  it("forgets the public data read with the old codes", async () => {
    for (const body of [
      { cisObce: "548111" },
      { nutsOkres: "CZ0633" },
      { munipolisSlug: "obecracice" },
    ]) {
      forgetPublicData.mockClear();
      expect((await patch(body)).status).toBe(200);
      expect(forgetPublicData).toHaveBeenCalledWith("m1");
    }
    forgetPublicData.mockClear();
    await patch({ websiteUrl: "https://www.testovaci-obec.cz" });
    expect(forgetPublicData).not.toHaveBeenCalled();
  });

  it("answers 404 for a municipality the user does not belong to", async () => {
    memberOf = [];
    const get = await GET(new Request("http://localhost/x"), params);
    expect(get.status).toBe(404);
    expect((await patch({ websiteUrl: "https://www.obec.cz" })).status).toBe(
      404,
    );
    expect(update).not.toHaveBeenCalled();
  });

  it("returns the municipality to a member", async () => {
    const res = await GET(new Request("http://localhost/x"), params);
    expect(res.status).toBe(200);
    expect((await res.json()).municipality).toMatchObject({ id: "m1" });
  });

  it("saves the website and starts reading it", async () => {
    const res = await patch({ websiteUrl: "https://www.testovaci-obec.cz" });
    expect(res.status).toBe(200);
    expect(update).toHaveBeenCalledWith("m1", {
      websiteUrl: "https://www.testovaci-obec.cz",
    });
    expect(startWebsiteCrawl).toHaveBeenCalledWith(
      expect.anything(),
      "m1",
      "u1",
      expect.any(Function),
    );
  });

  it("reads the website for the user and no chronicle", async () => {
    await patch({ websiteUrl: "https://www.testovaci-obec.cz" });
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

  it("does not read the website again when another field changes", async () => {
    await patch({ munipolisSlug: "testovaci-obec" });
    expect(update).toHaveBeenCalledWith("m1", {
      munipolisSlug: "testovaci-obec",
    });
    expect(startWebsiteCrawl).not.toHaveBeenCalled();
  });

  it("refuses invalid values and unknown fields", async () => {
    expect((await patch({ cisObce: "12" })).status).toBe(400);
    expect((await patch({ name: "Jiná obec" })).status).toBe(400);
    expect(update).not.toHaveBeenCalled();
  });

  it("says in Czech what is wrong with a value, for the field", async () => {
    const res = await patch({ cisObce: "12" });
    expect((await res.json()).error).toBe(
      "Kód obce má 6 číslic, např. 548111.",
    );
    const web = await patch({ websiteUrl: "http://localhost:3000" });
    expect(web.status).toBe(400);
    expect((await web.json()).error).toMatch(/veřejnou adresu/);
  });

  it("accepts only the offered writing models", async () => {
    expect((await patch({ aiModelId: "ollama:llama3" })).status).toBe(400);
    expect(
      (await patch({ aiModelId: "anthropic:claude-opus-5-5" })).status,
    ).toBe(200);
  });
});
