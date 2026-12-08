import { describe, it, expect, vi, beforeEach } from "vitest";
import { contentVersion } from "@/lib/content-version";

const entry = {
  id: "e1",
  municipalityId: "m1",
  title: "Kronika 2025",
  content: "# Úvod\n\nText z Claude Code.",
};
const update = vi.fn(async (_id: string, data: Record<string, unknown>) => ({
  ...entry,
  ...data,
}));

let memberOf = ["m1"];
const remove = vi.fn(async () => {});
vi.mock("@/infrastructure/auth/auth", () => ({
  auth: async () => ({ user: { id: "u1" } }),
}));
vi.mock("@/container", () => ({
  getContainer: () => ({
    chronicleEntryRepository: {
      findById: async () => entry,
      update,
      delete: remove,
    },
    municipalityMemberRepository: {
      isMember: async (_u: string, m: string) => memberOf.includes(m),
    },
  }),
}));

const { GET, PATCH, DELETE } = await import("../route");

function patch(body: unknown) {
  return PATCH(
    new Request("http://localhost/api/chronicle/entries/e1", {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "e1" }) },
  );
}

const params = { params: Promise.resolve({ id: "e1" }) };
const url = "http://localhost/api/chronicle/entries/e1";

describe("chronicle routes and membership", () => {
  beforeEach(() => {
    memberOf = ["m2"];
    update.mockClear();
    remove.mockClear();
  });

  it("answers 404 for a chronicle of a municipality the user does not belong to", async () => {
    expect((await GET(new Request(url), params)).status).toBe(404);
    expect(
      (
        await PATCH(
          new Request(url, {
            method: "PATCH",
            body: JSON.stringify({ title: "Cizí" }),
          }),
          params,
        )
      ).status,
    ).toBe(404);
    expect(
      (await DELETE(new Request(url, { method: "DELETE" }), params)).status,
    ).toBe(404);
    expect(update).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });
});

describe("PATCH /api/chronicle/entries/[id]", () => {
  beforeEach(() => {
    memberOf = ["m1"];
    update.mockClear();
  });

  it("refuses a content change based on an older version", async () => {
    const res = await patch({
      content: "# Úvod\n\nMoje úprava.",
      baseVersion: contentVersion("# Úvod\n\nPůvodní text."),
    });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toBe("Kronika se mezitím změnila.");
    expect(body.entry.content).toBe(entry.content);
    expect(update).not.toHaveBeenCalled();
  });

  it("saves a content change based on the current version", async () => {
    const res = await patch({
      content: "# Úvod\n\nDoplněný text.",
      baseVersion: contentVersion(entry.content),
    });
    expect(res.status).toBe(200);
    expect(update).toHaveBeenCalledWith("e1", {
      content: "# Úvod\n\nDoplněný text.",
    });
  });

  it("accepts the same text again even from an older version", async () => {
    // A save that overlapped with the one that already stored this text.
    const res = await patch({
      content: entry.content,
      baseVersion: contentVersion("# Úvod\n\nPůvodní text."),
    });
    expect(res.status).toBe(200);
  });

  it("saves a change without a version as before", async () => {
    const res = await patch({ title: "Kronika obce 2025" });
    expect(res.status).toBe(200);
  });
});
