// @vitest-environment node
import { describe, it, expect, vi, afterEach } from "vitest";
import { createWriteStream, readFileSync } from "node:fs";
import { unlink } from "node:fs/promises";
import { join } from "node:path";

// No real file is written: the download goes nowhere and the zip cannot be
// opened, so each call only shows where it would have put its file.
vi.mock("node:fs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:fs")>()),
  createWriteStream: vi.fn(() => ({})),
}));
vi.mock("node:fs/promises", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:fs/promises")>()),
  mkdir: vi.fn(async () => undefined),
  unlink: vi.fn(async () => undefined),
}));
vi.mock("node:stream/promises", () => ({
  pipeline: vi.fn(async () => undefined),
}));
vi.mock("yauzl-promise", () => ({
  default: {
    open: vi.fn(async () => {
      throw new Error("not a zip");
    }),
  },
}));

const { pipeline } = await import("node:stream/promises");
const { MonitorHttpError, StatniPokladnaService } =
  await import("../statni-pokladna-service");

/** Monitor answering the extract with `zip` and serving its code lists. */
function stubMonitor(
  zip: () => Response,
  codeList: (name: string) => Response = (name) =>
    new Response(readFileSync(join(__dirname, "fixtures", name), "utf-8")),
) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL) => {
      const path = new URL(String(url)).pathname;
      return path.startsWith("/data/xml/")
        ? codeList(path.slice("/data/xml/".length))
        : zip();
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("StatniPokladnaService", () => {
  it("answers with the HTTP status when Monitor has no file for the year", async () => {
    stubMonitor(() => new Response("", { status: 404 }));
    const error = await new StatniPokladnaService()
      .fetchBudgetsForIcos(["00240001"], 2026)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MonitorHttpError);
    expect(error).toMatchObject({ status: 404 });
  });

  it("says the year is not published even when the code lists fail too", async () => {
    stubMonitor(
      () => new Response("", { status: 404 }),
      () => new Response("", { status: 503 }),
    );
    const error = await new StatniPokladnaService()
      .fetchBudgetsForIcos(["00240001"], 2026)
      .catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 404 });
  });

  it("fails the budget when a code list cannot be downloaded, and removes the zip", async () => {
    stubMonitor(
      () => new Response("zip"),
      (name) =>
        name === "paragraf.xml"
          ? new Response("", { status: 404 })
          : new Response(
              readFileSync(join(__dirname, "fixtures", name), "utf-8"),
            ),
    );

    const error = await new StatniPokladnaService()
      .fetchBudgetsForIcos(["00240001"], 2024)
      .catch((e: unknown) => e);

    // An outage, not a year Monitor has not published.
    expect(String((error as Error).message)).toMatch(/paragraf\.xml/);
    expect((error as { status?: unknown }).status).toBeUndefined();
    const written = vi
      .mocked(createWriteStream)
      .mock.calls.map(([path]) => String(path));
    expect(written).toHaveLength(1);
    expect(vi.mocked(unlink).mock.calls.map(([path]) => String(path))).toEqual(
      written,
    );
  });

  it("downloads each call to its own file and removes only that one", async () => {
    stubMonitor(() => new Response("zip"));
    const service = new StatniPokladnaService();
    const calls = await Promise.allSettled([
      service.fetchBudgetsForIcos(["00240001"], 2024),
      service.fetchBudgetsForIcos(["00240002"], 2024),
    ]);
    expect(calls.map((c) => c.status)).toEqual(["rejected", "rejected"]);

    const written = vi
      .mocked(createWriteStream)
      .mock.calls.map(([path]) => String(path));
    expect(written).toHaveLength(2);
    expect(new Set(written).size).toBe(2);
    expect(
      vi
        .mocked(unlink)
        .mock.calls.map(([path]) => String(path))
        .sort(),
    ).toEqual([...written].sort());
  });

  it("removes the part of the file downloaded before the download failed", async () => {
    stubMonitor(() => new Response("zip"));
    vi.mocked(pipeline).mockRejectedValueOnce(new Error("socket hang up"));

    await expect(
      new StatniPokladnaService().fetchBudgetsForIcos(["00240001"], 2024),
    ).rejects.toThrow("socket hang up");

    const [written] = vi
      .mocked(createWriteStream)
      .mock.calls.map(([path]) => String(path));
    expect(vi.mocked(unlink).mock.calls.map(([path]) => String(path))).toEqual([
      written,
    ]);
  });
});
