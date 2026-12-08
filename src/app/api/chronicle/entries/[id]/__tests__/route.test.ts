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

vi.mock("@/infrastructure/auth/auth", () => ({
  auth: async () => ({ user: { id: "u1", municipalityId: "m1" } }),
}));
vi.mock("@/container", () => ({
  getContainer: () => ({
    chronicleEntryRepository: { findById: async () => entry, update },
  }),
}));

const { PATCH } = await import("../route");

function patch(body: unknown) {
  return PATCH(
    new Request("http://localhost/api/chronicle/entries/e1", {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "e1" }) },
  );
}

describe("PATCH /api/chronicle/entries/[id]", () => {
  beforeEach(() => update.mockClear());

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
