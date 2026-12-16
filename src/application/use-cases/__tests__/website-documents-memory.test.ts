import { describe, it, expect, vi } from "vitest";
import {
  DOCUMENT_RECHECK_MS,
  MAX_RECHECKS_PER_CALL,
  isDue,
  parseMemory,
  recheckDocuments,
  rememberDocuments,
  wasRead,
  type ReadDocument,
} from "../website-documents-memory";

const NOW = new Date("2026-12-11T12:00:00.000Z");
const OLD = new Date(NOW.getTime() - 2 * DOCUMENT_RECHECK_MS).toISOString();
const url = (n: number) => `https://obec.cz/f/zapis-${n}.pdf`;
const entry = (n: number, extra: Partial<ReadDocument> = {}) => ({
  url: url(n),
  year: 2024,
  hash: `h${n}`,
  checkedAt: OLD,
  ...extra,
});

const noPage = async () => null;

describe("parseMemory", () => {
  it("counts a bare address as read for the year asked about, never checked", () => {
    expect(parseMemory({ read: [url(1)] }, 2025)).toEqual({
      read: [
        {
          url: url(1),
          year: 2025,
          hash: null,
          checkedAt: "1970-01-01T00:00:00.000Z",
        },
      ],
      checkedAt: {},
    });
  });

  it("prefers the entry with a hash and drops what it cannot read", () => {
    const hashed = entry(1);
    expect(
      parseMemory(
        { read: [hashed, url(1), null, { url: url(2) }], checkedAt: "x" },
        2024,
      ),
    ).toEqual({ read: [hashed], checkedAt: {} });
  });

  it("keeps the marks of a document that failed to read or cannot be read", () => {
    const failed = entry(1, { hash: null, readFailed: true });
    const unsupported = entry(2, { hash: null, unsupported: true });
    expect(
      parseMemory(
        {
          read: [
            failed,
            unsupported,
            { ...entry(3), readFailed: "yes", unsupported: 1 },
          ],
        },
        2024,
      ).read,
    ).toEqual([failed, unsupported, entry(3)]);
  });

  it("reads again a document whose reading failed before failures were marked", () => {
    // Saved without a hash and without a mark: it was never read.
    expect(
      parseMemory({ read: [entry(1, { hash: null })] }, 2024).read,
    ).toEqual([entry(1, { hash: null, readFailed: true })]);
  });

  it("keeps counting a bare address as read once it was saved as an entry", () => {
    // A save writes a bare address back as an entry, never checked.
    const saved = parseMemory({ read: [url(1)] }, 2025).read;
    expect(parseMemory({ read: saved }, 2025).read).toEqual(saved);
    expect(saved[0]).not.toHaveProperty("readFailed");
  });
});

describe("isDue", () => {
  it("is due a day after the check, or when the check is not a date", () => {
    expect(isDue(OLD, NOW)).toBe(true);
    expect(isDue(new Date(NOW.getTime() - 60_000).toISOString(), NOW)).toBe(
      false,
    );
    expect(isDue("not a date", NOW)).toBe(true);
    expect(isDue(undefined, NOW)).toBe(true);
  });
});

describe("rememberDocuments", () => {
  function repository(config: Record<string, unknown> | null) {
    const source = config
      ? {
          id: "s1",
          municipalityId: "m1",
          adapterId: "website_documents",
          config,
        }
      : null;
    return {
      findByMunicipalityAndAdapter: vi.fn(async () => source),
      create: vi.fn(async (data: object) => ({ id: "s1", ...data })),
      update: vi.fn(async (id: string, data: object) => ({ id, ...data })),
    };
  }

  const memoryDeps = (repo: ReturnType<typeof repository>) =>
    ({ municipalitySourceRepository: repo }) as unknown as Parameters<
      typeof rememberDocuments
    >[0];

  it("merges into the memory as it is just before writing, by document and year", async () => {
    // Saved meanwhile by a call for another chronicle.
    const other = { ...entry(2), year: 2025 };
    const repo = repository({
      read: [entry(1), other],
      checkedAt: { "2025": OLD },
    });
    const updated = { ...entry(1), hash: "h9", checkedAt: NOW.toISOString() };

    await rememberDocuments(
      memoryDeps(repo),
      "m1",
      2024,
      [updated],
      NOW.toISOString(),
    );

    expect(repo.update).toHaveBeenCalledWith("s1", {
      config: {
        read: [updated, other],
        checkedAt: { "2025": OLD, "2024": NOW.toISOString() },
      },
    });
  });

  it("creates the memory the first time", async () => {
    const repo = repository(null);
    await rememberDocuments(memoryDeps(repo), "m1", 2024, [entry(1)], null);
    expect(repo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        municipalityId: "m1",
        adapterId: "website_documents",
        enabled: false,
        config: { read: [entry(1)], checkedAt: {} },
      }),
    );
  });
});

describe("recheckDocuments", () => {
  const listed = (...ns: number[]) =>
    new Map(ns.map((n) => [url(n), `Zápis č. ${n}`]));

  it("checks only due documents still listed, at most a bounded number", async () => {
    const fetchFile = vi.fn(async () => ({
      buffer: Buffer.from("%PDF"),
      mimeType: "application/pdf",
    }));
    const due = Array.from({ length: MAX_RECHECKS_PER_CALL + 2 }, (_, i) =>
      entry(i + 1, { hash: null }),
    );
    const fresh = entry(100, { checkedAt: NOW.toISOString() });
    const gone = entry(101);

    const result = await recheckDocuments(
      { crawlerService: { fetchFile, fetchPage: noPage } },
      [...due, fresh, gone],
      {
        now: NOW,
        listed: listed(...due.map((_, i) => i + 1), 100),
        busy: () => false,
        report: () => {},
      },
    );

    expect(fetchFile).toHaveBeenCalledTimes(MAX_RECHECKS_PER_CALL);
    expect(fetchFile).not.toHaveBeenCalledWith(fresh.url);
    expect(fetchFile).not.toHaveBeenCalledWith(gone.url);
    expect(result.left).toBe(2);
    expect(result.checked).toHaveLength(MAX_RECHECKS_PER_CALL);
    expect(result.checked[0]).toEqual({
      ...due[0],
      hash: expect.stringMatching(/^[0-9a-f]{64}$/),
      checkedAt: NOW.toISOString(),
    });
  });

  it("checks a document it cannot download again only the next day", async () => {
    const report = vi.fn();
    const result = await recheckDocuments(
      { crawlerService: { fetchFile: async () => null, fetchPage: noPage } },
      [entry(1)],
      { now: NOW, listed: listed(1), busy: () => false, report },
    );
    expect(result).toEqual({
      checked: [{ ...entry(1), checkedAt: NOW.toISOString() }],
      changed: [],
      left: 0,
    });
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ href: url(1), state: "failed" }),
    );
  });

  it("keeps a document read before hashes read when it cannot be downloaded", async () => {
    // A bare address: read, never checked.
    const [legacy] = parseMemory({ read: [url(1)] }, 2024).read;
    const result = await recheckDocuments(
      { crawlerService: { fetchFile: async () => null, fetchPage: noPage } },
      [legacy],
      { now: NOW, listed: listed(1), busy: () => false, report: () => {} },
    );
    // Saved and read back, it is still read: the model does not read it again.
    const [saved] = parseMemory({ read: result.checked }, 2024).read;
    expect(saved).toEqual(legacy);
    expect(wasRead(saved)).toBe(true);
  });

  it("gives a due document that failed to read to be read again, without downloading it", async () => {
    const fetchFile = vi.fn();
    const failed = entry(1, { hash: null, readFailed: true });
    const today = entry(2, {
      hash: null,
      readFailed: true,
      checkedAt: NOW.toISOString(),
    });
    const result = await recheckDocuments(
      { crawlerService: { fetchFile, fetchPage: noPage } },
      [failed, today],
      { now: NOW, listed: listed(1, 2), busy: () => false, report: () => {} },
    );
    expect(fetchFile).not.toHaveBeenCalled();
    expect(result).toEqual({ checked: [], changed: [failed], left: 0 });
  });

  it("never checks a document of a type it cannot read", async () => {
    const fetchFile = vi.fn();
    const result = await recheckDocuments(
      { crawlerService: { fetchFile, fetchPage: noPage } },
      [entry(1, { hash: null, unsupported: true })],
      { now: NOW, listed: listed(1), busy: () => false, report: () => {} },
    );
    expect(fetchFile).not.toHaveBeenCalled();
    expect(result).toEqual({ checked: [], changed: [], left: 0 });
  });

  it("downloads nothing once aborted and leaves the documents due", async () => {
    const fetchFile = vi.fn();
    const aborted = new AbortController();
    aborted.abort();
    const result = await recheckDocuments(
      { crawlerService: { fetchFile, fetchPage: noPage } },
      [entry(1), entry(2)],
      {
        now: NOW,
        listed: listed(1, 2),
        busy: () => false,
        report: () => {},
        abortSignal: aborted.signal,
      },
    );
    expect(fetchFile).not.toHaveBeenCalled();
    expect(result).toEqual({ checked: [], changed: [], left: 2 });
  });
});
