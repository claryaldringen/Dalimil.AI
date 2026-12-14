// @vitest-environment node
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CODE_LISTS_KEPT_MS,
  CODE_LISTS_RETRY_MS,
  MonitorCodeLists,
  parseCodeList,
} from "../monitor-code-lists";

/** Monitor's code lists, cut down to the codes of Račice's 2024 budget. */
const fixture = (name: string) =>
  readFileSync(join(__dirname, "fixtures", name), "utf-8");
const POLOZKA_XML = fixture("polozka.xml");
const PARAGRAF_XML = fixture("paragraf.xml");

/** Monitor serving its code lists, or what `answer` gives for a list. */
function stubMonitor(
  answer: (list: "polozka" | "paragraf") => Response | undefined = () =>
    undefined,
) {
  const fetch = vi.fn(async (url: string | URL) => {
    const list = String(url).endsWith("/data/xml/polozka.xml")
      ? "polozka"
      : String(url).endsWith("/data/xml/paragraf.xml")
        ? "paragraf"
        : null;
    if (!list) return new Response("", { status: 404 });
    return (
      answer(list) ??
      new Response(list === "polozka" ? POLOZKA_XML : PARAGRAF_XML)
    );
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("parseCodeList", () => {
  const items = parseCodeList(POLOZKA_XML, "polozka");
  const sectors = parseCodeList(PARAGRAF_XML, "paragraf");

  it("names a budget item as the code list named it in the budget year", () => {
    expect(items.entry("1111", 2015)?.name).toBe(
      "Daň z příjmů fyzických osob ze závislé činnosti a funkčních požitků",
    );
    expect(items.entry("1111", 2020)?.name).toBe(
      "Daň z příjmů fyzických osob placená plátci",
    );
    expect(items.entry("1111", 2024)?.name).toBe(
      "Příjem z daně z příjmů fyzických osob placené plátci",
    );
    expect(items.entry("1211", 2024)?.name).toBe(
      "Příjem z daně z přidané hodnoty",
    );
  });

  it("keeps the leading zeros of an odvětví's code", () => {
    expect(sectors.entry("0000", 2024)?.name).toBe(
      "Pro příjmy (technický záznam)",
    );
    expect(sectors.entry("3639", 2024)?.name).toBe(
      "Komunální služby a územní rozvoj jinde nezařazené",
    );
  });

  it("tells which items are transfers within the municipality", () => {
    expect(items.entry("4134", 2024)?.consolidated).toBe(true);
    expect(items.entry("5345", 2024)?.consolidated).toBe(true);
    expect(items.entry("4131", 2024)?.consolidated).toBe(false);
    expect(items.entry("1211", 2024)?.consolidated).toBe(false);
    expect(sectors.entry("6330", 2024)?.consolidated).toBe(false);
  });

  it("has nothing for a code the list does not know", () => {
    expect(items.entry("9999", 2024)).toBeUndefined();
  });

  it("has no codes in a page that is not a code list", () => {
    expect(
      parseCodeList("<html><body>Chyba</body></html>", "polozka").size,
    ).toBe(0);
    expect(items.size).toBeGreaterThan(0);
  });
});

describe("MonitorCodeLists", () => {
  it("downloads both code lists once for the reads waiting for them", async () => {
    const fetch = stubMonitor();
    const codeLists = new MonitorCodeLists();

    const [a, b] = await Promise.all([codeLists.get(), codeLists.get()]);

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(a).toBe(b);
    expect(a.items.entry("1211", 2024)?.name).toBe(
      "Příjem z daně z přidané hodnoty",
    );
    expect(a.sectors.entry("2141", 2024)?.name).toBe("Vnitřní obchod");
  });

  it("keeps the code lists for a day", async () => {
    vi.useFakeTimers();
    const fetch = stubMonitor();
    const codeLists = new MonitorCodeLists();

    await codeLists.get();
    vi.advanceTimersByTime(CODE_LISTS_KEPT_MS - 1000);
    await codeLists.get();
    expect(fetch).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(2000);
    await codeLists.get();
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it("keeps serving the code lists it has when a refresh fails, and refreshes later", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    stubMonitor();
    const codeLists = new MonitorCodeLists();
    const fresh = await codeLists.get();

    vi.advanceTimersByTime(CODE_LISTS_KEPT_MS + 1000);
    const failing = stubMonitor(() => new Response("", { status: 503 }));
    // Two reads waiting for one failed refresh: one warning.
    const [a, b] = await Promise.all([codeLists.get(), codeLists.get()]);
    expect([a, b]).toEqual([fresh, fresh]);
    expect(failing).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledTimes(1);

    // No new refresh for a while: the stale lists, at once.
    vi.advanceTimersByTime(CODE_LISTS_RETRY_MS - 1000);
    await expect(codeLists.get()).resolves.toBe(fresh);
    expect(failing).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(2000);
    const fetchAgain = stubMonitor();
    const refreshed = await codeLists.get();
    expect(fetchAgain).toHaveBeenCalledTimes(2);
    expect(refreshed).not.toBe(fresh);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("fails when a code list cannot be downloaded, and tries again next time", async () => {
    stubMonitor((list) =>
      list === "paragraf" ? new Response("", { status: 503 }) : undefined,
    );
    const codeLists = new MonitorCodeLists();

    await expect(codeLists.get()).rejects.toThrow(/503/);

    const fetchAgain = stubMonitor();
    await expect(codeLists.get()).resolves.toBeDefined();
    expect(fetchAgain).toHaveBeenCalledTimes(2);
  });

  it("does not pass a missing code list off as a year Monitor has not published", async () => {
    stubMonitor(() => new Response("", { status: 404 }));

    const error = await new MonitorCodeLists().get().catch((e: unknown) => e);

    expect(error).toBeInstanceOf(Error);
    expect(String((error as Error).message)).toMatch(/404/);
    // The budget reader takes an error with status 404 for "not published".
    expect((error as { status?: unknown }).status).toBeUndefined();
  });

  it("fails on a code list without codes", async () => {
    stubMonitor((list) =>
      list === "polozka" ? new Response("<html>Údržba</html>") : undefined,
    );

    await expect(new MonitorCodeLists().get()).rejects.toThrow(/polozka/);
  });

  it("gives a download up when Monitor does not answer", async () => {
    const fetch = stubMonitor();

    await new MonitorCodeLists().get();

    for (const [, init] of fetch.mock.calls as unknown as [
      string,
      RequestInit | undefined,
    ][]) {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
    }
  });
});
